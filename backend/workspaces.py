"""iCode workspace registry plus UI-only pins, draft IDs and directory groups."""
import asyncio
from contextlib import asynccontextmanager
import copy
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
from rpc import ActionRouter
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
        self.snapshot = None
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
        if "order" in state:
            raw_order = state["order"]
            if not isinstance(raw_order, list):
                recovered_keys.append("order")
                state["order"] = []
            else:
                clean_order = list(dict.fromkeys(x for x in raw_order if isinstance(x, str) and x))
                if len(clean_order) != len(raw_order):
                    recovered_keys.append("order")
                state["order"] = clean_order
        if "confirmedApprovalMode" in state and (
                not isinstance(state["confirmedApprovalMode"], str) or not state["confirmedApprovalMode"]):
            recovered_keys.append("confirmedApprovalMode")
            state.pop("confirmedApprovalMode", None)
        self.state = state
        if recovered_keys and not self.recovery:
            self._recover_view(ValueError("invalid state keys: " + ", ".join(sorted(set(recovered_keys)))),
                               normalized=state)
        self._bind_state_views()

    def _bind_state_views(self):
        self.pinned = self.state.setdefault("pinned", [])
        self.archived = self.state.setdefault("archived", [])
        self.aliases = self.state.setdefault("aliases", {})
        self.overrides = self.state.setdefault("directories", {})
        self.names = self.state.setdefault("names", {})
        self.session_order = self.state.setdefault("sessionOrder", {})
        self.feedback = self.state.setdefault("feedback", {})
        self.tool_filters = self.state.setdefault("toolFilters", {})

    def _restore_state(self, snapshot):
        self.state.clear()
        self.state.update(snapshot)
        self._bind_state_views()

    def _save_or_rollback(self, mutate):
        snapshot = copy.deepcopy(self.state)
        try:
            result = mutate()
            self.save()
            return result
        except BaseException:
            self._restore_state(snapshot)
            raise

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
        except (OSError, ValueError) as write_error:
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
        key = self.snapshot.workspace_id_for_session(meta.session_id) if self.snapshot else None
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

    def _unique_native_title(self, requested, fallback="iCode"):
        base = (requested or "").strip() if isinstance(requested, str) else ""
        base = base or fallback
        names = {w.name.casefold() for w in self.native.values()}
        title = base
        suffix = 2
        while title.casefold() in names:
            title = f"{base} {suffix}"
            suffix += 1
        return title

    @staticmethod
    def _workspace_id(req):
        return req.get("workspaceId") or (req.get("environmentId") or "").removeprefix("env-")

    async def command(self, method, req):
        return await _WORKSPACE_ACTIONS.dispatch(method, self, method, req)

    @asynccontextmanager
    async def _lock_chats(self, chats):
        """Acquire every affected chat lock (in bounded time) and guarantee release."""
        held = []
        try:
            for chat in chats:
                # Serialize with fork/prompt/etc. rather than rejecting merely
                # because a short-lived chat.lock is held. fork never waits
                # for the global creation lock while holding chat.lock, so
                # creation -> chat.lock here cannot invert into a deadlock.
                try:
                    async with asyncio.timeout(5):
                        await chat.lock.acquire()
                        held.append(chat.lock)
                except TimeoutError as exc:
                    raise ValueError("工作区中的其他操作尚未结束，请稍后重试。") from exc
            yield
        finally:
            for lock in held:
                lock.release()

    @staticmethod
    def _compute_edited_folders(method, primary, folders, req):
        if method == "updateEnvironment":
            entries = req["resources"]
            if not entries or identity(entries[0]["path"]) != identity(primary):
                raise ValueError("iCode 工作区须保留首个主目录。更换主目录请使用 /chdir。")
            if any(item.get("hostId") or item.get("kind") not in ("dir", "file") for item in entries):
                raise ValueError("iCode 仅支持本机的目录和文件")
            return [item["path"] for item in entries[1:]]
        if method == "addFolder":
            return [*folders, str((Path(primary) / Path(req["path"]).expanduser()).resolve())]
        if method == "removeFolder":
            path = str((Path(primary) / Path(req["path"]).expanduser()).resolve())
            if not any(identity(f) == identity(path) for f in folders):
                raise ValueError("当前工作区没有这个附加目录")
            return [f for f in folders if identity(f) != identity(path)]
        return folders

    async def edit(self, uid, method, req):
        if uid not in self.entries:
            raise ValueError("找不到此工作区")
        w = self.native.get(uid)
        affected = [c for c in self.sessions.values() if self.mapping.get(c.id) == uid]
        primary = self.entries[uid]["path"]
        folders = self._compute_edited_folders(method, primary, list(w.roots[1:]) if w else [], req)
        # Release idle iCode hosts before changing their directory grants.
        # Their next turn will restore history with the new native definition.
        if any(c.running or c.host and c.host.running_background_tasks for c in affected):
            raise ValueError("请先结束工作区中正在进行的任务，再修改目录。")
        async with self._lock_chats(affected):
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
            uid = await self._persist_workspace_edit(uid, w, method, primary, folders)
            await self.refresh()
            self.save()
            self.replace()
            if method == "delete":
                return {"deleted": True}
            return {"environment": self.environment(uid), "workspace": self.workspace(uid)}

    async def _persist_workspace_edit(self, uid, native_ws, method, primary, folders):
        if method == "delete":
            if native_ws:
                await asyncio.to_thread(self.registry.delete, uid, expected=native_ws)
            self.entries.pop(uid, None)
            self.names.pop(uid, None)
            self.overrides.pop(uid, None)
            self.session_order.pop(uid, None)
            if isinstance(self.state.get("order"), list) and uid in self.state["order"]:
                self.state["order"] = [x for x in self.state["order"] if x != uid]
            return uid
        if native_ws:
            await asyncio.to_thread(self.registry.update, uid, name=native_ws.name, primary=primary,
                                    folders=folders, expected=native_ws)
            return uid
        old_uid = uid
        title = self._unique_native_title(self.workspace(uid)["title"], Path(primary).name or "iCode")
        new = await self.registry.create_async(title, primary, folders, ready=lambda: True)
        uid = new.id
        self.overrides.pop(old_uid, None)
        self.names.pop(old_uid, None)
        if old_uid in self.session_order:
            self.session_order[uid] = self.session_order.pop(old_uid)
        if isinstance(self.state.get("order"), list) and old_uid in self.state["order"]:
            self.state["order"] = [uid if x == old_uid else x for x in self.state["order"]]
        return uid


