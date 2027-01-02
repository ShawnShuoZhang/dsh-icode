"""Native iCode TUI theme catalog, palette preview and revision-checked edits."""
from pathlib import Path

from chrys.app.tui.theme import CHRYS_THEME, CHRYS_LEGACY_THEME, CHRYS_ANSI_THEME
from chrys.app.tui.theme_loader import (
    BUILTIN_THEMES, _COLOR_KEYS, _theme_from_data, load_user_themes,
)
from chrys.app.tui.themes.preview import validate_theme, Stylesheet
from chrys.app.tui.themes.store import UserThemeStore, ThemeStoreError, theme_data
from chrys.foundation.config.settings_store import load_settings

BUILTINS = {theme.name: theme for theme in
            [CHRYS_THEME, CHRYS_LEGACY_THEME, CHRYS_ANSI_THEME, *BUILTIN_THEMES.values()]}


def catalog():
    users, warnings = load_user_themes()
    return {"builtin": list(BUILTINS), "user": [t.name for t in users],
            "warnings": [str(w) for w in warnings]}


def palette(theme):
    variables = validate_theme(theme, {}, Stylesheet())
    return {k: variables.get(k) for k in _COLOR_KEYS}


def _command(req, cwd):
    store = UserThemeStore()
    action, name = req.get("action", "list"), req.get("name", "")
    if action == "list":
        return {**catalog(), "folder": str(store.directory)}
    if action not in ("open", "validate", "save", "delete"):
        raise ValueError("未知主题操作。")
    if not isinstance(name, str):
        raise ValueError("未知主题")
    if action == "open":
        builtin = name in BUILTINS
        theme, rev = (BUILTINS[name], None) if builtin else store.load(name)
        return {"builtin": builtin, "name": name, "suggest": store.suggest_name(name),
                "revision": rev.digest if rev else None, "data": theme_data(theme), "palette": palette(theme)}
    rev = None
    if req.get("revision"):
        _, rev = store.load(name)
        if rev.digest != req["revision"]:
            raise ValueError("主题已变化，请重新打开。")
    store.validate_name(name, rev)
    if action != "validate" and req.get("confirm") is not True:
        raise ValueError("请先确认对主题的更改。")
    if action == "delete":
        if not rev:
            raise ValueError("请重新打开要删除的主题。")
        if name in (load_settings(workdir=Path(cwd)).settings.theme, load_settings().settings.theme):
            raise ValueError("请先应用其他 iCode 主题。")
        store.delete(name, rev)
        return {"deleted": name}
    if not isinstance(req.get("data"), dict):
        raise ValueError("请填写主题配置。")
    theme = _theme_from_data(name, req["data"], store.directory / (name+".yaml"))
    result = {"name": name, "palette": palette(theme)}
    if action == "save":
        result["revision"] = store.save(theme, rev).digest
    return result


def command(req, cwd):
    import i18n
    try:
        return _command(req, cwd)
    except ThemeStoreError as exc:
        try:
            text = i18n.native_render(exc.display)
        except Exception:
            text = (
                getattr(getattr(getattr(exc, "display", None), "definition", None), "fallback", None)
                or str(exc)
                or "未知主题"
            )
        raise ValueError(text) from exc
