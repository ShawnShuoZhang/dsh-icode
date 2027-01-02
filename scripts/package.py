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
    "node_modules/ws/package.json",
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


def required_resources(root=ROOT):
    """Return every shipped source member that must exist and reach the archive."""
    required = set(REQUIRED_RESOURCES)
    for folder, glob in DISCOVERY:
        required.update(p.relative_to(root).as_posix() for p in (root / folder).glob(glob) if p.is_file())
    return required


def validate_sources(root=ROOT):
    """Fail readably before packing when a mandatory resource is absent locally."""
    missing = sorted(key for key in required_resources(root) if not (root / key).is_file())
    if missing:
        raise ValueError(f"Missing required source resources: {missing}")


def main():
    validate_sources()
    package = json.loads((ROOT / "package.json").read_text("utf-8"))
    version = package["version"]
    if package["name"] != "dsh-icode" or not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version):
        raise ValueError("Unexpected name or version")
    name = f"dsh-icode-{version}"
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    subprocess.run([os.environ["npm_node_execpath"], os.environ["npm_execpath"], "pack", "--silent",
                    "--ignore-scripts", "--pack-destination", str(dist)], cwd=ROOT, check=True)
    tgz, archive = (dist / (name + ext) for ext in (".tgz", ".zip"))
    files = {}
    with tarfile.open(tgz, mode="r:gz") as tar:
        for member in tar:
            node = PurePosixPath(member.name).relative_to("package")
            key = str(node)
            if (
                not member.isfile()
                or set(node.parts).intersection({"..", ".local", "__pycache__", "dist"})
                or key.endswith((".pyc", ".log"))
                or key in files
                or "\\" in key
                or (node.parts[0] == "node_modules" and node.parts[1] != "ws")
            ):
                raise ValueError(f"Unexpected archive member {key}")
            files[key] = tar.extractfile(member).read()
    required = required_resources()
    if missing := required - files.keys():
        raise ValueError(f"Missing from npm pack: {missing}")
    files["package-lock.json"] = (ROOT / "package-lock.json").read_bytes()
    if json.loads(files["package-lock.json"])["version"] != version:
        raise ValueError("Update package-lock.json first")
    with zipfile.ZipFile(archive, "w") as out:
        for key, data in sorted(files.items()):
            out.writestr(zipfile.ZipInfo(f"{name}/{key}"), data, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(archive) as check:
        if check.testzip() or any(check.read(f"{name}/{key}") != data for key, data in files.items()):
            raise ValueError("ZIP check failed")
    sums = "".join(f"{sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in (archive, tgz))
    (dist / f"{name}.sha256").write_text(sums, encoding="ascii", newline="\n")
    print(f"Verified {len(files)} ZIP entries\n{sums}")


if __name__ == "__main__":
    main()