_UNSUPPORTED_WS_MSG = "当前 iCode 工作区暂不支持此操作，请在 iCode 中管理目录。"
_WORKSPACE_ACTIONS = ActionRouter(unknown_error=lambda _: ValueError(_UNSUPPORTED_WS_MSG))


@_WORKSPACE_ACTIONS.handle("catalog")
def _ws_catalog(spaces, _method, req):
    return {
        "workspaces": [{**spaces.workspace(uid), "native": uid in spaces.native,
                        **spaces.environment(uid)} for uid in spaces.entries],
        "current": spaces.mapping.get(req.get("sessionId")),
    }


@_WORKSPACE_ACTIONS.handle("create", "initializeDefault")
async def _ws_create(spaces, method, req):
    folder = Path(req["path"]) if method == "create" else Path.cwd()
    if not folder.is_absolute() or not folder.is_dir():
        raise ValueError("请选择本机已有文件夹")
    path = str(folder.resolve())
    old = spaces.find(path)
    if old is not None and (method == "initializeDefault" or old in spaces.native):
        uid = old
    elif method == "create":
        # Explicitly adding a directory from the iCode tab also makes
        # it available to the native iCode CLI.
        title = spaces._unique_native_title(req.get("title"), folder.name or "iCode")
        ws = await spaces.registry.create_async(title, path, req.get("folders", []), ready=lambda: True)
        await spaces.refresh()
        uid = ws.id
    else:
        uid = spaces.add(path)
        spaces._save_or_rollback(lambda: spaces.overrides.__setitem__(uid, path))
    spaces.replace()
    result = {"workspace": spaces.workspace(uid)}
    if method == "create":
        result["created"] = old != uid
    return result


@_WORKSPACE_ACTIONS.handle("checkResources")
def _ws_check_resources(_spaces, _method, req):
    return {"unavailable": [
        r for r in req.get("resources", [])
        if not isinstance(r, dict) or not isinstance(r.get("path"), str) or not r["path"].strip()
        or not Path(r["path"]).exists()
    ]}


