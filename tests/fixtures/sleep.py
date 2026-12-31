"""Deliver the first skip before iCode's per-call listener has subscribed."""
import asyncio
from pathlib import Path
import sys
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from activity import Activity
from chrys.foundation.events import types as ev
from chrys.foundation.events.bus import EventBus
from chrys.foundation.models.invocations import InvocationOrigin
from chrys.foundation.tool_kinds import KIND_SLEEP


async def main():
    bus = EventBus()
    chat = Activity()
    chat.id = chat.native_id = "sleep-test"
    chat.host = SimpleNamespace(event_bus=bus)
    chat.log = lambda *args, **kwargs: None
    chat.init_activity()
    chat.timings = {"toolMs": 0}
    await chat.subscribe(chat.host)
    turn = InvocationOrigin("turn", chat.id, "turn-1", None)
    child = InvocationOrigin("sub_agent", chat.id, "child", turn)
    starts = {"main": turn, "child": child}
    for uid, origin in starts.items():
        await bus.publish(ev.InvocationToolCallStart(
            origin=origin, tool_name="sleep", tool_kind=KIND_SLEEP, call_id=uid))

    attempts, finished = [], []

    async def finish(event):
        finished.append(event.call_id)
        await bus.publish(ev.InvocationToolCallResult(
            origin=starts[event.call_id], tool_name="sleep", call_id=event.call_id,
            result="Sleep skipped by user."))

    async def record(event):
        assert event.session_id == chat.native_id
        attempts.append(event.call_id)
        if len(attempts) == 1:
            # The bus takes a snapshot of listeners before delivering the event.
            await bus.subscribe(ev.SleepSkip, finish)

    await bus.subscribe(ev.SleepSkip, record)
    request = {"action": "skipSleep", "id": "child"}
    await chat.control_action(request)
    assert finished == ["child"], (attempts, finished)
    assert attempts == ["child", "child"]
    try:
        await chat.control_action(request)
    except ValueError:
        pass
    else:
        raise AssertionError("an old skip must not be accepted")
    await chat.control_action({**request, "id": "main"})
    assert attempts == ["child", "child", "main"]
    assert finished == ["child", "main"]
    print("sleep checks passed")


if __name__ == "__main__":
    asyncio.run(main())
