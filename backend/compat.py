"""iCode native API compatibility gate.

The plugin deliberately drives iCode's in-process Python API instead of ACP.
Most of that API is internal, so an iCode update can move helpers, change event
constructors or drop exports while the TUI keeps working.  This module makes
that contract explicit:

* a supported-version gate (the verified baseline is iCode 0.43.0);
* a capability probe for every literal ``from chrys...`` import in backend/*.py
  and for helpers that moved in 0.43 (with old-location fallback);
* small construct/signature/return checks for the runtime objects whose shape
  the plugin relies on.

It intentionally imports no ``chrys`` names at module import time: a broken or
future iCode must fail with a readable diagnostic, not take the plugin down.
"""
from __future__ import annotations

import ast
import dataclasses
import importlib
import inspect
from pathlib import Path

EXPECTED_VERSION = "0.43.0"
SUPPORTED_VERSIONS = (EXPECTED_VERSION,)
BASELINE_IMPORT_STATEMENTS = 186
BASELINE_IMPORT_NAMES = 268


class IncompatibleIcode(RuntimeError):
    """The installed iCode does not satisfy the plugin's private API contract."""


def installed_version():
    # Lightweight readback first: importlib.metadata reads the installed
    # distribution version without importing the (possibly drifted/future)
    # native package. Fall back to the package attribute only when metadata is
    # unavailable (e.g. a source checkout without a dist-info directory).
    try:
        from importlib import metadata
        return str(metadata.version("iCode-TUI") or "")
    except Exception:
        pass
    try:
        import chrys
        return str(getattr(chrys, "__version__", "") or "")
    except Exception:
        return ""


def get_helper(key, importer=None):
    """Return a runtime helper from the first importable candidate.

    New locations come first; the pre-0.43 TUI locations stay as a fallback so
    the same code can still serve an older iCode installation if it passes the
    version/capability gate.
    """
    candidates = HELPERS.get(key)
    if not candidates:
        raise IncompatibleIcode(f"未知的 iCode 兼容助手：{key}")
    load = importer or importlib.import_module
    problems = []
    for module, name in candidates:
        try:
            value = getattr(load(module), name)
        except Exception as exc:
            problems.append(f"{module}.{name} ({type(exc).__name__})")
            continue
        if value is not None:
            return value
        problems.append(f"{module}.{name} (None)")
    raise IncompatibleIcode(
        f"当前 iCode 不支持 {key}（需要 {EXPECTED_VERSION}，已查 {', '.join(problems)}）。"
        "请安装受支持版本或更新 dsh-icode。")


# Helpers whose module location changed in iCode 0.43.  Each entry is ordered
# new-first; the old TUI location is kept only as a fallback.
HELPERS = {
    "diff.load_diff_entries_by_period": (
        ("chrys.service.mutations.diff", "load_diff_entries_by_period"),
        ("chrys.app.tui.screens.diff", "load_diff_entries_by_period"),
    ),
    "rollback.entries_for_target": (
        ("chrys.service.mutations.rollback_entries", "_entries_for_target"),
        ("chrys.app.tui.screens.diff.rollback_modal", "_entries_for_target"),
    ),
    "rollback.filter_and_dedupe_entries": (
        ("chrys.service.mutations.diff_entries", "filter_and_dedupe_entries"),
        ("chrys.app.tui.screens.diff", "filter_and_dedupe_entries"),
        ("chrys.app.tui.screens.diff.rollback_modal", "filter_and_dedupe_entries"),
    ),
    "rollback.plan_for_target": (
        ("chrys.service.mutations.rollback_preview", "plan_for_target"),
        ("chrys.app.tui.screens.diff.rollback_modal", "plan_for_target"),
    ),
}

# Signature expectations for callables the plugin invokes positionally/by name.
# Only required parameter names are asserted, so added optional parameters do
# not break compatibility.
SIGNATURES = {
    "diff.load_diff_entries_by_period": ("state_store", "session_id", "cwd"),
    "rollback.entries_for_target": ("tracker", "target_turn", "cwd"),
    "rollback.filter_and_dedupe_entries": ("entries",),
    "rollback.plan_for_target": ("tracker", "target_turn"),
}