@_WORKSPACE_ACTIONS.handle("delete", "updateEnvironment", "addFolder", "removeFolder")
async def _ws_edit(spaces, method, req):
    return await spaces.edit(spaces._workspace_id(req), method, req)


@_WORKSPACE_ACTIONS.handle("rename")
async def _ws_rename(spaces, _method, req):
    uid = spaces._workspace_id(req)
    if uid not in spaces.entries:
        raise ValueError(_UNSUPPORTED_WS_MSG)
    title = (req.get("title") or "").strip() if isinstance(req.get("title"), str) else ""
    if not title:
        raise ValueError("工作区名称不能为空")
    if uid in spaces.native:
        w = spaces.native[uid]
        await asyncio.to_thread(spaces.registry.update, uid, name=title, primary=w.primary_cwd,
                                folders=w.roots[1:], expected=w)
        await spaces.refresh()
        spaces._save_or_rollback(lambda: spaces.names.pop(uid, None))
    else:
        spaces._save_or_rollback(lambda: spaces.names.__setitem__(uid, title))
    spaces.update(uid)
    return {"workspace": spaces.workspace(uid)}


@_WORKSPACE_ACTIONS.handle("insertBefore")
def _ws_insert_before(spaces, _method, req):
    uid = spaces._workspace_id(req)
    if uid not in spaces.entries:
        raise ValueError(_UNSUPPORTED_WS_MSG)
    order = [w["workspaceId"] for w in spaces.baseline()["items"] if w["workspaceId"] != uid]
    other = req.get("beforeWorkspaceId")
    order.insert(order.index(other) if other in order else len(order), uid)
    spaces._save_or_rollback(lambda: spaces.state.__setitem__("order", order))
    spaces.publish("workspace/follow", {"type": "order", "workspaceIds": order})
    return {"workspaceIds": order}


@_WORKSPACE_ACTIONS.handle("insertSessionBefore")
def _ws_insert_session_before(spaces, _method, req):
    uid = spaces._workspace_id(req)
    sid = req.get("sessionId")
    if uid not in spaces.entries:
        raise ValueError(_UNSUPPORTED_WS_MSG)
    ids = spaces.workspace(uid)["sessionIds"]
    other = req.get("beforeSessionId")
    if sid not in ids or (other and other not in ids):
        raise ValueError("请在同一个 iCode 工作区内调整会话顺序")
    if other != sid:
        ids.remove(sid)
        ids.insert(ids.index(other) if other else len(ids), sid)
        spaces._save_or_rollback(lambda: spaces.session_order.__setitem__(uid, ids))
        spaces.update(uid)
    return {"workspace": spaces.workspace(uid)}


@_WORKSPACE_ACTIONS.handle("archiveAllSessions")
def _ws_archive_all(spaces, _method, req):
    uid = spaces._workspace_id(req)
    if uid not in spaces.entries:
        raise ValueError(_UNSUPPORTED_WS_MSG)
    ids = [s for s in spaces.workspace(uid)["sessionIds"] if s not in spaces.archived]
    if any(spaces.sessions[s].running for s in ids):
        raise ValueError("请先停止该工作区的 iCode 任务")
    spaces._save_or_rollback(lambda: spaces.archived.extend(ids))
    spaces.publish("workspace/follow", {"type": "archived", "archivedSessionIds": spaces.archived})
    return {"archivedSessionIds": spaces.archived, "newlyArchivedSessionIds": ids}


@_WORKSPACE_ACTIONS.handle("pinSession", "unpinSession", "archiveSession", "unarchiveSession")
def _ws_toggle_session(spaces, method, req):
    sid = req.get("sessionId")
    if sid not in spaces.sessions:
        raise ValueError(_UNSUPPORTED_WS_MSG)
    pin = method in ("pinSession", "unpinSession")
    if method == "archiveSession" and spaces.sessions[sid].running:
        raise ValueError("请先停止 iCode 任务")

    def apply_toggle():
        values = spaces.pinned if pin else spaces.archived
        if sid in values:
            values.remove(sid)
        if not method.startswith("un"):
            values.insert(0, sid)

    spaces._save_or_rollback(apply_toggle)
    key = "pinned" if pin else "archived"
    values = spaces.pinned if pin else spaces.archived
    result = {key + "SessionIds": values}
    spaces.publish("workspace/follow", {"type": key, **result})
    return result
