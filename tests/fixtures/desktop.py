"""No real windows. Invoke native desktop boundaries with disposable session data."""
import asyncio
from pathlib import Path
import sys
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from archive_view import read_archive, PAGE
from handoff import session_action


async def main():
    uid = "icode-test-e787"
    folder = Path.cwd() / "会话 1"
    folder.mkdir()
    store = NS(load_session_meta=AsyncMock(return_value=NS()), session_dir=Mock(return_value=folder),
               sessions_root=folder.parent)
    chat = NS(native_id=uid, app=NS(store=store), host=object(), cwd=str(Path.cwd()), release=AsyncMock())
    request = {"id": uid, "path": "ignored", "cwd": "ignored", "confirm": True}
    with (patch("chrys.app.tui.support.file_manager.can_open_in_file_manager", return_value=True),
          patch("chrys.app.tui.support.file_manager.open_in_file_manager") as reveal,
          patch("chrys.app.tui.terminal.launcher.can_open_new_chrys_window", return_value=True),
          patch("chrys.app.tui.terminal.launcher.launch_new_chrys_window", new_callable=AsyncMock) as launch,
          patch("handoff.occupied", return_value=False)):
        await session_action(chat, "openFolder", request)
        reveal.assert_called_once_with(folder)
        await session_action(chat, "openTerminal", request)
        launch.assert_awaited_once_with(uid, cwd=chat.cwd)
        chat.release.assert_awaited_once()
    if sys.platform == "win32":
        # Exercise the installed iCode argv builder too. Stop at the actual
        # OS calls, keeping all windows closed and test traffic isolated.
        with (patch("chrys.app.tui.support.file_manager.can_open_in_file_manager", return_value=True),
              patch("os.startfile") as reveal,
              patch("chrys.app.tui.terminal.launcher.can_open_new_chrys_window", return_value=True),
              patch("chrys.app.tui.terminal.launcher._is_windows_terminal_session", return_value=False),
              patch("chrys.app.tui.terminal.launcher._spawn_or_raise") as spawn,
              patch("handoff.occupied", return_value=False)):
            await session_action(chat, "openFolder", request)
            reveal.assert_called_once_with(str(folder))
            await session_action(chat, "openTerminal", request)
            spawn.assert_called_once()
            argv = spawn.call_args.args[0]
            assert argv[argv.index("--session")+1] == uid and "ignored" not in argv
            assert spawn.call_args.kwargs["cwd"] == chat.cwd
    archive = folder / "session.json"
    message = '{"x":"' + "x" * (PAGE-7) + "🐾跨页搜索" + "猫"*PAGE + '"}'
    archive.write_text(message, encoding="utf-8")
    read = lambda **kw: read_archive(store, uid, {**request, **kw})
    doc = read()
    assert "".join(read(page=n)["content"] for n in range(doc["pages"])) == message
    hit = read(search="🐾跨页搜索")
    assert hit["mark"] == PAGE-1 and hit["content"].endswith("🐾跨页搜索")
    assert read(search="🐾跨页搜索", after=hit["after"]) == hit
    assert read(search="猫", after=hit["after"])["mark"] == 4
    assert read(search="absent") == {"missing": True}
    for kwargs in ({"id": "other"}, {"confirm": False}, {"page": -1}, {"revision": "stale"}):
        try:
            read(**kwargs)
        except ValueError:
            continue
        raise AssertionError("invalid archive read was allowed")
    print("desktop calls and paged archive checks passed")


asyncio.run(main())
