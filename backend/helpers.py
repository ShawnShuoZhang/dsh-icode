"""Pure-stdlib shared helpers for the iCode Python backend worker.

Intentionally imports no ``chrys`` modules so ``backend/compat.py`` AST checks
remain untouched and helpers stay usable before iCode runtime bootstrap.
"""
from __future__ import annotations

import dataclasses
import enum
import math
import os
import re
import time
from collections import OrderedDict
from pathlib import Path

_WINDOWS_RESERVED = frozenset(
    {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"}
    | {f"COM{i}" for i in range(1, 10)}
    | {f"LPT{i}" for i in range(1, 10)}
)

_SAFE_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,200}$")
_CREDENTIAL_URI_RE = re.compile(
    r"([a-zA-Z][a-zA-Z0-9+.-]*://)([^/\s@\"']+)(@)",
)
_SECRET_SNIPPET_RE = re.compile(
    r"(?:"
    r"sk-[A-Za-z0-9_-]{12,}"
    r"|gh[pousr]_[A-Za-z0-9_]{20,}"
    r"|github_pat_[A-Za-z0-9_]{20,}"
    r"|AKIA[0-9A-Z]{16}"
    r"|xox[baprs]-[A-Za-z0-9-]{10,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
    r"|Bearer\s+[A-Za-z0-9._~+/=-]{12,}"
    r"|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"
    r")",
)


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


def req_dict(value, message: str = "参数必须是对象") -> dict:
    """Require a dict value."""
    if not isinstance(value, dict):
        raise ValueError(message)
    return value


def req_list(value, message: str = "参数必须是数组") -> list:
    """Require a list value."""
    if not isinstance(value, list):
        raise ValueError(message)
    return value


def validate_session_id(session_id) -> str:
    """Validate a single-segment, path-safe session identifier."""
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
        or session_id.endswith((".", " "))
    ):
        raise ValueError("Invalid sessionId")
    return session_id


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
    if not isinstance(name, str):
        return False
    stem = re.split(r"[.]", name.strip(), maxsplit=1)[0].rstrip(" .").upper()
    return stem in _WINDOWS_RESERVED


def scrub_secret_text(text: str) -> str:
    """Scrub credential URIs, tokens, and private keys from free-form text without leaking KEEP markers."""
    if not isinstance(text, str) or not text:
        return ""
    cleaned = _CREDENTIAL_URI_RE.sub(r"\1[REDACTED]\3", text)
    cleaned = _SECRET_SNIPPET_RE.sub("[REDACTED]", cleaned)
    return cleaned


class PreviewStore:
    """Bounded, TTL-expiring, single-use store for confirmation preview tokens."""

    def __init__(self, maxsize: int = 32, ttl: float = 600.0):
        self.maxsize = max(1, int(maxsize))
        self.ttl = float(ttl)
        self._items: OrderedDict[str, tuple[float, object]] = OrderedDict()

    def _prune(self, now_ts: float | None = None) -> None:
        cutoff = (time.monotonic() if now_ts is None else now_ts) - self.ttl
        expired = [k for k, (ts, _) in self._items.items() if ts < cutoff]
        for k in expired:
            self._items.pop(k, None)
        while len(self._items) > self.maxsize:
            self._items.popitem(last=False)

    def put(self, key: str, value: object) -> str:
        if not isinstance(key, str) or not key:
            raise ValueError("Invalid preview key")
        now_ts = time.monotonic()
        self._items.pop(key, None)
        self._items[key] = (now_ts, value)
        self._prune(now_ts)
        return key

    def pop(self, key: object, default: object = None):
        if not isinstance(key, str) or not key:
            return default
        now_ts = time.monotonic()
        self._prune(now_ts)
        entry = self._items.pop(key, None)
        return default if entry is None else entry[1]

    def get(self, key: object, default: object = None):
        if not isinstance(key, str) or not key:
            return default
        now_ts = time.monotonic()
        self._prune(now_ts)
        entry = self._items.get(key)
        return default if entry is None else entry[1]

    def clear(self) -> None:
        self._items.clear()

    def __len__(self) -> int:
        self._prune()
        return len(self._items)


def utf16_len(text: str) -> int:
    """Return the JS UTF-16 code-unit length of a Python string."""
    return len(text.encode("utf-16-le")) // 2


def to_plain(value, _depth: int = 0):
    """Convert dataclasses/enums/paths into lossless JSON-safe plain Python primitives."""
    if _depth > 8:
        return str(value)
    if isinstance(value, enum.Enum):
        return to_plain(value.value, _depth + 1)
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
