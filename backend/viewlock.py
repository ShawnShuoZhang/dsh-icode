"""Cross-process advisory lock for the Web-only iCode view.json store.

Native iCode history/settings keep their own iCode locks. This lock only
serializes atomic view-state writers across Web/Desktop Hosts; a timed-out
writer fails readably without touching view.json.
"""
import os
from pathlib import Path
import time


class ViewWriteLock:
    def __init__(self, target, timeout=2.0, stale=15.0):
        self.target = Path(target)
        self.lock = self.target.with_name(self.target.name + ".lock")
        self.timeout = timeout
        self.stale = stale
        self.fd = None

    def __enter__(self):
        self.target.parent.mkdir(exist_ok=True, parents=True)
        deadline = time.monotonic() + self.timeout
        while True:
            try:
                self.fd = os.open(self.lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                os.write(self.fd, str(os.getpid()).encode("ascii"))
                return self
            except FileExistsError:
                try:
                    age = time.time() - self.lock.stat().st_mtime
                    if age > self.stale:
                        self.lock.unlink()
                        continue
                except FileNotFoundError:
                    continue
                except OSError:
                    pass
                if time.monotonic() >= deadline:
                    raise ValueError(
                        "另一个 iCode 窗口正在更新视图数据（view.json），请稍后重试；"
                        "本次未写入，iCode 原生会话历史、配置与当前视图文件未被改动。"
                    )
                time.sleep(0.02)

    def __exit__(self, exc_type, exc, tb):
        if self.fd is not None:
            try:
                os.close(self.fd)
            finally:
                self.fd = None
        try:
            self.lock.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            # A stale-lock cleaner may already have removed it; never mask the
            # actual save error because lock cleanup failed.
            pass
        return False
