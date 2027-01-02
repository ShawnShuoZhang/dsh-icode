"""Read iCode's native session reports without exporting provider credentials."""
import i18n
import asyncio
from base64 import b64encode
from dataclasses import asdict
from datetime import date
from io import BytesIO
import json
from math import lcm
import re

from chrys.service.analytics.usage_report import load_usage_report
from chrys.service.trajectory.session import trajectory_events_path
from helpers import scrub_secret_text, to_plain

_RUNTIME_SENSITIVE_KEY_RE = re.compile(
    r"(?:^|[_.-])(?:api[_-]?key|headers|extra[_-]?headers|http[_-]?headers|"
    r"authorization|token|secret|password|passwd|credential|cookie)(?:$|[_.-])",
    re.IGNORECASE,
)


def summary(values):
    return {**asdict(values), "new_tokens": values.new_tokens, "speed": values.speed, "cache_hit": values.cache_hit}


def usage(app, req):
    report = load_usage_report(app.store, profile_names={k: v.name for k, v in app.models.items()})
    start = date.fromisoformat(req["start"]) if req.get("start") else report.first_day or report.today
    end = date.fromisoformat(req["end"]) if req.get("end") else report.today
    if start > end:
        raise ValueError("开始日期不能晚于结束日期")
    data = report.summarize(start, end)
    hours = [0]*24
    for item in report.calls:
        if start <= item.day <= end:
            hours[item.hour] += item.new_input + item.output

    def groups(items):
        return [{"label": key, **summary(vals)} for key, vals in
                sorted(items.items(), key=lambda item: -item[1].new_tokens)]

    models = {(m.model + (" · " + m.profile if m.profile else "")): v for m, v in data.models.items()}
    return {"start": start.isoformat(), "end": end.isoformat(), "today": report.today.isoformat(),
            "total": summary(data.total), "models": groups(models), "profiles": groups(data.profiles),
            "workdirs": groups(data.workdirs), "sources": groups(data.sources), "errors": report.unreadable_logs,
            "days": {d.isoformat(): val for d, val in sorted(report.new_tokens_by_day.items())},
            "hours": hours}


def dashboard(analysis):
    """Project iCode's measured critical paths. Never add overlapping tool spans."""
    from chrys.service.analytics.export import _finding, _overview

    insights = analysis.insights
    return {
        "overview": _overview(analysis.overview),
        "turns": [{"number": turn.turn_number, "metrics": _overview(turn),
                   "retries": max(0, len(turn.attempts) - 1),
                   "tools": turn.critical_tool_contributions_ns,
                   "servers": turn.server_critical_contributions_ns,
                   "precision": turn.action_projection_precision}
                  for turn in analysis.turns],
        "findings": [_finding(row, include_sensitive=False) for row in analysis.findings],
        "tools": [{"label": row.tool_name or row.tool_kind, "calls": row.calls,
                   "median": asdict(row.p50_ns), "p95": asdict(row.p95_ns)}
                  for row in insights.tools.rows] if insights else [],
        "servers": [{"label": row.server_name, "calls": row.calls,
                     "median": asdict(row.p50_ns), "p95": asdict(row.p95_ns)}
                    for row in insights.mcp.rows] if insights else [],
        "skills": [{"label": row.skill_name, "calls": row.load_count, "turns": row.turn_count}
                   for row in insights.skills.rows] if insights else [],
        "incomplete": analysis.diagnostics.integrity_unresolved,
    }


