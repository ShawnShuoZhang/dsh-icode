"""No real drift: exercise the native API contract and simulate failures."""
import dataclasses
import importlib
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
import compat


def message_of(report):
    try:
        compat.require(report)
    except compat.IncompatibleIcode as exc:
        return str(exc)
    raise AssertionError("compat.require accepted a failed report")


real_import = importlib.import_module

# 1. The installed iCode 0.43.0 satisfies every probe, including the moved
#    diff/rollback helpers and the 0.43 SetApprovalMode constructor.
report = compat.evaluate()
assert report["ok"] is True, report["message"]
assert report["installedVersion"] == "0.43.0"
assert report["expectedVersion"] == "0.43.0"
assert report["supportedVersions"] == ["0.43.0"]
assert report["summary"]["failed"] == 0
checks = {row["name"]: row for row in report["checks"]}
assert report["summary"]["passed"] == len(report["checks"]) >= 300
for name in (
    "version",
    "fields:SetApprovalMode",
    "fields:ApprovalRequest",
    "fields:ApprovalReviewed",
    "fields:ApprovalCancelled",
    "fields:ApprovalResponse",
    "fields:HookConfirmationRequest",
    "fields:QuestionToUser",
    "fields:AskUserResponse",
    "enum:ApprovalMode",
    "construct:SetApprovalMode",
    "construct:ApprovalResponse",
    "construct:HookConfirmationRequest.claim",
    "helper:diff.load_diff_entries_by_period",
    "helper:rollback.entries_for_target",
    "helper:rollback.filter_and_dedupe_entries",
    "helper:rollback.plan_for_target",
    "runtime:chrys.app.tui.widgets.diff_view.compute.hunks_between",
    "runtime:chrys.app.tui.widgets.diff_view.quote.build_diff_quote",
    "runtime:chrys.app.tui.widgets.diff_view.quote.quote_scope",
    "runtime:chrys.app.tui.widgets.diff_view.rows.DiffRow",
    "runtime:chrys.app.tui.widgets.diff_view.rows.RowKind",
    "runtime:chrys.kernel.exceptions.ModelVisibleToolError",
    "return:filter_and_dedupe_entries",
    "return:hunks_between",
    "return:DiffFileEntry",
):
    assert name in checks and checks[name]["ok"] is True, name
for row in report["checks"]:
    assert row["expectedVersion"] == "0.43.0" and isinstance(row["ok"], bool), row["name"]
# Literal imports + the two migrated import statements cover the baseline 186
# statements / 268 names without dropping any old helper (+2 added for
# FunctionInvocationContext & tool_result_metadata in backend/tools_bridge.py).
literal = [row for row in report["checks"] if row["name"].startswith("import:")]
helpers = [row for row in report["checks"] if row["name"].startswith("helper:")]
assert len(literal) == 265, len(literal)
assert len(helpers) == 4, len(helpers)
assert compat.BASELINE_IMPORT_STATEMENTS == 186 and compat.BASELINE_IMPORT_NAMES == 268
# No legacy import statement for the moved helpers remains as a literal.
assert "import:chrys.app.tui.screens.diff.load_diff_entries_by_period" not in checks
assert "import:chrys.app.tui.screens.diff.rollback_modal._entries_for_target" not in checks

# 2. Unsupported older/future versions are gated before any operation.
for version in ("0.42.0", "0.44.0", "unknown"):
    future = compat.report_for(version, report["checks"])
    assert future["ok"] is False and future["supported"] is False
    text = message_of(future)
    assert version in text and "0.43.0" in text and "DSH 原标签仍可用" in text

# 3. A missing helper module or attribute fails closed with a readable report.
def missing_module(name):
    if name == "chrys.service.mutations.diff":
        raise ModuleNotFoundError("No module named 'chrys.service.mutations.diff'")
    return real_import(name)

helper_rows = compat.probe_helpers(missing_module)
failed = [row["name"] for row in helper_rows if not row["ok"]]
assert "helper:diff.load_diff_entries_by_period" in failed, failed
missing_report = compat.report_for("0.43.0", helper_rows)
assert missing_report["ok"] is False
assert "helper:diff.load_diff_entries_by_period" in message_of(missing_report)

real_kernel = real_import("chrys.kernel")
class PartialModule:
    def __getattr__(self, name):
        if name == "FunctionTool":
            raise AttributeError("FunctionTool removed")
        return getattr(real_kernel, name)

def missing_attribute(name):
    if name == "chrys.kernel":
        return PartialModule()
    if name == "chrys.kernel.FunctionTool":
        raise ModuleNotFoundError("No module named 'chrys.kernel.FunctionTool'")
    return real_import(name)

