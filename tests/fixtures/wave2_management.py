"""W2/P1-09 real management job handles, timeout/cancel process-tree, discoverModels ceiling."""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
import configuration
import management


async def main():
    root = Path(tempfile.mkdtemp(prefix="dsh-icode-wave2-mgmt-"))
    # A stub admin CLI that would write a marker only after sleeping longer than
    # the configured total timeout. Cancellation/timeout must kill it before it writes.
    script_lines = [
        "import json, os, pathlib, sys, time",
        "cfg = json.loads(json.loads(sys.stdin.read())[1][0])",
        "pathlib.Path(cfg['pid']).write_text(str(os.getpid()))",
        "time.sleep(cfg['sleep'])",
        "pathlib.Path(cfg['marker']).write_text('late-write')",
    ]
    real_run_admin = management.RUN_ADMIN
    try:
        # 1. admin total timeout kills the real child and prevents its late write.
        management.RUN_ADMIN = "\n".join(script_lines)
        marker = root / "timeout-marker.txt"
        pidfile = root / "timeout.pid"
        argv_cfg = json.dumps({"pid": str(pidfile), "marker": str(marker), "sleep": 1.5})
        try:
            await management.admin(str(root), "rsi", [argv_cfg], timeout=0.18)
        except ValueError as exc:
            assert "超过" in str(exc) and "终止" in str(exc), str(exc)
        else:
            raise AssertionError("admin total timeout must raise readable ValueError")
        await asyncio.sleep(1.7)
        assert not marker.exists(), "timed-out child must be terminated before any late file write"

        # 2. manage/run foreground potential-long operation returns a job handle
        # before the configured wait, remains pollable, and cancel kills the tree.
        marker2 = root / "cancel-marker.txt"
        pidfile2 = root / "cancel.pid"
        cfg2 = json.dumps({"pid": str(pidfile2), "marker": str(marker2), "sleep": 1.6})
        # rsi eval passes the stub through RUN_ADMIN stdin argv; management.arguments
        # builds ["eval","--json"]; wrap admin to supply our own argv config while
        # still exercising the real subprocess/cancel path.
        real_admin = management.admin

        async def wrapped(cwd, module, argv, timeout=None):
            return await real_admin(cwd, module, [cfg2], timeout=timeout)

        management.admin = wrapped
        management.FOREGROUND_WAIT = 0.08
        chat = SimpleNamespace(id="s1", cwd=str(root), model="ic-test", app=None)
        app = SimpleNamespace(chat=lambda sid: chat)
        mgr = management.Management(app)
        task = await mgr.command("run", {"sessionId": "s1", "area": "rsi", "op": "eval", "confirm": True})
        assert task.get("job") and task.get("background") is True, task
        job = task["job"]
        await asyncio.sleep(0.18)
        assert (await mgr.command("poll", {"sessionId": "s1", "job": job}))["active"] is True
        listed = await mgr.command("jobs", {"sessionId": "s1"})
        assert any(row["id"] == job and row["area"] == "rsi" and row["op"] == "eval" for row in listed), listed
        cancelled = await mgr.command("cancel", {"sessionId": "s1", "job": job})
        assert cancelled.get("cancelled") is True, cancelled
        await asyncio.sleep(1.8)
        assert not marker2.exists(), "cancelled admin job must not write its marker later"
        assert (await mgr.command("jobs", {"sessionId": "s1"}))[0]["active"] is False

        # 3. Quick operations still return synchronous results (no regression for status/list).
        management.RUN_ADMIN = real_run_admin
        status = await real_admin(str(root), "sandbox", ["status", "--json"], timeout=30)
        assert isinstance(status, dict), status

        # 4. discoverModels server-side total timeout is readable and bounded.
        import chrys.service.llm.model_list as model_list
        original_discover = model_list.discover_models

        async def slow_discover(connection):
            await asyncio.sleep(3)

        model_list.discover_models = slow_discover
        os.environ["DSH_ICODE_DISCOVER_TIMEOUT_SECONDS"] = "0.06"
        req = {"confirm": True, "revision": "new", "type": "model",
               "data": {"provider": "openai", "base_url": "http://127.0.0.1:9/v1", "api_key": "fixture"}}
        try:
            await configuration.discover_models(req)
        except ValueError as exc:
            assert "发现模型超过" in str(exc) and "停止等待" in str(exc), str(exc)
        else:
            raise AssertionError("discoverModels must obey total timeout")
        finally:
            model_list.discover_models = original_discover
            os.environ.pop("DSH_ICODE_DISCOVER_TIMEOUT_SECONDS", None)
    finally:
        management.RUN_ADMIN = real_run_admin
        import shutil
        shutil.rmtree(root, ignore_errors=True)
    print("wave2 management long-task/cancel/discover timeout checks passed")


asyncio.run(main())
