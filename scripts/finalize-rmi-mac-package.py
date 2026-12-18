"""Create a final RMI bootstrap ZIP without changing the original package."""
import hashlib
import json
from pathlib import Path
import shutil
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "dist/TestRun-App-1.0.43-mac-arm64.zip"
OUTPUT = ROOT / "dist/TestRun-App-1.0.43-rmi-mac-arm64.zip"
ARCHIVE = Path("/Volumes/Extreme SSD/Armored Suits/TestRun-App/RMI Release 1.0.43/mac-history-candidate.asar")

if OUTPUT.exists():
    raise SystemExit("Refusing to replace an existing release package.")

archive_bytes = ARCHIVE.read_bytes()
archive_digest = hashlib.sha256(archive_bytes).hexdigest()
with ZipFile(SOURCE) as source, ZipFile(OUTPUT, "x", compression=ZIP_DEFLATED, compresslevel=6) as target:
    manifest = json.loads(source.read("build-manifest.json"))
    manifest["app_asar_sha256"] = archive_digest
    manifest["patch_channel"] = "testrun-app-mac"
    manifest["latest_patch_id"] = "testrun-app-mac-1.0.43-rmi-history-fix"
    replacements = {
        "TestRun App.app/Contents/Resources/app.asar": archive_bytes,
        "READ-ME-FIRST.md": (ROOT / "docs/MAC-INSTALL.md").read_bytes(),
        "build-manifest.json": json.dumps(manifest, indent=2).encode(),
    }
    for entry in source.infolist():
        if entry.filename in replacements:
            target.writestr(entry, replacements[entry.filename])
        else:
            with source.open(entry) as reader, target.open(entry, "w") as writer:
                shutil.copyfileobj(reader, writer)

with ZipFile(OUTPUT) as package:
    assert package.testzip() is None
    assert hashlib.sha256(package.read("TestRun App.app/Contents/Resources/app.asar")).hexdigest() == archive_digest
    assert len(package.namelist()) == len(set(package.namelist()))
digest = hashlib.sha256(OUTPUT.read_bytes()).hexdigest()
OUTPUT.with_suffix(".zip.sha256").write_text(f"{digest}  {OUTPUT.name}\n")
receipt = {"package": str(OUTPUT), "bytes": OUTPUT.stat().st_size, "sha256": digest,
           "appAsarSha256": archive_digest, "zipIntegrityVerified": True,
           "originalPackagePreserved": True, "architecture": "arm64"}
(ROOT / "build/mac/rmi-1.0.43-final-package.json").write_text(json.dumps(receipt, indent=2) + "\n")
print(json.dumps(receipt, indent=2))
