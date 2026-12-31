"""Read-only regression probe for the hosted-Windows workflow owner root cause.

Called by tests/workflow-owner.test.js with the installed real iCode 0.43.0 Python.
argv: <workflow-file> <workdir> <config-dir> <repo-root>
It first reads a file produced by tests/workflow-owner.py with the unmodified native
owner-verifying opener, then repeats the same read while only the test process's
view of its current TokenUser SID is compared against a foreign built-in identity of the Administrators group (simulating
the elevated hosted token's default file owner, without changing any file ACL).
The real discovery then reports the file as skipped, and backend.flows maps that
skip to a readable diagnostic. No product security check is disabled or modified.
"""
import ctypes
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    workflow_file, workdir, config_dir, repo = sys.argv[1:5]
    path = Path(workflow_file)
    result = {"platform": sys.platform}
    from chrys.foundation.platform import files as native_files
    from chrys.service.workflows.discovery import discover_workflows

    with native_files.secure_open_owner_verified_binary(path) as handle:
        result["acceptedText"] = handle.read().decode("utf-8")
        result["accepted"] = True

    if sys.platform == "win32":
        from ctypes import wintypes

        advapi = ctypes.WinDLL("advapi32", use_last_error=True)
        convert = advapi.ConvertStringSidToSidW
        convert.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(wintypes.LPVOID)]
        convert.restype = wintypes.BOOL
        foreign = wintypes.LPVOID()
        if not convert("S-1-5-32-544", ctypes.byref(foreign)):
            raise ctypes.WinError(ctypes.get_last_error())
        api = native_files._windows_file_api()
        token, buffer, current = native_files._windows_current_user_sid(api)
        original = native_files._windows_current_user_sid

        def foreign_identity(_api):
            return token, buffer, foreign

        try:
            native_files._windows_current_user_sid = foreign_identity
            try:
                with native_files.secure_open_owner_verified_binary(path) as handle:
                    handle.read(1)
                result["mismatchError"] = "unexpectedly accepted"
            except Exception as exc:
                result["mismatchError"] = str(exc)
            discovery = discover_workflows(config_dir=Path(config_dir), workdir=Path(workdir))
            result["mismatchFind"] = discovery.find("flow-demo") is not None
            result["mismatchSkipped"] = [
                SimpleNamespace(path=s.path, reason=s.reason, source_kind=s.source_kind, workflow_id=s.workflow_id).__dict__
                for s in discovery.skipped if s.workflow_id == "flow-demo"
            ]
            result["mismatchBuiltinStillReadable"] = any(s.workflow_id == "demo-workflow" for s in discovery.sources)
            if repo not in sys.path:
                sys.path.insert(0, os.path.join(repo, "backend"))
            previous_cwd = os.getcwd()
            try:
                os.chdir(repo)
                import flows
                class Catalog:
                    def discover(self):
                        return discovery
                try:
                    flows.get_source(Catalog(), {"workflow": "flow-demo"})
                    result["backendError"] = "unexpectedly resolved"
                except ValueError as exc:
                    result["backendError"] = str(exc)
                result["missingGeneric"] = flows.source_unavailable_message(
                    SimpleNamespace(skipped=()), "flow-demo")
            finally:
                os.chdir(previous_cwd)
        finally:
            native_files._windows_current_user_sid = original
            api.kernel32.LocalFree(foreign)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
