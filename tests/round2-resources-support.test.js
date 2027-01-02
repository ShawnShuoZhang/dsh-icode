import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND = join(ROOT, 'backend')
const PYTHON = process.platform === 'win32' ? 'python' : 'python3'

function runPython(code) {
  const prologue = [
    'import sys, types',
    `sys.path.insert(0, ${JSON.stringify(BACKEND)})`,
    'def _stub_module(name, **attrs):',
    '    parts = name.split(".")',
    '    for i in range(1, len(parts) + 1):',
    '        mod_name = ".".join(parts[:i])',
    '        if mod_name not in sys.modules:',
    '            m = types.ModuleType(mod_name)',
    '            if i < len(parts):',
    '                m.__path__ = []',
    '            sys.modules[mod_name] = m',
    '            if i > 1:',
    '                setattr(sys.modules[".".join(parts[:i - 1])], parts[i - 1], m)',
    '    mod = sys.modules[name]',
    '    for k, v in attrs.items():',
    '        setattr(mod, k, v)',
    '    return mod',
  ].join('\n') + '\n'
  const out = execFileSync(PYTHON, ['-I', '-B', '-X', 'utf8', '-c', prologue + code], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  })
  return JSON.parse(out.trim())
}

test('resources.py: private_path, case-insensitive JSON hooks, UTF-8 errors, KEEP scrubbing, skill dir cleanup, and offloaded listing', () => {
  const res = runPython(`
import asyncio, json, os, shutil, tempfile, threading
from pathlib import Path
from types import SimpleNamespace

tmp = Path(tempfile.mkdtemp(prefix="r2-res-"))
try:
    cfg = tmp / "cfg"
    cwd = tmp / "work"
    cfg.mkdir()
    cwd.mkdir()

    load_threads = []
    def fake_load_settings(workdir=None):
        load_threads.append(threading.current_thread().ident)
        return SimpleNamespace(settings=SimpleNamespace(workdir_skills_enabled=True, workdir_hooks_enabled=True))

    hook_candidates_override = []
    parse_hooks_err = [None]
    written_files = []

    def fake_atomic_write(path, data):
        written_files.append((str(path), data))
        Path(path).write_text(data, encoding="utf-8")

    _stub_module("chrys.foundation.config.settings_store", load_settings=fake_load_settings)
    _stub_module("chrys.foundation.platform", get_platform=lambda: SimpleNamespace(config_dir=cfg))
    _stub_module("chrys.foundation.platform.files", atomic_write_owner_only_text=fake_atomic_write)
    _stub_module("chrys.foundation.text.yaml_io", dump_yaml=lambda d: "yaml:" + json.dumps(d))
    _stub_module("chrys.service.hooks.events", HookEvent=[])
    _stub_module(
        "chrys.service.hooks.loader",
        hooks_file_candidates=lambda root: list(hook_candidates_override),
        parse_hooks_dict=lambda d: (_ for _ in ()).throw(parse_hooks_err[0]) if parse_hooks_err[0] else d,
        parse_hooks_text=lambda txt, p: json.loads(txt) if txt.strip() else {"version": 1, "hooks": []},
        read_hooks_text=lambda p: Path(p).read_text(encoding="utf-8"),
        workdir_hooks_dir=lambda c: c / ".agents" / "hooks",
    )
    _stub_module("chrys.service.hooks.validation", check_default_sources=lambda *a, **k: SimpleNamespace(files=[], diagnostics=[]))
    _stub_module(
        "chrys.service.prompt_shortcuts.loader",
        MAX_COMMAND_FILE_BYTES=65536,
        command_name_from_path=lambda p: p[:-3] if p.endswith(".md") else None,
        global_shortcuts_dir=lambda c: c / "commands",
        workdir_shortcuts_dir=lambda c: c / ".agents" / "commands",
    )
    _stub_module("chrys.service.skills.adapter", _collect_skill_paths=lambda *a, **k: [])
    _stub_module(
        "chrys.service.skills.loader",
        discover_file_skills=lambda *a, **k: ([], []),
        parse_frontmatter=lambda txt: ({"name": "demo", "description": "desc"}, None),
        validate_skill_metadata=lambda *a, **k: None,
    )
    KEEP = "__ICODE_KEEP_PRIVATE__"
    _stub_module(
        "configuration",
        KEEP=KEEP,
        fresh=lambda req, rev: None,
        redact=lambda data, key="": KEEP if isinstance(data, str) and "sk-" in data else data,
        restore=lambda data, orig: data,
        revision=lambda path: "rev1" if path.is_file() else "new",
        sensitive=lambda k, v: False,
    )
    _stub_module("sessions", require_confirm=lambda req: None)
    _stub_module("commands", RESERVED={"reload", "help"}, shortcuts=lambda chat: [])

    import resources

    chat = SimpleNamespace(cwd=str(cwd), preset="Code", id="s1", host=None, app=SimpleNamespace(agents={}))

    # 1. Non-str name and unhashable scope rejected cleanly.
    for bad_name in (None, 123, ["a"], {"a": 1}):
        try:
            resources.private_path(chat, "skills", "workdir", bad_name)
            raise AssertionError(f"should reject {bad_name!r}")
        except ValueError:
            pass
    try:
        resources.private_path(chat, "skills", ["workdir"], "demo")
        raise AssertionError("should reject unhashable scope")
    except ValueError:
        pass

    # 2. Containment checks root.resolve() (not broad base.resolve()):
    # a hook candidate inside base (cwd) but outside root (cwd/.agents/hooks) must be rejected.
    escaped = cwd / "outside-hooks.yaml"
    escaped.write_text("{}", encoding="utf-8")
    hook_candidates_override[:] = [escaped]
    try:
        resources.private_path(chat, "hooks", "workdir", "")
        raise AssertionError("path outside root must be rejected even if inside base")
    except ValueError as exc:
        assert "无法操作此路径" in str(exc), str(exc)

    # 3. Windows reserved names delegate to helpers.is_windows_reserved_name.
    assert resources.reserved_windows_name("CON")
    assert resources.reserved_windows_name("dir/aux.txt")
    assert resources.reserved_windows_name("skills/COM1.md")
    assert not resources.reserved_windows_name("console")
    assert not resources.reserved_windows_name(None)

    # 4. Case-insensitive .JSON suffix saves JSON (not YAML).
    hooks_dir = cwd / ".agents" / "hooks"
    hooks_dir.mkdir(parents=True)
    upper_json = hooks_dir / "HOOKS.JSON"
    upper_json.write_text('{"version": 1, "hooks": []}', encoding="utf-8")
    hook_candidates_override[:] = [upper_json]
    resources.edit_document(chat, "save", {"kind": "hooks", "scope": "workdir", "data": {"version": 1, "hooks": []}})
    saved_text = upper_json.read_text(encoding="utf-8")
    assert json.loads(saved_text) == {"version": 1, "hooks": []}, saved_text

    # 5. Hook validation errors never leak KEEP sentinel and scrub secrets.
    parse_hooks_err[0] = ValueError(
        "bad hook using sk-secret1234567890abcd and postgres://admin:pw@db/x and " + KEEP
    )
    try:
        resources.edit_document(chat, "save", {"kind": "hooks", "scope": "workdir", "data": {"version": 1, "hooks": []}})
        raise AssertionError("expected hook validation error")
    except ValueError as exc:
        msg = str(exc)
        assert KEEP not in msg, msg
        assert "sk-secret1234567890abcd" not in msg, msg
        assert "admin:pw" not in msg, msg
        assert "[REDACTED]" in msg, msg
    parse_hooks_err[0] = None

    # 6. Non-UTF-8 file raises clear ValueError instead of UnicodeDecodeError.
    bad_skill_dir = cwd / ".agents" / "skills" / "badutf8"
    bad_skill_dir.mkdir(parents=True)
    (bad_skill_dir / "SKILL.md").write_bytes(b"\\xff\\xfe\\x80\\x81")
    try:
        resources.edit_document(chat, "editor", {"kind": "skills", "scope": "workdir", "name": "badutf8"})
        raise AssertionError("expected UTF-8 error")
    except ValueError as exc:
        assert "UTF-8" in str(exc), str(exc)

    # 7. Skill delete removes empty <root>/<name> directory, preserves non-empty directory.
    empty_skill_dir = cwd / ".agents" / "skills" / "removable"
    empty_skill_dir.mkdir(parents=True)
    (empty_skill_dir / "SKILL.md").write_text("---\\nname: removable\\n---\\nbody", encoding="utf-8")
    resources.edit_document(chat, "delete", {"kind": "skills", "scope": "workdir", "name": "removable"})
    assert not empty_skill_dir.exists(), "empty skill directory must be removed"
    assert (cwd / ".agents" / "skills").exists(), "skills root must remain"

    nonempty_skill_dir = cwd / ".agents" / "skills" / "keepextra"
    nonempty_skill_dir.mkdir(parents=True)
    (nonempty_skill_dir / "SKILL.md").write_text("---\\nname: keepextra\\n---\\nbody", encoding="utf-8")
    (nonempty_skill_dir / "user-notes.txt").write_text("keep me", encoding="utf-8")
    resources.edit_document(chat, "delete", {"kind": "skills", "scope": "workdir", "name": "keepextra"})
    assert not (nonempty_skill_dir / "SKILL.md").exists()
    assert nonempty_skill_dir.exists() and (nonempty_skill_dir / "user-notes.txt").exists()

    # 8. listing() offloads load_settings and .resolve() disk checks off the event loop thread.
    main_tid = threading.current_thread().ident
    annotate_threads = []
    orig_annotate = resources._annotate_entries
    def spy_annotate(*a, **k):
        annotate_threads.append(threading.current_thread().ident)
        return orig_annotate(*a, **k)
    resources._annotate_entries = spy_annotate

    async def check_listing():
        load_threads.clear()
        return await resources.listing(chat, "skills")

    listed = asyncio.run(check_listing())
    assert listed["enabled"] is True
    assert load_threads and all(t != main_tid for t in load_threads), (main_tid, load_threads)
    assert annotate_threads and all(t != main_tid for t in annotate_threads), (main_tid, annotate_threads)

    print(json.dumps({"ok": True}))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
`)
  assert.equal(res.ok, true)
})

