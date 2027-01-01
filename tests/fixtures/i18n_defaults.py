"""Probe the backend's native-system default without depending on host locale.

Usage:
  python -I -B -X utf8 i18n_defaults.py actual
      Print the locale the real native system resolver returns here.
  python -I -B -X utf8 i18n_defaults.py simulate
      Temporarily replace the native OS locale name with en-US / zh-CN /
      unavailable and assert backend resolution, effective locale and the
      compatibility message all follow the real native branch. No file or
      settings are written.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
import i18n
import compat
import chrys.foundation.i18n.locale as native_locale


def has_cjk(text):
    return any("\u3400" <= ch <= "\u9fff" for ch in text)


def simulate():
    original = native_locale._system_locale_name
    try:
        for system_name, expected in (("en-US", "en"), ("zh-CN", "zh-Hans"), (None, "en")):
            native_locale._system_locale_name = lambda name=system_name: name
            i18n._current.set(None)  # fresh context, as a new worker dispatch
            resolved, source = i18n.set_dispatch_locale(persisted="system")
            assert resolved == expected and source == "ui.locale:system", (system_name, resolved, source)
            assert i18n.current_locale() == expected
            report = compat.report_for(
                "0.43.0", [{"name": "smoke", "ok": True, "expectedVersion": "0.43.0"}], locale=None)
            assert report["messageLocale"] == expected, report
            if expected == "en":
                assert "compatibility checks passed" in report["message"], report["message"]
                assert not has_cjk(report["message"]), report["message"]
            else:
                assert "兼容探测通过" in report["message"], report["message"]
            # Explicit settings remain deterministic regardless of the host OS.
            assert i18n.resolve_locale(persisted="en")[0] == "en"
            assert i18n.resolve_locale(persisted="zh-Hans")[0] == "zh-Hans"
            assert i18n.resolve_locale(persisted="ja")[0] == "en"
    finally:
        native_locale._system_locale_name = original
        i18n._current.set(None)


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "simulate"
    if mode == "actual":
        print(native_locale.normalize_locale("system"))
    else:
        simulate()
        print("native default en/zh simulated checks passed")
