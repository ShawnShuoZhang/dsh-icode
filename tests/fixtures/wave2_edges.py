"""W2 iCode edges: canonical workspace identity, view.json recovery, UTF-8/media/resource bounds."""
import asyncio
import base64
import ctypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from media import Attachments, safe_leaf
from references import utf8_tail
from resources import private_path, reserved_windows_name
from workspaces import Workspaces, identity, path_row, recent_directories
import workspaces


def make_ws(store_root):
    store = SimpleNamespace(sessions_root=str(store_root / "sessions"))
    return Workspaces(store, {}, lambda *a, **k: None)


async def main():
    root = Path(tempfile.mkdtemp(prefix="dsh-icode-wave2-edges-"))
    try:
        # 1. P2-12 real filesystem identity: target, junction/symlink, 8.3 and
        #    SUBST aliases resolve together; a different target never merges.
        target = root / "target folder"
        other = root / "other target"
        target.mkdir()
        other.mkdir()
        alias = root / "junction-alias"
        if os.name == "nt":
            made = subprocess.run(["cmd", "/c", "mklink", "/J", str(alias), str(target)],
                                  capture_output=True, text=True, encoding="utf-8", errors="replace")
            assert made.returncode == 0, made.stdout + made.stderr
        else:
            os.symlink(target, alias, target_is_directory=True)
        assert identity(target) == identity(alias), (target, alias)
        assert identity(target) != identity(other)
        ws = make_ws(root / "viewtest")
        native_key = "native-workspace-id"
        ws.native = {native_key: SimpleNamespace(id=native_key, primary_cwd=str(target), name="target", roots=[str(target)])}
        ws.entries[native_key] = {**path_row(str(target), "target"), "createdAt": "2027-01-01T00:00:00+00:00"}
        alias_key = ws.add(str(alias))
        assert ws.find(str(alias)) == native_key
        assert ws.find(str(target)) == native_key
        assert ws.find(str(other)) is None
        snapshot = SimpleNamespace(error=None, workspaces=[
            SimpleNamespace(id=native_key, primary_cwd=str(target), name="target", roots=[str(target)])],
            workspace_id_for_session=lambda sid: native_key)
        ws.registry = SimpleNamespace(snapshot=lambda: snapshot)
        await ws.refresh()
        assert native_key in ws.entries and alias_key not in ws.entries, ws.entries
        assert ws.find(str(alias)) == native_key

        if os.name == "nt":
            # 8.3 short path alias (when the filesystem exposes one for temp).
            buf = ctypes.create_unicode_buffer(512)
            length = ctypes.windll.kernel32.GetShortPathNameW(str(target), buf, 512)
            if length and buf.value:
                assert identity(buf.value) == identity(target), (buf.value, target)
            # SUBST drive alias is available on standard Windows without admin.
            used = {p[:1].upper() for p in [os.environ.get("SystemDrive", "C:")]}
            drive = next((f"{letter}:" for letter in "ZYXWVUTSRQPONMLKJIHGF" if not os.path.exists(f"{letter}:\\")), None)
            if drive:
                sub = subprocess.run(["subst", drive, str(target)], capture_output=True, text=True,
                                     encoding="utf-8", errors="replace")
                try:
                    if sub.returncode == 0:
                        assert identity(drive + "\\") == identity(target), drive
                finally:
                    if sub.returncode == 0:
                        subprocess.run(["subst", drive, "/D"], capture_output=True)

        # 2. P2-13 corrupt/truncated/typed view state recovers, backs up bytes and preserves native data.
        store_root = root / "viewstore"
        view_dir = store_root / "dsh-icode"
        view_dir.mkdir(parents=True)
        view_path = view_dir / "view.json"
        native_history = root / "native-history.json"
        native_history.write_text('{"native":"unchanged"}', encoding="utf-8")
        for corrupt in ['{"pinned": [', "not json at all", "[1,2,3]"]:
            view_path.write_text(corrupt, encoding="utf-8")
            recovered = make_ws(store_root)
            assert "无法读取" in recovered.recovery and "已重置" in recovered.recovery and "原生会话历史与配置未改动" in recovered.recovery, recovered.recovery
            backups = list(view_dir.glob("view.json.corrupt-*"))
            assert backups, "corrupt bytes must be backed up"
            assert any(b.read_text(encoding="utf-8") == corrupt for b in backups)
            for b in backups:
                b.unlink()
            assert recovered.pinned == [] and recovered.archived == [] and recovered.aliases == {}
            assert json.loads(view_path.read_text(encoding="utf-8")) == {}
            assert native_history.read_text(encoding="utf-8") == '{"native":"unchanged"}'

        original = '{"pinned":"bad","archived":[1,"keep"],"sessionOrder":{"s":"bad","ok":["a",2,"b"]},"feedback":{"s":{"rating":3}},"confirmedApprovalMode":"auto","legacy":{"kept":true},"aliases":{"native":"icode-1"}}'
        view_path.write_text(original, encoding="utf-8")
        typed = make_ws(store_root)
        assert "invalid state keys" in typed.recovery and "已重置" in typed.recovery, typed.recovery
        backup = next(view_dir.glob("view.json.corrupt-*"))
        assert backup.read_text(encoding="utf-8") == original
        assert typed.pinned == [] and typed.archived == ["keep"]
        assert typed.session_order == {"ok": ["a", "b"]}
        assert typed.feedback == {"s": {"rating": 3}}
        assert typed.state["confirmedApprovalMode"] == "auto"
        assert typed.state["legacy"] == {"kept": True}
        assert typed.aliases == {"native": "icode-1"}
        normalized = json.loads(view_path.read_text(encoding="utf-8"))
        assert normalized["pinned"] == [] and normalized["archived"] == ["keep"] and normalized["confirmedApprovalMode"] == "auto"

        # 2b. Recovery writes are never silently swallowed: transient native
        # OSError retries, persistent owner-only failure falls back to an atomic
        # same-directory replace, and total/backup failure stays visibly NOT reset.
        def recovery_case(name):
            case_root = root / name / "viewstore"
            case_dir = case_root / "dsh-icode"
            case_dir.mkdir(parents=True)
            case_path = case_dir / "view.json"
            corrupt = '{"pinned": ['
            case_path.write_text(corrupt, encoding="utf-8")
            return case_root, case_dir, case_path, corrupt

        # First native attempt fails transiently; the second succeeds, no fallback.
        retry_root, retry_dir, retry_path, retry_corrupt = recovery_case("viewstore-retry")
        retry_calls = []

        def flaky_native(path, payload):
            retry_calls.append(str(path))
            if len(retry_calls) == 1:
                raise PermissionError(5, "simulated transient sharing conflict")
            # Model a successful retry deterministically. Whether the *host's*
            # native owner-only writer accepts this TEMP path is irrelevant to
            # the retry contract (hosted Windows can use an 8.3 short path);
            # persistent native failure + the real atomic fallback is covered
            # separately below.
            Path(path).write_text(payload, encoding="utf-8")

        with patch.object(workspaces, "atomic_write_owner_only_text", side_effect=flaky_native):
            retry_ws = make_ws(retry_root)
        assert len(retry_calls) == 2, retry_calls
        assert "无法读取" in retry_ws.recovery and "已重置" in retry_ws.recovery, retry_ws.recovery
        assert "原生会话历史与配置未改动" in retry_ws.recovery
        assert "原子替换回退" not in retry_ws.recovery, retry_ws.recovery
        assert json.loads(retry_path.read_text(encoding="utf-8")) == {}
        retry_backup = next(retry_dir.glob("view.json.corrupt-*"))
        assert retry_backup.read_text(encoding="utf-8") == retry_corrupt
        assert not (retry_dir / "view.json.lock").exists()

        # Persistent owner-only failure: three bounded native attempts, then the
        # safe same-directory atomic replace fallback genuinely resets disk state.
        fallback_root, fallback_dir, fallback_path, fallback_corrupt = recovery_case("viewstore-fallback")
        fallback_calls = []

        def unavailable_native(path, payload):
            fallback_calls.append(str(path))
            raise OSError(5, "simulated persistent owner-only unavailable")

        with patch.object(workspaces, "atomic_write_owner_only_text", side_effect=unavailable_native):
            fallback_ws = make_ws(fallback_root)
        assert len(fallback_calls) == 3, fallback_calls
        assert "已重置" in fallback_ws.recovery and "原子替换回退" in fallback_ws.recovery, fallback_ws.recovery
        assert "原生会话历史与配置未改动" in fallback_ws.recovery
        assert json.loads(fallback_path.read_text(encoding="utf-8")) == {}
        fallback_backup = next(fallback_dir.glob("view.json.corrupt-*"))
        assert fallback_backup.read_text(encoding="utf-8") == fallback_corrupt
        assert not list(fallback_dir.glob("*fallback.tmp")), list(fallback_dir.iterdir())
        assert not (fallback_dir / "view.json.lock").exists()

        # Both writers fail: original corrupt bytes and backup remain, memory uses
        # safe defaults, and recovery explicitly reports that the disk was NOT reset.
        fail_root, fail_dir, fail_path, fail_corrupt = recovery_case("viewstore-fail")
        with patch.object(workspaces, "atomic_write_owner_only_text",
                          side_effect=OSError(5, "simulated owner-only denied")), \
                patch.object(workspaces, "replace_with_retry",
                             side_effect=OSError(5, "simulated atomic replace denied")):
            failed_ws = make_ws(fail_root)
        assert failed_ws.pinned == [] and failed_ws.archived == [] and failed_ws.aliases == {}
        assert "无法读取" in failed_ws.recovery and "未能重置" in failed_ws.recovery, failed_ws.recovery
        assert "写入重建后的 view.json 失败" in failed_ws.recovery, failed_ws.recovery
        assert "atomic replace denied" in failed_ws.recovery, failed_ws.recovery
        assert "原始损坏证据已备份到" in failed_ws.recovery, failed_ws.recovery
        assert "原生会话历史与配置未改动" in failed_ws.recovery
        assert "已重置" not in failed_ws.recovery, failed_ws.recovery
        assert fail_path.read_text(encoding="utf-8") == fail_corrupt
        fail_backup = next(fail_dir.glob("view.json.corrupt-*"))
        assert fail_backup.read_text(encoding="utf-8") == fail_corrupt
        assert not list(fail_dir.glob("*fallback.tmp")), list(fail_dir.iterdir())
        assert not (fail_dir / "view.json.lock").exists()

        # Backup itself failing must not overwrite the original or claim a reset.
        no_backup_root, no_backup_dir, no_backup_path, no_backup_corrupt = recovery_case("viewstore-no-backup")
        with patch.object(workspaces.shutil, "copyfile", side_effect=OSError(13, "simulated backup denied")):
            no_backup_ws = make_ws(no_backup_root)
        assert no_backup_ws.pinned == [] and no_backup_ws.aliases == {}
        assert "未能重置" in no_backup_ws.recovery and "损坏文件备份失败" in no_backup_ws.recovery, no_backup_ws.recovery
        assert "原文件保持不动" in no_backup_ws.recovery and "原生会话历史与配置未改动" in no_backup_ws.recovery
        assert "已重置" not in no_backup_ws.recovery, no_backup_ws.recovery
        assert no_backup_path.read_text(encoding="utf-8") == no_backup_corrupt
        assert not list(no_backup_dir.glob("view.json.corrupt-*"))
        assert not (no_backup_dir / "view.json.lock").exists()

        if os.name == "nt":
            # Real Windows 8.3 short-path reproduction: raw TEMP can be short on
            # hosted runners. The native helper canonicalizes final handles and
            # rejects a short input path; recovery must still land valid JSON via
            # the atomic replace fallback (not retry forever, not claim false reset).
            short_root, short_dir, short_path, short_corrupt = recovery_case("viewstore-short-path-longname")
            short_buf = ctypes.create_unicode_buffer(1024)
            short_len = ctypes.windll.kernel32.GetShortPathNameW(str(short_root), short_buf, len(short_buf))
            if short_len and short_buf.value and os.path.normcase(short_buf.value) != os.path.normcase(str(short_root)):
                short_alias_root = Path(short_buf.value)
                short_ws = make_ws(short_alias_root)
                assert "已重置" in short_ws.recovery and "原子替换回退" in short_ws.recovery, short_ws.recovery
                assert "原生会话历史与配置未改动" in short_ws.recovery
                assert json.loads(short_path.read_text(encoding="utf-8")) == {}
                short_backup = next(short_dir.glob("view.json.corrupt-*"))
                assert short_backup.read_text(encoding="utf-8") == short_corrupt
                assert not list(short_dir.glob("*fallback.tmp")), list(short_dir.iterdir())
                assert not (short_dir / "view.json.lock").exists()

        # 3. P2-14 valid UTF-8 tails for Chinese and 4-byte/ZWJ emoji never cut a code point.
        samples = ["中文引用" * 37, ("🐾🧩👩‍👩‍👧❤️" * 31), "a中文🐾" * 15]
        for text in samples:
            body = text.encode("utf-8")
            for limit in [1, 2, 3, 4, 5, 7, 11, 64, 4096, 65536]:
                tail = utf8_tail(body, limit)
                encoded = tail.encode("utf-8")
                assert len(encoded) <= limit, (limit, len(encoded))
                assert body.endswith(encoded), (limit, tail)
                assert "\ufffd" not in tail
                tail.encode("utf-8")  # strict round-trip validates complete code points

        # 4. Windows reserved filenames: attachments sanitized; resource APIs reject before writing devices.
        assert safe_leaf("CON.png") == "_CON.png"
        assert safe_leaf("aux.txt") == "_aux.txt"
        assert safe_leaf("COM1.log") == "_COM1.log"
        assert safe_leaf("名称. ") == "名称"
        assert safe_leaf("CONIN$.txt") == "_CONIN$.txt"
        for name in ["CON", "con.md", "aux", "NUL.txt", "COM1", "lpt9", "名称/con/SKILL", "x/PRN"]:
            assert reserved_windows_name(name), name
        for name in ["console", "auxiliary", "com10", "normal-name"]:
            assert not reserved_windows_name(name), name
        fake_chat = SimpleNamespace(cwd=str(root))
        for kind, scope, bad in [("shortcuts", "workdir", "CON"), ("shortcuts", "workdir", "aux.md"),
                                  ("skills", "workdir", "nul"), ("shortcuts", "workdir", "名称. ")]:
            try:
                private_path(fake_chat, kind, scope, bad)
            except ValueError as exc:
                assert str(exc) and ("保留设备名" in str(exc) or "简短" in str(exc)), str(exc)
            else:
                raise AssertionError(f"reserved/invalid resource name accepted: {kind} {bad!r}")

        # 5. P2-19 bounded attachment metadata without losing latest attachment/content.
        uploads = root / "uploads"
        media = Attachments(uploads, "sid-bounded")
        seen_digests = []
        for index in range(520):
            raw = ("file-payload-%04d" % index).encode("utf-8")
            result = media.stage({"data": base64.b64encode(raw).decode(), "name": f"note-{index}.txt"})
            seen_digests.append(hashlib.sha256(raw).hexdigest())
            assert result["receiptId"] in media.staged
        assert len(media.known) <= 512 and len(media.staged) <= 256, (len(media.known), len(media.staged))
        assert seen_digests[-1] in media.known and seen_digests[0] not in media.known
        newest = next(reversed(media.staged))
        assert newest in media.staged

        # 6. P2-15 /man tolerates a future 29th native main command not present
        # in our static BUILTINS/NAMES tables, without KeyError or a 500.
        import commands
        from chrys.app.tui.screens.main.commands import MainSlashCommandRegistry
        original_build = MainSlashCommandRegistry.build
        commands.manuals.cache_clear()
        fake = SimpleNamespace(name="future-29", aliases=["f29"], synopsis="/future29",
                               man_page=(SimpleNamespace(text="Future manual body"),), options_help=())
        with patch.object(MainSlashCommandRegistry, "build", lambda self: [*original_build(self), fake]):
            rows = commands.manuals()
        future_row = next(row for row in rows if row["name"] == "future-29")
        assert future_row["description"] == "iCode 原生命令" and future_row["usage"] == "/future29", future_row
        assert "Future manual body" in future_row["body"], future_row
        commands.manuals.cache_clear()

        # 7. P2-17/IC-EXT-12: offline Mermaid subset renders deterministic text
        # rows without network and rejects empty input readably.
        import support
        flow = support.diagram("flowchart TD\nA[Start] --> B[Finish]")
        assert flow["kind"] and flow["width"] > 0 and flow["height"] > 0, flow
        assert "Start" in flow["rows"] and "Finish" in flow["rows"], flow["rows"]
        seq = support.diagram("sequenceDiagram\nA->>B: hello-offline")
        assert "hello-offline" in seq["rows"], seq
        bad = None
        try:
            bad = support.diagram("flowchart TD\nA --> --> ???")
        except ValueError as exc:
            bad = {"warnings": [str(exc)]}
        assert bad and (bad.get("warnings") or bad.get("rows")), bad
        try:
            support.diagram("   ")
        except ValueError as exc:
            assert "请填写" in str(exc)
        else:
            raise AssertionError("empty Mermaid source must be rejected readably")
        print("wave2 edges identity/view/utf8/reserved/bounds checks passed")
    finally:
        shutil.rmtree(root, ignore_errors=True)


asyncio.run(main())