def analyze(path, fmt):
    from chrys.service.analytics import TrajectoryAnalyzer, AnalysisAvailability
    from chrys.service.analytics.export import analysis_json, findings_csv, turns_csv, perfetto_trace
    analyzer = TrajectoryAnalyzer()
    analysis = analyzer.load(path)
    if analysis.availability is not AnalysisAvailability.AVAILABLE:
        raise ValueError(analysis.read_error or "当前会话还没有可分析的原生轨迹")
    if fmt == "dashboard":
        return dashboard(analysis)
    if fmt in ("json", "perfetto"):
        exporter = analysis_json if fmt == "json" else perfetto_trace
        text = json.dumps(exporter(analysis, analyzer.counter_samples(), include_sensitive=False),
                          ensure_ascii=False, indent=2)
    elif fmt == "csv":
        text = turns_csv(analysis)
    elif fmt == "findings-csv":
        text = findings_csv(analysis, include_sensitive=False)
    else:
        raise ValueError("未知导出格式")
    return {"format": fmt, "content": text, "incomplete": analysis.diagnostics.integrity_unresolved}


async def trace(store, sid, req):
    if req.get("format") == "session":
        from archive_view import read_archive
        return await asyncio.to_thread(read_archive, store, sid, req)
    if not sid:
        return {"turns": [], "available": False}
    from chrys.app.cli.trajectory import _turns_export_payload
    folder = store.session_dir(sid)
    if req.get("format") and req["format"] != "turns":
        return await asyncio.to_thread(analyze, trajectory_events_path(folder), req["format"])
    data = await _turns_export_payload(folder)
    if req.get("format") == "turns":
        return {"content": json.dumps(data, ensure_ascii=False, indent=2), "format": "turns"}
    return {**data, "available": trajectory_events_path(folder).is_file()}


def buddy_frame(species, index=0, blink=False):
    # Use the installed renderer so custom artwork works too. No sprites
    # are bundled in the plugin.
    from chrys.app.features.buddy.pixel_sprites import build_pixel_frame

    stream = BytesIO()
    build_pixel_frame(species, index, blink).save(stream, format="PNG")
    return "data:image/png;base64," + b64encode(stream.getvalue()).decode("ascii")


def buddy_animation(species):
    from chrys.app.features.buddy.animation import (
        IDLE_FRAME_COUNT, _BLINK_EVERY_TICKS, _TEMPERAMENTS, get_idle_frame, get_pet_frame,
    )
    from chrys.app.tui.widgets.sidebar.buddy import _IDLE_TICK_SECONDS, _PETTING_FPS, _PETTING_SECONDS

    # Blink and posture have independent clocks. Serialize one full cycle
    # of indices, rendering each distinct pose only once per snapshot.
    rhythm = _TEMPERAMENTS[species]
    period = lcm(rhythm.rest_ticks + 2 * rhythm.hold_ticks, _BLINK_EVERY_TICKS)
    poses = {}

    def frame(index, blink=False):
        return poses.setdefault((index, blink), len(poses))

    idle = [frame(*get_idle_frame(species, tick)) for tick in range(period)]
    pet = [frame(get_pet_frame(tick)) for tick in range(IDLE_FRAME_COUNT)]
    return {"frames": [buddy_frame(species, *key) for key in poses],
            "idle": idle, "idleMs": round(1000 * _IDLE_TICK_SECONDS),
            "pet": pet, "petMs": round(1000 / _PETTING_FPS), "petDuration": round(1000 * _PETTING_SECONDS)}


def buddy_pet_xp(entry):
    """Explain the native cumulative allowance without maintaining a second XP counter."""
    try:
        from chrys.app.features.buddy.progression import PETS_COUNTED_PER_TURN, XP_PER_PET, earned_xp
    except ImportError:
        return None
    turns, pets = entry.record.turns, entry.record.pets
    total = earned_xp(turns, pets)
    limit = PETS_COUNTED_PER_TURN * (turns + 1)
    return {"limit": limit, "perTurn": PETS_COUNTED_PER_TURN, "perPet": XP_PER_PET,
            "counted": min(pets, limit), "total": total,
            "lastPet": total - earned_xp(turns, max(0, pets - 1))}


