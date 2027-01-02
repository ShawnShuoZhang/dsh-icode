"""Cross-process advisory lock for the Web-only iCode view.json store.

Native iCode history/settings keep their own iCode locks. This lock only
serializes atomic view-state writers across Web/Desktop Hosts; a timed-out
writer fails readably without touching view.json.
"""
from contextlib import contextmanager
import os
from pathlib import Path
import time
from uuid import uuid4

try:
    import fcntl
except ImportError:
    fcntl = None

LOCK_TIMEOUT_MESSAGE = (
    "另一个 iCode 窗口正在更新视图数据（view.json），请稍后重试；"
    "本次未写入，iCode 原生会话历史、配置与当前视图文件未被改动。"
)
_OPEN_FLAGS = os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_CLOEXEC", 0)
_DIR_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_CLOEXEC", 0)


def _stat_signature(st) -> tuple[int, int, int]:
    return (st.st_dev, st.st_ino, st.st_mtime_ns)


class ViewWriteLock:
    def __init__(self, target, timeout=2.0, stale=15.0):
        self.target = Path(target)
        self.lock = self.target.with_name(self.target.name + ".lock")
        self.timeout = timeout
        self.stale = stale
        self.fd = None
        self._identity = None

    def _same_lock_file(self) -> bool:
        if self._identity is None:
            return False
        try:
            st = os.lstat(self.lock)
        except OSError:
            return False
        return (st.st_dev, st.st_ino) == self._identity

    @contextmanager
    def _dir_guard(self):
        """Serialize stale-lock reclamation and owner release on POSIX."""
        if fcntl is None or os.name != "posix":
            yield False
            return
        dfd = None
        locked = False
        try:
            dfd = os.open(self.lock.parent, _DIR_FLAGS)
            fcntl.flock(dfd, fcntl.LOCK_EX)
            locked = True
        except OSError:
            if dfd is not None:
                try:
                    os.close(dfd)
                except OSError:
                    pass
                dfd = None
            yield False
            return
        try:
            yield True
        finally:
            try:
                if locked:
                    fcntl.flock(dfd, fcntl.LOCK_UN)
            finally:
                os.close(dfd)

    def _create_lock_file(self, path: Path) -> tuple[int, tuple[int, int]]:
        fd = os.open(path, _OPEN_FLAGS, 0o600)
        try:
            os.write(fd, str(os.getpid()).encode("ascii"))
            st = os.fstat(fd)
            return fd, (st.st_dev, st.st_ino)
        except BaseException:
            try:
                os.close(fd)
            finally:
                try:
                    path.unlink()
                except OSError:
                    pass
            raise

    def _try_create(self) -> bool:
        try:
            self.fd, self._identity = self._create_lock_file(self.lock)
            return True
        except FileExistsError:
            return False

    def _reclaim_with_replace(self, expected_sig: tuple[int, int, int]) -> str:
        try:
            st = os.lstat(self.lock)
        except FileNotFoundError:
            return "missing"
        except OSError:
            return "busy"
        if _stat_signature(st) != expected_sig or (time.time() - st.st_mtime) <= self.stale:
            return "busy"
        tmp = self.lock.with_name(f".{self.lock.name}.{os.getpid()}.{uuid4().hex[:8]}.tmp")
        fd = None
        try:
            fd, identity = self._create_lock_file(tmp)
            os.replace(tmp, self.lock)
            self.fd = fd
            self._identity = identity
            return "acquired"
        except BaseException as exc:
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass
            try:
                tmp.unlink()
            except OSError:
                pass
            if isinstance(exc, OSError):
                return "busy"
            raise

    def _reclaim_stale(self) -> str:
        try:
            observed = os.lstat(self.lock)
        except FileNotFoundError:
            return "missing"
        except OSError:
            return "busy"
        if (time.time() - observed.st_mtime) <= self.stale:
            return "busy"
        expected_sig = _stat_signature(observed)
        with self._dir_guard() as guarded:
            if guarded:
                return self._reclaim_with_replace(expected_sig)
            try:
                current = os.lstat(self.lock)
            except FileNotFoundError:
                return "missing"
            except OSError:
                return "busy"
            if _stat_signature(current) != expected_sig or (time.time() - current.st_mtime) <= self.stale:
                return "busy"
            try:
                self.lock.unlink()
                return "reclaimed"
            except FileNotFoundError:
                return "missing"
            except OSError:
                return "busy"

    def __enter__(self):
        self.target.parent.mkdir(exist_ok=True, parents=True)
        deadline = time.monotonic() + self.timeout
        while True:
            if self._try_create():
                return self
            status = self._reclaim_stale()
            if status == "acquired":
                return self
            if status in ("missing", "reclaimed") and self._try_create():
                return self
            if time.monotonic() >= deadline:
                raise ValueError(LOCK_TIMEOUT_MESSAGE)
            time.sleep(0.005 if status in ("missing", "reclaimed") else 0.02)

    def __exit__(self, exc_type, exc, tb):
        if self.fd is not None:
            try:
                os.close(self.fd)
            finally:
                self.fd = None
        try:
            with self._dir_guard():
                # Verify inode ownership under directory guard before unlinking so
                # a slow holder whose stale lock was reclaimed cannot delete a newer
                # holder's lock.
                if self._same_lock_file():
                    self.lock.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            # A stale-lock cleaner may already have removed it; never mask the
            # actual save error because lock cleanup failed.
            pass
        finally:
            self._identity = None
        return False
