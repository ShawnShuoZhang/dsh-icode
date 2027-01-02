"""Pure-stdlib shared helpers for the iCode Python backend worker.

Intentionally imports no ``chrys`` modules so ``backend/compat.py`` AST checks
remain untouched and helpers stay usable before iCode runtime bootstrap.
"""
from __future__ import annotations

import dataclasses
import math
import os
import re
from pathlib import Path
from typing import Any

_WINDOWS_RESERVED = frozenset(
    {"CON", "PRN", "AUX", "NUL"}
    | {f"COM{i}" for i in range(1, 10)}
    | {f"LPT{i}" for i in range(1, 10)}
)
_SAFE_SESSION_ID_RE = re.compile(r"[A-Za-z0-9._-]{1,200}")


def ms_timestamp(dt) -> int:
    """Convert a datetime to integer epoch milliseconds."""
    return int(dt.timestamp() * 1000)


def req_int(value, message: str = "参数必须是整数") -> int:
    """Parse a strict integer (rejecting booleans, floats and non-numeric strings)."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(message)
    return value


def req_str(value, message: str = "参数必须是字符串") -> str:
    """Require a string value."""
    if not isinstance(value, str):
        raise ValueError(message)
    return value


def positive_float_env(name: str, default: float, *, minimum: float = 0.0, maximum: float | None = None) -> float:
    """Read a finite float from the environment, falling back on invalid values."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    if not math.isfinite(value) or value < minimum:
        return default
    if maximum is not None and value > maximum:
        return maximum
    return value


def is_windows_reserved_name(name: str) -> bool:
    """Return True if a filename stem matches a Windows reserved device name."""
    stem = re.split(r"[.]", name.strip(), maxsplit=1)[0].upper()
    return stem in _WINDOWS_RESERVED


def validate_session_id(session_id: Any) -> str:
    """Validate a session ID against traversal, length, character set, and Windows reserved names."""
    if (
        not isinstance(session_id, str)
        or not session_id
        or session_id != session_id.strip()
        or len(session_id) > 200
        or session_id in (".", "..")
        or ".." in session_id
        or "/" in session_id
        or "\\" in session_id
        or "\x00" in session_id
        or not _SAFE_SESSION_ID_RE.fullmatch(session_id)
        or is_windows_reserved_name(session_id)
    ):
        raise ValueError("Invalid sessionId")
    return session_id


def utf16_len(text: str) -> int:
    """Return the JS UTF-16 code-unit length of a Python string."""
    return len(text.encode("utf-16-le")) // 2


def to_plain(value, _depth: int = 0):
    """Convert dataclasses/enums/paths into lossless JSON-safe plain Python primitives."""
    if _depth > 8:
        return str(value)
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, dict):
        return {str(k): to_plain(v, _depth + 1) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [to_plain(v, _depth + 1) for v in value]
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return to_plain(dataclasses.asdict(value), _depth + 1)
    return str(value)


def safe_err_message(exc: BaseException) -> str:
    """Return a non-empty error description so empty exceptions never look like success."""
    text = str(exc).strip()
    return text or type(exc).__name__


async def resolve_chat_or_fallback(app, req):
    """Resolve an optional chat via ``app.resolve_optional_chat`` / ``resolve_chat_or_global``."""
    resolver = getattr(app, "resolve_optional_chat", None) or getattr(app, "resolve_chat_or_global", None)
    if resolver is not None:
        return await resolver(req)
    return app.chat(req["sessionId"])
