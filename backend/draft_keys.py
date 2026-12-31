"""Use iCode's real keymaps in a headless editor. No provider or agent calls."""
import asyncio
import re
from uuid import uuid4

from chrys.app.tui.widgets.editor import MESSAGE_EDITOR_MAX_CHARACTERS, EditorMode
from chrys.app.tui.widgets.editor.coordinates import location_to_offset, offset_to_location
from chrys.app.tui.widgets.editor.types import EditorCommand, EditorIntent, EditorKeyStroke, EditorTextRange
from chrys.app.tui.widgets.editor.widget import MessageEditor
from chrys.foundation.i18n import Localizer


class Draft(MessageEditor):
    # Textual has no screen here. The web client paints cursor, status and selection.
    lines_visible = 12
    markers = frozenset()

    def post_message(self, message):
        return True

    @property
    def editor_page_height(self):
        return self.lines_visible

    def editor_unit_spans(self):
        if not self.markers:
            return []
        return [m.span() for m in re.finditer(r"〔引用 \d+〕", self.text) if m[0] in self.markers]

    def execute_editor_command(self, command, *, select=False):
        if command in (EditorCommand.PAGE_UP, EditorCommand.PAGE_DOWN):
            row, column = self.cursor_location
            direction = 1 if command == EditorCommand.PAGE_DOWN else -1
            self.move_editor_cursor((row+direction*self.lines_visible, column), select=select)
        else:
            super().execute_editor_command(command, select=select)

    def sync(self, req):
        self.lines_visible = max(1, min(500, int(req.get("height", 12))))
        # Browser typing, paste, IME composition and imports form one undo
        # group when a keymap command next takes over.
        if "text" in req and req["text"] != self.text:
            text = req["text"]
            if not isinstance(text, str) or len(text) > MESSAGE_EDITOR_MAX_CHARACTERS:
                raise ValueError("草稿超出了 iCode 键位编辑器的长度限制。")
            self.active_keymap.prepare_delegated_edit()
            self.replace_editor_range(EditorTextRange((0, 0), self.document.end), text)
        if "anchor" in req:
            text = self.text
            units = text.encode("utf-16-le")

            def location(n):
                n = max(0, min(int(n)*2, len(units)))
                return offset_to_location(text, len(units[:n].decode("utf-16-le", errors="ignore")))

            anchor, active = location(req["anchor"]), location(req["cursor"])
            if (anchor, active) != self.selection:
                self.set_editor_selection(anchor, active)
        if req.get("mode"):
            self.set_mode(EditorMode(req["mode"]))

    def delegated(self, key, char):
        """Typed immediately after a mode switch, before its RPC came back."""
        if not self.active_keymap.accepts_text():
            return
        if key in ("left", "right", "up", "down", "home", "end", "delete", "backspace"):
            command = {"home": "line_start", "end": "line_end", "delete": "delete_right",
                       "backspace": "delete_left"}.get(key, "cursor_"+key)
            self.execute_editor_command(EditorCommand(command))
            return
        text = {"enter": "\n", "tab": "\t"}.get(key, char)
        if text:
            self.active_keymap.prepare_delegated_edit()
            start, end = sorted(self.selection)
            self.replace_editor_range(EditorTextRange(start, end), text)

    def dispatch(self, req, render):
        self.sync(req)
        start_text = self.text
        intent = EditorIntent.NONE
        status = ""
        keys = req.get("keys", [])
        if not isinstance(keys, list) or len(keys) > 64:
            raise ValueError("请分批执行编辑命令。")
        for key, char in keys:
            if not isinstance(key, str) or len(key) > 32 or (char is not None and len(char) != 1):
                raise ValueError("无效的编辑按键。")
            result = self.dispatch_keymap_stroke(EditorKeyStroke(key, char))
            status = result.status
            if result.intent == EditorIntent.CYCLE_MODE:
                self.cycle_mode()
            elif result.intent != EditorIntent.NONE:
                intent = result.intent
                break
            elif not result.consumed:
                self.delegated(key, char)
        keymap = self.active_keymap
        status = status or keymap.state_label
        text = self.text

        def units(loc):
            return len(text[:location_to_offset(text, loc)].encode("utf-16-le"))//2

        return {"mode": self.mode, "intent": intent, "acceptsText": keymap.accepts_text(),
                "label": status if isinstance(status, str) else render(status),
                "state": getattr(keymap, "state", ""), "anchor": units(self.selection.start),
                "cursor": units(self.selection.end), **({"text": text} if start_text != text else {})}


class DraftEditors:
    """A short-lived native undo stack and register per open web editor."""
    def __init__(self):
        self.buffers = {}
        self.render = Localizer("zh-Hans").render

    def close(self, key):
        item = self.buffers.pop(key, None)
        if item:
            editor, timer = item
            timer.cancel()
            editor.on_unmount()

    def handle(self, chat, req):
        token = req.get("token")
        if not token:
            mode = EditorMode.parse(req.get("mode", chat.app.settings.editor_keymap))
            if mode == EditorMode.STANDARD and not req.get("keys"):
                return {"mode": mode, "acceptsText": True}
            token = uuid4().hex
            editor = Draft(text=req.get("text", ""), mode=mode)
            editor.markers = frozenset(req.get("markers", []))
            if len(self.buffers) >= 16:
                self.close(next(iter(self.buffers)))
        else:
            key = (chat.id, token)
            if req.get("close"):
                self.close(key)
                return {}
            if key not in self.buffers:
                raise ValueError("键位状态已过期。草稿仍在，请重新选择键位。")
            editor, timer = self.buffers.pop(key)
            timer.cancel()
        key = (chat.id, token)
        self.buffers[key] = (editor, asyncio.get_running_loop().call_later(1800, self.close, key))
        try:
            if "token" not in req:
                editor.sync(req)
                editor.active_keymap.normalize_cursor(editor)
                req = {"keys": req.get("keys", []), "height": req.get("height", 12)}
            return {"token": token, **editor.dispatch(req, self.render)}
        except Exception:
            self.close(key)
            raise