def buddy_status(entry):
    if not entry:
        return {"name": "", "muted": False, "level": 0, "species": ""}
    animation = None
    try:
        animation = buddy_animation(entry.species)
        icon = animation["frames"][0]
    except (ImportError, AttributeError, KeyError, OSError, ValueError, RuntimeError, TypeError):
        # A different iCode release may still have a static renderer.
        try:
            icon = buddy_frame(entry.species)
        except (ImportError, AttributeError, KeyError, OSError, ValueError, RuntimeError, TypeError):
            icon = ""
    return {"name": entry.display_name, "rawName": entry.name, "level": entry.level,
            "muted": entry.muted, "shiny": entry.shiny, "species": entry.species.value,
            "traits": {k.value: v for k, v in entry.traits.items()}, "rarity": entry.rarity.value,
            "icon": icon, "animation": animation,
            "turns": entry.record.turns, "pets": entry.record.pets,
            "petXp": buddy_pet_xp(entry), **asdict(entry.progress)}


def buddy_reply_ui(entry, render):
    """Use the installed TUI's localized lines and notification lifetimes."""
    from chrys.app.tui.buddy_messages import BUDDY_TITLE, THINKING_LINES
    from chrys.app.tui.buddy_reply import _ANSWER_TOAST_SECONDS, _THINKING_TOAST_SECONDS

    return {"title": render(BUDDY_TITLE.bind()),
            "thinking": [render(line.bind(name=entry.display_name)) for line in THINKING_LINES],
            "thinkingMs": _THINKING_TOAST_SECONDS * 1000, "answerMs": _ANSWER_TOAST_SECONDS * 1000}


def buddy(args, quiet=False):
    from chrys.app.features.buddy.actions import current_buddy, record_pet
    from chrys.app.features.buddy.commands import handle_buddy_command, buddy_card, split_command
    render = i18n.render
    # The native sidebar still counts a pat when notifications are muted.
    # The slash command has a distinct refusal in that case.
    entry = record_pet() if quiet else None
    if entry:
        msg, severity = i18n.translate("已记录抚摸，伙伴已静音。"), "information"
    else:
        msg, severity = handle_buddy_command(args, render=render)
        entry = current_buddy()
    result = {"message": msg if isinstance(msg, str) else render(msg), "severity": severity,
              "petted": split_command(args)[0] == "pet" and severity == "information",
              "card": buddy_card(entry, render=render) if entry else "", **buddy_status(entry)}
    if entry:
        result.update(persona=render(entry.persona),
                      hatched=entry.record.hatched_at.astimezone().date().isoformat())
        try:
            result["replyUi"] = buddy_reply_ui(entry, render)
        except ImportError:
            pass  # Older iCode versions can still display and pet the buddy.
    return result


def saved_buddy_context(messages):
    """A cold Web chat can be visible without holding a live engine or a lock."""
    from types import SimpleNamespace
    from chrys.app.features.buddy import replies
    from chrys.service.state.serializers import deserialize_message
    spoken = []
    for row in reversed(messages):
        message = deserialize_message(row)
        if message.text and not replies._is_marker(message):
            spoken.append(message)
            if len(spoken) == replies._HISTORY_MESSAGES:
                break
    return replies._recent_conversation(SimpleNamespace(history_messages=list(reversed(spoken))))