# Runtime helpers imported only inside functions, or looked up on event/engine
# objects.  Names are derived from code paths exercised by real sessions.
RUNTIME_EXPORTS = (
    ("chrys.orchestration.session_host", ("ChrysSessionHost", "assemble_agent_engine")),
    ("chrys.app.tui.widgets.chat.replay", ("HistoryReplayPlanner",)),
    ("chrys.app.features.buddy.actions", ("record_turn", "record_pet", "current_buddy")),
    ("chrys.app.features.buddy.pixel_sprites", ("build_pixel_frame",)),
    ("chrys.app.tui.screens.dialogs.approval.bodies.file_edit", ("_plan",)),
    ("chrys.service.tools.builtins.filesystem", ("plan_write_file", "plan_edit_file", "FileToolPreviewError")),
    ("chrys.app.tui.widgets.diff_view.compute", ("hunks_between",)),
    ("chrys.app.tui.widgets.diff_view.quote", ("build_diff_quote", "quote_scope", "DiffRow", "RowKind")),
    ("chrys.app.tui.widgets.diff_view.rows", ("DiffRow", "RowKind")),
    ("chrys.service.mutations.rollback_entries", ("_entries_for_target",)),
    ("chrys.service.mutations.rollback_preview", ("plan_for_target",)),
    ("chrys.service.mutations.diff_entries", ("filter_and_dedupe_entries",)),
    ("chrys.kernel.exceptions", ("ModelVisibleToolError",)),
    ("chrys.service.profiles.models.options", ("effective_chat_options",)),
    ("chrys.service.llm.clients", ("scoped_client",)),
    ("chrys.foundation.util.chrys_headers", ("RequestRole",)),
    ("chrys.service.llm.one_shot", ("cleanup_response_stream",)),
)

# Dataclass fields that the plugin reads or writes.  Checked as a subset: a
# future release may add fields, but removing/renaming these breaks the plugin.
REQUIRED_FIELDS = {
    "SetApprovalMode": ("event_id", "timestamp", "session_id", "mode", "reserve_write", "result"),
    "ApprovalModeUpdated": ("session_id", "mode", "revision", "prejudge_warning"),
    "ApprovalRequest": ("session_id", "request_id", "call_id", "caller_name", "tool_name", "tool_kind",
                        "args", "intent_summary", "user_message", "workspace_cwd", "reuse_offer",
                        "judging", "human_only", "file_referent", "origin"),
    "ApprovalReviewed": ("session_id", "request_id", "approved", "reason", "triggered", "failure_reason"),
    "ApprovalCancelled": ("session_id", "request_id"),
    "ApprovalResponse": ("session_id", "request_id", "approved", "reason", "modified_args",
                         "remember_choice", "outcome"),
    "HookConfirmationRequest": ("session_id", "request_id", "hook_id", "reason", "input_text", "tool_name",
                                "arguments", "hook_source", "caller_name", "changed_arguments", "claim"),
    "HookConfirmationResponse": ("session_id", "request_id", "answer"),
    "QuestionToUser": ("session_id", "request_id", "questions"),
    "AskUserResponse": ("session_id", "request_id", "answers", "cancelled"),
}


def _import_statements():
    """Yield (file, lineno, module, [(name, asname), ...]) for backend imports."""
    here = Path(__file__).resolve().parent
    for path in sorted(here.glob("*.py")):
        if path.name == "compat.py":
            continue
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except (OSError, SyntaxError):
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("chrys"):
                yield path.name, node.lineno, node.module, [(a.name, a.asname) for a in node.names]


def _probe_name(module, name, importer):
    """Resolve one imported name; package submodules are valid attributes."""
    try:
        mod = importer(module)
    except Exception as exc:
        return False, f"{type(exc).__name__}: {str(exc)[:180]}"
    if hasattr(mod, name):
        value = getattr(mod, name)
        return value is not None, "" if value is not None else "attribute exists but is None"
    # ``from package import submodule`` imports package.submodule on demand.
    try:
        importer(f"{module}.{name}")
        return True, ""
    except Exception as exc:
        return False, f"missing attribute and submodule ({type(exc).__name__})"