test('archive_view.py: O_NOFOLLOW/O_NONBLOCK FIFO/symlink TOCTOU hardening, errors=replace decoding, and strict req_int validation', () => {
  const res = runPython(`
import json, os, shutil, tempfile
from pathlib import Path
from types import SimpleNamespace
import archive_view

tmp = Path(tempfile.mkdtemp(prefix="r2-arch-"))
try:
    sessions_root = tmp / "sessions"
    sessions_root.mkdir()
    sid = "sess-1"
    folder = sessions_root / sid
    folder.mkdir()
    archive = folder / "session.json"
    store = SimpleNamespace(sessions_root=sessions_root, session_dir=lambda s: sessions_root / s)

    # 1. Corrupted bytes decode with replacement characters instead of UnicodeDecodeError.
    archive.write_bytes(b'{"msg":"hi\\xff\\xfeok"}')
    doc = archive_view.read_archive(store, sid, {"id": sid, "confirm": True})
    assert "\\ufffd" in doc["content"] and "hi" in doc["content"] and "ok" in doc["content"], doc

    # 2. Strict req_int validation for page and after (rejects bool, str, float).
    for bad in (True, False, "0", "abc", 1.5, []):
        for key in ("page", "after"):
            try:
                archive_view.read_archive(store, sid, {"id": sid, "confirm": True, key: bad})
                raise AssertionError(f"should reject {key}={bad!r}")
            except ValueError:
                pass
    # Valid ints and None still work.
    ok_hit = archive_view.read_archive(store, sid, {"id": sid, "confirm": True, "page": 0, "search": "ok", "after": 0})
    assert ok_hit["mark"] > 0

    # 3. Symlink and FIFO rejection via _open_regular_file without hanging or leaking file descriptors.
    if os.name == "posix":
        target = tmp / "outside.txt"
        target.write_text("secret", encoding="utf-8")
        sym = tmp / "link.json"
        os.symlink(target, sym)
        try:
            archive_view._open_regular_file(sym, "rev", "changed")
            raise AssertionError("O_NOFOLLOW must reject symlink")
        except ValueError:
            pass

        fifo = tmp / "pipe.json"
        os.mkfifo(fifo)
        # Measure open fd count on Linux /proc/self/fd to confirm fd is closed on failure.
        fd_dir = Path("/proc/self/fd")
        before_fds = len(list(fd_dir.iterdir())) if fd_dir.is_dir() else None
        try:
            archive_view._open_regular_file(fifo, "rev", "changed")
            raise AssertionError("FIFO must be rejected without blocking")
        except ValueError:
            pass
        if before_fds is not None:
            after_fds = len(list(fd_dir.iterdir()))
            assert after_fds == before_fds, (before_fds, after_fds)

    print(json.dumps({"ok": True}))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
`)
  assert.equal(res.ok, true)
})

