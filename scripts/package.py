"""Build the npm archive and a matching, ready-to-run ZIP. Invoked by npm run package."""
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
REQUIRED_RESOURCES = {
    "package.json",
    "src/index.js",
    "src/client.js",
    "src/config-schema.js",
    "backend/main.py",
    "start.cmd",
    "start-desktop.cmd",
    "tests/fixtures/echo/package.json",
    "tests/run-web.js",
    "docs/DETAIL.md",
    "docs/DETAIL.en.md",
    "docs/COVERAGE.md",
    "docs/ACCEPTANCE.md",
    "docs/ENTRY-AUDIT.md",
    "locale/en.json",
    "locale/zh.json",
    "icon.svg",
    "cordis.patch.yml",
    "README.md",
    "docs/compat/contract.md",
    "docs/compat/matrix.json",
    "docs/compat/roadmap.md",
}
DISCOVERY = [("backend", "*.py"), ("scripts", "**/*"), ("tests", "**/*"), ("src", "**/*"), ("docs", "**/*"), ("locale", "*.json")]
EXCLUDED_PARTS = {"..", ".local", "__pycache__", "dist", ".pytest_cache", ".DS_Store"}
EXCLUDED_PATHS = {"tests/qa/live-llm.json"}
EXCLUDED_SUFFIXES = (".pyc", ".log", ".swp")


def _is_generated(rel_path: PurePosixPath) -> bool:
    rel_str = rel_path.as_posix()
    return (
        bool(EXCLUDED_PARTS.intersection(rel_path.parts))
        or rel_str in EXCLUDED_PATHS
        or rel_str.endswith(EXCLUDED_SUFFIXES)
    )


def required_resources(root=ROOT):
    """Return every shipped source member that must exist and reach the archive."""
    required = set(REQUIRED_RESOURCES)
    for folder, glob in DISCOVERY:
        for path in (root / folder).glob(glob):
            if not path.is_file():
                continue
            rel = PurePosixPath(path.relative_to(root).as_posix())
            if not _is_generated(rel):
                required.add(str(rel))
    return required


def validate_sources(root=ROOT):
    """Fail readably before packing when a mandatory resource is absent locally."""
    missing = sorted(key for key in required_resources(root) if not (root / key).is_file())
    if missing:
        raise ValueError(f"Missing required source resources: {missing}")


def _pack_command():
    node_exe = os.environ.get("npm_node_execpath")
    npm_cli = os.environ.get("npm_execpath")
    if node_exe and npm_cli:
        return [node_exe, npm_cli]
    return ["npm.cmd" if os.name == "nt" else "npm"]


def main():
    validate_sources()
    lock_path = ROOT / "package-lock.json"
    if not lock_path.is_file():
        raise ValueError("Missing required source resources: ['package-lock.json']")
    package = json.loads((ROOT / "package.json").read_text("utf-8-sig"))
    version = package["version"]
    if package["name"] != "dsh-icode" or not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version):
        raise ValueError("Unexpected name or version")
    name = f"dsh-icode-{version}"
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    subprocess.run([*_pack_command(), "pack", "--silent",
                    "--ignore-scripts", "--pack-destination", str(dist)], cwd=ROOT, check=True)
    tgz, archive = (dist / (name + ext) for ext in (".tgz", ".zip"))
    files = {}
    modes = {}
    with tarfile.open(tgz, mode="r:gz") as tar:
        for member in tar:
            node = PurePosixPath(member.name).relative_to("package")
            key = str(node)
            if (
                not member.isfile()
                or not node.parts
                or _is_generated(node)
                or key in files
                or "\\" in key
                or node.parts[0] == "node_modules"
            ):
                raise ValueError(f"Unexpected archive member {key}")
            extracted = tar.extractfile(member)
            if extracted is None:
                raise ValueError(f"Cannot extract archive member {key}")
            files[key] = extracted.read()
            modes[key] = member.mode & 0o777
    required = required_resources()
    if missing := required - files.keys():
        raise ValueError(f"Missing from npm pack: {missing}")
    lock_bytes = lock_path.read_bytes()
    lock = json.loads(lock_bytes.decode("utf-8-sig"))
    root_lock_version = lock.get("packages", {}).get("", {}).get("version")
    if lock.get("version") != version or (root_lock_version is not None and root_lock_version != version):
        raise ValueError("Update package-lock.json first")
    files["package-lock.json"] = lock_bytes
    modes["package-lock.json"] = 0o644
    with zipfile.ZipFile(archive, "w") as out:
        for key, data in sorted(files.items()):
            info = zipfile.ZipInfo(f"{name}/{key}")
            mode = modes.get(key, 0o644)
            info.external_attr = ((0o100000 | mode) << 16)
            out.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(archive) as check:
        if check.testzip() or any(check.read(f"{name}/{key}") != data for key, data in files.items()):
            raise ValueError("ZIP check failed")
    sums = "".join(f"{sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in (archive, tgz))
    (dist / f"{name}.sha256").write_text(sums, encoding="ascii", newline="\n")
    print(f"Verified {len(files)} ZIP entries\n{sums}")


if __name__ == "__main__":
    main()