async def buddy_answer(chat, buddy):
    """Use iCode's pet_reply when its foreground engine is this exact chat."""
    from chrys.app.features.buddy import replies
    from chrys.orchestration.engine.engine import get_current_engine

    engine = chat.host.engine if chat.host else None
    if engine is not None and get_current_engine() is engine:
        # pet_reply reads the foreground engine before its first await.
        async with asyncio.timeout(30):
            return await replies.pet_reply(buddy)

    # A background chat or released history must not borrow the process's
    # foreground conversation. Use the same iCode route explicitly scoped
    # to this chat, without changing the active engine for other windows.
    from chrys.foundation.i18n.formatting import format_message
    from chrys.foundation.util.chrys_headers import RequestRole
    from chrys.kernel import Message
    from chrys.service.llm.clients import scoped_client
    from chrys.service.llm.one_shot import get_final_response
    from chrys.service.llm.route_sessions import derive_llm_route_session_id
    from chrys.service.profiles.models.options import effective_chat_options
    from chrys.service.profiles.models.resolver import resolve_selectable_profile
    from chrys.service.profiles.models.schema import BoundModelProfile

    profile = engine.active_model_profile if engine else None
    profile = profile or chat.app.models.get(chat.model)
    settings = engine.settings if engine else chat.app.settings
    registry = engine.model_registry if engine else chat.app.model_registry
    if settings and settings.buddy_model_profile and registry:
        profile = resolve_selectable_profile(registry, settings.buddy_model_profile) or profile
    if isinstance(profile, BoundModelProfile) and engine is not None:
        from chrys.foundation.events.types import Warning
        notice = replies._BUDDY_NATIVE_MODEL.bind()
        await engine.event_bus.publish(Warning(session_id=engine.session_id, code="buddy_plugin_model",
                                               message=format_message(notice), display_message=notice))
    if not profile or isinstance(profile, BoundModelProfile):
        return ""
    sid = engine.session_id if engine else None
    history = replies._recent_conversation(engine) if engine is not None else ""
    if not engine and chat.native_id:
        stored = await chat.app.store.load_session_transcript(chat.native_id)
        if stored:
            history = await asyncio.to_thread(saved_buddy_context, stored.messages)
    prompt = replies._PROMPT.format(name=buddy.name, species=buddy.species.value,
                                    persona=format_message(buddy.persona))
    question = "You have just been petted."
    if history:
        question = f"The conversation so far:\n{history}\n\n{question}"
    route = derive_llm_route_session_id(sid, route_kind="buddy-reply", model_profile=profile) if sid else None
    async with asyncio.timeout(30):
        async with scoped_client(profile, request_role=RequestRole.PET, session_id=route,
                                 parent_session_id=sid, session_dir=engine.session_dir if engine else None) as client:
            answer = await get_final_response(
                client, [Message(role="system", contents=[prompt]), Message(role="user", contents=[question])],
                stream=profile.stream, options={"model": profile.model_id, **(effective_chat_options(profile) or {})},
                timeout=profile.http_read_timeout)
    text = (answer.text or "").strip()
    return replies._REPLY_MARK + " " + text if text else ""


async def _cleanup_reply_task(reply):
    if reply is None:
        return
    if not reply.done():
        reply.cancel()
        await asyncio.gather(reply, return_exceptions=True)
    elif not reply.cancelled():
        reply.exception()


def _scrub_runtime(value):
    if isinstance(value, str):
        return scrub_secret_text(value)
    if isinstance(value, list):
        return [_scrub_runtime(item) for item in value]
    if isinstance(value, dict):
        cleaned = {}
        for key, item in value.items():
            key_str = str(key)
            if key_str.lower() == "base_url":
                continue
            if _RUNTIME_SENSITIVE_KEY_RE.search(key_str):
                cleaned[key_str] = "[REDACTED]" if item else item
            else:
                cleaned[key_str] = _scrub_runtime(item)
        return cleaned
    return value