test('support.py: diagram size limit, history/logs input guards, scrub_secret_text coverage, and guide_library safety', () => {
  const res = runPython(`
import json
from types import SimpleNamespace

compile_called = [False]
_stub_module(
    "chrys.app.tui.support.prompt_history",
    PromptHistoryWriter=object,
    load_history=lambda: ["first prompt", "second prompt"],
    prompt_history_enabled=lambda: True,
)
_stub_module("chrys.app.tui.util.git_branch", read_git_branch_snapshot=lambda cwd: SimpleNamespace(branch="main", repo_root=cwd))
_stub_module("chrys.foundation.config.settings_store", load_settings=lambda **kw: SimpleNamespace(settings=SimpleNamespace(prompt_history_enabled=True)))
_stub_module("chrys.app.tui.widgets.markdown.diagram", compile_mermaid=lambda src: compile_called.__setitem__(0, True))
_stub_module("chrys.app.tui.widgets.markdown.diagram.diagnostics", render_diagnostic=str)

import re
_stub_module("configuration", SECRET_TEXT=re.compile(r"sk-[a-z0-9]{12,}"))

guide_locales = [["en"]]
_stub_module("chrys.foundation.documentation", resolve_docs_root=lambda: "/fake/docs")
_stub_module(
    "chrys.app.tui.screens.guides.index",
    load_guide_index=lambda root: SimpleNamespace(locales=list(guide_locales[0]), topics=[("Intro", SimpleNamespace(id="t1", path="t1.md", labels={"en": "Topic 1"}))]),
    default_topic_id=lambda idx: "t1",
    iter_leaf_topics=lambda topics: topics,
)
_stub_module(
    "chrys.app.tui.screens.guides.reader",
    read_topic_markdown=lambda *a: "# Topic 1\\nHello",
    extract_h1=lambda s: "Topic 1",
)

fake_log_lines = [
    "2027-01-01T00:00:00Z proxy socks5://alice:s3cr3t@proxy.local:1080",
    "2027-01-01T00:00:01Z db postgres://admin:dbpass@db.local:5432/app",
    "2027-01-01T00:00:02Z cache redis://:redispw@127.0.0.1:6379/0",
    "2027-01-01T00:00:03Z ws wss://usr:wspw@stream.local/ws",
    "2027-01-01T00:00:04Z gh github_pat_1234567890abcdefghij12345",
    "2027-01-01T00:00:05Z aws AKIAIOSFODNN7EXAMPLE",
    "2027-01-01T00:00:06Z slack xoxb-1234567890-abcdef1234",
    "2027-01-01T00:00:07Z jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "2027-01-01T00:00:08Z pem -----BEGIN RSA PRIVATE KEY-----\\nMIIE_SECRET_KEY\\n-----END RSA PRIVATE KEY-----",
    "2027-01-01T00:00:09Z normal diagnostic message",
]
captured_since = []
class FakeLogHandler:
    def modules_with_logs(self):
        return ["core"]
    def snapshot(self, key, since_total=0, min_level=0, limit=350):
        captured_since.append((key, since_total, min_level))
        return list(fake_log_lines), len(fake_log_lines)

_stub_module("chrys.app.tui.screens.logs.screen", install_log_handler=lambda: FakeLogHandler())

import support

# 1. diagram max source size enforced BEFORE calling compile_mermaid.
try:
    support.diagram("A" * (256 * 1024 + 1))
    raise AssertionError("oversized Mermaid source must be rejected")
except ValueError as exc:
    assert not compile_called[0]
    assert "上限" in str(exc) or "limit" in str(exc).lower()

# 2. history() guards query=None and invalid offset (req_int).
h = support.history({"query": None, "offset": None})
assert h["items"] == ["second prompt", "first prompt"]
for bad_offset in (True, False, "1", "bad", 1.5, []):
    try:
        support.history({"query": "", "offset": bad_offset})
        raise AssertionError(f"should reject offset={bad_offset!r}")
    except ValueError:
        pass

# 3. logs() guards non-dict cursor, non-int cursor values, unhashable level, and scrubs all secrets.
out = support.logs({"cursor": "not-a-dict", "level": ["unhashable"], "module": ["bad"]})
assert captured_since[-1][1] == 0
out2 = support.logs({"cursor": {"core": True}, "level": {"bad": 1}})
assert captured_since[-1][1] == 0
out3 = support.logs({"cursor": {"core": "not-int"}})
assert captured_since[-1][1] == 0
joined = "\\n".join(out["lines"])
for secret in (
    "alice:s3cr3t", "admin:dbpass", ":redispw", "usr:wspw",
    "github_pat_1234567890abcdefghij12345", "AKIAIOSFODNN7EXAMPLE",
    "xoxb-1234567890-abcdef1234", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "MIIE_SECRET_KEY",
):
    assert secret not in joined, f"secret leaked in logs: {secret}"
assert "normal diagnostic message" in joined

# 4. guide_library() returns shallow copy (cannot mutate lru_cache) and guards empty locales.
support.guide_library.cache_clear()
first = support.guide_library("en")
first["locale"] = "mutated"
first["locales"].append("xx")
first["items"][0]["title"] = "corrupted"
first["items"].clear()
second = support.guide_library("en")
assert second["locale"] == "en"
assert second["locales"] == ["en"]
assert len(second["items"]) == 1 and second["items"][0]["title"] == "Topic 1"

guide_locales[0] = []
support.guide_library.cache_clear()
try:
    support.guide_library("en")
    raise AssertionError("empty locales must raise ValueError")
except ValueError:
    pass

print(json.dumps({"ok": True}))
`)
  assert.equal(res.ok, true)
})

