"""Exercise late Windows rename failures without changing iCode itself."""
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from chrys.service.state.session_migration import MigrationItem, MigrationPlan, MigrationReport
from migration import copy_sessions

src, dst = Path("from"), Path("to")
items = tuple(MigrationItem(key, src / key, dst / key, False, False)
              for key in ("ok", "active", "busy", "denied", "again", "now-present"))
invalid = (src / "invalid", "invalid entry")
denied = (src / "denied", "[WinError 5] read access denied")
plan = MigrationPlan(src, dst, items, (invalid,))


def blocked(key, code=5):
    return src / key, f"[WinError {code}] 拒绝访问。: '.partial-{key}-tmp' -> '{key}'"


partial = MigrationReport(("ok",), (), ("active",), ("busy",),
                          (invalid, denied, blocked("again"), blocked("now-present", 32)))
later = MigrationReport(("again",), ("now-present",), (), (), ())
with patch("migration.run_session_migration", side_effect=[partial, later]) as run, patch("migration.sleep"):
    result = copy_sessions(plan)
    assert run.call_args_list[1].args[0] == MigrationPlan(src, dst, items[-2:], ())
    assert result == MigrationReport(("ok", "again"), ("now-present",), ("active",), ("busy",),
                                     (invalid, denied))

stuck = MigrationReport((), (), (), (), (blocked("again"), blocked("now-present", 32)))
with patch("migration.run_session_migration", side_effect=[partial] + [stuck] * 4) as run, patch("migration.sleep"):
    assert copy_sessions(plan) == partial
    assert run.call_count == 5
print("migration checks passed")