import_rows = compat.probe_literal_imports(missing_attribute)
failed = [row["name"] for row in import_rows if not row["ok"]]
assert failed == ["import:chrys.kernel.FunctionTool"], failed[:5]
attr_report = compat.report_for("0.43.0", import_rows)
assert attr_report["ok"] is False
assert "import:chrys.kernel.FunctionTool" in message_of(attr_report)

# 4. A changed constructor signature fails closed with a readable report.
real_events = real_import("chrys.foundation.events.types")
class ChangedSetApprovalMode:
    def __init__(self, *args, **kwargs):
        raise TypeError("unexpected keyword arguments for SetApprovalMode")

class ChangedEvents:
    def __getattr__(self, name):
        if name == "SetApprovalMode":
            return ChangedSetApprovalMode
        return getattr(real_events, name)

event_rows = compat.probe_events(ChangedEvents())
failed = [row["name"] for row in event_rows if not row["ok"]]
assert "construct:SetApprovalMode" in failed and "fields:SetApprovalMode" in failed, failed
signature_report = compat.report_for("0.43.0", event_rows)
assert signature_report["ok"] is False
assert "construct:SetApprovalMode" in message_of(signature_report)

# 5. A helper returning a different shape is detected without side effects.
real_entries = real_import("chrys.service.mutations.diff_entries")
@dataclasses.dataclass
class UnexpectedResult:
    changed: bool = True

class ChangedEntries:
    DiffFileEntry = real_entries.DiffFileEntry
    @staticmethod
    def filter_and_dedupe_entries(entries):
        return UnexpectedResult()

def changed_return(name):
    if name == "chrys.service.mutations.diff_entries":
        return ChangedEntries()
    return real_import(name)

shape_rows = compat.probe_return_shapes(changed_return)
failed = [row["name"] for row in shape_rows if not row["ok"]]
assert failed == ["return:filter_and_dedupe_entries"], failed
shape_report = compat.report_for("0.43.0", shape_rows)
assert shape_report["ok"] is False
assert "return:filter_and_dedupe_entries" in message_of(shape_report)

# 6. The real report looks the same to backend/info consumers.
assert report["summary"]["total"] == len(report["checks"])
assert all({"name", "ok", "expectedVersion"} <= set(row) for row in report["checks"])
print("compat checks passed: 0.43.0 green, unsupported/missing/attribute/signature/return-shape drift closed")


# 7. Process-level bootstrap preflight: reject before native bootstrap/log
#    handlers, with zero writes to isolated iCode data dirs and readable refusals.
import hashlib
import json
import os
import subprocess
import tempfile

repo_root = Path(__file__).resolve().parents[2]
backend_main = repo_root / "backend" / "main.py"


def tree_snapshot(root: Path):
    rows = {}
    for path in sorted(root.rglob("*")):
        if path.is_file():
            rel = path.relative_to(root).as_posix()
            data = path.read_bytes()
            rows[rel] = (len(data), hashlib.sha256(data).hexdigest())
    return rows


def run_preflight_child(extra_path: str | None, mode: str, fixture_root: Path):
    env = dict(os.environ)
    env["COMPAT_BOOTSTRAP_MODE"] = mode
    env["DSH_ICODE_DEBUG"] = "0"
    if extra_path:
        env["PYTHONPATH"] = extra_path
    else:
        env.pop("PYTHONPATH", None)
    calls = "\n".join([
        json.dumps({"kind": "call", "method": "backend/info", "args": {}, "id": "qa-info"}),
        json.dumps({"kind": "call", "method": "session/prompt", "args": {}, "id": "qa-prompt"}),
    ]) + "\n"
    before = tree_snapshot(fixture_root)
    proc = subprocess.run(
        [sys.executable, "-B", "-u", "-X", "utf8", str(backend_main)],
        input=calls, capture_output=True, text=True, encoding="utf-8", errors="replace",
        cwd=fixture_root, env=env, timeout=40,
    )
    after = tree_snapshot(fixture_root)
    return proc, before, after