def probe_literal_imports(importer=None):
    load = importer or importlib.import_module
    checks = []
    for filename, lineno, module, aliases in _import_statements():
        for name, _asname in aliases:
            if name == "*":
                continue
            ok, detail = _probe_name(module, name, load)
            row = {"name": f"import:{module}.{name}", "ok": ok, "expectedVersion": EXPECTED_VERSION,
                   "source": f"{filename}:{lineno}"}
            if not ok:
                row["detail"] = detail
            checks.append(row)
    return checks


def probe_helpers(importer=None):
    load = importer or importlib.import_module
    checks = []
    for key, candidates in HELPERS.items():
        problems = []
        chosen = ""
        for module, name in candidates:
            try:
                value = getattr(load(module), name)
            except Exception as exc:
                problems.append(f"{module}.{name} ({type(exc).__name__})")
                continue
            if value is not None:
                chosen = f"{module}.{name}"
                break
        row = {"name": f"helper:{key}", "ok": bool(chosen), "expectedVersion": EXPECTED_VERSION,
               "detail": chosen or "; ".join(problems)}
        if chosen and key in SIGNATURES:
            try:
                params = inspect.signature(value).parameters
                required = SIGNATURES[key]
                missing = [p for p in required if p not in params]
                if missing:
                    row["ok"] = False
                    row["detail"] = f"signature missing {', '.join(missing)} ({chosen})"
                else:
                    row["detail"] = f"{chosen}({', '.join(params)})"
            except (TypeError, ValueError) as exc:
                row["ok"] = False
                row["detail"] = f"signature unavailable ({type(exc).__name__})"
        checks.append(row)
    return checks


def probe_runtime_exports(importer=None):
    load = importer or importlib.import_module
    checks = []
    for module, names in RUNTIME_EXPORTS:
        try:
            mod = load(module)
            error = ""
        except Exception as exc:
            mod, error = None, f"{type(exc).__name__}: {str(exc)[:160]}"
        for name in names:
            ok = mod is not None and getattr(mod, name, None) is not None
            row = {"name": f"runtime:{module}.{name}", "ok": ok, "expectedVersion": EXPECTED_VERSION}
            if not ok:
                row["detail"] = error or "missing attribute"
            checks.append(row)
    return checks


def _event_types(events=None, importer=None):
    if events is not None:
        return events
    load = importer or importlib.import_module
    return load("chrys.foundation.events.types")