test('reports.py: runtime() to_plain + recursive secret scrubbing, and interact_buddy() task exception cleanup', () => {
  const res = runPython(`
import asyncio, dataclasses, enum, gc, json
from pathlib import Path
from types import SimpleNamespace

_stub_module("chrys.service.analytics.usage_report", load_usage_report=lambda *a, **k: None)
_stub_module("chrys.service.trajectory.session", trajectory_events_path=lambda p: p)

class Gate:
    def __init__(self):
        self.acquired = 0
        self.released = 0
    def acquire(self, blocking=False):
        self.acquired += 1
        return True
    def release(self):
        self.released += 1

gate = Gate()
_stub_module("chrys.app.features.buddy.actions", current_buddy=lambda: SimpleNamespace(muted=False, name="B", species=SimpleNamespace(value="cat")))
_stub_module("chrys.app.features.buddy.commands", split_command=lambda s: (s.split()[0] if s else "", ""))
_stub_module("chrys.app.features.buddy.replies", reply_gate=gate)

async def fake_shortcuts(chat):
    return []
_stub_module("commands", shortcuts=fake_shortcuts)
_stub_module("tools_bridge", public_name=lambda n: n)

import reports

class Mode(enum.Enum):
    STRICT = "strict"

@dataclasses.dataclass
class ModelInfo:
    model_id: str
    api_key: str
    base_url: str
    headers: dict
    extra_headers: dict
    http_headers: dict
    authorization: str
    token: str
    secret: str
    password: str
    max_context_tokens: int
    mode: Mode
    config_path: Path
    bad_float: float

@dataclasses.dataclass
class RuntimeDetails:
    model: ModelInfo
    nested: dict
    note: str

rt_details = RuntimeDetails(
    model=ModelInfo(
        model_id="gpt-test",
        api_key="sk-topsecret1234567890",
        base_url="https://u:p@internal.corp/v1",
        headers={"X-Custom": "val1"},
        extra_headers={"X-Extra": "val2"},
        http_headers={"X-Http": "val3"},
        authorization="Bearer token_secret_99999999",
        token="tok-value",
        secret="sec-value",
        password="pw-value",
        max_context_tokens=128000,
        mode=Mode.STRICT,
        config_path=Path("/tmp/model.yaml"),
        bad_float=float("nan"),
    ),
    nested={"service": {"base_url": "http://hidden.local", "access_token": "tok2", "ok": "keep"}},
    note="connected via postgres://u:p@db.local/app with AKIAIOSFODNN7EXAMPLE",
)

fake_chat = SimpleNamespace(
    native_id="nat-1", preset="Code", cwd="/tmp", mode="manual",
    host=SimpleNamespace(image_send_limit_bytes=1024, engine=SimpleNamespace(runtime_details=rt_details)),
    selected_tools=lambda tools: [], child_tools=set(),
)
async def _start():
    return None
fake_chat.start = _start

async def test_all():
    out = await reports.runtime(fake_chat, [])
    dumped = json.dumps(out)
    assert "base_url" not in out["model"]
    assert "base_url" not in out["nested"]["service"]
    for leaked in ("sk-topsecret", "internal.corp", "val1", "val2", "val3", "token_secret_99999999", "tok-value", "sec-value", "pw-value", "tok2", "u:p@", "AKIAIOSFODNN7EXAMPLE"):
        assert leaked not in dumped, f"leaked {leaked} in {dumped}"
    assert out["model"]["model_id"] == "gpt-test"
    assert out["model"]["max_context_tokens"] == 128000
    assert out["model"]["mode"] == "strict"
    assert out["model"]["config_path"] == "/tmp/model.yaml"
    assert out["model"]["bad_float"] is None
    assert out["nested"]["service"]["ok"] == "keep"

    # Test interact_buddy: already-done failing reply task must NOT trigger unretrieved task exception!
    loop = asyncio.get_running_loop()
    unhandled = []
    loop.set_exception_handler(lambda _loop, ctx: unhandled.append(ctx))

    async def fast_failing_answer(chat, entry):
        raise RuntimeError("boom-early-failure")

    def slow_non_petting_buddy(args, quiet=False):
        import time
        time.sleep(0.05)
        return {"message": "nope", "severity": "warning", "petted": False}

    orig_answer, orig_buddy = reports.buddy_answer, reports.buddy
    reports.buddy_answer = fast_failing_answer
    reports.buddy = slow_non_petting_buddy
    try:
        app = SimpleNamespace(
            publish=lambda *a: None,
            debug=lambda *a: None,
            resolve_optional_chat=None,
            chat=lambda sid: SimpleNamespace(id=sid),
        )
        res_not_pet = await reports.interact_buddy(app, {"sessionId": "s1", "args": "pet"})
        assert res_not_pet["petted"] is False
    finally:
        reports.buddy_answer = orig_answer
        reports.buddy = orig_buddy

    # Also test pending reply task cancelled cleanly when buddy() raises.
    cancelled_flag = [False]
    async def hanging_answer(chat, entry):
        try:
            await asyncio.sleep(10)
        except asyncio.CancelledError:
            cancelled_flag[0] = True
            raise

    def failing_buddy(args, quiet=False):
        raise ValueError("buddy-store-error")

    reports.buddy_answer = hanging_answer
    reports.buddy = failing_buddy
    try:
        app = SimpleNamespace(publish=lambda *a: None, debug=lambda *a: None, chat=lambda sid: SimpleNamespace(id=sid))
        try:
            await reports.interact_buddy(app, {"sessionId": "s1", "args": "pet"})
            raise AssertionError("expected ValueError")
        except ValueError as exc:
            assert "buddy-store-error" in str(exc)
    finally:
        reports.buddy_answer = orig_answer
        reports.buddy = orig_buddy

    assert cancelled_flag[0] is True
    assert gate.acquired == 2 and gate.released == 2
    gc.collect()
    await asyncio.sleep(0.01)
    assert not unhandled, f"unretrieved task exceptions: {unhandled}"

asyncio.run(test_all())
print(json.dumps({"ok": True}))
`)
  assert.equal(res.ok, true)
})

