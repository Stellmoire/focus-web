"""Deterministic source package. No installer or runtime activation."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile
import re

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 16 * 1024 * 1024
TAR_LIMIT = LIMIT + 2 * 1024 * 1024
FILES = """
app.js index.html style.css icon.svg icon-192.png icon-512.png manifest.webmanifest
core.js book-import.js pdf-import.js coach.js lab-backup.js storage.js backup-limits.js
encrypted-backup.js portable-merge.js sync-records.js book-ledger.js reading-exchange.js full-exchange.js
package.json README.md docs/relay-api.md docs/sync-design.md docs/beta-06c.md docs/beta-06d.md docs/rc1.md docs/rc2.md docs/offline-1.0.md
relay/client.js relay/contract.js relay/store.js relay/reference.js relay/sync-cycle.js
relay/receipt-journal.js relay/focus-test-assets.js relay/focus-test-hook.js relay/focus-ui.js
relay/console/index.html relay/console/style.css relay/console/app.js
deploy/package.py deploy/backup.mjs deploy/service.mjs deploy/README.md deploy/nginx.example.conf
""".split()

def sha(data):
    return hashlib.sha256(data).hexdigest()

def validate_inventory(files):
    provenance = json.loads(files["vendor/pdfjs/provenance.json"])
    pinned = provenance["files"]
    if not isinstance(pinned, dict) or not pinned or any(
        not re.fullmatch(r"[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*", name)
        or any(p in (".", "..") for p in name.split("/"))
        or not re.fullmatch(r"[0-9a-f]{64}", digest)
        for name, digest in pinned.items()
    ):
        raise ValueError("Invalid vendor inventory")
    expected = set(FILES) | {"vendor/pdfjs/provenance.json"} | {
        "vendor/pdfjs/" + name for name in pinned}
    if set(files) != expected:
        raise ValueError("Unexpected package inventory")
    for name, digest in pinned.items():
        if sha(files["vendor/pdfjs/" + name]) != digest:
            raise ValueError("Vendor provenance mismatch")

def source_files():
    vendor = ROOT / "vendor/pdfjs"
    pinned = json.loads((vendor / "provenance.json").read_text())["files"]
    observed = {p.relative_to(vendor).as_posix() for p in vendor.rglob("*") if p.is_file()}
    if observed != set(pinned) | {"provenance.json"}:
        raise ValueError("Unexpected vendor files")
    for name, digest in pinned.items():
        p = vendor / name
        if p.resolve() != p or sha(p.read_bytes()) != digest:
            raise ValueError("Vendor provenance mismatch")
    names = FILES + ["vendor/pdfjs/" + name for name in sorted(observed)]
    files = {}
    for name in sorted(names):
        p = ROOT / name
        if p.is_symlink() or p.resolve() != p or not p.is_file():
            raise ValueError("Unexpected source path")
        files[name] = p.read_bytes()
    if sum(map(len, files.values())) > LIMIT:
        raise ValueError("Package too large")
    validate_inventory(files)
    return files

def build(output):
    files = source_files()
    manifest = {"format": "focus-relay-source", "version": 1,
                "files": {k: {"size": len(v), "sha256": sha(v)} for k,v in files.items()}}
    files["MANIFEST.json"] = (json.dumps(manifest, sort_keys=True, indent=2)+"\n").encode()
    with output.open("xb") as out:
        with gzip.GzipFile(filename="", fileobj=out, mode="wb", mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
                for name, data in sorted(files.items()):
                    info = tarfile.TarInfo(name)
                    info.size = len(data)
                    info.mode = 0o644
                    tar.addfile(info, io.BytesIO(data))
    return sha(output.read_bytes())

def verify(archive, expected, destination=None):
    if archive.stat().st_size > LIMIT:
        raise ValueError("Archive too large")
    raw = archive.read_bytes()
    if sha(raw) != expected:
        raise ValueError("Archive SHA256 mismatch")
    files = {}
    total = 0
    # Bound expanded tar bytes, including metadata/padding, before tar parsing.
    with gzip.GzipFile(fileobj=io.BytesIO(raw), mode="rb") as gz:
        expanded = gz.read(TAR_LIMIT + 1)
    if len(expanded) > TAR_LIMIT:
        raise ValueError("Expanded archive too large")
    with tarfile.open(fileobj=io.BytesIO(expanded), mode="r:") as tar:
        for member in tar:
            name = member.name
            parts = name.split("/")
            if (member.type != tarfile.REGTYPE or member.pax_headers or not name or any(p in ("", ".", "..") for p in parts)
                    or "\\" in name or name in files or member.size < 0):
                raise ValueError("Invalid archive member")
            total += member.size
            if total > LIMIT or len(files) >= 1024:
                raise ValueError("Archive bounds exceeded")
            data = tar.extractfile(member).read()
            if len(data) != member.size:
                raise ValueError("Truncated archive member")
            files[name] = data
    manifest = json.loads(files.pop("MANIFEST.json"))
    actual = {k: {"size":len(v),"sha256":sha(v)} for k,v in files.items()}
    if manifest != {"format":"focus-relay-source","version":1,"files":actual}:
        raise ValueError("Manifest mismatch")
    validate_inventory(files)
    if destination is not None:
        destination.mkdir(mode=0o700, parents=False, exist_ok=False)
        for name, data in sorted(files.items()):
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as f:
                f.write(data)
        (destination / "MANIFEST.json").write_text(json.dumps(manifest,sort_keys=True,indent=2)+"\n")
    return len(files)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="action",required=True)
    b = sub.add_parser("build"); b.add_argument("archive",type=Path)
    v = sub.add_parser("verify"); v.add_argument("archive",type=Path); v.add_argument("sha256"); v.add_argument("--extract",type=Path)
    args = parser.parse_args()
    if args.action == "build":
        print(build(args.archive))
    else:
        print("Verified files:",verify(args.archive,args.sha256,args.extract))
