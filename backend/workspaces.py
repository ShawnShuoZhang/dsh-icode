"""iCode workspace registry plus UI-only pins, draft IDs and directory groups."""
import asyncio
from datetime import datetime, timezone
import errno
import json
import os
from pathlib import Path
import shutil
import tempfile
import time
from uuid import NAMESPACE_URL, uuid5

from chrys.service.workspaces.registry import WorkspaceRegistry
from chrys.foundation.platform.files import (
    atomic_write_owner_only_text, fsync_directory, replace_with_retry,
)
from viewlock import ViewWriteLock

# The native owner-only helper validates GetFinalPathNameByHandleW against
# ntpath.abspath(input). Hosted Windows can expose TEMP through an 8.3 short
# alias; the native helper then raises a persistent SecureFileError before
# replacing the target (reproduced locally: "Secure Windows file resolved
# outside its validated parents."). Retry briefly first for transient sharing
# conflicts, then use a same-directory atomic replace fallback for this
# non-secret UI-only state. The original corrupt bytes have already been
# backed up before any recovery write.
_VIEW_NATIVE_WRITE_ATTEMPTS = 3
_VIEW_NATIVE_RETRY_DELAYS = (0.02, 0.05)
_FALLBACK_MODE = "atomic-fallback"
_NATIVE_MODE = "owner-only"
_VIEW_STATE_FIELDS = (
    ("pinned", list), ("archived", list), ("aliases", dict), ("directories", dict), ("names", dict),
    ("sessionOrder", dict), ("feedback", dict), ("toolFilters", dict),
)


def _discard_quietly(path):
    """Best-effort cleanup of our own temporary/partial files; never masks the cause."""
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


class ViewWriteError(OSError):
    """Owner-only write and its same-directory atomic replace fallback failed."""

    def __init__(self, path, native_error, fallback_error):
        self.path = Path(path)
        self.native_error = native_error
        self.fallback_error = fallback_error
        detail = ("无法可靠写入 iCode 视图数据 view.json：原生 owner-only 写入失败："
                  + str(native_error) + "；同目录原子替换回退失败：" + str(fallback_error)
                  + "。iCode 原生会话历史与配置未改动。")
        super().__init__(errno.EIO, detail)


def _fallback_atomic_write_view(path: Path | str, payload: str) -> None:
    """Same-directory temp + fsync + atomic replace for non-secret view state.

    Used only after the real owner-only writer fails. Mode is tightened best
    effort (mkstemp is already 0600 on POSIX); no DACL is rewritten on Windows.
    A failed replace leaves the original in place; temporary data is removed.
    """
    path = Path(path)
    path.parent.mkdir(exist_ok=True, parents=True)
    raw = payload.encode("utf-8", errors="backslashreplace")
    fd, tmp_name = tempfile.mkstemp(prefix="." + path.name + ".", suffix=".fallback.tmp",
                                    dir=str(path.parent))
    tmp = Path(tmp_name)
    try:
        if os.name != "nt":
            try:
                os.fchmod(fd, 0o600)
            except OSError:
                pass
        handle = os.fdopen(fd, "wb")
        fd = -1
        with handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        replace_with_retry(tmp, path)
        fsync_directory(path.parent)
    except BaseException:
        if fd >= 0:
            os.close(fd)
        _discard_quietly(tmp)
        raise


def _atomic_write_view_text(path: Path | str, payload: str) -> str:
    """Write view.json safely; return the actual mode used for diagnostics."""
    native_error = None
    for attempt in range(_VIEW_NATIVE_WRITE_ATTEMPTS):
        try:
            atomic_write_owner_only_text(path, payload)
            return _NATIVE_MODE
        except OSError as exc:
            native_error = exc
            if attempt < len(_VIEW_NATIVE_RETRY_DELAYS):
                time.sleep(_VIEW_NATIVE_RETRY_DELAYS[attempt])
    try:
        _fallback_atomic_write_view(path, payload)
        return _FALLBACK_MODE
    except OSError as fallback_error:
        raise ViewWriteError(path, native_error, fallback_error) from fallback_error


def identity(path):
    # W2/P2-12: Windows junctions, SUBST drives, 8.3 aliases and symlinks
    # resolve to one canonical target; normcase folds drive/letter case.
    try:
        target = os.path.realpath(os.path.abspath(os.path.expanduser(str(path))), strict=False)
    except (OSError, ValueError):
        target = os.path.abspath(str(path))
    return str(uuid5(NAMESPACE_URL, "icode:" + os.path.normcase(target)))


