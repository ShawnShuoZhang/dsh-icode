"""Read-only, explicit paging of the current chat's native archive."""
import os
import stat

from helpers import utf16_len

PAGE = 65536


def _find(stream, target, start):
    """Find a UTF-8 literal without loading a second full copy of the archive."""
    stream.seek(start)
    tail = b""
    while chunk := stream.read(PAGE):
        data = tail + chunk
        pos = data.find(target)
        if pos >= 0:
            return stream.tell() - len(data) + pos
        tail = data[-(len(target)-1):] if len(target) > 1 else b""
    return -1


def _version(st):
    return f"{st.st_dev}-{st.st_ino}-{st.st_size}-{st.st_mtime_ns}"


def read_archive(store, sid, req):
    """Never take a folder, filename, or save destination from the browser."""
    if not sid or req.get("confirm") is not True or req.get("id") != sid:
        raise ValueError("请先确认查看当前会话的原始存档。")
    root = store.sessions_root.resolve(strict=True)
    folder = store.session_dir(sid)
    path = folder / "session.json"
    if folder.resolve(strict=True) != root / folder.name or path.resolve(strict=True) != root / folder.name / path.name:
        raise ValueError("无法读取链接到其他位置的会话存档。")
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
        raise ValueError("只支持读取当前会话的普通存档文件。")
    revision = _version(before)
    changed = "存档已经更新，请重新打开。"
    expected_rev = req.get("revision")
    if expected_rev is not None and expected_rev != revision:
        raise ValueError(changed)
    raw_page = req.get("page")
    page = int(0 if raw_page is None else raw_page)
    pages = max(1, (before.st_size + PAGE-1) // PAGE)
    if not 0 <= page < pages:
        raise ValueError("无效的存档页码。")
    raw_search = req.get("search")
    target = (raw_search if isinstance(raw_search, str) else "").encode("utf-8")
    if len(target) > 4096:
        raise ValueError("搜索片段太长，请缩短后再查找。")
    with path.open("rb") as stream:
        if _version(os.fstat(stream.fileno())) != revision:
            raise ValueError(changed)
        found = -1
        if target:
            raw_after = req.get("after")
            start = max(0, min(before.st_size, int(0 if raw_after is None else raw_after)))
            found = _find(stream, target, start)
            if start and found < 0:
                found = _find(stream, target, 0)
            if found < 0:
                return {"missing": True}
            page = found // PAGE
        # Assign a multi-byte character spanning a boundary to the earlier page.
        offset = page * PAGE
        stream.seek(offset)
        data = stream.read(PAGE + len(target) + 4)
        left, right = 0, min(len(data), max(PAGE, found-offset+len(target)))
        while left < len(data) and data[left] & 0xc0 == 0x80:
            left += 1
        while right < len(data) and data[right] & 0xc0 == 0x80:
            right += 1
        if _version(os.fstat(stream.fileno())) != revision or _version(path.lstat()) != revision:
            raise ValueError(changed)
    mark = utf16_len(data[left:found-offset].decode()) if found >= 0 else -1
    return {"path": str(path), "content": data[left:right].decode(), "bytes": before.st_size,
            "page": page, "pages": pages, "mark": mark, "after": found+len(target), "revision": revision}
