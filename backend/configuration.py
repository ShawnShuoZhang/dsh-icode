"""Owner UI over iCode's own registries and settings. Existing secrets stay in Python."""
import asyncio
import json
import re
from copy import deepcopy
from dataclasses import asdict
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import i18n
from chrys.foundation.config.settings_store import (
    Settings,
    load_settings,
    persist,
    specs_by_field,
)
from chrys.foundation.config.user_settings import user_settings_path
from chrys.foundation.platform.files import atomic_write_owner_only_text
from chrys.foundation.text.yaml_io import dump_yaml
from chrys.service.profiles.agents import serializer as agents
from chrys.service.profiles.agents.loader import parse_agent_mapping
from chrys.service.profiles.agents.registry import AgentProfileRegistry
from chrys.service.profiles.agents.schema import AgentProfile
from chrys.service.profiles.models import serializer as models
from chrys.service.profiles.models.loader import parse_model_mapping
from chrys.service.profiles.models.registry import ModelProfileRegistry
from chrys.service.profiles.models.schema import (
    VALID_API_STYLES,
    VALID_PROVIDERS,
    VALID_THINKING_BLOCK_BINDINGS,
    ModelProfile,
    is_model_profile_selectable,
)
from helpers import (
    is_windows_reserved_name,
    positive_float_env,
    resolve_chat_or_fallback,
)
from rpc import ActionRouter
from sessions import require_confirm

KEEP = "__ICODE_KEEP_PRIVATE__"
PRIVATE = re.compile(r"(^|[_.-])(token$|key$|api[_-]?key|authorization|password|passwd|secret|bearer|cookie|"
                     r"access[_-]?key|headers?|http_headers|extra_headers|env|credentials?|auth)([_.-]|$)", re.IGNORECASE)
SECRET_TEXT = re.compile(r"(?i)(?:api[_-]?key|access[_-]?token|bearer|password|authorization|secret)"
                         r"[\"']?\s*[:= ]\s*[^\s]+|(?:sk-|ghp_)[\w-]{8,}")
SENSITIVE_URI = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://(?:[^\s\"'<>/?#]*@|[^\s\"'<>]*\?)")
_AMBIGUOUS = object()
_IDENTITY_SCALAR_KEYS = ("url", "base_url", "command", "provider", "transport", "cwd", "shell", "path")
_IDENTITY_SEQ_KEYS = ("args", "argv")


def sensitive(key, value):
    if not value:
        return False
    if key == "auth_scope" or key == "key" and isinstance(value, dict):
        return False
    if PRIVATE.search(key):
        return True
    if not isinstance(value, str):
        return False
    if SECRET_TEXT.search(value):
        return True
    return bool(SENSITIVE_URI.search(value))