def probe_events(events=None, importer=None):
    """Check constructors/fields for approval, hook and question events."""
    load = importer or importlib.import_module
    try:
        ev = _event_types(events, load)
    except Exception as exc:
        return [{"name": "events:chrys.foundation.events.types", "ok": False,
                 "expectedVersion": EXPECTED_VERSION, "detail": f"{type(exc).__name__}: {str(exc)[:180]}"}]
    checks = []

    def add(name, fn):
        try:
            detail = fn() or ""
            checks.append({"name": name, "ok": True, "expectedVersion": EXPECTED_VERSION, "detail": detail})
        except Exception as exc:
            checks.append({"name": name, "ok": False, "expectedVersion": EXPECTED_VERSION,
                           "detail": f"{type(exc).__name__}: {str(exc)[:200]}"})

    for name, required in REQUIRED_FIELDS.items():
        def check_fields(name=name, required=required):
            cls = getattr(ev, name)
            if not dataclasses.is_dataclass(cls):
                raise TypeError(f"{name} is not a dataclass")
            fields = {f.name for f in dataclasses.fields(cls)}
            missing = [f for f in required if f not in fields]
            if missing:
                raise ValueError("missing fields " + ", ".join(missing))
            return f"{len(fields)} fields"
        add(f"fields:{name}", check_fields)

    def approval_modes():
        policy = load("chrys.service.approval.policy")
        cls = getattr(policy, "ApprovalMode")
        values = [a.value for a in cls]
        missing = [v for v in ("manual", "auto", "bypass") if v not in values]
        if missing:
            raise ValueError("missing modes " + ", ".join(missing))
        return "manual/auto/bypass"
    add("enum:ApprovalMode", approval_modes)

    def construct_approval():
        cls = getattr(ev, "SetApprovalMode")
        parameters = inspect.signature(cls).parameters
        # 0.43 replaced ``persist`` with a ``reserve_write`` callback.  Never
        # pass the old keyword; the plugin only changes this session's mode.
        event = cls(session_id="compat-probe", mode="manual")
        if getattr(event, "mode", None) != "manual":
            raise TypeError("SetApprovalMode did not retain mode")
        if "persist" in parameters:
            cls(session_id="compat-probe", mode="manual", persist=False)
        return "session-only construction"
    add("construct:SetApprovalMode", construct_approval)

    def construct_responses():
        ids = dict(session_id="compat-probe", request_id="compat-request")
        cls = getattr(ev, "ApprovalResponse")
        r1 = cls(**ids, approved=True, reason="", modified_args={"prompt": "x"}, remember_choice="EXACT_TURN")
        r2 = cls(**ids, approved=False, outcome="timeout", reason="expired")
        if not (r1.approved and not r2.approved and r2.outcome == "timeout"):
            raise TypeError("ApprovalResponse did not retain verdict")
        h = getattr(ev, "HookConfirmationResponse")(**ids, answer="approved")
        if h.answer != "approved":
            raise TypeError("HookConfirmationResponse did not retain answer")
        return "approval/hook response construction"
    add("construct:ApprovalResponse", construct_responses)

    def hook_claim():
        cls = getattr(ev, "HookConfirmationRequest")
        if not dataclasses.is_dataclass(cls):
            raise TypeError("HookConfirmationRequest is not a dataclass")
        field = next((f for f in dataclasses.fields(cls) if f.name == "claim"), None)
        if field is None:
            raise ValueError("missing claim field")
        # Hook questions are claimed by the active consumer before display.
        if field.default is dataclasses.MISSING and field.default_factory is dataclasses.MISSING:
            raise TypeError("claim field has no default for constructed hook events")
        return "claim field default"
    add("construct:HookConfirmationRequest.claim", hook_claim)
    return checks


def probe_return_shapes(importer=None):
    """Tiny side-effect-free calls that catch changed return shapes."""
    load = importer or importlib.import_module
    checks = []

    def add(name, fn):
        try:
            detail = fn() or ""
            checks.append({"name": name, "ok": True, "expectedVersion": EXPECTED_VERSION, "detail": detail})
        except Exception as exc:
            checks.append({"name": name, "ok": False, "expectedVersion": EXPECTED_VERSION,
                           "detail": f"{type(exc).__name__}: {str(exc)[:180]}"})

    def filter_empty():
        fn = get_helper("rollback.filter_and_dedupe_entries", load)
        result = fn([])
        if not isinstance(result, list) or result:
            raise TypeError(f"expected empty list, got {type(result).__name__}")
        return "[] -> []"
    add("return:filter_and_dedupe_entries", filter_empty)

    def hunks_empty():
        compute = load("chrys.app.tui.widgets.diff_view.compute")
        result = compute.hunks_between([], [])
        if not isinstance(result, (list, tuple)) or result:
            raise TypeError(f"expected empty hunks, got {type(result).__name__}")
        return "hunks_between([],[]) -> empty"
    add("return:hunks_between", hunks_empty)

    def flat_entries():
        entries = load("chrys.service.mutations.diff_entries").DiffFileEntry
        if not dataclasses.is_dataclass(entries):
            raise TypeError("DiffFileEntry is not a dataclass")
        return "DiffFileEntry dataclass"
    add("return:DiffFileEntry", flat_entries)
    return checks


