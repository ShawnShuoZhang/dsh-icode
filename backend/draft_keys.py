"""Use iCode's real keymaps in a headless editor. No provider or agent calls."""
import re
from uuid import uuid4

from chrys.app.tui.widgets.editor import MESSAGE_EDITOR_MAX_CHARACTERS, EditorMode
from chrys.app.tui.widgets.editor.coordinates import location_to_offset, offset_to_location
from chrys.app.tui.widgets.editor.types import EditorCommand, EditorIntent, EditorKeyStroke, EditorTextRange
from chrys.app.tui.widgets.editor.widget import MessageEditor
import i18n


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
        tokens = [m for m in self.markers if isinstance(m, str) and m]
        if not tokens:
            return []
        # Match the exact localized quote markers (e.g. "〔引用 1〕" or "[Quote 1]").
        pattern = "|".join(re.escape(m) for m in sorted(tokens, key=len, reverse=True))
        return [m.span() for m in re.finditer(pattern, self.text)]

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
            # W2/P2-14: IME and composed emoji (VS16/ZWJ/skin tone) arrive as a
            # single key with multiple code points. Accept printable grapheme
            # clusters up to a bounded length instead of requiring len==1.
            if not isinstance(key, str) or not key or len(key) > 32 or (
                    char is not None and (not isinstance(char, str) or not char or len(char) > 32
                                          or any(0xD800 <= ord(ch) <= 0xDFFF for ch in char))):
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
    """Bounded native undo/keymap state per open web editor.

    W2/P1-05: pure idle pauses never discard keymap state. Capacity pressure
    parks the oldest editor (preserving mode/insert state/cursor/undo) so its
    next key can transparently resume; explicit close still unmounts it.
    """
    def __init__(self):
        self.buffers = {}
        self.parked = {}
        self.render = lambda status: i18n.native_render(status)

    def close(self, key):
        editor = self.buffers.pop(key, None)
        if editor is not None:
            editor.on_unmount()
        parked = self.parked.pop(key, None)
        if parked is not None:
            parked.on_unmount()

    def park(self, key, editor):
        old = self.parked.pop(key, None)
        if old:
            old.on_unmount()
        self.parked[key] = editor
        # Bound dormant state to avoid unbounded accumulation across windows.
        while len(self.parked) > 64:
            oldest = next(iter(self.parked))
            self.parked.pop(oldest).on_unmount()

    def handle(self, chat, req):
        token = req.get("token")
        creating = not token
        if creating:
            mode = EditorMode.parse(req.get("mode", chat.app.settings.editor_keymap))
            if mode == EditorMode.STANDARD and not req.get("keys"):
                return {"mode": mode, "acceptsText": True}
            initial_text = req.get("text", "")
            if not isinstance(initial_text, str) or len(initial_text) > MESSAGE_EDITOR_MAX_CHARACTERS:
                raise ValueError("草稿超出了 iCode 键位编辑器的长度限制。")
            token = uuid4().hex
            editor = Draft(text=initial_text, mode=mode)
            editor.markers = frozenset(m for m in req.get("markers", []) if isinstance(m, str) and m)
            if len(self.buffers) >= 16:
                old_key = next(iter(self.buffers))
                old = self.buffers.pop(old_key)
                self.park(old_key, old)
        else:
            key = (chat.id, token)
            if req.get("close"):
                self.close(key)
                return {}
            editor = self.buffers.pop(key, None)
            if editor is None:
                editor = self.parked.pop(key, None)
            if editor is None:
                raise ValueError("键位状态已过期。草稿仍在，请重新选择键位。")
        key = (chat.id, token)
        # No pure-idle expiry: active buffers (16) + parked (64) are bounded,
        # and the browser explicitly closes on abort/unmount.
        self.buffers[key] = editor
        try:
            if creating:
                editor.sync(req)
                editor.active_keymap.normalize_cursor(editor)
                req = {"keys": req.get("keys", []), "height": req.get("height", 12)}
            return {"token": token, **editor.dispatch(req, self.render)}
        except Exception:
            if creating:
                self.close(key)
            raise
