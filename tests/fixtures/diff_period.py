"""Review W1-R-05: /diff period accepts only JSON integers (0/all or valid turn)."""
from pathlib import Path
from types import SimpleNamespace
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
import sessions

assert callable(sessions.as_diff)
data = SimpleNamespace(total_periods=3, per_period_entries={1: [], 2: [], 3: []}, all_entries=[])
sessions.compat.get_helper = lambda key: (lambda *a, **k: data)


def diff(period):
    req = {} if period is ... else {"period": period}
    return sessions.as_diff(object(), "native", Path.cwd(), req)


# Absent/None and real integers keep their existing contract.
assert diff(...)["period"] == 0
assert diff(None)["period"] == 0
for valid in (0, 1, 2, 3):
    result = diff(valid)
    assert result["period"] == valid and result["files"] == [] and result["total"] == 3

# Type errors are explicit (no bool -> int, no float truncation, no string parse).
for invalid in (True, False, 1.5, 2.0, "1.5", "2", "1", "01", [], {}, [1]):
    try:
        diff(invalid)
    except ValueError as exc:
        assert "参数无效" in str(exc) and "整数" in str(exc), (invalid, str(exc))
    else:
        raise AssertionError(f"period {invalid!r} must be rejected")

# Numeric but out-of-range values get the readable range error, never empty success.
for invalid in (-1, -99, 4, 99):
    try:
        diff(invalid)
    except ValueError as exc:
        assert "超出范围" in str(exc) and "0 为全部" in str(exc), (invalid, str(exc))
    else:
        raise AssertionError(f"out-of-range period {invalid!r} must be rejected")
print("diff period strict integer checks passed")
