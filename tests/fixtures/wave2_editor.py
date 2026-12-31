"""W2/P1-05 real iCode DraftEditors: idle pause, insert state, capacity parking, composed input."""
import asyncio
from pathlib import Path
import sys
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from draft_keys import DraftEditors


async def main():
    editors = DraftEditors()

    def chat(name):
        return SimpleNamespace(id=name, app=SimpleNamespace(settings=SimpleNamespace(editor_keymap="standard")))

    def stroke(ch):
        return [ch, ch if len(ch) == 1 else None]

    c1 = chat("session-one")
    vim = editors.handle(c1, {"mode": "vim", "text": "abc", "cursor": 0, "anchor": 0})
    assert vim["mode"] == "vim" and vim["state"] == "normal" and vim["cursor"] == 0, vim
    # 1. Pure idle pause >2s must not expire Vim normal state or drop x.
    await asyncio.sleep(2.2)
    removed = editors.handle(c1, {"token": vim["token"], "keys": [stroke("x")]})
    assert removed["mode"] == "vim" and removed["acceptsText"] is False and removed["state"] == "normal", removed
    assert removed.get("text") == "bc", removed

    # 2. Insert-mode pause keeps insert state and appends typed text; :wq is a draft intent, not a model call.
    vim2 = editors.handle(c1, {"mode": "vim", "text": "hello", "cursor": 0, "anchor": 0})
    insert = editors.handle(c1, {"token": vim2["token"], "keys": [stroke("i")]})
    assert insert["acceptsText"] is True and insert["state"] == "insert", insert
    await asyncio.sleep(2.1)
    typed = editors.handle(c1, {"token": vim2["token"], "keys": [["a", "a"], ["b", "b"]]})
    assert typed["acceptsText"] is True and typed["state"] == "insert", typed
    assert typed.get("text") == "abhello", typed
    saved = editors.handle(c1, {"token": vim2["token"], "keys": [stroke("escape"), stroke(":"), stroke("w"), stroke("q"), stroke("enter")]})
    assert saved["intent"] == "accept" and saved["mode"] == "vim", saved
    # Close the two editors used above so this case starts from an empty pool.
    editors.handle(c1, {"token": vim["token"], "close": True})
    editors.handle(c1, {"token": vim2["token"], "close": True})

    # 3. 17 simultaneous editors: the oldest is parked and transparently resumes without disturbing the 17th or another session.
    c2 = chat("session-two")
    tokens = []
    for index in range(17):
        owner = c1 if index % 2 == 0 else c2
        text = ("A" if owner is c1 else "B") + str(index)
        row = editors.handle(owner, {"mode": "vim", "text": text, "cursor": 0, "anchor": 0})
        tokens.append((owner, row["token"], text))
    assert len(editors.buffers) == 16
    assert len(editors.parked) == 1
    old_owner, old_token, old_text = tokens[0]
    resumed = editors.handle(old_owner, {"token": old_token, "keys": [stroke("x")]})
    assert resumed["mode"] == "vim" and resumed["state"] == "normal" and resumed["token"] == old_token, resumed
    assert resumed.get("text") == old_text[1:], (resumed, old_text)
    # Another session's token remains independent.
    other_owner, other_token, other_text = tokens[-1]
    other = editors.handle(other_owner, {"token": other_token, "keys": []})
    assert other["token"] == other_token and other["mode"] == "vim", other
    # Cross-session token use still rejects, and explicit close invalidates both active and parked.
    try:
        editors.handle(c2, {"token": old_token, "keys": []})
    except ValueError as exc:
        assert "过期" in str(exc)
    else:
        raise AssertionError("cross-session editor token must be rejected")
    editors.handle(old_owner, {"token": old_token, "close": True})
    try:
        editors.handle(old_owner, {"token": old_token, "keys": [stroke("x")]})
    except ValueError as exc:
        assert "过期" in str(exc)
    else:
        raise AssertionError("explicitly closed editor must stay closed")

    # 4. Composed emoji / VS16 / ZWJ and IME multi-code-point characters are accepted once as one grapheme stroke.
    emoji = "\u2764\ufe0f"
    family = "\U0001f469\u200d\U0001f469\u200d\U0001f467"
    comp = editors.handle(c1, {"mode": "standard", "text": "", "keys": [[emoji, emoji], [family, family], ["\u4e2d\u6587", "\u4e2d\u6587"]]})
    assert comp["mode"] == "standard" and comp["text"] == emoji + family + "\u4e2d\u6587", comp
    assert editors.buffers and all(len(editors.parked) <= 64 for _ in [0])
    print("wave2 editor idle/parking/unicode checks passed")


asyncio.run(main())