def _report_message(version, checks, failed, supported, ok, lang):
    if lang == "en":
        if ok:
            return f"iCode {version or 'unknown version'} compatibility checks passed ({len(checks)} checks)"
        if not supported:
            return (f"Current iCode version {version or 'unknown'} is unverified (supported: {', '.join(SUPPORTED_VERSIONS)}); "
                    f"{len(failed)} of {len(checks)} checks failed. The iCode backend is disabled; the original DSH tab remains available. "
                    "Install a supported version or update dsh-icode.")
        names = ", ".join(c["name"] for c in failed[:6])
        more = f" and {len(failed)} failed checks in total" if len(failed) > 6 else ""
        return (f"The private API contract of iCode {version} is not satisfied ({names}{more}). "
                "The iCode backend is disabled and no iCode data was modified; the original DSH tab remains available. "
                "Update dsh-icode or restore a supported version.")
    if ok:
        return f"iCode {version or '未知版本'} 兼容探测通过（{len(checks)} 项）"
    if not supported:
        return (f"当前 iCode 版本 {version or '未知'} 未经验证（受支持版本：{', '.join(SUPPORTED_VERSIONS)}）；"
                f"探测 {len(checks)} 项中 {len(failed)} 项不满足。已停用 iCode 后端，DSH 原标签仍可用；"
                "请安装受支持版本或更新 dsh-icode。")
    names = "、".join(c["name"] for c in failed[:6])
    more = f" 等 {len(failed)} 项" if len(failed) > 6 else ""
    return (f"当前 iCode {version} 的私有 API 契约不满足（{names}{more}）。"
            "已停用 iCode 后端且未修改任何 iCode 数据，DSH 原标签仍可用；请更新 dsh-icode 或恢复受支持版本。")


def report_for(version, checks, locale=None):
    import i18n
    failed = [c for c in checks if not c.get("ok")]
    supported = version in SUPPORTED_VERSIONS
    ok = supported and not failed
    lang = i18n.normalize_locale(locale) if locale else i18n.current_locale()
    if lang not in ("en", "zh-Hans"):
        lang = "en"
    message = _report_message(version, checks, failed, supported, ok, lang)
    return {
        "name": "icode-api",
        "ok": ok,
        "expectedVersion": EXPECTED_VERSION,
        "installedVersion": version or "",
        "supportedVersions": list(SUPPORTED_VERSIONS),
        "supported": supported,
        "message": message,
        "messageLocale": lang,
        "summary": {"total": len(checks), "passed": len(checks) - len(failed), "failed": len(failed)},
        "checks": checks,
    }


def evaluate(version=None, importer=None, events=None):
    """Full capability report for the installed (or injected) iCode."""
    load = importer or importlib.import_module
    version = installed_version() if version is None else version
    checks = [{"name": "version", "ok": version in SUPPORTED_VERSIONS, "expectedVersion": EXPECTED_VERSION,
               "detail": version or "unreadable"}]
    checks.extend(probe_literal_imports(load))
    checks.extend(probe_helpers(load))
    checks.extend(probe_runtime_exports(load))
    checks.extend(probe_events(events if events is not None else None, load))
    checks.extend(probe_return_shapes(load))
    return report_for(version, checks)


def localized_report(report, locale):
    """Rebuild only the display message for a request/worker locale."""
    if not isinstance(report, dict):
        return report
    import i18n
    lang = i18n.normalize_locale(locale)
    if lang not in ("en", "zh-Hans"):
        lang = "en"
    if report.get("messageLocale") == lang:
        return report
    return report_for(report.get("installedVersion") or None, report.get("checks", []), locale=lang)


def require(report):
    if not report.get("ok"):
        raise IncompatibleIcode(report.get("message") or "iCode 私有 API 契约不满足")
    return report


def preflight(version=None, evaluate_supported=True):
    """Fast bootstrap decision before any native runtime/log bootstrap.

    A non-supported version is rejected from metadata readback alone, without
    importing native API modules. Only a version-compatible installation runs
    the full API drift probe; that probe still happens before bootstrap_runtime
    or install_log_handler in backend/main.py so a drifted API writes no data.
    """
    version = installed_version() if version is None else version
    check = [{"name": "version", "ok": version in SUPPORTED_VERSIONS, "expectedVersion": EXPECTED_VERSION,
              "detail": version or "unreadable"}]
    if not check[0]["ok"]:
        return report_for(version, check)
    return evaluate(version) if evaluate_supported else report_for(version, check)