fixture_root = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory(dir=str(fixture_root), prefix="compat-bootstrap-") as temp:
    temp_path = Path(temp)

    # 7a. Future distribution version: importlib.metadata readback rejects it
    # before native package/service imports, bootstrap_runtime or log handler.
    future_path = temp_path / "future"
    dist = future_path / "iCode_TUI-0.44.0.dist-info"
    dist.mkdir(parents=True)
    (dist / "METADATA").write_text("Metadata-Version: 2.1\nName: iCode-TUI\nVersion: 0.44.0\n", encoding="utf-8")
    proc, before, after = run_preflight_child(str(future_path), "normal", temp_path)
    assert proc.returncode == 0, proc.stderr[:500]
    assert before == after, f"future version wrote native data: {sorted(set(after) - set(before))} / changed {[k for k in before if after.get(k) != before[k]]}"
    replies = [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]
    assert [row["kind"] for row in replies] == ["reply", "reply"], replies
    info, prompt = replies
    assert info["id"] == "qa-info" and prompt["id"] == "qa-prompt"
    gate = info["result"]["compatibility"]
    assert gate["ok"] is False and gate["installedVersion"] == "0.44.0", gate
    assert gate["summary"] == {"total": 1, "passed": 0, "failed": 1}
    assert "0.44.0" in gate["message"] and "未经验证" in gate["message"]
    assert "受支持版本" in gate["message"] and "已停用 iCode 后端" in gate["message"]
    assert prompt["error"] == gate["message"], prompt
    assert "Traceback" not in proc.stderr, proc.stderr[:500]
    assert not any(name.startswith("data") or "log" in name.lower() for name in set(after) - set(before))
    print("bootstrap future-version preflight readable refusal + zero writes OK")

    # 7b. 0.43.0 version but private API attribute drift: full evaluate must run
    # before bootstrap/log; still zero fixture writes and readable API refusal.
    drift_path = temp_path / "drift"
    drift_path.mkdir()
    (drift_path / "sitecustomize.py").write_text(
        "import importlib, os\n"
        "if os.environ.get('COMPAT_BOOTSTRAP_MODE') == 'api-drift':\n"
        "    _real = importlib.import_module\n"
        "    class _Missing:\n"
        "        def __init__(self, module): self._module = module\n"
        "        def __getattr__(self, name): raise AttributeError(name)\n"
        "    def _drift(name, *args, **kwargs):\n"
        "        module = _real(name, *args, **kwargs)\n"
        "        if name == 'chrys.foundation.config.settings_store':\n"
        "            return _Missing(module)\n"
        "        return module\n"
        "    importlib.import_module = _drift\n", encoding="utf-8")
    proc, before, after = run_preflight_child(str(drift_path), "api-drift", temp_path)
    assert proc.returncode == 0, proc.stderr[:500]
    assert before == after, f"API drift wrote native data: {sorted(set(after) - set(before))} / changed {[k for k in before if after.get(k) != before[k]]}"
    replies = [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]
    assert [row["kind"] for row in replies] == ["reply", "reply"], replies
    info, prompt = replies
    gate = info["result"]["compatibility"]
    assert gate["ok"] is False and gate["installedVersion"] == "0.43.0", gate["message"]
    assert "私有 API 契约不满足" in gate["message"], gate["message"]
    assert "chrys.foundation.config.settings_store.load_settings" in gate["message"], gate["message"]
    assert prompt["error"] == gate["message"], prompt
    assert "Traceback" not in proc.stderr, proc.stderr[:500]
    failed_checks = [row["name"] for row in gate["checks"] if not row["ok"]]
    assert failed_checks and all(name.startswith('import:chrys.foundation.config.settings_store.') for name in failed_checks), failed_checks
    print("bootstrap 0.43 API-drift preflight readable refusal + zero writes OK")

    # 7c. Real 0.43.0 process still starts normally after preflight and reports green.
    real_env = dict(os.environ)
    real_env.pop("PYTHONPATH", None)
    real_env.pop("COMPAT_BOOTSTRAP_MODE", None)
    valid_input = json.dumps({"kind": "call", "method": "backend/info", "args": {}, "id": "qa-valid"}) + "\n"
    real_proc = subprocess.run(
        [sys.executable, "-B", "-u", "-X", "utf8", str(backend_main)],
        input=valid_input, capture_output=True, text=True, encoding="utf-8", errors="replace",
        cwd=fixture_root, env=real_env, timeout=60,
    )
    assert real_proc.returncode == 0, real_proc.stderr[:1000]
    real_replies = [json.loads(line) for line in real_proc.stdout.splitlines() if line.strip()]
    assert len(real_replies) == 1 and real_replies[0]["kind"] == "reply", real_replies
    real_gate = real_replies[0]["result"]["compatibility"]
    assert real_gate["ok"] is True and real_gate["installedVersion"] == "0.43.0", real_gate["message"]
    assert real_gate["summary"]["failed"] == 0 and real_gate["summary"]["passed"] >= 300
    print("bootstrap real 0.43 process preflight green and still starts OK")
print("compat bootstrap preflight checks passed: future version/API drift zero writes + readable refusal")
