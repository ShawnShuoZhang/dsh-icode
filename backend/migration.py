"""Owner-initiated, copy-only transfer between native iCode session roots."""
import asyncio
import os
from dataclasses import replace
from pathlib import Path
from time import sleep
from uuid import uuid4

from chrys.service.state.session_migration import plan_session_migration, run_session_migration
from helpers import PreviewStore, safe_err_message
import i18n


def _is_link(path):
    is_junction = getattr(path, "is_junction", None)
    return os.path.islink(path) or path.is_symlink() or (callable(is_junction) and is_junction())


def path_for(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("请填写两个会话目录的绝对路径。")
    raw = value.strip()
    if "\x00" in raw:
        raise ValueError("会话目录路径不能包含空字符。")
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise ValueError("请使用绝对路径。")
    for candidate in (path, *path.parents):
        if _is_link(candidate):
            raise ValueError("会话目录路径不能包含符号链接或目录联接。")
    return path.resolve()


def plan_for(source, destination):
    src, dst = path_for(source), path_for(destination)
    if dst.exists() and not dst.is_dir():
        raise ValueError("目标路径已存在且不是文件夹。")
    return plan_session_migration(src, dst)


def failures(entries):
    return [dict(path=str(path), reason=reason) for path, reason in entries]


def copy_sessions(plan):
    """Windows can briefly deny the rename of a freshly copied directory.

    Retry only that publication failure. Each retry goes through iCode again
    for the source checks, session locks and refusal to replace existing data.
    """
    report = run_session_migration(plan)
    for delay in (0.06, 0.15, 0.35, 0.7):
        failed = dict(report.failed)
        retry = []
        for item in plan.items:
            reason = failed.get(item.source, "")
            if (not item.legacy_file and not item.already_present
                    and reason.startswith(("[WinError 5]", "[WinError 32]"))
                    and f".partial-{item.session_id}-" in reason and " -> " in reason):
                retry.append(item)
        if not retry:
            break
        sleep(delay)
        plan = replace(plan, items=tuple(retry), rejected=())
        try:
            result = run_session_migration(plan)
        except OSError:
            break  # Preserve the original report, including successful copies.
        retried = {item.source for item in retry}
        report = replace(report, copied=report.copied + result.copied,
                         skipped_active=report.skipped_active + result.skipped_active,
                         skipped_present=report.skipped_present + result.skipped_present,
                         skipped_busy=report.skipped_busy + result.skipped_busy,
                         failed=tuple(pair for pair in report.failed if pair[0] not in retried) + result.failed)
    return report


class Migration:
    def __init__(self, app):
        self.app = app
        self.plans = PreviewStore(maxsize=16, ttl=600.0)
        self.task = None
        self.status = None

    async def run(self, expected):
        try:
            current = await asyncio.to_thread(plan_for, str(expected.source_dir), str(expected.destination_dir))
            if current != expected:
                raise ValueError("迁移范围已变化，请重新预览。")
            report = await asyncio.to_thread(copy_sessions, current)
            self.status.update(copied=report.copied, present=report.skipped_present, active=report.skipped_active,
                               busy=report.skipped_busy, failed=failures(report.failed))
            if report.copied and current.destination_dir == self.app.store.sessions_root.resolve():
                await self.app.refresh()
        except asyncio.CancelledError:
            self.status["error"] = "迁移已取消"
            raise
        except Exception as exc:
            self.status["error"] = i18n.translate(safe_err_message(exc))
        finally:
            self.status["running"] = False

    async def command(self, req):
        action = req.get("action", "status")
        if action == "status":
            return {"root": str(self.app.store.sessions_root), "last": self.status}
        if action == "preview":
            plan = await asyncio.to_thread(plan_for, req.get("source"), req.get("destination"))
            key = self.plans.put(uuid4().hex, plan)
            return {"key": key, "source": str(plan.source_dir), "destination": str(plan.destination_dir),
                    "items": [{"name": f.source.name, "present": f.already_present} for f in plan.items],
                    "rejected": failures(plan.rejected)}
        if action != "copy" or req.get("confirm") is not True:
            raise ValueError("请先预览并确认迁移。")
        if self.task and not self.task.done():
            raise ValueError("已有迁移正在进行。")
        key = req.get("key")
        plan = self.plans.pop(key, None)
        if plan is None:
            raise ValueError("迁移预览已过期，请重新预览。")
        self.status = {"key": key, "running": True, "source": str(plan.source_dir),
                       "destination": str(plan.destination_dir), "total": len(plan.items)}
        self.task = asyncio.create_task(self.run(plan))
        return self.status

    async def shutdown(self):
        if self.task and not self.task.done():
            await asyncio.wait({self.task}, timeout=5.0)
            if not self.task.done():
                self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