async def interact_buddy(app, req):
    from chrys.app.features.buddy.actions import current_buddy
    from chrys.app.features.buddy.commands import split_command
    from chrys.app.features.buddy.replies import reply_gate
    from helpers import resolve_chat_or_fallback

    raw_args = req.get("args")
    args = raw_args if isinstance(raw_args, str) else ""
    pet = split_command(args)[0] == "pet"
    quiet = pet and req.get("quiet") is True
    chat = None
    if pet:
        try:
            chat = await resolve_chat_or_fallback(app, req)
        except (KeyError, ValueError):
            chat = None
    if pet and not reply_gate.acquire(blocking=False):
        raise ValueError("伙伴正在想怎么回答，请稍等。")
    reply = None
    try:
        if pet and not quiet and chat is not None:
            entry = await asyncio.to_thread(current_buddy)
            if entry and not entry.muted:
                # As in the TUI, a slow save must not block the model request.
                reply = asyncio.create_task(buddy_answer(chat, entry))
        data = await asyncio.to_thread(buddy, args, quiet)
        if args:
            # Play the burst straight away. Model text is only returned to
            # the request origin, never broadcast to a different conversation.
            status = {k: v for k, v in data.items() if k not in ("message", "card")}
            # The initiating window already started the motion on click.
            if data["petted"] and isinstance(req.get("petId"), str):
                status["petId"] = req["petId"][:36]
            app.publish("$events", {"type": "emit", "event": "icode/buddy", "args": [status]})
        if data["petted"] and quiet:
            return {**data, "source": "muted"}
        if reply is not None and data["petted"]:
            data["source"] = "local"
            try:
                answer = await reply
                if isinstance(answer, str) and answer:
                    data.update(message=answer, source="model")
                elif answer:
                    data["message"] = i18n.native_render(answer)
            except Exception as exc:
                # handle_buddy_command already supplied a localized fallback.
                app.debug("Buddy local reply", type(exc).__name__)
        return data
    finally:
        try:
            await _cleanup_reply_task(reply)
        finally:
            if pet:
                reply_gate.release()


async def runtime(chat, tools):
    from commands import shortcuts
    from tools_bridge import public_name
    await chat.start()
    details = _scrub_runtime(to_plain(asdict(chat.host.engine.runtime_details)))
    if not isinstance(details, dict):
        details = {}
    return {"session": chat.native_id, "agent": chat.preset, "cwd": chat.cwd,
            "approval": chat.mode, "limit": chat.host.image_send_limit_bytes,
            "dsh_tools": [public_name(t["name"]) for t in chat.selected_tools(tools)],
            "dsh_children": [public_name(t["name"]) for t in tools if t["name"] in chat.child_tools],
            "shortcuts": [{"name": s.name, "description": s.description, "path": s.path,
                           "agent": s.agent, "model": s.model} for s in await shortcuts(chat)],
            **details}


def export_snapshot(chat):
    """Only the visible projection, without provider configuration or internal reasoning."""
    rows = []
    for record in chat.records:
        event = record["event"]
        data = event["data"]
        if event["type"] not in {"assistant/message", "user/message", "tool/result", "turn/end"}:
            continue
        message = data.get("message", data)
        if event["type"] == "turn/end":
            rows.append({"type": "end", "time": event["time"], "reason": data["reason"]})
        else:
            content = [p for p in message["content"] if p["type"] in {"text", "tool-call", "image", "file"}]
            if content:
                rows.append({"type": message["role"], "time": event["time"], "content": content})
    return {"sessionId": chat.id, "nativeId": chat.native_id, "title": chat.title, "model": chat.model,
            "agent": chat.preset, "stats": chat.values()["sessionStats"], "usage": dict(chat.tokens),
            "messages": rows}


def conversation_export(snapshot, zipped=False):
    import base64
    import io
    import zipfile
    lines = ["# " + (snapshot["title"] or "iCode")]
    roles = {key: i18n.translate(label) for key, label in {"user": "用户", "assistant": "助手", "tool": "工具"}.items()}
    for row in snapshot["messages"]:
        if row["type"] not in roles:
            continue
        body = []
        for block in row["content"]:
            if block["type"] == "text":
                body.append(block["text"])
            elif block["type"] == "tool-call":
                body.append(f"**{block['name']}**\n\n```json\n{block['arguments']}\n```")
            else:
                body.append(f"[{block['type']} · {block['attachment'].get('name', '')}]")
        lines.extend(["## " + roles[row["type"]], "\n\n".join(body)])
    text = "\n\n".join(lines) + "\n"
    if not zipped:
        return text
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("conversation.md", text)
        archive.writestr("session.json", json.dumps({k: v for k, v in snapshot.items() if k != "messages"},
                                                     ensure_ascii=False, indent=2))
        archive.writestr("messages.jsonl", "".join(json.dumps(row, ensure_ascii=False)+"\n"
                                                   for row in snapshot["messages"]))
    return base64.b64encode(stream.getvalue()).decode()
