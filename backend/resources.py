"""Native files, runtime discovery and diagnostics for skills, shortcuts and hooks."""
import asyncio
import json
import re
from dataclasses import asdict
from pathlib import Path
from types import SimpleNamespace

from chrys.foundation.config.settings_store import load_settings
from chrys.foundation.platform import get_platform
from chrys.foundation.platform.files import atomic_write_owner_only_text
from chrys.foundation.text.yaml_io import dump_yaml
from chrys.service.hooks.events import HookEvent
from chrys.service.hooks.loader import (
    hooks_file_candidates,
    parse_hooks_dict,
    parse_hooks_text,
    read_hooks_text,
    workdir_hooks_dir,
)
from chrys.service.hooks.validation import check_default_sources
from chrys.service.prompt_shortcuts.loader import (
    MAX_COMMAND_FILE_BYTES,
    command_name_from_path,
    global_shortcuts_dir,
    workdir_shortcuts_dir,
)
from chrys.service.skills.adapter import _collect_skill_paths
from chrys.service.skills.loader import (
    discover_file_skills,
    parse_frontmatter,
    validate_skill_metadata,
)
from configuration import KEEP, fresh, redact, restore, revision, sensitive
from helpers import is_windows_reserved_name, resolve_chat_or_fallback, scrub_secret_text
from sessions import require_confirm


def resource_roots(chat, kind):
    cfg, cwd = get_platform().config_dir, Path(chat.cwd)
    if kind == "skills":
        return {"global": cfg / "skills", "workdir": cwd / ".agents" / "skills"}
    if kind == "shortcuts":
        return {"global": global_shortcuts_dir(cfg), "workdir": workdir_shortcuts_dir(cwd)}
    if kind == "hooks":
        return {"global": cfg / "hooks", "workdir": workdir_hooks_dir(cwd)}
    raise ValueError("资源类型无效。")


def reserved_windows_name(name):
    """True if any path component would address a Windows device namespace."""
    if not isinstance(name, str):
        return False
    return any(is_windows_reserved_name(part) for part in re.split(r"[\\/]", name))


def private_path(chat, kind, scope, name):
    roots = resource_roots(chat, kind)
    if not isinstance(scope, str) or scope not in roots:
        raise ValueError("未知配置范围。")
    root = roots[scope]
    base = get_platform().config_dir if scope == "global" else Path(chat.cwd)
    if kind == "hooks":
        files = hooks_file_candidates(root)
        path = files[0] if files else root / "hooks.yaml"
    else:
        if not isinstance(name, str) or not re.fullmatch(r"[\w-]+(?:[./][\w-]+)*", name, re.UNICODE) or len(name) > 180:
            raise ValueError("请使用简短、无空格的名称。快捷提示可用 / 分隔目录。")
        if reserved_windows_name(name):
            raise ValueError("资源名称不能使用 Windows 保留设备名（CON/PRN/AUX/NUL/COM1/LPT1 等），请改名。")
        if kind == "skills":
            if error := validate_skill_metadata(name, "description"):
                raise ValueError(error)
            path = root / name / "SKILL.md"
        else:
            path = root / (name + ".md")
            if not command_name_from_path(name + ".md"):
                raise ValueError("此名称不能作为快捷提示。")
    if not path.is_relative_to(root):
        raise ValueError("无法操作此路径。")
    anchor = base if root.is_relative_to(base) else root
    current = anchor
    for part in path.relative_to(anchor).parts:
        current /= part
        if current.is_symlink() or current.is_junction():
            raise ValueError("链接或联接目录中的资源请在原位置编辑。")
    if not path.resolve().is_relative_to(root.resolve()):
        raise ValueError("无法操作此路径。")
    return path


def skill_rows(chat):
    profile = chat.app.agents.get(chat.preset)
    if not profile:
        return [], []
    spaces = getattr(chat.app, "spaces", None)
    ws = spaces.native.get(spaces.mapping.get(chat.id)) if spaces else None
    roots = ws.roots[1:] if ws else ()
    settings = load_settings(workdir=Path(chat.cwd)).settings
    runtime = SimpleNamespace(cwd=chat.cwd, workspace_folders=roots)
    paths = _collect_skill_paths(profile.skills, runtime, workdir_skills_enabled=settings.workdir_skills_enabled)
    files, failures = discover_file_skills(paths, script_extensions=profile.skills.script_extensions)
    rows = [{"name": s.name, "description": s.description, "path": s.path,
             "resources": len(s.resources), "scripts": len(s.scripts)} for s in files]
    rows.extend({"name": s.name, "description": s.description, "path": "Inline profile skills"}
                for s in profile.skills.inline)
    return rows, [str(f)[:450] for f in failures]


async def skills(chat):
    rows, failures = await asyncio.to_thread(skill_rows, chat)
    if chat.host:
        known = {s["name"] for s in rows}
        for skill in chat.host.engine.runtime_details.skill_details:
            for key in (skill.qualified_route, skill.name):
                if key and key not in known:
                    known.add(key)
                    rows.append({"name": key, "description": skill.description, "path": skill.source})
    return rows, failures


def hook_report(chat):
    config, cwd = get_platform().config_dir, Path(chat.cwd)
    enabled = load_settings(workdir=cwd).settings.workdir_hooks_enabled
    report = check_default_sources(config, cwd, workdir_hooks_enabled=enabled)
    return {"eligible": enabled, "files": [{"scope": row.source.scope, "path": str(row.source.path),
            "count": row.entry_count, "loaded": row.source.loaded and row.hooks_file is not None,
            "shadowed": [str(p) for p in row.source.shadowed],
            "items": [{"name": h.id, "event": h.event.value, "description": h.description, "enabled": h.enabled,
                       "type": h.run.type} for h in row.hooks_file.hooks] if row.hooks_file else []}
            for row in report.files],
            "diagnostics": [redact(asdict(d)) for d in report.diagnostics if d.code != "no_config"],
            "events": [e.value for e in HookEvent]}