test('commands.py: global /reload on unbound/welcome sessions, attachments list validation, and cached manuals shallow copy', () => {
  const res = runPython(`
import asyncio, json
from types import SimpleNamespace

_stub_module("chrys.foundation.events.types", SessionOnlySwitch=SimpleNamespace, PromptShortcutRef=SimpleNamespace)
_stub_module("chrys.service.prompt_shortcuts.loader", load_prompt_shortcuts=lambda **kw: [], prompt_shortcut_folders=lambda *a, **k: {})
_stub_module("chrys.service.prompt_shortcuts.template", expand_template=lambda tmpl, args, **kw: SimpleNamespace(text=tmpl, fields=[]))
_stub_module("chrys.service.prompt_shortcuts.shell", shell_commands=lambda text: [])

class FakeRegistry:
    def __init__(self, **kw):
        pass
    def build(self):
        return [SimpleNamespace(name="help", aliases=["h"], synopsis="/help", man_page=(SimpleNamespace(text="Help body"),), options_help=())]

_stub_module("chrys.app.tui.screens.main.commands", MainSlashCommandRegistry=FakeRegistry)
_stub_module("sessions", publish=lambda *a: None, require_idle=lambda c: None)
_stub_module("configuration", version=lambda d: "v1")

import commands

async def test_all():
    # 1. Global /reload with resolve_optional_chat returning ephemeral fallback (Welcome / DSH session).
    events = []
    class GlobalApp:
        chats = {}
        def chat(self, sid):
            raise ValueError("找不到 iCode 会话，请刷新页面")
        async def resolve_optional_chat(self, req):
            return SimpleNamespace(id=req.get("sessionId") or "__global__", native_id=None, cwd="/tmp")
        async def refresh_backend(self):
            events.append("refresh_backend")
        async def command(self, method, args, tools):
            events.append(("command", method, args))
            return {}

    r1 = await commands.command_rpc(GlobalApp(), "commands/execute", {"request": {"line": "/reload", "sessionId": ""}}, [])
    assert r1["result"]["kind"] == "success", r1
    assert events == ["refresh_backend"], events

    # 2. Global /reload even when app lacks resolve_optional_chat (falls back to reload_catalogs).
    events.clear()
    class MinimalApp:
        chats = {}
        def chat(self, sid):
            raise ValueError("找不到 iCode 会话，请刷新页面")
        async def reload_catalogs(self):
            events.append("reload_catalogs")
        def profiles_changed(self):
            events.append("profiles_changed")

    r2 = await commands.command_rpc(MinimalApp(), "commands/execute", {"request": {"line": "/reload", "sessionId": "dsh-unbound"}}, [])
    assert r2["result"]["kind"] == "success", r2
    assert events == ["reload_catalogs", "profiles_changed"], events

    # 3. Bound session /reload still routes through session/reload.
    events.clear()
    bound_chat = SimpleNamespace(id="icode-1", reload=lambda: None)
    class BoundApp(GlobalApp):
        chats = {"icode-1": bound_chat}
        async def resolve_optional_chat(self, req):
            return bound_chat

    r3 = await commands.command_rpc(BoundApp(), "commands/execute", {"request": {"line": "/reload", "sessionId": "icode-1"}}, [])
    assert r3["result"]["kind"] == "success", r3
    assert events == [("command", "session/reload", {"sessionId": "icode-1"})], events

    # 4. Non-list attachments rejected cleanly before unpacking into content.
    for bad_att in ("not-a-list", {"type": "text"}, 123, True):
        r_bad = await commands.command_rpc(BoundApp(), "commands/execute", {"request": {"line": "/custom-sc", "sessionId": "icode-1", "attachments": bad_att}}, [])
        assert r_bad["result"]["kind"] == "error", (bad_att, r_bad)
        try:
            await commands.run_shortcut(bound_chat, "custom-sc", "", "/custom-sc", [], bad_att, False)
            raise AssertionError(f"run_shortcut must reject {bad_att!r}")
        except ValueError:
            pass

    # 5. Cached manuals() returns shallow copy (mutating result does not corrupt cache).
    commands.manuals.cache_clear()
    m1 = commands.manuals("en")
    m1[0]["name"] = "CORRUPTED"
    m1[0]["aliases"].append("CORRUPTED")
    m1.clear()
    m2 = commands.manuals("en")
    assert len(m2) == 1 and m2[0]["name"] == "help" and m2[0]["aliases"] == ["h"], m2

asyncio.run(test_all())
print(json.dumps({"ok": True}))
`)
  assert.equal(res.ok, true)
})

