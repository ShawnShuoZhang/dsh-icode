"""Local-only iCode helpers shared by the session and the Web view."""
import base64
from functools import lru_cache
import io
import logging
import re

from chrys.app.tui.support.prompt_history import (
    PromptHistoryWriter, load_history, prompt_history_enabled,
)
from chrys.app.tui.util.git_branch import read_git_branch_snapshot
from chrys.foundation.config.settings_store import load_settings
from configuration import SECRET_TEXT
from helpers import req_int, scrub_secret_text
import i18n

MAX_MERMAID_CHARS = 256 * 1024
_LOG_LEVELS = {
    "warning": logging.WARNING,
    "error": logging.ERROR,
    "info": logging.INFO,
    "debug": logging.DEBUG,
}
_SENSITIVE_LOG_RE = re.compile(
    r"authorization|cookie|http_headers|\b(?:request|response) (?:body|options)\b|api[_-]?key|"
    r"""['"](?:messages|instructions|prompt|headers|input|credentials|env|result)['"]\s*[:=]|"""
    r"[?&]\w+=|(?:https?://[^/ ]*@)|\benviron(?:ment)?\s*[:=]|"
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----",
    re.I,
)


def task_text(req):
    """Read the bytes explicitly selected for a draft. Never open a client-supplied path."""
    from chrys.foundation.text.encoding import EncodingDetector

    data = req.get("data")
    limit = 1024 * 1024
    if not isinstance(data, str) or len(data) > 4 * ((limit + 2) // 3):
        raise ValueError("请选择不超过 1 MiB 的任务文本。")
    raw = base64.b64decode(data, validate=True)
    if len(raw) > limit:
        raise ValueError("任务文件超过 1 MiB。")
    detected = EncodingDetector().detect_stream(io.BytesIO(raw))
    if detected.is_binary or not detected.encoding:
        raise ValueError("请选择文本文件，文档或图片请使用附件发送。")
    try:
        text = raw.decode(detected.encoding)
    except UnicodeError as exc:
        raise ValueError("无法完整读取任务文件，请先另存为 UTF-8。") from exc
    if not text.strip() or "\0" in text:
        raise ValueError("请提供包含任务内容的文本文件。")
    return {"text": text, "encoding": detected.encoding}


@lru_cache(maxsize=4)
def _guide_library_cached(locale):
    from chrys.app.tui.screens.guides.index import load_guide_index, default_topic_id, iter_leaf_topics
    from chrys.app.tui.screens.guides.reader import read_topic_markdown, extract_h1
    from chrys.foundation.documentation import resolve_docs_root
    root = resolve_docs_root()
    if not root:
        raise ValueError(i18n.translate("当前 iCode 安装包没有附带帮助文档。"))
    index = load_guide_index(root)
    locales = tuple(index.locales or ())
    if not locales:
        raise ValueError(i18n.translate("当前 iCode 安装包没有附带帮助文档。"))
    lang = locale if locale in locales else ("en" if "en" in locales else locales[0])
    items = []
    for section, topic in iter_leaf_topics(index.topics):
        content = read_topic_markdown(root, index, topic, lang) or ""
        title = (topic.labels or {}).get(lang) or extract_h1(content) or topic.id or topic.path
        items.append({"id": topic.id or topic.path, "title": title, "group": section,
                      "body": content, "path": topic.path})
    return {"locales": list(locales), "locale": lang, "default": default_topic_id(index), "items": items}


def guide_library(locale):
    cached = _guide_library_cached(locale)
    return {
        **cached,
        "locales": list(cached["locales"]),
        "items": [dict(item) for item in cached["items"]],
    }


guide_library.cache_clear = _guide_library_cached.cache_clear
guide_library.cache_info = _guide_library_cached.cache_info


def guide(req):
    raw = req.get("locale") if isinstance(req.get("locale"), str) else None
    locale = i18n.target_locale(raw)
    library = guide_library(locale)
    if uid := req.get("id"):
        for topic in library["items"]:
            if topic["id"] == uid:
                return topic
        raise ValueError(i18n.translate("帮助主题不存在。"))
    raw_query = req.get("query")
    query = raw_query.strip().casefold() if isinstance(raw_query, str) else ""
    items = [{k: v for k, v in topic.items() if k != "body"} for topic in library["items"]
             if not query or query in topic["title"].casefold() or query in topic["body"].casefold()]
    return {**library, "items": items}


def branch(cwd):
    snapshot = read_git_branch_snapshot(cwd)
    return {"branch": snapshot.branch, "root": str(snapshot.repo_root) if snapshot.repo_root else ""}


def mermaid_sources(chat):
    from journal import text_of
    items, size, turn = [], 0, chat.turn
    # Look at public text blocks only. An outer Markdown example containing
    # a nested Mermaid fence isn't itself a diagram.
    for record in reversed(chat.records):
        event = record["event"]
        if event["type"] == "turn/start":
            turn = max(0, turn-1)
        if event["type"] not in ("user/message", "assistant/message"):
            continue
        data = event["data"]
        message = data.get("message", data)
        text = text_of(message["content"])
        if "mermaid" not in text.casefold():
            continue
        fence = None
        for line in text.splitlines():
            if fence is None:
                if match := re.match(r"^ {0,3}([`]{3,}|~{3,})\s*([^\s]*)", line):
                    fence = match[1]
                    lines = [] if match[2].casefold() == "mermaid" else None
            elif re.match(rf"^ {{0,3}}{re.escape(fence[0])}{{{len(fence)},}}\s*$", line):
                if lines:
                    source = "\n".join(lines)
                    size += len(source)
                    if len(items) >= 60 or size > 1_000_000:
                        return items
                    items.append({"turn": turn, "role": message["role"], "source": source})
                fence = None
            elif lines is not None:
                lines.append(line)
    return items


def diagram(source):
    if not isinstance(source, str) or not source.strip():
        raise ValueError(i18n.translate("请填写 Mermaid 源码。"))
    if len(source) > MAX_MERMAID_CHARS:
        raise ValueError(i18n.translate("Mermaid 源码超过大小上限。"))
    from chrys.app.tui.widgets.markdown.diagram import compile_mermaid
    from chrys.app.tui.widgets.markdown.diagram.diagnostics import render_diagnostic
    compiled = compile_mermaid(source)
    return {"kind": compiled.kind.value, "width": compiled.width, "height": compiled.height,
            "rows": "\n".join(compiled.rows),
            "warnings": [render_diagnostic(item) for item in compiled.diagnostics]}


def history(req):
    raw_query = req.get("query")
    query = raw_query.strip().casefold() if isinstance(raw_query, str) else ""
    raw_offset = req.get("offset")
    offset = 0 if raw_offset is None else max(req_int(raw_offset, "无效的分页偏移。"), 0)
    enabled = prompt_history_enabled() and load_settings().settings.prompt_history_enabled
    recent = list(dict.fromkeys(reversed(load_history()))) if enabled else []
    found = [text for text in recent if query in text.casefold()]
    page = []
    size = 0
    for text in found[offset:offset+80]:
        # Return only a bounded slice in each response.
        if size >= 250_000:
            break
        size += len(text)
        page.append(text[:250_000])
    return {"enabled": enabled, "items": page, "count": len(found), "next": offset+len(page)}


def _sanitize_log_line(key, line):
    text = line if isinstance(line, str) else str(line)
    # Provider keys, raw wire traffic and environment dumps do not
    # belong in browser diagnostics. Suppress whole matching records.
    if SECRET_TEXT.search(text) or _SENSITIVE_LOG_RE.search(text):
        stamp_match = re.match(r"^(\d{4}-\d{2}-\d{2}[T ][0-9:.,+-]+Z?\s+)", text)
        prefix = stamp_match.group(1) if stamp_match else ""
        return (prefix + key + " · " + i18n.translate("已隐藏可能含私密字段的日志"))[:2500]
    return scrub_secret_text(text)[:2500]


def logs(req):
    from chrys.app.tui.screens.logs.screen import install_log_handler
    handler = install_log_handler()
    modules = handler.modules_with_logs()
    raw_module = req.get("module")
    selected = raw_module if isinstance(raw_module, str) else ""
    raw_level = req.get("level")
    level = _LOG_LEVELS.get(raw_level, logging.INFO) if isinstance(raw_level, str) else logging.INFO
    raw_cursor = req.get("cursor")
    cursor_in = raw_cursor if isinstance(raw_cursor, dict) else {}
    rows, cursor = [], {}
    for key in modules:
        if selected and selected != key:
            continue
        raw_since = cursor_in.get(key)
        since = raw_since if isinstance(raw_since, int) and not isinstance(raw_since, bool) and raw_since >= 0 else 0
        lines, cursor[key] = handler.snapshot(key, since_total=since, min_level=level, limit=350)
        for line in lines:
            rows.append(_sanitize_log_line(key, line))
    return {"modules": modules, "cursor": cursor, "lines": sorted(rows)[-450:]}