def read_hook(path):
    if not path.exists():
        return {"version": 1, "hooks": []}
    try:
        return parse_hooks_text(read_hooks_text(path), path) or {"version": 1, "hooks": []}
    except Exception:
        raise ValueError("配置文件格式错误，请检查诊断。原文件已保留。") from None


def _prune_empty_dir(directory, root):
    try:
        root_resolved = root.resolve()
    except OSError:
        return
    cur = directory
    while cur != root and cur.is_dir() and not cur.is_symlink() and not cur.is_junction():
        try:
            cur_resolved = cur.resolve()
            if not cur_resolved.is_relative_to(root_resolved) or cur_resolved == root_resolved:
                break
            cur.rmdir()
        except OSError:
            break
        cur = cur.parent


def _serialize_resource(kind, name, path, data, reserved):
    if kind == "hooks":
        data = restore(data, read_hook(path))
        try:
            parse_hooks_dict(data)
        except Exception as exc:
            detail = scrub_secret_text(str(exc)).replace(KEEP, "[REDACTED]")[:400]
            raise ValueError("Hooks 配置未通过 iCode 校验 · " + detail) from None
        return json.dumps(data, ensure_ascii=False, indent=2) if path.suffix.lower() == ".json" else dump_yaml(data)
    if not isinstance(data, str) or not data.strip():
        raise ValueError("请输入有效内容。")
    if kind == "skills":
        meta, error = parse_frontmatter(data)
        if not meta or error or meta.get("name") != name:
            raise ValueError("SKILL.md 需要有效的 YAML 头部，name 要和目录名一致。")
        if error := validate_skill_metadata(meta.get("name"), meta.get("description"), meta.get("compatibility")):
            raise ValueError(error)
        return data
    if name in reserved:
        raise ValueError("此快捷提示与内置命令同名。")
    if len(data.encode("utf-8")) > MAX_COMMAND_FILE_BYTES:
        raise ValueError("快捷提示超过 iCode 文件大小上限。")
    if data.lstrip().startswith("---"):
        meta, error = parse_frontmatter(data)
        if error or not data.split("---", 2)[-1].strip():
            raise ValueError("请检查快捷提示的 YAML 头部和正文。")
    return data


def edit_document(chat, action, req):
    from commands import RESERVED
    kind, name, scope = req["kind"], req.get("name", ""), req.get("scope", "global")
    path = private_path(chat, kind, scope, name)
    if path.is_file() and path.stat().st_size > 2_000_000:
        raise ValueError("配置文件太大，请在本机编辑。")
    rev = revision(path)
    if action == "editor":
        if kind == "hooks":
            data = redact(read_hook(path))
        else:
            try:
                data = path.read_text(encoding="utf-8-sig") if path.is_file() else ""
            except UnicodeDecodeError:
                raise ValueError("文件不是有效的 UTF-8 文本") from None
            if sensitive("content", data):
                raise ValueError("文件可能包含私密信息，请在本机编辑。")
        return {"path": str(path), "data": data, "revision": rev, "marker": KEEP}
    require_confirm(req)
    fresh(req, rev)
    if action == "delete":
        if rev == "new":
            raise ValueError("文件已经不存在。")
        path.unlink()
        if kind == "skills":
            _prune_empty_dir(path.parent, resource_roots(chat, kind)[scope])
        return {"removed": str(path)}
    if action != "save":
        raise ValueError("无法执行此操作。")
    payload = _serialize_resource(kind, name, path, req.get("data"), RESERVED)
    fresh(req, revision(path))
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_owner_only_text(path, payload)
    return {"path": str(path), "revision": revision(path)}


def _workdir_skills_enabled(cwd):
    return load_settings(workdir=Path(cwd)).settings.workdir_skills_enabled


def _annotate_entries(chat, kind, roots, rows, reserved):
    entries = []
    for item in rows:
        item["reserved"] = item["name"] in reserved
        path = Path(item["path"] or ".")
        entry = path / "SKILL.md" if kind == "skills" else path
        try:
            entry_resolved = entry.resolve()
        except OSError:
            entry_resolved = None
        if entry_resolved is not None:
            for scope in roots:
                try:
                    expected = private_path(chat, kind, scope, item["name"])
                    if expected.resolve() == entry_resolved:
                        item["scope"] = scope
                except (ValueError, OSError):
                    continue
        entries.append(item)
    return entries


async def listing(chat, kind):
    from commands import RESERVED, shortcuts
    roots = resource_roots(chat, kind)
    result = {"roots": {k: str(p) for k, p in roots.items()}, "agent": chat.preset,
              "entries": [], "issues": []}
    if kind == "hooks":
        return {**result, **await asyncio.to_thread(hook_report, chat), "executions": getattr(chat, "hooks", [])}
    if kind == "skills":
        rows, result["issues"] = await skills(chat)
        result["enabled"] = await asyncio.to_thread(_workdir_skills_enabled, chat.cwd)
    else:
        rows = [{"name": s.name, "description": s.description, "path": s.path, "model": s.model,
                 "agent": s.agent, "plugin": bool(s.plugin_pin)} for s in await shortcuts(chat)]
    result["entries"] = await asyncio.to_thread(_annotate_entries, chat, kind, roots, rows, RESERVED)
    return result


async def resource_rpc(app, action, req):
    chat = await resolve_chat_or_fallback(app, req)
    if action == "list":
        return await listing(chat, req["kind"])
    async with app.config.lock:
        return await asyncio.to_thread(edit_document, chat, action, req)
