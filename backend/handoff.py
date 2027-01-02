"""Cooperative, owner-confirmed handoff through the native iCode client."""
import asyncio
from pathlib import Path
from time import monotonic
from uuid import uuid4

from chrys.app.tui.screens.dialogs.session_in_use import lock_available
from chrys.app.tui.session_takeover import query_owner
from chrys.service.state.locks import ActiveSessionGuard
from chrys.service.state.store import session_active_owner_path
from chrys.service.state.takeover import TakeoverOwner


def owner_path(chat):
    path = session_active_owner_path(chat.app.store.sessions_root, chat.native_id)
    return path.parent.resolve() / path.name


def occupied(chat):
    return lock_available(owner_path(chat)) is False


def interactive_owner(chat):
    # iCode alone decides which local interactive client owns this native log.
    # Never accept an address or an owner identifier from the Web transport.
    path = owner_path(chat)
    _, generation = ActiveSessionGuard(chat.app.store).conflict_details(chat.native_id)
    if generation:
        peer = TakeoverOwner.read(path, chat.native_id, generation)
        if peer:
            return (path, generation), peer
    return None, None


_QUERY_OWNER_TIMEOUT = 3.0


async def _query_owner(peer, action):
    try:
        return await asyncio.wait_for(query_owner(peer, action), timeout=_QUERY_OWNER_TIMEOUT)
    except TimeoutError:
        return False


def _is_safe_session_folder(store, folder):
    if not folder or folder.is_symlink() or folder.is_junction() or not folder.is_dir():
        return False
    try:
        root = Path(store.sessions_root).resolve(strict=True)
        resolved = folder.resolve(strict=True)
    except OSError:
        return False
    return resolved != root and resolved.is_relative_to(root)


async def access(chat):
    info = {"id": chat.native_id, "title": chat.title, "cwd": chat.cwd}
    if chat.host or chat.running:
        return {**info, "state": "here"}
    if not chat.native_id:
        return {**info, "state": "draft"}
    if not await asyncio.to_thread(occupied, chat):
        return {**info, "state": "free"}
    identity, peer = await asyncio.to_thread(interactive_owner, chat)
    if not peer or not await _query_owner(peer, "status"):
        return {**info, "state": "busy"}
    offer = getattr(chat, "handoff_offer", None)
    if not offer or offer[0] < monotonic() or offer[1] != identity:
        offer = chat.handoff_offer = (monotonic()+60, identity, uuid4().hex)
    return {**info, "state": "offered", "offer": offer[2]}


async def request_release(chat, req):
    # One click applies to the exact idle instance shown in the dialog.
    # If the peer changed or got busy the user must review the new state.
    offer = getattr(chat, "handoff_offer", None)
    if (req.get("confirm") is not True or chat.host or not offer or not chat.native_id
            or offer[0] < monotonic() or req.get("offer") != offer[2]):
        raise ValueError("交接确认已过期，请刷新后核对。")
    chat.handoff_offer = None
    identity, peer = await asyncio.to_thread(interactive_owner, chat)
    if identity != offer[1] or not peer or not await _query_owner(peer, "status"):
        raise ValueError("另一端已切换或正在工作，请重新检查。")
    if not await _query_owner(peer, "take"):
        raise ValueError("另一端未确认释放会话，请重新检查。")
    # W2/P2-18: allow a slow native peer up to 10s to finish releasing; still
    # bounded and returns a precise refresh message if it remains occupied.
    for _ in range(100):
        await asyncio.sleep(.1)
        if not await asyncio.to_thread(occupied, chat):
            return {"released": True}
    raise ValueError("另一端仍在释放会话，可能稍后完成；请稍后刷新会话状态。")


async def session_action(chat, method, req):
    """Resolve folders and resume arguments solely from the selected iCode session."""
    import re
    from chrys.app.tui.support.file_manager import can_open_in_file_manager, open_in_file_manager
    from chrys.app.tui.terminal.launcher import can_open_new_chrys_window, launch_new_chrys_window
    from chrys.foundation.branding import APP_COMMAND
    from journal import summary_text

    uid = chat.native_id
    meta = await chat.app.store.load_session_meta(uid) if uid else None
    folder = chat.app.store.session_dir(uid) if meta else None
    safe_folder = _is_safe_session_folder(chat.app.store, folder)
    ready = bool(folder and folder.is_dir())
    resumable = bool(meta and re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", uid))
    if method == "identity":
        return {"id": uid, "title": chat.title, "custom": meta.custom_title if meta else chat.custom_title,
                "automatic": (meta.generated_title or summary_text(meta.title)) if meta else "",
                "turns": meta.turn_count if meta else 0, "bytes": meta.size_bytes if meta else 0,
                "path": str(folder) if ready else "", "canOpen": safe_folder and can_open_in_file_manager(),
                "resume": f"{APP_COMMAND} -s {uid}" if resumable else "",
                "terminal": resumable and not chat.running and can_open_new_chrys_window()}
    if not ready or req.get("id") != uid or req.get("confirm") is not True:
        raise ValueError("请重新核对已保存的会话。")
    if method == "openFolder":
        if not safe_folder:
            raise ValueError("无法打开链接到其他位置的会话目录。")
        if not can_open_in_file_manager():
            raise ValueError("当前系统无法打开文件管理器，可复制存档路径。")
        await asyncio.to_thread(open_in_file_manager, folder)
        return {"opened": uid}
    if method != "openTerminal" or not resumable or not can_open_new_chrys_window():
        raise ValueError("当前环境无法打开新终端，可复制恢复命令。")
    cwd_path = Path(chat.cwd) if isinstance(chat.cwd, (str, Path)) and str(chat.cwd) else None
    if cwd_path is None or not cwd_path.is_dir():
        raise ValueError("iCode 工作目录不存在：" + str(chat.cwd or ""))
    if hasattr(chat, "require_releasable"):
        chat.require_releasable()
    if chat.host:
        await chat.release()
    if await asyncio.to_thread(occupied, chat):
        raise ValueError("会话正由另一个客户端使用。")
    await launch_new_chrys_window(uid, cwd=chat.cwd)
    return {"opened": uid}
