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
    "return:filter_and_dedupe_entries",
    "return:hunks_between",
    "return:DiffFileEntry",
):
    assert name in checks and checks[name]["ok"] is True, name
for row in report["checks"]:
    assert row["expectedVersion"] == "0.43.0" and isinstance(row["ok"], bool), row["name"]
# Literal imports + the two migrated import statements cover the baseline 186
# statements / 268 names without dropping any old helper.
literal = [row for row in report["checks"] if row["name"].startswith("import:")]
helpers = [row for row in report["checks"] if row["name"].startswith("helper:")]
assert len(literal) == 264, len(literal)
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
