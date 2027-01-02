"""Backend locale selection and native iCode Localizer adapter.

One request may carry ``locale`` (on the request/args object, either directly or
inside ``{request: ...}``). Otherwise the persisted iCode ``ui.locale`` setting
is used through the safe backend fallback. Unsupported DSH locales map to
English, never Chinese. zh-Hans keeps the original wording.
"""
from __future__ import annotations

from contextvars import ContextVar
from functools import lru_cache

DEFAULT_BACKEND_LOCALE = "zh-Hans"
SUPPORTED_BACKEND_LOCALES = ("en", "zh-Hans")
_current: ContextVar[str | None] = ContextVar("dsh_icode_backend_locale", default=None)


def normalize_locale(value):
    """Map request/persisted locale to the two backend catalogs.

    en/en-* -> en; zh/zh-Hans/zh-CN/zh_* -> zh-Hans; every other non-empty
    locale (ja, es, fr, de, ru, pt, ...) falls back to English.
    """
    if not isinstance(value, str):
        return None
    text = value.strip().lower().replace("_", "-")
    if not text:
        return None
    if text in ("en", "en-us", "en-gb") or text.startswith("en-"):
        return "en"
    if text in ("zh", "zh-hans", "zh-cn", "zh-sg") or text.startswith("zh-"):
        return "zh-Hans"
    if text == "system":
        try:
            from chrys.foundation.i18n.locale import normalize_locale as native_normalize
            resolved = native_normalize("system")
            return "zh-Hans" if str(resolved).lower().startswith("zh") else "en"
        except Exception:
            return DEFAULT_BACKEND_LOCALE
    # DSH supports ja/es/fr/de/ru/pt and plugin-added languages. Without a
    # backend translation those safely fall back to English (never to Chinese).
    return "en"


def explicit_locale(args=None, req=None, top=None):
    for source in (top, req, args, args.get("request") if isinstance(args, dict) else None,
                   args.get("payload") if isinstance(args, dict) else None):
        if isinstance(source, dict):
            value = source.get("locale")
            if isinstance(value, str) and value.strip():
                return value
    return None


def resolve_locale(args=None, req=None, persisted=None, top=None):
    """Resolve one request's backend locale. Returns (locale, source)."""
    raw = explicit_locale(args, req, top)
    if isinstance(raw, str) and raw.strip():
        normalized = normalize_locale(raw)
        if normalized in SUPPORTED_BACKEND_LOCALES:
            return normalized, "request.locale"
        return "en", "request.locale-fallback-en"
    if isinstance(persisted, str) and persisted.strip():
        raw_lower = persisted.strip().lower().replace("_", "-")
        if raw_lower == "system":
            return normalize_locale("system"), "ui.locale:system"
        if raw_lower in ("en", "zh-hans", "zh", "zh-cn", "zh-sg") or raw_lower.startswith(("en-", "zh-")):
            return normalize_locale(raw_lower), "ui.locale"
        return "en", "ui.locale-fallback-en"
    return DEFAULT_BACKEND_LOCALE, "default"


def set_dispatch_locale(args=None, persisted=None, top=None):
    locale, source = resolve_locale(args=args, persisted=persisted, top=top)
    _current.set(locale)
    return locale, source


def ensure_locale(args=None, persisted=None):
    """For direct command calls outside dispatch; explicit request.locale wins."""
    raw = explicit_locale(args)
    if isinstance(raw, str) and raw.strip():
        locale, _ = resolve_locale(args=args, persisted=persisted)
        _current.set(locale)
    elif _current.get() is None:
        locale, _ = resolve_locale(args=args, persisted=persisted)
        _current.set(locale)


def current_locale():
    return _current.get() or DEFAULT_BACKEND_LOCALE


def _requested_locale(locale=None):
    """Raw normalized catalog request: explicit value if truthy, else active."""
    return normalize_locale(locale) if locale else current_locale()


def target_locale(locale=None) -> str:
    """Return the effective en/zh-Hans catalog, falling back to en if unsupported."""
    wanted = _requested_locale(locale)
    return wanted if wanted in SUPPORTED_BACKEND_LOCALES else "en"


@lru_cache(maxsize=4)
def _localizer(locale):
    from chrys.foundation.i18n import Localizer
    localizer = Localizer(locale)
    if localizer.effective_locale not in SUPPORTED_BACKEND_LOCALES:
        localizer.switch_locale("en")
    return localizer


def localizer(locale=None):
    return _localizer(target_locale(locale))


def native_render(reference, locale=None):
    """Render an iCode MessageRef with the current locale's real Localizer."""
    return localizer(locale).render(reference)


# Legacy callers used Localizer("zh-Hans").render directly.
def render(reference, locale=None):
    return native_render(reference, locale)


@lru_cache(maxsize=4)
def _phrases():
    from i18n_catalog import EXACT, PHRASES
    pairs = sorted(PHRASES.items(), key=lambda pair: len(pair[0]), reverse=True)
    return EXACT, tuple(pairs)


def translate(text, locale=None):
    """Translate plugin-owned backend text for the active locale.

    zh-Hans returns the source unchanged. en uses exact catalog entries first,
    then longest-first phrase templates for dynamic interpolated messages.
    Native already-localized strings (including user/model content) are not
    passed through this function.
    """
    if not isinstance(text, str) or not text:
        return text
    if _requested_locale(locale) != "en":
        return text
    exact, pairs = _phrases()
    if text in exact:
        return exact[text]
    result = text
    for zh, en in pairs:
        if zh in result:
            result = result.replace(zh, en)
    return result


def localized_report(report, locale=None):
    """Return a compat report with a message in the active/request locale."""
    if not isinstance(report, dict):
        return report
    wanted = target_locale(locale)
    if report.get("messageLocale") == wanted:
        return report
    try:
        import compat
        return compat.localized_report(report, wanted)
    except Exception:
        copy = dict(report)
        copy["message"] = translate(copy.get("message", ""), wanted)
        copy["messageLocale"] = wanted
        return copy


def locale_info(args=None, persisted=None):
    locale, source = resolve_locale(args=args, persisted=persisted)
    return {"locale": locale, "source": source, "supported": list(SUPPORTED_BACKEND_LOCALES)}