def stamp():
    return datetime.now(timezone.utc).isoformat()


def path_row(path, name=None):
    folder = Path(path)
    return {"path": str(folder), "title": name or folder.name or str(folder)}


async def recent_directories(app):
    from chrys.app.tui.screens.main.recent_dirs import WorkspaceMruRecentDirs
    from chrys.app.tui.support.path_shortcuts import get_default_favorites
    limit = app.settings.workspace_mru_max_entries
    recent = WorkspaceMruRecentDirs(app.store, max_entries=limit)
    return {"favorites": await asyncio.to_thread(get_default_favorites),
            "recent": await recent.get_recent_paths(), "limit": limit}


def record_directories(app, workspace, sid):
    # Match terminal semantics: only confirmed session roots, never an
    # untrusted preview. The native MRU writer skips disabled/unseeded indexes.
    from chrys.app.tui.support.workspace_mru import schedule_workspace_mru_touches
    if workspace:
        paths = [workspace.primary_cwd, *(d.path for d in workspace.working_dirs)]
        schedule_workspace_mru_touches(paths, max_entries=app.settings.workspace_mru_max_entries,
                                       session_id=sid or "")


class Workspaces:
    def __init__(self, store, sessions, publish):
        self.store, self.sessions, self.publish = store, sessions, publish
        self.path = Path(store.sessions_root).parent / "dsh-icode" / "view.json"
        self.registry = WorkspaceRegistry()
        self.entries = {}
        self.mapping = {}
        self.native = {}
        self.recovery = ""
        recovered_keys = []
        try:
            state = json.loads(self.path.read_text("utf-8"))
            if not isinstance(state, dict):
                raise ValueError("view.json top-level is not an object")
        except FileNotFoundError:
            state = {}
        except (OSError, UnicodeError, ValueError) as exc:
            state = {}
            self._recover_view(exc)
        for key, kind in _VIEW_STATE_FIELDS:
            value = state.get(key, kind())
            if not isinstance(value, kind):
                recovered_keys.append(key)
                value = kind()
            elif kind is list:
                clean = [item for item in value if isinstance(item, str) and item]
                if len(clean) != len(value):
                    recovered_keys.append(key)
                value = clean
            elif kind is dict:
                clean = {}
                for k, v in value.items():
                    if key in ("aliases", "directories", "names") and isinstance(k, str) and isinstance(v, str):
                        clean[k] = v
                    elif key in ("sessionOrder", "toolFilters") and isinstance(k, str) and isinstance(v, list):
                        clean[k] = [x for x in v if isinstance(x, str)]
                        if len(clean[k]) != len(v):
                            recovered_keys.append(key)
                    elif key == "feedback" and isinstance(k, str) and isinstance(v, dict):
                        clean[k] = v
                    else:
                        recovered_keys.append(key)
                value = clean
            state[key] = value
        self.state = state
        if recovered_keys and not self.recovery:
            self._recover_view(ValueError("invalid state keys: " + ", ".join(sorted(set(recovered_keys)))),
                               normalized=state)
        elif recovered_keys and self.recovery:
            try:
                self.save()
            except OSError as exc:
                # Never silently claim the on-disk store was updated.
                self.recovery += (" 后续规范化视图数据写入失败（" + str(exc)[:300] + "）；"
                                  "当前磁盘 view.json 未确认更新，iCode 原生会话历史与配置未改动。")
        self.pinned = self.state.setdefault("pinned", [])
        self.archived = self.state.setdefault("archived", [])
        self.aliases = self.state.setdefault("aliases", {})
        self.overrides = self.state.setdefault("directories", {})
        self.names = self.state.setdefault("names", {})
        self.session_order = self.state.setdefault("sessionOrder", {})
        self.feedback = self.state.setdefault("feedback", {})
        self.tool_filters = self.state.setdefault("toolFilters", {})

    def _backup_corrupt_view(self) -> Path | None:
        """Copy the corrupt bytes beside view.json; clean a partial copy on failure."""
        candidate = None
        try:
            suffix = stamp().replace(":", "-")
            candidate = self.path.with_name(self.path.name + ".corrupt-" + suffix)
            counter = 2
            while candidate.exists():
                candidate = self.path.with_name(self.path.name + ".corrupt-" + suffix + "-" + str(counter))
                counter += 1
            self.path.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(self.path, candidate)
            try:
                os.chmod(candidate, 0o600)
            except OSError:
                pass
            return candidate
        except OSError:
            if candidate is not None:
                _discard_quietly(candidate)
            return None

    def _recover_view(self, exc, normalized=None) -> str | None:
        """Backup a broken view store, warn visibly, and reset only view state.

        Native iCode session history/settings are never touched: view.json owns
        only Web pins/aliases/filters. The corrupt bytes are copied to a sibling
        backup before replacement. A failed backup leaves the original intact;
        a failed replacement is reported as not reset and never disguised as a
        successful reset. The in-memory safe defaults stay available so a
        read-only or ACL-restricted environment remains diagnosable.
        """
        backup = self._backup_corrupt_view()
        self.state = normalized if normalized is not None else {}
        detail = str(exc)[:200]
        prefix = "iCode 视图数据 view.json 无法读取（" + detail + "）"
        if backup is None:
            # No evidence backup means no replacement attempt: keep the original.
            self.recovery = (prefix + "，未能重置受影响的视图数据：损坏文件备份失败，原文件保持不动。"
                             "内存中已按安全默认打开视图数据；iCode 原生会话历史与配置未改动。")
            return None
        try:
            mode = self.save()
        except OSError as write_error:
            self.recovery = (prefix + "，未能重置受影响的视图数据：写入重建后的 view.json 失败（"
                             + str(write_error)[:500] + "）。原始损坏证据已备份到 " + str(backup)
                             + "；iCode 原生会话历史与配置未改动。")
            return None
        extra = ("（owner-only 原子写不可用，已用同目录原子替换回退落盘）"
                 if mode == _FALLBACK_MODE else "")
        self.recovery = (prefix + "，已重置受影响的视图数据；iCode 原生会话历史与配置未改动。"
                         "损坏文件已备份到 " + str(backup) + extra)
        return mode

    def save(self) -> str:
        self.path.parent.mkdir(exist_ok=True, parents=True)
        # Serialize writers from other Web/Desktop Host processes. The owner-only
        # atomic writer is tried with bounded retry, then its safe same-directory
        # atomic fallback. Conflict times out readably; the last lock holder wins
        # deterministically without corrupting view.json. Any final failure is
        # raised (never swallowed) and leaves the original/backup evidence.
        with ViewWriteLock(self.path):
            return _atomic_write_view_text(self.path, json.dumps(self.state, ensure_ascii=False))

    def add(self, path, title=None, uid=None):
        key = uid or identity(path)
        self.entries.setdefault(key, {**path_row(path, title), "createdAt": stamp()})
        return key

    async def refresh(self):
        snapshot = await asyncio.to_thread(self.registry.snapshot)
        if snapshot.error:
            raise ValueError(str(snapshot.error))
        self.snapshot = snapshot
        previous = self.native
        self.native = {w.id: w for w in self.snapshot.workspaces}
        for key in previous.keys() - self.native.keys():
            self.entries.pop(key, None)
        for key, w in self.native.items():
            created = self.entries.get(key, {}).get("createdAt") or stamp()
            self.entries[key] = {**path_row(w.primary_cwd, w.name), "createdAt": created}
        for path in self.overrides.values():
            if not self.find(path):
                self.add(path)
        # An external iCode may have removed a workspace or registered a
        # folder that used to be only a directory group.
        for sid, chat in self.sessions.items():
            old = self.mapping.get(sid)
            if old not in self.native:
                self.mapping[sid] = self.find(chat.cwd) or self.add(chat.cwd)
        for key in list(self.entries):
            if key not in self.native and self.find(self.entries[key]["path"]) in self.native:
                del self.entries[key]

    def assign(self, meta, sid):
        key = self.snapshot.workspace_id_for_session(meta.session_id)
        path = meta.primary_cwd or str(Path.cwd())
        if key not in self.native:
            key = self.find(path) or self.add(path)
        self.mapping[sid] = key

    def find(self, path):
        target = identity(path)
        return next((k for k,w in self.native.items() if identity(w.primary_cwd) == target),
                    target if target in self.entries else None)

    def workspace(self, uid):
        row = self.entries[uid]
        ids = [s.id for s in self.sessions.values() if self.mapping.get(s.id) == uid]
        ids.sort(key=lambda sid: self.sessions[sid].updated, reverse=True)
        if uid in self.session_order:
            rank = {sid: i for i, sid in enumerate(self.session_order[uid])}
            ids.sort(key=lambda sid: rank.get(sid, -1))
        return {"workspaceId": uid, "defaultEnvironmentId": "env-" + uid,
                **row, "title": self.names.get(uid, row["title"]), "sessionIds": ids,
                "updatedAt": row["createdAt"]}

    def environment(self, uid):
        row = self.entries[uid]
        roots = self.native[uid].roots if uid in self.native else [row["path"]]
        return {"environmentId": "env-" + uid, "resources": [
                {"kind": "file" if Path(r).is_file() else "dir", "path": r} for r in roots],
                "createdAt": row["createdAt"], "updatedAt": row["createdAt"]}

    def baseline(self):
        order = self.state.get("order", [])
        rows = [k for k in order if k in self.entries] + [k for k in self.entries if k not in order]
        return {"items": [self.workspace(k) for k in rows], "environments": [self.environment(k) for k in rows],
                "pinnedSessionIds": [sid for sid in self.pinned if sid in self.sessions],
                "archivedSessionIds": [sid for sid in self.archived if sid in self.sessions]}

    def update(self, uid):
        self.publish("workspace/follow", {"type": "upsert", "workspace": self.workspace(uid)})

    def replace(self):
        self.publish("workspace/follow", {"type": "replace", "value": self.baseline()})

    def choose(self, request):
        key = request.get("workspaceId")
        if key and key not in self.entries:
            raise ValueError("iCode 工作区不存在，请刷新工作区")
        if not key:
            cwd = request.get("cwd") or str(Path.cwd())
            key = self.find(cwd) or self.add(cwd)
        return key, self.entries[key]["path"]

    async def command(self, method, req):
        if method == "catalog":
            return {"workspaces": [{**self.workspace(uid), "native": uid in self.native,
                    **self.environment(uid)} for uid in self.entries],
                    "current": self.mapping.get(req.get("sessionId"))}
        if method in ("create", "initializeDefault"):
            folder = Path(req["path"]) if method == "create" else Path.cwd()
            if not folder.is_absolute() or not folder.is_dir():
                raise ValueError("请选择本机已有文件夹")
            path = str(folder.resolve())
            old = self.find(path)
            if old is not None and (method == "initializeDefault" or old in self.native):
                uid = old
            elif method == "create":
                # Explicitly adding a directory from the iCode tab also makes
                # it available to the native iCode CLI.
                title = requested = (req.get("title") or folder.name or "iCode").strip()
                names = {w.name.casefold() for w in self.native.values()}
                suffix = 2
                while title.casefold() in names:
                    title = f"{requested} {suffix}"
                    suffix += 1
                ws = await self.registry.create_async(title, path, req.get("folders", []), ready=lambda: True)
                await self.refresh()
                uid = ws.id
            else:
                uid = self.add(path)
                self.overrides[uid] = path
                self.save()
            self.replace()
            result = {"workspace": self.workspace(uid)}
            if method == "create":
                result["created"] = old != uid
            return result
        if method == "checkResources":
            return {"unavailable": [r for r in req["resources"] if not Path(r.get("path", "")).exists()]}
        uid = req.get("workspaceId") or req.get("environmentId", "").removeprefix("env-")
        if method in ("delete", "updateEnvironment", "addFolder", "removeFolder"):
            return await self.edit(uid, method, req)
        if method == "rename" and uid in self.entries:
            title = req["title"].strip()
            if not title:
                raise ValueError("工作区名称不能为空")
            if uid in self.native:
                w = self.native[uid]
                await asyncio.to_thread(self.registry.update, uid, name=title, primary=w.primary_cwd,
                                        folders=w.roots[1:], expected=w)
                await self.refresh()
                self.names.pop(uid, None)
            else:
                self.names[uid] = title
            self.save()
            self.update(uid)
            return {"workspace": self.workspace(uid)}
        if method == "insertBefore" and uid in self.entries:
            order = [w["workspaceId"] for w in self.baseline()["items"] if w["workspaceId"] != uid]
            other = req.get("beforeWorkspaceId")
            order.insert(order.index(other) if other in order else len(order), uid)
            self.state["order"] = order
            self.save()
            self.publish("workspace/follow", {"type": "order", "workspaceIds": order})
            return {"workspaceIds": order}
        sid = req.get("sessionId")
        if method == "insertSessionBefore" and uid in self.entries:
            ids = self.workspace(uid)["sessionIds"]
            other = req.get("beforeSessionId")
            if sid not in ids or (other and other not in ids):
                raise ValueError("请在同一个 iCode 工作区内调整会话顺序")
            if other != sid:
                ids.remove(sid)
                ids.insert(ids.index(other) if other else len(ids), sid)
                self.session_order[uid] = ids
                self.save()
                self.update(uid)
            return {"workspace": self.workspace(uid)}
        if method == "archiveAllSessions" and uid in self.entries:
            ids = [s for s in self.workspace(uid)["sessionIds"] if s not in self.archived]
            if any(self.sessions[s].running for s in ids):
                raise ValueError("请先停止该工作区的 iCode 任务")
            self.archived.extend(ids)
            self.save()
            self.publish("workspace/follow", {"type": "archived", "archivedSessionIds": self.archived})
            return {"archivedSessionIds": self.archived, "newlyArchivedSessionIds": ids}
        if sid in self.sessions and method in ("pinSession", "unpinSession", "archiveSession", "unarchiveSession"):
            pin = method in ("pinSession", "unpinSession")
            if method == "archiveSession" and self.sessions[sid].running:
                raise ValueError("请先停止 iCode 任务")
            values = self.pinned if pin else self.archived
            if sid in values:
                values.remove(sid)
            if not method.startswith("un"):
                values.insert(0, sid)
            self.save()
            key = "pinned" if pin else "archived"
            result = {key + "SessionIds": values}
            self.publish("workspace/follow", {"type": key, **result})
            return result
        raise ValueError("当前 iCode 工作区暂不支持此操作，请在 iCode 中管理目录。")

    async def edit(self, uid, method, req):
        if uid not in self.entries:
            raise ValueError("找不到此工作区")
        w = self.native.get(uid)
        affected = [c for c in self.sessions.values() if self.mapping.get(c.id) == uid]
        primary = self.entries[uid]["path"]
        folders = list(w.roots[1:]) if w else []
        if method == "updateEnvironment":
            entries = req["resources"]
            if not entries or identity(entries[0]["path"]) != identity(primary):
                raise ValueError("iCode 工作区须保留首个主目录。更换主目录请使用 /chdir。")
            if any(item.get("hostId") or item.get("kind") not in ("dir", "file") for item in entries):
                raise ValueError("iCode 仅支持本机的目录和文件")
            folders = [item["path"] for item in entries[1:]]
        if method == "addFolder":
            folders.append(str((Path(primary) / Path(req["path"]).expanduser()).resolve()))
        if method == "removeFolder":
            path = str((Path(primary) / Path(req["path"]).expanduser()).resolve())
            if not any(identity(f) == identity(path) for f in folders):
                raise ValueError("当前工作区没有这个附加目录")
            folders = [f for f in folders if identity(f) != identity(path)]
        # Release idle iCode hosts before changing their directory grants.
        # Their next turn will restore history with the new native definition.
        if any(c.running or c.host and c.host.running_background_tasks for c in affected):
            raise ValueError("请先结束工作区中正在进行的任务，再修改目录。")
        held = []
        try:
            for chat in affected:
                # Serialize with fork/prompt/etc. rather than rejecting merely
                # because a short-lived chat.lock is held.  fork never waits
                # for the global creation lock while holding chat.lock, so
                # creation -> chat.lock here cannot invert into a deadlock.
                try:
                    await asyncio.wait_for(chat.lock.acquire(), timeout=5)
                except TimeoutError as exc:
                    raise ValueError("工作区中的其他操作尚未结束，请稍后重试。") from exc
                held.append(chat.lock)
            # Re-check after taking every lock: a turn may have started while
            # we were waiting for the previous chat's lock.
            for chat in affected:
                if chat.running or chat.host and chat.host.running_background_tasks:
                    raise ValueError("请先结束工作区中正在进行的任务，再修改目录。")
                chat.require_releasable()
            if method != "delete":
                await asyncio.to_thread(self.registry.check_folders, primary, folders)
            for chat in affected:
                if chat.host:
                    await chat.release()
            if method == "delete":
                if w:
                    await asyncio.to_thread(self.registry.delete, uid, expected=w)
                self.entries.pop(uid, None)
                self.names.pop(uid, None)
                self.overrides.pop(uid, None)
            elif w:
                await asyncio.to_thread(self.registry.update, uid, name=w.name, primary=primary,
                                        folders=folders, expected=w)
            else:
                new = await self.registry.create_async(self.workspace(uid)["title"], primary, folders,
                                                       ready=lambda: True)
                uid = new.id
            await self.refresh()
            self.save()
            self.replace()
            if method == "delete":
                return {"deleted": True}
            return {"environment": self.environment(uid), "workspace": self.workspace(uid)}
        finally:
            for lock in held:
                lock.release()