def _contains_keep(value):
    if value == KEEP:
        return True
    if isinstance(value, dict):
        return any(_contains_keep(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return any(_contains_keep(v) for v in value)
    return False


def _identity_field_changed(old_val, new_val, *, is_seq: bool = False) -> bool:
    if new_val == KEEP:
        return False
    if is_seq:
        old_seq = [] if old_val is None else (list(old_val) if isinstance(old_val, tuple) else old_val)
        new_seq = [] if new_val is None else (list(new_val) if isinstance(new_val, tuple) else new_val)
        if isinstance(old_seq, list) and isinstance(new_seq, list):
            if len(old_seq) != len(new_seq):
                return True
            return any(n != KEEP and o != n for o, n in zip(old_seq, new_seq))
        return old_seq != new_seq
    old_norm = "" if old_val is None else old_val
    new_norm = "" if new_val is None else new_val
    return old_norm != new_norm


def redact(data, key=""):
    if sensitive(key, data):
        return KEEP
    if key == "chat_options" and isinstance(data, str) and data.strip():
        try:
            parsed = json.loads(data)
        except ValueError:
            parsed = None
        if isinstance(parsed, dict) and KEEP in json.dumps(redact(parsed), ensure_ascii=False):
            return KEEP
    if isinstance(data, dict):
        return {k: redact(v, str(k)) for k, v in data.items()}
    if isinstance(data, (list, tuple)):
        if key in ("args", "arguments") and any(sensitive("", s) or re.search(
                r"(?i)^--?[A-Za-z0-9_.-]*(?:token|key|password|passwd|auth|cookie|header|secret)(?:=|$)", str(s))
                for s in data):
            return KEEP
        return [redact(v) for v in data]
    return data


def restore(data, original):
    """A retain marker only works in the same record, field and service."""
    if data == KEEP:
        if original is None:
            raise ValueError("此字段没有可保留的原值。")
        return original
    if isinstance(data, dict):
        old = original if isinstance(original, dict) else {}
        if _contains_keep(data):
            for key in _IDENTITY_SCALAR_KEYS:
                if _identity_field_changed(old.get(key), data.get(key)):
                    raise ValueError("更改服务地址、提供商、命令、参数或工作目录时，请重新输入对应的私密字段。")
            for key in _IDENTITY_SEQ_KEYS:
                if _identity_field_changed(old.get(key), data.get(key), is_seq=True):
                    raise ValueError("更改服务地址、提供商、命令、参数或工作目录时，请重新输入对应的私密字段。")
        return {k: restore(v, old.get(k)) for k, v in data.items()}
    if isinstance(data, list):
        old = original if isinstance(original, (tuple, list)) else []
        by_id = {}
        by_name = {}
        old_has_identity = False
        for item in old:
            if isinstance(item, dict):
                if "id" in item or "name" in item:
                    old_has_identity = True
                item_id = item.get("id")
                if isinstance(item_id, (str, int)) and not isinstance(item_id, bool) and item_id != "":
                    by_id[item_id] = _AMBIGUOUS if item_id in by_id else item
                item_name = item.get("name")
                if isinstance(item_name, str) and item_name != "":
                    by_name[item_name] = _AMBIGUOUS if item_name in by_name else item

        def _match_old(index, item):
            if isinstance(item, dict):
                if "id" in item or "name" in item:
                    item_id = item.get("id")
                    if isinstance(item_id, (str, int)) and not isinstance(item_id, bool) and item_id != "":
                        found = by_id.get(item_id)
                        return None if found is _AMBIGUOUS else found
                    if "id" not in item or not by_id:
                        item_name = item.get("name")
                        if isinstance(item_name, str) and item_name != "":
                            found = by_name.get(item_name)
                            return None if found is _AMBIGUOUS else found
                    return None
                if old_has_identity:
                    return None
            return old[index] if index < len(old) else None

        return [restore(v, _match_old(i, v)) for i, v in enumerate(data)]
    return data


def version(data):
    return sha256(json.dumps(data, sort_keys=True, default=str, ensure_ascii=False).encode()).hexdigest()


def revision(path):
    return version((str(path), path.stat().st_mtime_ns, path.stat().st_size)) if path.is_file() else "new"


def fresh(req, current):
    if current != req.get("revision"):
        raise ValueError("配置已被修改，请刷新后重新检查。")


def settings_info(cwd):
    import themes
    loaded = load_settings(workdir=Path(cwd))
    labels = i18n.localizer()
    defaults = Settings()
    items = []
    for field, spec in specs_by_field(Settings).items():
        if not spec.persist:
            continue
        value = getattr(loaded.settings, field)
        src = loaded.source_for(spec.key)
        items.append({"key": spec.key, "group": spec.group, "kind": spec.kind.name, "risk": spec.risk.name,
                      "apply": spec.apply.name, "choices": spec.choices if isinstance(spec.choices, tuple) else None,
                      "label": labels.render(spec.label.bind()) if spec.label else spec.key,
                      "searchLabel": spec.label.fallback if spec.label else "", "source": src.layer.name,
                      "value": redact(value, spec.key), "private": bool(PRIVATE.search(spec.key)),
                      "default": redact(getattr(defaults, field), spec.key),
                      "workdir": spec.workdir_merge.name})
    options = themes.catalog()
    for item in items:
        if item["key"] == "ui.theme":
            item["choices"] = options["builtin"] + options["user"]
    return {"fields": items, "revision": revision(user_settings_path()), "path": str(user_settings_path()),
            "marker": KEEP}


def write_settings(req):
    require_confirm(req)
    fresh(req, revision(user_settings_path()))
    raw_updates = req.get("updates")
    if raw_updates is None:
        raw_updates = {}
    elif not isinstance(raw_updates, dict):
        raise ValueError("设置更新参数必须是对象。")
    raw_removed = req.get("remove")
    if raw_removed is None:
        removed = []
    elif not isinstance(raw_removed, (list, tuple)) or any(not isinstance(k, str) for k in raw_removed):
        raise ValueError("移除设置项参数必须是字符串列表。")
    else:
        removed = list(raw_removed)
    raw_cleanup = req.get("cleanup")
    if raw_cleanup is None:
        raw_cleanup = []
    elif not isinstance(raw_cleanup, (list, tuple)):
        raise ValueError("清理确认参数格式无效。")

    by_key = {spec.key: field for field, spec in specs_by_field(Settings).items() if spec.persist}
    valid = set(by_key)
    updates = {}
    loaded_settings = None
    for k, v in raw_updates.items():
        if not isinstance(k, str) or k not in valid:
            raise ValueError("有无效或重复的设置项。")
        if v == KEEP:
            continue
        if _contains_keep(v):
            if loaded_settings is None:
                loaded_settings = load_settings().settings
            v = restore(v, getattr(loaded_settings, by_key[k], None))
        updates[k] = v
    if not valid.issuperset(removed) or set(removed) & set(updates):
        raise ValueError("有无效或重复的设置项。")

    cleanup_items = []
    for entry in raw_cleanup:
        if not isinstance(entry, (list, tuple)) or len(entry) != 2:
            raise ValueError("清理确认参数格式无效。")
        days, folder = entry
        if isinstance(days, bool):
            raise ValueError("清理确认参数格式无效。")
        try:
            cleanup_items.append((int(days), str(folder)))
        except (TypeError, ValueError):
            raise ValueError("清理确认参数格式无效。") from None
    confirmation = tuple(cleanup_items)

    result = persist(updates, remove=removed, confirmed_idle_cleanup=confirmation or None,
                     review_unavailable_cleanup=True)
    if result.cleanup_confirmation:
        return {"cleanup": result.cleanup_confirmation}
    if not result.ok:
        raise ValueError("iCode 拒绝此次设置变更 · " + ", ".join(
            k + " (" + getattr(v.reason, "name", "") + ")" for k, v in result.rejected.items()))
    return {"written": list(result.written), "removed": removed}


def merge(old, patch):
    result = deepcopy(old)
    for k, v in patch.items():
        result[k] = merge(old[k], v) if isinstance(v, dict) and isinstance(old.get(k), dict) else v
    return result


def agent_doc(profile):
    doc = asdict(AgentProfile(""))
    doc.pop("acp", None)
    doc["compaction"].pop("enabled", None)
    result = merge(doc, agents.profile_to_dict(profile))
    # Map-valued profile fields have replace, not overlay, semantics.
    result["approval"] = asdict(profile.approval)
    return result


def registry(kind):
    if kind == "agent":
        ar = AgentProfileRegistry()
        ar.load_all_readonly()
        return ar
    if kind == "model":
        mr = ModelProfileRegistry()
        mr.load_all()
        return mr
    raise ValueError("配置类型无效。")


def get_profile(reg, key):
    value = reg.get(key)
    if value is None or getattr(value, "acp", None):
        raise ValueError("找不到可编辑的原生配置。")
    return value


def profiles(app, chat):
    from chrys.service.profiles.agents.schema import DEFAULT_SUB_AGENT_CONCURRENCY
    from chrys.service.tools.packs import BUILTIN_PACKS
    from engine import is_synthetic_model_id
    mr, ar = registry("model"), registry("agent")
    return {"agent": chat.preset, "model": chat.model, "defaultAgent": app.default_agent,
            "defaultModel": app.default_model, "marker": KEEP,
            "toolPacks": [pack.id for pack in BUILTIN_PACKS if pack.title],
            "childLimit": DEFAULT_SUB_AGENT_CONCURRENCY,
            "agents": [{"key": a.name, "id": a.id, "name": a.display_name or a.name,
                        "description": a.description, "builtin": ar.is_builtin(a.name),
                        "subOnly": a.sub_agent_only, "model": a.model.profile_id,
                        "tools": a.tools.builtins, "mcp": [m.name for m in a.tools.mcp]}
                       for a in ar.list_profiles(include_sub_agent_only=True) if not a.acp],
            "models": [{"key": m.id, "id": m.id, "name": m.name, "provider": m.provider, "model": m.model_id,
                        "vision": m.vision, "selectable": is_model_profile_selectable(m),
                        "context": m.max_context_tokens, "style": m.api_style}
                       for m in mr.list_profiles() if not is_synthetic_model_id(m.id)],
            "providers": sorted(VALID_PROVIDERS), "styles": sorted(VALID_API_STYLES),
            "thinking": sorted(VALID_THINKING_BLOCK_BINDINGS)}


def profile_data(reg, kind, key):
    if key:
        profile = get_profile(reg, key)
        data = agent_doc(profile) if kind == "agent" else asdict(profile)
    elif kind == "agent":
        data = agent_doc(AgentProfile(name="", id=uuid4().hex[:12]))
    else:
        data = asdict(ModelProfile(id="", name=""))
    return data


def editor(req):
    kind, key = req["type"], req.get("key", "")
    reg = registry(kind)
    data = profile_data(reg, kind, key)
    builtin = kind == "agent" and reg.is_builtin(key)
    if req.get("copy") and key:
        if kind == "agent":
            copy = reg.clone(get_profile(reg, key))
            data.update(name=copy.name, id=copy.id, display_name=copy.display_name)
        else:
            data.update(id=key+"-copy", name=data["name"]+" copy", api_key="", http_headers="")
            if sensitive("base_url", data["base_url"]):
                data["base_url"] = ""
        data = replace_markers(redact(data))
        builtin, key = False, ""
    return {"data": redact(data), "revision": version(data) if key else "new", "builtin": builtin,
            "key": key, "type": kind, "marker": KEEP}


def replace_markers(value):
    if value == KEEP:
        return ""
    if isinstance(value, dict):
        return {k: replace_markers(v) if v != KEEP else ({} if k in ("env", "headers") else [] if k == "args" else "")
                for k,v in value.items()}
    if isinstance(value, list):
        return [replace_markers(v) for v in value if v != KEEP]
    return value


def check_json(data, field):
    if not data.get(field):
        return {}
    try:
        fields = json.loads(data[field])
        if not isinstance(fields, dict):
            raise ValueError()
    except (TypeError, ValueError):
        raise ValueError(field + " 需要 JSON 对象。") from None
    return fields


def parse(kind, data):
    if kind == "model":
        check_json(data, "http_headers")
        check_json(data, "chat_options")
        if data.get("base_url"):
            url = urlsplit(data["base_url"])
            if url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.password is not None:
                raise ValueError("模型 URL 需要完整的 HTTP 或 HTTPS 地址。")
        try:
            profile = parse_model_mapping(deepcopy(data), Path("model.yaml"))
        except Exception:
            raise ValueError("请检查模型 ID、显示名、接口和参数。") from None
        if not is_model_profile_selectable(profile):
            raise ValueError("请填写可用的模型 ID、名称、提供商和参数。")
        for key in ("max_context_tokens", "max_output_tokens", "http_connect_timeout", "http_read_timeout",
                    "http_max_retries", "provider", "api_style", "thinking_block_binding"):
            if key in data and data[key] != getattr(profile, key):
                raise ValueError("iCode 不接受该字段的值 · " + key)
        return profile
    if "acp" in data:
        raise ValueError("这里只能管理 iCode 原生 Agent。")
    try:
        profile = parse_agent_mapping(deepcopy(data), Path("agent.yaml"))
    except Exception as exc:
        raise ValueError("无效的 Agent 配置 · " + str(getattr(exc, "field", "") or type(exc).__name__)) from None
    if not profile.id:
        profile.id = uuid4().hex[:12]
    if len(profile.tools.mcp) != len(data.get("tools", {}).get("mcp", [])):
        raise ValueError("iCode 无法加载这些 MCP 服务。请检查名称、命令和传输类型。")
    if len(profile.sub_agents.agents) != len(data.get("sub_agents", {}).get("agents", [])):
        raise ValueError("iCode 无法加载这些子 Agent。请检查名称和引用。")
    if len(profile.skills.inline) != len(data.get("skills", {}).get("inline", [])):
        raise ValueError("iCode 无法加载这些内联技能。请检查名称和说明。")
    return profile


def checked_profile(req):
    kind, key = req["type"], req.get("key", "")
    reg = registry(kind)
    current = profile_data(reg, kind, key) if key else {}
    fresh(req, version(current) if key else "new")
    data = restore(req["data"], current)
    if not isinstance(data, dict):
        raise ValueError("配置需要是一个对象。")
    allowed = profile_data(reg, kind, "")
    if set(data) - set(allowed):
        raise ValueError("请移除未知配置字段。")
    if key and (data.get("id") != current["id"] or kind == "agent" and data.get("name") != key):
        raise ValueError("编辑时不能改变已有配置的标识，可使用复制创建独立配置。")
    profile = parse(kind, data)
    return reg, profile


def edit_profile(req):
    require_confirm(req)
    reg, profile = checked_profile(req)
    kind, key = req["type"], req.get("key", "")
    agent = kind == "agent"
    target = profile.name if agent else profile.id
    if is_windows_reserved_name(target):
        raise ValueError("配置名称不能使用 Windows 保留设备名，请更换标识。")
    if not key:
        keys = reg.list_names() if agent else reg.list_ids()
        if any(k.casefold() == target.casefold() for k in keys) or (agent and reg.get_by_id(profile.id)):
            raise ValueError("同名配置或 ID 已存在。")
    path = reg.directory / (target + ".yaml")
    if not key and path.exists() or path.is_symlink():
        raise ValueError("目标文件已存在或为链接，请更换标识。")
    if agent:
        if key and reg.is_builtin(key):
            previous = get_profile(reg, key)
            if (profile.instructions != previous.instructions or
                    profile.compaction.last_words_template != previous.compaction.last_words_template):
                raise ValueError("内置指令由 iCode 管理，请先复制为自定义 Agent。")
        reg.save(profile)
    else:
        if req.get("addPromptCache") is True:
            from chrys.service.profiles.models.options import (
                lacks_anthropic_prompt_cache_option,
                with_anthropic_prompt_cache_option,
            )
            if not lacks_anthropic_prompt_cache_option(profile):
                raise ValueError("当前模型无需添加提示缓存参数。")
            options = json.loads(profile.chat_options or "{}")
            options["extra_body"] = with_anthropic_prompt_cache_option(options.get("extra_body"))
            profile.chat_options = json.dumps(options, ensure_ascii=False)
        paths = reg.source_paths(target)
        if len(paths) > 1:
            raise ValueError("同一模型存在多个配置文件，请先在 iCode 中消除重复项。")
        if paths:
            path = paths[0]
        if path.parent != reg.directory or path.is_symlink():
            raise ValueError("模型来源不可直接编辑。")
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_owner_only_text(path, dump_yaml(models.profile_to_dict(profile)))
    return {"key": target}


def manage(req):
    require_confirm(req)
    kind, key = req["type"], req["key"]
    reg = registry(kind)
    fresh(req, version(profile_data(reg, kind, key)))
    if kind == "agent":
        if req.get("reset"):
            if not reg.is_builtin(key):
                raise ValueError("只有内置 Agent 支持恢复默认。")
            reg.save(reg.build_builtin_reset(key))
            return {"reset": key}
        if reg.is_builtin(key):
            raise ValueError("不能删除内置 Agent。")
        refs = reg.profiles_referencing(key)
        if refs:
            raise ValueError("存在子 Agent 引用 · " + ", ".join(p.name for p in refs))
        if not agents.delete_profile(key):
            raise ValueError("没有可删除的用户配置文件。")
    else:
        if req.get("reset"):
            raise ValueError("只有内置 Agent 支持恢复默认。")
        paths = reg.source_paths(key)
        if not paths or len(paths) > 1:
            raise ValueError("模型没有唯一的原生用户配置文件。")
        if not models.delete_profile(key, path=paths[0]):
            raise ValueError("无法删除用户模型。")
    return {"deleted": key}


def _prepare_discovery_snapshot(req):
    from chrys.service.llm.model_list import ConnectionSnapshot
    reg = registry("model")
    key = req.get("key")
    original = profile_data(reg, "model", key) if key else {}
    fresh(req, version(original) if key else "new")
    data = restore(req["data"], original)
    if not isinstance(data, dict):
        raise ValueError("模型配置需要是一个对象。")
    provider = data.get("provider")
    if not isinstance(provider, str) or provider not in VALID_PROVIDERS:
        raise ValueError("请选择有效的模型提供商。")
    base_url = data.get("base_url") or ""
    if base_url:
        url = urlsplit(base_url)
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.password is not None:
            raise ValueError("模型 URL 需要完整的 HTTP 或 HTTPS 地址。")
    return ConnectionSnapshot(
        provider=provider, base_url=base_url,
        api_key=data.get("api_key", ""), http_headers=check_json(data, "http_headers"),
        extra_headers=check_json(data, "chat_options").get("extra_headers", {}),
        verify_ssl=data.get("verify_ssl", True), bypass_proxy=data.get("bypass_proxy", False),
        connect_timeout=data.get("http_connect_timeout", 10))


async def discover_models(req):
    from chrys.service.llm.model_list import discover_models as discover
    require_confirm(req)
    if req.get("type") != "model":
        raise ValueError("请选择模型。")
    connection = await asyncio.to_thread(_prepare_discovery_snapshot, req)
    timeout = positive_float_env("DSH_ICODE_DISCOVER_TIMEOUT_SECONDS", 30.0, minimum=0.001)
    try:
        # W2/P1-09: server-side total ceiling, independent of client abort.
        async with asyncio.timeout(timeout):
            found = await discover(connection)
    except TimeoutError:
        raise ValueError(f"发现模型超过 {timeout:g} 秒，已停止等待；请检查服务地址与网络后重试。") from None
    return {"items": [m.id for m in found.models], "unreachable": found.unreachable, "auth": found.auth_rejected}


async def check_connection(req, chat):
    """Use the same one-shot probes as iCode's native profile editors."""
    from chrys.service.profiles.models.options import effective_chat_options
    require_confirm(req)
    _, profile = await asyncio.to_thread(checked_profile, req)
    server = None
    if req["type"] == "agent":
        server = next((s for s in profile.tools.mcp if s.name == req.get("server")), None)
        if server is None:
            raise ValueError("未找到需要测试的 MCP 服务。")
    start = asyncio.get_running_loop().time()
    result = {}
    try:
        async with asyncio.timeout(30):
            if server:
                from chrys.service.mcp.adapter import MCPAdapter
                from chrys.service.tools.names import chrys_reserved_tool_names
                adapter = MCPAdapter(stdio_cwd=chat.cwd, reserved_tool_names=chrys_reserved_tool_names())
                report = await adapter.test_connection(server)
                result.update(server=redact(asdict(report)))
            else:
                from chrys.foundation.util.chrys_headers import RequestRole
                from chrys.kernel import Message
                from chrys.service.llm.clients import scoped_client
                from chrys.service.llm.one_shot import get_final_response
                profile.http_max_retries = 0
                async with scoped_client(profile, request_role=RequestRole.MODEL_TEST) as client:
                    await get_final_response(client, [Message("user", ["Reply with OK."])], stream=profile.stream,
                        options={"model": profile.model_id, **(effective_chat_options(profile) or {})},
                        timeout=profile.http_read_timeout)
                result.update(model=profile.model_id, provider=profile.provider)
    except TimeoutError:
        raise ValueError("连接测试超过 30 秒。") from None
    except Exception as exc:
        # Provider errors may contain headers, credentials or a full URL.
        code = getattr(exc, "status_code", None)
        summary = type(exc).__name__ + (f" · HTTP {code}" if isinstance(code, int) else "")
        raise ValueError("连接测试失败 · " + summary) from None
    return {**result, "milliseconds": round((asyncio.get_running_loop().time() - start)*1000)}


def prompt_cache(req):
    from chrys.service.profiles.models.options import (
        lacks_anthropic_prompt_cache_option,
    )
    if req.get("type") != "model":
        raise ValueError("请选择模型。")
    _, profile = checked_profile(req)
    return {"offer": lacks_anthropic_prompt_cache_option(profile)}


def mcp_import(req, chat, apply=False):
    """iCode's local importers. Return a sanitized preview, re-read on save."""
    from chrys.service.mcp.importers import IMPORT_SOURCES, ImportContext
    sources = {src.source_id: src for src in IMPORT_SOURCES}
    if not apply and not req.get("source"):
        return {"sources": [[key, src.display_name] for key, src in sources.items()]}
    require_confirm(req)
    if req.get("source") not in sources:
        raise ValueError("请选择可用的 MCP 来源。")
    source = sources[req["source"]]
    ctx = ImportContext.current(chat.cwd)
    if not source.detect(ctx):
        raise ValueError("没有找到该应用的用户级 MCP 配置。")
    result = source.discover(ctx)
    reg = registry("agent")
    agent = get_profile(reg, req["key"])
    data = agent_doc(agent)
    current = version(data)
    names = {s.name for s in agent.tools.mcp}
    rows = []
    available = {}
    for candidate in result.candidates:
        config = candidate.config
        if config:
            cfg = asdict(config)
            cfg["enabled"] = False
            uid = version([source.source_id, candidate.source_path, cfg, current])
            if config.name not in names:
                available[uid] = cfg
        else:
            uid = ""
        rows.append({"name": candidate.name, "source": candidate.source_path, "id": uid,
                     "conflict": bool(config and config.name in names), "transport": candidate.transport,
                     "problem": str(candidate.problem or ""), "field": candidate.problem_field,
                     "warnings": [str(w) for w in candidate.warnings],
                     "preview": redact(cfg) if config else None})
    if not apply:
        return {"items": rows, "errors": len(result.source_errors), "revision": current}
    fresh(req, current)
    selected = req.get("selected", [])
    if not selected or any(key not in available for key in selected):
        raise ValueError("请重新预览并选择可以导入的 MCP 服务。")
    for uid in selected:
        cfg = available[uid]
        if cfg["name"] in names:
            raise ValueError("存在重名的 MCP 服务。")
        names.add(cfg["name"])
        data["tools"]["mcp"].append(cfg)
    return edit_profile({"key": req["key"], "data": data, "type": "agent",
                         "confirm": True, "revision": current})


class Configuration:
    def __init__(self, app):
        self.app = app
        self.lock = asyncio.Lock()

    async def apply_live(self, changed):
        # iCode keeps a settings handle per host. Read the effective layer
        # for each workdir, preserving command-line and workspace precedence.
        fields = {s.key: field for field, s in specs_by_field(Settings).items()
                  if s.key in changed and s.apply.name == "LIVE"}
        if not fields:
            return
        targets = [("chat", c, c.cwd) for c in list(self.app.chats.values()) if getattr(c, "host", None)]
        live_flows = getattr(getattr(self.app, "flows", None), "live", None) or {}
        targets.extend(("flow", f, f.cwd) for f in list(live_flows.values())
                       if getattr(f, "active", False) and getattr(f, "host", None))
        loaded = {}
        for kind, owner, cwd in targets:
            host = getattr(owner, "host", None)
            if not host or (kind == "flow" and not getattr(owner, "active", False)):
                continue
            if cwd not in loaded:
                effective = await asyncio.to_thread(load_settings, workdir=Path(cwd))
                loaded[cwd] = {field: getattr(effective.settings, field) for field in fields.values()}
            host = getattr(owner, "host", None)
            if not host or (kind == "flow" and not getattr(owner, "active", False)):
                continue
            engine = getattr(host, "engine", None)
            handle = getattr(engine, "settings_handle", None) if engine is not None else None
            if handle is None:
                continue
            try:
                handle.override(**loaded[cwd])
                handle.confirm_written({k: loaded[cwd][v] for k, v in fields.items()})
            except (AttributeError, RuntimeError):
                continue

    async def _refresh_updated_model_chats(self, updated_key=None):
        effort_prefix = f"__effort__:{updated_key}:" if isinstance(updated_key, str) and updated_key else ""
        for chat in list(self.app.chats.values()):
            if getattr(chat, "running", False) or getattr(chat, "host", None) is None:
                continue
            chat_model = getattr(chat, "model", None)
            is_effort_variant = bool(
                effort_prefix and isinstance(chat_model, str) and chat_model.startswith(effort_prefix),
            )
            if updated_key and chat_model != updated_key and not is_effort_variant:
                continue
            host = getattr(chat, "host", None)
            engine = getattr(host, "engine", None) if host is not None else None
            active_profile = getattr(engine, "active_model_profile", None) if engine is not None else None
            target_profile = self.app.models.get(chat_model)
            if not is_effort_variant and (target_profile is None or active_profile == target_profile):
                continue
            chat_lock = getattr(chat, "lock", None)
            try:
                if chat_lock is not None:
                    if chat_lock.locked():
                        continue
                    async with chat_lock:
                        if getattr(chat, "running", False) or getattr(chat, "host", None) is None:
                            continue
                        cur_model = getattr(chat, "model", None)
                        cur_effort = bool(
                            effort_prefix and isinstance(cur_model, str) and cur_model.startswith(effort_prefix),
                        )
                        cur_engine = getattr(chat.host, "engine", None)
                        cur_active = getattr(cur_engine, "active_model_profile", None) if cur_engine is not None else None
                        cur_target = self.app.models.get(cur_model)
                        if not cur_effort and (cur_target is None or cur_active == cur_target):
                            continue
                        if cur_effort and updated_key in self.app.models:
                            from engine import resolve_effort_profile
                            effort = cur_model[len(effort_prefix):]
                            if effort:
                                resolve_effort_profile(self.app, updated_key, effort)
                        await chat.shutdown()
                else:
                    if is_effort_variant and updated_key in self.app.models:
                        from engine import resolve_effort_profile
                        effort = chat_model[len(effort_prefix):]
                        if effort:
                            resolve_effort_profile(self.app, updated_key, effort)
                    await chat.shutdown()
            except Exception as exc:
                debug = getattr(self.app, "debug", None)
                if callable(debug):
                    debug(
                        "Failed to refresh idle chat host after model profile save:",
                        type(exc).__name__,
                        str(exc)[:160],
                    )

    async def command(self, action, req):
        if _UNLOCKED_CONFIG_ACTIONS.has(action):
            return await _UNLOCKED_CONFIG_ACTIONS.dispatch(action, self, req)
        async with self.lock:
            if _LOCKED_READ_CONFIG_ACTIONS.has(action):
                return await _LOCKED_READ_CONFIG_ACTIONS.dispatch(action, self, req)
            if _LOCKED_WRITE_CONFIG_ACTIONS.has(action):
                result = await _LOCKED_WRITE_CONFIG_ACTIONS.dispatch(action, self, req)
                if action == "saveSettings" and isinstance(result, dict) and "cleanup" in result:
                    return result
                await self.app.reload_catalogs()
                if action == "saveProfile" and req.get("type") == "model":
                    await self._refresh_updated_model_chats(
                        result.get("key") if isinstance(result, dict) else None,
                    )
                for c in self.app.chats.values():
                    c.refresh_choices()
                return result
            raise ValueError("未知设置操作。")


_UNLOCKED_CONFIG_ACTIONS = ActionRouter()
_LOCKED_READ_CONFIG_ACTIONS = ActionRouter()
_LOCKED_WRITE_CONFIG_ACTIONS = ActionRouter()


@_UNLOCKED_CONFIG_ACTIONS.handle("discoverModels")
async def _cfg_discover_models(_cfg, req):
    return await discover_models(req)


@_UNLOCKED_CONFIG_ACTIONS.handle("checkConnection")
async def _cfg_check_connection(cfg, req):
    chat = await resolve_chat_or_fallback(cfg.app, req)
    return await check_connection(req, chat)


@_UNLOCKED_CONFIG_ACTIONS.handle("promptCache")
async def _cfg_prompt_cache(_cfg, req):
    return await asyncio.to_thread(prompt_cache, req)


@_LOCKED_READ_CONFIG_ACTIONS.handle("themes")
async def _cfg_themes(cfg, req):
    import themes
    chat = await resolve_chat_or_fallback(cfg.app, req)
    return await asyncio.to_thread(themes.command, req, chat.cwd)


@_LOCKED_READ_CONFIG_ACTIONS.handle("mcpImportPreview")
async def _cfg_mcp_preview(cfg, req):
    chat = await resolve_chat_or_fallback(cfg.app, req)
    return await asyncio.to_thread(mcp_import, req, chat)


@_LOCKED_READ_CONFIG_ACTIONS.handle("profiles")
async def _cfg_profiles(cfg, req):
    chat = await resolve_chat_or_fallback(cfg.app, req)
    return await asyncio.to_thread(profiles, cfg.app, chat)


@_LOCKED_READ_CONFIG_ACTIONS.handle("editor")
async def _cfg_editor(_cfg, req):
    return await asyncio.to_thread(editor, req)


@_LOCKED_READ_CONFIG_ACTIONS.handle("settings")
async def _cfg_settings(cfg, req):
    chat = await resolve_chat_or_fallback(cfg.app, req)
    info = await asyncio.to_thread(settings_info, chat.cwd)
    info.update(agents=list(cfg.app.agents), models=cfg.app.model_options(),
                defaultModel=cfg.app.default_model, sessionModel=chat.model)
    return info


@_LOCKED_WRITE_CONFIG_ACTIONS.handle("saveSettings")
async def _cfg_save_settings(cfg, req):
    result = await asyncio.to_thread(write_settings, req)
    if "cleanup" not in result:
        await cfg.apply_live(set(result["written"]) | set(result["removed"]))
    return result


@_LOCKED_WRITE_CONFIG_ACTIONS.handle("saveProfile")
async def _cfg_save_profile(_cfg, req):
    return await asyncio.to_thread(edit_profile, req)


@_LOCKED_WRITE_CONFIG_ACTIONS.handle("mcpImport")
async def _cfg_mcp_import(cfg, req):
    chat = await resolve_chat_or_fallback(cfg.app, req)
    return await asyncio.to_thread(mcp_import, req, chat, True)


def _flow_uses_profile(flow, *, is_agent: bool, key: str) -> bool:
    if not getattr(flow, "active", False):
        return False
    host = getattr(flow, "host", None)
    engine = getattr(host, "engine", None) if host is not None else None
    manifest = getattr(flow, "manifest", None)
    if is_agent:
        if getattr(flow, "preset", None) == key or getattr(flow, "agent", None) == key:
            return True
        if host is not None and getattr(host, "_profile_selector", None) == key:
            return True
        agent_profile = getattr(engine, "agent_profile", None) if engine is not None else None
        if agent_profile is not None and key in (getattr(agent_profile, "name", None), getattr(agent_profile, "id", None)):
            return True
        if isinstance(manifest, dict):
            if key in (manifest.get("agent"), manifest.get("profile")):
                return True
            for node in manifest.get("nodes") or ():
                if isinstance(node, dict) and key in (node.get("agent"), node.get("agent_id"), node.get("profile")):
                    return True
        return False
    if getattr(flow, "model", None) == key:
        return True
    active_model = getattr(engine, "active_model_profile", None) if engine is not None else None
    if active_model is not None and getattr(active_model, "id", None) == key:
        return True
    wf_model = getattr(getattr(host, "_workflow_selection", None), "model", None) if host is not None else None
    if wf_model is not None and getattr(wf_model, "profile_id", None) == key:
        return True
    if isinstance(manifest, dict):
        if key in (manifest.get("model"), manifest.get("model_profile_id")):
            return True
        for node in manifest.get("nodes") or ():
            if isinstance(node, dict) and key in (node.get("model"), node.get("model_profile_id")):
                return True
    return False


@_LOCKED_WRITE_CONFIG_ACTIONS.handle("removeProfile")
async def _cfg_remove_profile(cfg, req):
    app = cfg.app
    is_agent = req.get("type") == "agent"
    key = req.get("key")
    reset_builtin = is_agent and req.get("reset") is True and (await asyncio.to_thread(registry, "agent")).is_builtin(key)
    if not reset_builtin:
        if key == (app.default_agent if is_agent else app.default_model):
            raise ValueError("请先更换默认配置。")
        if any((c.host or c.running) and key == (c.preset if is_agent else c.model)
               for c in app.chats.values()):
            raise ValueError("请先切换正在使用此配置的会话。")
        live_flows = getattr(getattr(app, "flows", None), "live", None) or {}
        if any(_flow_uses_profile(f, is_agent=is_agent, key=key) for f in live_flows.values()):
            raise ValueError("请先等待正在使用此配置的工作流运行结束。")
    return await asyncio.to_thread(manage, req)
