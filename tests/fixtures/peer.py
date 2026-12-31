"""Hold only a fixture's own native session using iCode's interactive lock API."""
import asyncio
from pathlib import Path
import sys
import tempfile

from chrys.app.tui.session_takeover import TakeoverListener
from chrys.service.state.locks import ActiveSessionGuard
from chrys.service.state.store import JsonFileStateStore


async def main():
    root, sid, mode = sys.argv[1:]
    store = JsonFileStateStore()
    base = Path(root).resolve()
    if not (base.name.startswith("dsh-icode-test-") and base.parent == Path(tempfile.gettempdir()).resolve()
            and Path(store.sessions_root).resolve().is_relative_to(base)):
        raise ValueError("An isolated iCode fixture is required")
    if not await store.load_session_meta(sid):
        raise ValueError("No such test chat")
    guard = ActiveSessionGuard(store)
    listener = TakeoverListener(lambda: guard.takeover_owner, lambda: mode == "idle", guard.release)
    try:
        guard.takeover_port = await listener.start()
        if not guard.ensure(sid):
            raise ValueError("Fixture session already locked")
        print("ready", flush=True)
        await asyncio.to_thread(sys.stdin.readline)
    finally:
        listener.close()
        guard.release()


if __name__ == "__main__":
    asyncio.run(main())
