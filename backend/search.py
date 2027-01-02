"""Bounded DSH search pages. Cold sessions stay cold and never stage media."""
import asyncio
import json
import re
from time import monotonic

from chrys.foundation.models.history_markers import HistoryMarkerKind as Marker
from chrys.service.session.message_metadata import is_compaction_tool_summary
from chrys.service.state.store import normalize_transcript_message

from helpers import req_int, utf16_len
from journal import replay_result, text_of


def live_fields(chat):
    kinds = {"user/message": "prompt", "assistant/message": "response", "tool/result": "tool-result"}
    if chat.active:
        yield "response", text_of(chat.blocks)
    for record in reversed(chat.records):
        event = record["event"]
        kind, data = event["type"], event["data"]
        if kind in kinds:
            yield kinds[kind], text_of(data.get("message", data)["content"])
        elif kind == "tool/call":
            yield "tool-call", data["name"] + " " + data["arguments"]


def stored_fields(rows):
    for row in rows:
        flags = row.get("additional_properties") or {}
        if (Marker.KEY in flags or flags.get(Marker.CONTINUATION_KEY)
                or is_compaction_tool_summary(row)):
            continue
        role, parts = row.get("role"), row.get("contents", [])
        if role in ("user", "assistant"):
            if text := text_of(parts):
                yield ("prompt" if role == "user" else "response"), text
        for part in parts:
            if role == "assistant" and part.get("type") == "function_call":
                args = part.get("arguments", {})
                if not isinstance(args, str):
                    args = json.dumps(args, ensure_ascii=False)
                yield "tool-call", part.get("name", "tool") + " " + args
            elif role == "tool" and part.get("type") == "function_result":
                yield "tool-result", replay_result(part)[0]


def archive_fields(fold):
    if fold.raw_block:
        rows = fold.raw_block.get("messages", [])
        yield from stored_fields(normalize_transcript_message(r) for r in rows if isinstance(r, dict))


def transcript_fields(saved, active):
    if active:
        yield from stored_fields(reversed(saved.messages))
    for fold in reversed(saved.folds):
        yield "response", fold.summary
        yield from archive_fields(fold)


def fold_page(folds, req):
    """Do not materialize every retained message in the browser."""
    if "index" not in req:
        return [{"id": f.context_id, "index": index, "summary": f.summary[:16384],
                 "range": f.block.turn_range if f.block else [], "readable": f.raw_block is not None}
                for index, f in enumerate(folds)]
    index = req["index"]
    if (isinstance(index, bool) or not isinstance(index, int)
            or not 0 <= index < len(folds) or folds[index].context_id != req.get("id")):
        raise ValueError("压缩历史已变化，请重新打开。")
    fold = folds[index]
    offset = max(0, req_int(req.get("offset", 0), "无效的分页偏移。"))
    result, size = [], 0
    for i, (kind, text) in enumerate(archive_fields(fold)):
        if i < offset:
            continue
        if len(result) >= 40 or size >= 160000:
            return {"rows": result, "next": i}
        result.append({"kind": kind, "text": text[:65536], "truncated": len(text) > 65536})
        size += len(text)
    return {"rows": result, "next": None}


def excerpt(pattern, fields):
    for field, text in fields:
        match = pattern.search(text)
        if not match:
            continue
        # DSH counts UTF-16 code units. Python counts Unicode code points.
        start = max(match.start() - 60, 0)
        left = utf16_len(text[start:match.start()])
        end = left + utf16_len(match[0])
        return {"field": field, "snippet": text[start:max(start + 180, match.end())],
                "highlights": [{"start": left, "end": end}]}


async def match_chat(chat, pattern):
    title = excerpt(pattern, [("title", chat.title or "")])
    if title:
        return title
    active = not chat.loaded
    if not active:
        hit = excerpt(pattern, live_fields(chat))
        if hit or not chat.has_folds:
            return hit
    saved = await chat.app.store.load_session_transcript(chat.native_id, include_folds=True)
    if saved is None:
        raise ValueError("无法读取会话")
    return await asyncio.to_thread(excerpt, pattern, transcript_fields(saved, active))


async def search_stream(app, stream_id, req):
    raw_query = req.get("query")
    query = raw_query.strip() if isinstance(raw_query, str) else ""
    if not query or len(query) > 1024 or "\0" in query:
        raise ValueError("请输入 1 至 1024 个字符的搜索词。")
    pattern = re.compile(re.escape(query), re.IGNORECASE)
    raw_seen = req.get("seen", [])
    if not isinstance(raw_seen, list) or not all(isinstance(item, str) for item in raw_seen):
        raise ValueError("无效的已浏览会话列表。")
    seen = set(raw_seen)
    scope = req.get("archived", "exclude")
    limit = 100 if req.get("expanded") else 20
    count = 0
    batch = []
    complete, more = True, False
    last = monotonic()
    for index, chat in enumerate(sorted(app.chats.values(), key=lambda c: -c.updated)):
        if index % 8 == 0:
            await asyncio.sleep(0)
        if stream_id not in app.streams:
            return
        if chat.id in seen or (scope != "include" and (chat.id in app.spaces.archived) != (scope == "only")):
            continue
        try:
            hit = await match_chat(chat, pattern)
        except (ValueError, OSError, TypeError, KeyError):
            complete = False
            continue
        if stream_id not in app.streams:
            return
        if hit and app.chats.get(chat.id) is chat:
            if count == limit:
                more = True
                break
            batch.append({"sessionId": chat.id, "title": chat.title or "", **hit})
            count += 1
        if batch and (count == 1 or len(batch) >= 8 or monotonic() - last > 0.08):
            app.send(kind="data", id=stream_id, value={"type": "matches", "items": batch})
            batch, last = [], monotonic()
    if batch:
        app.send(kind="data", id=stream_id, value={"type": "matches", "items": batch})
    app.send(kind="data", id=stream_id, value={"type": "done", "hasMore": more,
                                             "available": True, "complete": complete})
    app.send(kind="end", id=stream_id)
    app.streams.pop(stream_id, None)
