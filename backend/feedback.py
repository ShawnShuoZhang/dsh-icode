"""Local-only DSH message ratings for the independent iCode view."""
from uuid import uuid4
from journal import now


def feedback(chat, method, req):
    space = chat.app.spaces
    existing = space.feedback.get(chat.id, {})
    visible = {r["event"]["data"]["message"]["id"] for r in chat.records if r["event"]["type"] == "assistant/message"}
    if method == "list":
        return {"ok": True, "value": {"items": [value for k, value in existing.items() if k in visible]}}
    if method not in ("put", "delete"):
        raise ValueError("未知评价操作")
    key = req["messageId"]
    current = existing.get(key)
    if req.get("ifVersion") != (current or {}).get("version"):
        return {"ok": False, "error": {"code": "version-conflict", "current": current}}
    items = dict(existing)
    if method == "put":
        if key not in visible:
            return {"ok": False, "error": {"code": "target-not-found", "sessionId": chat.id, "messageId": key}}
        if req.get("rating") not in ("positive", "negative"):
            raise ValueError("未知评价")
        stamp = now()
        item = {"messageId": key, "rating": req["rating"], "createdAt": (current or {}).get("createdAt", stamp),
                "updatedAt": stamp, "version": str(uuid4())}
        if "category" in req and req["category"] is not None:
            category = req["category"]
            if not isinstance(category, str) or len(category) > 120:
                raise ValueError("评价分类无效")
            item["category"] = category
        if "note" in req:
            raw_note = req["note"]
            if not isinstance(raw_note, str):
                return {"ok": False, "error": {"code": "note-blank"}}
            note = raw_note.strip()
            if not note:
                return {"ok": False, "error": {"code": "note-blank"}}
            if (size := len(note.encode())) > 65536:
                return {"ok": False, "error": {"code": "note-too-large", "maxBytes": 65536, "actualBytes": size}}
            item["note"] = note
        items[key] = item
        data, answer = {"item": item}, item
    else:
        items.pop(key, None)
        data, answer = {"messageId": key}, {"absent": True}
    space._save_or_rollback(lambda: space.feedback.__setitem__(chat.id, items))
    chat.event("feedback/message-" + method, {"sessionId": chat.id, **data})
    return {"ok": True, "value": answer}