test('handoff.py: bounded query_owner timeout, openFolder symlink containment, and openTerminal cwd check before release', () => {
  const res = runPython(`
import asyncio, json, os, shutil, tempfile
from pathlib import Path
from types import SimpleNamespace

async def slow_query_owner(peer, action):
    await asyncio.sleep(5.0)
    return True

_stub_module("chrys.app.tui.screens.dialogs.session_in_use", lock_available=lambda p: False)
_stub_module("chrys.app.tui.session_takeover", query_owner=slow_query_owner)
_stub_module("chrys.service.state.locks", ActiveSessionGuard=lambda store: SimpleNamespace(conflict_details=lambda nid: (None, "gen-1")))
_stub_module("chrys.service.state.store", session_active_owner_path=lambda root, nid: Path(root) / nid / "owner")
_stub_module("chrys.service.state.takeover", TakeoverOwner=SimpleNamespace(read=lambda p, nid, g: SimpleNamespace(pid=1)))

opened_folders = []
launched = []
_stub_module("chrys.app.tui.support.file_manager", can_open_in_file_manager=lambda: True, open_in_file_manager=lambda f: opened_folders.append(f))
async def fake_launch(uid, cwd=None):
    launched.append((uid, cwd))
_stub_module("chrys.app.tui.terminal.launcher", can_open_new_chrys_window=lambda: True, launch_new_chrys_window=fake_launch)
_stub_module("chrys.foundation.branding", APP_COMMAND="icode")
_stub_module("journal", summary_text=lambda x: x or "")

import handoff

tmp = Path(tempfile.mkdtemp(prefix="r2-handoff-"))
try:
    sessions_root = tmp / "sessions"
    sessions_root.mkdir()
    outside = tmp / "outside"
    outside.mkdir()
    good_dir = sessions_root / "sess-good"
    good_dir.mkdir()

    async def test_all():
        # 1. query_owner bounded by timeout (does not hang).
        handoff._QUERY_OWNER_TIMEOUT = 0.05
        store_busy = SimpleNamespace(sessions_root=sessions_root)
        chat_busy = SimpleNamespace(native_id="sess-good", title="T", cwd=str(tmp), host=None, running=False, app=SimpleNamespace(store=store_busy))
        acc = await handoff.access(chat_busy)
        assert acc["state"] == "busy", acc

        # 2. openFolder rejects symlink escaping sessions_root and accepts valid dir.
        if os.name == "posix":
            sym_dir = sessions_root / "sess-sym"
            os.symlink(outside, sym_dir)
            async def load_meta(uid):
                return SimpleNamespace(custom_title="", generated_title="t", title="t", turn_count=1, size_bytes=10)
            store_sym = SimpleNamespace(sessions_root=sessions_root, load_session_meta=load_meta, session_dir=lambda u: sym_dir)
            chat_sym = SimpleNamespace(native_id="sess-sym", title="T", custom_title="", cwd=str(tmp), host=None, running=False, app=SimpleNamespace(store=store_sym))
            ident = await handoff.session_action(chat_sym, "identity", {})
            assert ident["canOpen"] is False, ident
            try:
                await handoff.session_action(chat_sym, "openFolder", {"id": "sess-sym", "confirm": True})
                raise AssertionError("symlink openFolder must fail")
            except ValueError:
                pass
            assert not opened_folders

        # 3. openTerminal checks Path(chat.cwd).is_dir() BEFORE calling await chat.release().
        released = [False]
        async def fake_release():
            released[0] = True
        async def load_meta_good(uid):
            return SimpleNamespace(custom_title="", generated_title="t", title="t", turn_count=1, size_bytes=10)
        store_good = SimpleNamespace(sessions_root=sessions_root, load_session_meta=load_meta_good, session_dir=lambda u: good_dir)
        missing_cwd = str(tmp / "does-not-exist-cwd")
        chat_bad_cwd = SimpleNamespace(native_id="sess-good", title="T", custom_title="", cwd=missing_cwd, host=object(), running=False, release=fake_release, app=SimpleNamespace(store=store_good))
        try:
            await handoff.session_action(chat_bad_cwd, "openTerminal", {"id": "sess-good", "confirm": True})
            raise AssertionError("missing cwd must fail before release")
        except ValueError as exc:
            assert "工作目录不存在" in str(exc), str(exc)
        assert released[0] is False, "chat.release() must NOT be called when cwd does not exist"
        assert not launched

        # Valid openFolder succeeds.
        res_open = await handoff.session_action(chat_bad_cwd, "openFolder", {"id": "sess-good", "confirm": True})
        assert res_open == {"opened": "sess-good"} and opened_folders == [good_dir]

    asyncio.run(test_all())
    print(json.dumps({"ok": True}))
finally:
    shutil.rmtree(tmp, ignore_errors=True)
`)
  assert.equal(res.ok, true)
})

