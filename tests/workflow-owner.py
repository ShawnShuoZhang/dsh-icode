"""Test-fixture only: write one workflow/package file with iCode's own owner-correct semantics.

GitHub-hosted Windows runs elevated administrator tokens whose default file owner is a
group (for example BUILTIN\\Administrators), while iCode verifies user workflow files
against the current process TokenUser SID. Node writeFileSync therefore creates files
that native secure_open_owner_verified_binary legitimately rejects. This helper uses
the installed iCode 0.43.0 owner-only atomic writer (explicit TokenUser owner/DACL),
so test fixtures satisfy the unmodified native owner check. It is never imported by
product code and is fed payload bytes on stdin, path as argv[1].
"""
import sys
from pathlib import Path

from chrys.foundation.platform.files import atomic_write_owner_only_bytes


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: workflow-owner.py <path> (payload on stdin)")
    atomic_write_owner_only_bytes(Path(sys.argv[1]), sys.stdin.buffer.read())
