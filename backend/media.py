"""Local attachment receipts and native iCode @file references."""
import base64
import hashlib
from pathlib import Path
import re
from uuid import uuid4

from chrys.foundation.text.images import inspect_image_dimensions, wire_image_media_type
from chrys.foundation.text.mentions import format_file_mention

MAX_BYTES = 16 * 1024 * 1024
EXT = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}


def safe_leaf(name):
    leaf = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", re.split(r"[/\\]", name or "")[-1]).strip(". ")
    leaf = leaf[-96:] or "file"
    return "_" + leaf if re.fullmatch(r"(?i:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9])", leaf.split(".")[0].rstrip(" .")) else leaf


class Attachments:
    def __init__(self, root, sid):
        self.root = root / "uploads" / sid
        self.staged = {}
        self.known = {}

    def remember(self, digest, info, path):
        if digest in self.known:
            del self.known[digest]
        self.known[digest] = (info, path)
        while len(self.known) > 512:
            self.known.pop(next(iter(self.known)))

    def stage(self, req):
        raw = base64.b64decode(req["data"], validate=True)
        if len(raw) > MAX_BYTES:
            raise ValueError("附件超过 16 MiB")
        digest = hashlib.sha256(raw).hexdigest()
        media = req.get("mediaType")
        name = safe_leaf(req.get("name"))
        info = {"attachmentId": digest, "name": name, "bytes": len(raw)}
        kind = "file"
        if media:
            if wire_image_media_type(raw, None) != media:
                raise ValueError("图片数据和格式不匹配")
            width, height = inspect_image_dimensions(raw, formats=("PNG", "JPEG", "GIF", "WEBP"), decode=True)
            kind = "image"
            if not name.lower().endswith(EXT[media]):
                name += EXT[media]
            info.update(mediaType=media, name=name, width=width, height=height)
        path = self.root / digest / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.resolve().is_relative_to(self.root.resolve()):
            raise ValueError("附件路径无效")
        try:
            with path.open("xb") as f:
                f.write(raw)
        except FileExistsError:
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError("缓存的附件已被修改，请重新上传")
        self.remember(digest, info, path)
        receipt = str(uuid4())
        self.staged[receipt] = (kind, info, path)
        while len(self.staged) > 256:
            self.staged.pop(next(iter(self.staged)))
        return {"receiptId": receipt, kind: info}

    def read(self, reference):
        digest = reference["attachmentId"]
        if digest not in self.known:
            raise ValueError("这条会话没有对应附件")
        info, path = self.known[digest]
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError("附件校验失败")
        return {"attachment": info, "data": base64.b64encode(raw).decode()}

    def image_count(self, content, cwd):
        from chrys.orchestration.engine.run.attachments import image_mention_path_replacements
        count = 0
        for part in content:
            if part["type"] == "text":
                if "@" in part["text"]:
                    count += len(image_mention_path_replacements(part["text"], Path(cwd)))
            elif (part["type"] == "image" or
                  self.staged.get(part.get("receiptId"), (None,))[0] == "image"):
                count += 1
        return count

    def admit(self, content, *, vision, paths=False, cwd=None):
        from chrys.orchestration.engine.run.attachments import replace_image_mentions_with_paths
        blocks, mentions, receipts = [], [], set()
        for item in content:
            kind = item["type"]
            if kind == "text":
                text = replace_image_mentions_with_paths(item["text"], Path(cwd)) if paths else item["text"]
                blocks.append({"type": "text", "text": text})
                continue
            if kind == "image" and "data" in item:
                if not item.get("mediaType"):
                    raise ValueError("缺少图片格式")
                item = self.stage(item)
            receipt = item.get("receiptId")
            if receipt not in self.staged or receipt in receipts:
                raise ValueError("附件已过期或不属于这个会话，请重新上传。")
            kind, info, path = self.staged[receipt]
            if kind == "image" and not (vision or paths):
                raise ValueError("当前 iCode 模型不支持视觉输入，请切换到启用视觉的模型。")
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != info["attachmentId"]:
                raise ValueError("附件已变更，请重新上传")
            receipts.add(receipt)
            if paths and kind == "image":
                blocks.append({"type": "text", "text": ("\n" if blocks else "") + str(path) + "\n"})
            else:
                blocks.append({"type": kind, "attachment": info})
                mentions.append(format_file_mention(path))
        for receipt in receipts:
            self.staged.pop(receipt)
        return blocks, "\n".join(mentions)

    def replay(self, parts, text):
        """Recover file chips and image thumbnails, including CLI-created image messages."""
        from chrys.foundation.text.mentions import iter_mention_tokens
        restored, images = [], []
        for token in iter_mention_tokens(text):
            path = Path(token.value)
            if not path.is_absolute() or len(path.parts) < 5 or path.parents[2].name != "uploads":
                continue
            digest = path.parent.name
            if not re.fullmatch("[0-9a-f]{64}", digest):
                continue
            try:
                if not path.resolve().is_relative_to(self.root.parent.resolve()) or not path.is_file():
                    continue
                if path.stat().st_size > MAX_BYTES:
                    continue
                raw = path.read_bytes()
            except (OSError, ValueError, RuntimeError):
                # A deleted or inaccessible cache file must not hide the thread.
                continue
            if hashlib.sha256(raw).hexdigest() != digest:
                continue
            info = {"attachmentId": digest, "name": path.name, "bytes": len(raw)}
            media = wire_image_media_type(raw, None)
            if media:
                try:
                    width, height = inspect_image_dimensions(raw, formats=("PNG", "JPEG", "GIF", "WEBP"))
                except Exception:
                    continue
                info.update(width=width, height=height, mediaType=media)
                images.append(digest)
            self.remember(digest, info, path)
            restored.append({"type": "image" if media else "file", "attachment": info})
            text = text.replace(token.mention, "", 1).rstrip()
        for item in parts:
            uri = item.get("uri") or ""
            if not uri.startswith("data:image/") or ";base64," not in uri:
                continue
            media, data = uri[5:].split(";base64,", 1)
            if images:
                images.pop(0)
                continue
            try:
                result = self.stage({"data": data, "mediaType": media, "name": "iCode"})
                self.staged.pop(result["receiptId"])
                restored.append({"type": "image", "attachment": result["image"]})
            except (ValueError, OSError, RuntimeError):
                pass
        return ([{"type": "text", "text": text}] if text else []) + restored