test('themes.py, search.py, i18n_catalog.py, and compat.py baseline integrity', () => {
  const res = runPython(`
import ast, asyncio, json, re
from pathlib import Path
from types import SimpleNamespace

# --- themes.py ---
class FakeThemeStoreError(Exception):
    def __init__(self, msg="err", display=None):
        super().__init__(msg)
        self.display = display

class FakeThemeStore:
    directory = Path("/tmp/themes")
    def load(self, name):
        raise FakeThemeStoreError("missing theme", display=None)
    def suggest_name(self, name):
        return name + "-copy"
    def validate_name(self, name, rev):
        pass

_stub_module(
    "chrys.app.tui.theme",
    CHRYS_THEME=SimpleNamespace(name="chrys"),
    CHRYS_LEGACY_THEME=SimpleNamespace(name="legacy"),
    CHRYS_ANSI_THEME=SimpleNamespace(name="ansi"),
)
_stub_module(
    "chrys.app.tui.theme_loader",
    BUILTIN_THEMES={},
    _COLOR_KEYS=("primary",),
    _theme_from_data=lambda *a: SimpleNamespace(name="custom"),
    load_user_themes=lambda: ([], []),
)
_stub_module("chrys.app.tui.themes.preview", validate_theme=lambda *a: {"primary": "#fff"}, Stylesheet=object)
_stub_module(
    "chrys.app.tui.themes.store",
    UserThemeStore=FakeThemeStore,
    ThemeStoreError=FakeThemeStoreError,
    theme_data=lambda t: {},
)
_stub_module("chrys.foundation.config.settings_store", load_settings=lambda **kw: SimpleNamespace(settings=SimpleNamespace(theme="chrys")))

import themes

for bad_name in (None, 123, ["chrys"], {"k": "v"}):
    try:
        themes.command({"action": "open", "name": bad_name}, "/tmp")
        raise AssertionError(f"themes must reject name={bad_name!r}")
    except ValueError:
        pass

# ThemeStoreError with display=None must not raise AttributeError when native_render fails.
try:
    themes.command({"action": "open", "name": "nonexistent"}, "/tmp")
    raise AssertionError("expected ValueError from FakeThemeStoreError")
except ValueError as exc:
    assert "missing theme" in str(exc), str(exc)

# --- search.py ---
_stub_module("chrys.foundation.models.history_markers", HistoryMarkerKind=SimpleNamespace(KEY="k", CONTINUATION_KEY="ck"))
_stub_module("chrys.service.session.message_metadata", is_compaction_tool_summary=lambda r: False)
_stub_module("chrys.service.state.store", normalize_transcript_message=lambda r: r)
_stub_module("journal", replay_result=lambda p: ("",), text_of=lambda c: str(c))

import search

fold = SimpleNamespace(context_id="ctx-1", summary="sum", block=SimpleNamespace(turn_range=[1, 2]), raw_block={"messages": []})
# Valid omitted offset and int offset work:
assert search.fold_page([fold], {"index": 0, "id": "ctx-1"}) == {"rows": [], "next": None}
assert search.fold_page([fold], {"index": 0, "id": "ctx-1", "offset": 0}) == {"rows": [], "next": None}
# Invalid offsets (bool, None, str, float) rejected via req_int:
for bad_offset in (True, False, None, "0", 1.5, []):
    try:
        search.fold_page([fold], {"index": 0, "id": "ctx-1", "offset": bad_offset})
        raise AssertionError(f"fold_page must reject offset={bad_offset!r}")
    except ValueError:
        pass

async def test_search_seen():
    sent = []
    app = SimpleNamespace(
        chats={},
        streams={"st1": True},
        spaces=SimpleNamespace(archived=set()),
        send=lambda **kw: sent.append(kw),
    )
    for bad_seen in (None, "s1", 123, [{"a": 1}], [["nested"]], [123]):
        try:
            await search.search_stream(app, "st1", {"query": "hello", "seen": bad_seen})
            raise AssertionError(f"search_stream must reject seen={bad_seen!r}")
        except ValueError:
            pass
    await search.search_stream(app, "st1", {"query": "hello", "seen": ["s1", "s2"]})
    assert any(m.get("kind") == "end" for m in sent)

asyncio.run(test_search_seen())

# --- i18n_catalog.py & compat.py ---
import compat, i18n_catalog

tree = ast.parse(Path(${JSON.stringify(join(BACKEND, 'i18n_catalog.py'))}).read_text(encoding="utf-8"))
cjk = re.compile(r"[\\u3000-\\u303f\\u3400-\\u9fff\\uff01-\\uff60\\uffe0-\\uffef]")
for node in tree.body:
    if isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict):
        seen_keys = set()
        for k, v in zip(node.value.keys, node.value.values):
            ks, vs = ast.literal_eval(k), ast.literal_eval(v)
            assert ks not in seen_keys, f"duplicate key {ks!r}"
            seen_keys.add(ks)
            assert isinstance(ks, str) and ks and isinstance(vs, str) and vs.strip()
            assert not cjk.search(vs), f"CJK in English value {vs!r}"

stmts = list(compat._import_statements())
names = sum(len(a) for *_, a in stmts)
assert len(stmts) == 183 and names == 265, (len(stmts), names)

print(json.dumps({"ok": True, "exact": len(i18n_catalog.EXACT), "phrases": len(i18n_catalog.PHRASES), "stmts": len(stmts)}))
`)
  assert.equal(res.ok, true)
  assert.equal(res.stmts, 183)
})
