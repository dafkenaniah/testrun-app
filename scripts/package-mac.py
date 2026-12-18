#!/usr/bin/env python3
"""Assemble Mac app ZIPs on Windows or Mac using official, verified runtimes."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import shutil
import stat
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build" / "mac"
CACHE = BUILD / "downloads"
PYTHON_RELEASE = "20261110"
PYTHON_VERSION = "3.12.16"
PURE_REQUIREMENTS = ["requests==2.32.5", "pytz==2025.2", "urllib3==2.5.0", "beautifulsoup4==4.14.2", "openpyxl==3.1.5"]
PRODUCT = "TestRun App"
BUNDLE = PRODUCT + ".app"


def read_json(url):
    request = urllib.request.Request(url, headers={"User-Agent": "TestRun-Mac-Package"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def download(url, destination, expected_sha256):
    if destination.exists() and hashlib.sha256(destination.read_bytes()).hexdigest() == expected_sha256:
        return destination
    print(f"Downloading {destination.name}...", flush=True)
    request = urllib.request.Request(url, headers={"User-Agent": "TestRun-Mac-Package"})
    with urllib.request.urlopen(request, timeout=120) as response, destination.open("wb") as output:
        shutil.copyfileobj(response, output)
    actual = hashlib.sha256(destination.read_bytes()).hexdigest()
    if actual != expected_sha256:
        raise RuntimeError(f"Checksum mismatch for {destination.name}")
    return destination


def source_files():
    for directory in ("electron-src", "frontend"):
        for source in (ROOT / directory).rglob("*"):
            if source.is_file() and "__pycache__" not in source.parts:
                yield source, source.relative_to(ROOT).as_posix()
    yield ROOT / "package.json", "package.json"
    # The app's only production Node dependency. Build tools stay outside app.asar.
    for source in (ROOT / "node_modules" / "adm-zip").rglob("*"):
        if source.is_file():
            yield source, source.relative_to(ROOT).as_posix()


def prepare():
    CACHE.mkdir(parents=True, exist_ok=True)
    stage = BUILD / "app-source"
    # Limit cleanup to this builder's staging directory.
    if stage.exists():
        if not stage.resolve().is_relative_to(ROOT.resolve()) or stage.is_symlink():
            raise RuntimeError("Unexpected Mac staging path")
        shutil.rmtree(stage)
    for source, relative in source_files():
        target = stage / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    # Keep Base code as unpacked resources so the bundled interpreter can run it.
    print("Application source prepared.", flush=True)


def zip_entry(archive, name, data, mode=0o644, symlink=False):
    if PurePosixPath(name).is_absolute() or ".." in PurePosixPath(name).parts:
        raise RuntimeError(f"Unsafe archive path: {name}")
    entry = zipfile.ZipInfo(name)
    entry.create_system = 3
    entry.compress_type = zipfile.ZIP_DEFLATED
    entry.external_attr = ((stat.S_IFLNK if symlink else stat.S_IFREG) | mode) << 16
    archive.writestr(entry, data)


def runtime_asset(arch):
    triple = "aarch64" if arch == "arm64" else "x86_64"
    name = f"cpython-{PYTHON_VERSION}+{PYTHON_RELEASE}-{triple}-apple-darwin-install_only.tar.gz"
    release = read_json(f"https://api.github.com/repos/astral-sh/python-build-standalone/releases/tags/{PYTHON_RELEASE}")
    asset = next(item for item in release["assets"] if item["name"] == name)
    digest = asset.get("digest", "")
    if not digest.startswith("sha256:"):
        # Older GitHub API versions provide checksum files instead of asset digests.
        checksum = next(item for item in release["assets"] if item["name"] == name + ".sha256")
        with urllib.request.urlopen(checksum["browser_download_url"], timeout=60) as response:
            digest = "sha256:" + response.read().decode().split()[0]
    return download(asset["browser_download_url"], CACHE / name, digest.removeprefix("sha256:")), digest


def dependency_files():
    wheels = CACHE / "wheels"
    wheels.mkdir(exist_ok=True)
    subprocess.run([
        sys.executable, "-m", "pip", "download", "--disable-pip-version-check",
        "--only-binary=:all:", "--platform", "any", "--python-version", "3.12",
        "--dest", str(wheels), *PURE_REQUIREMENTS,
    ], check=True)
    result = {}
    for wheel in wheels.glob("*.whl"):
        # ExFAT SSDs may contain macOS AppleDouble metadata beside each wheel.
        if wheel.name.startswith("."):
            continue
        if not wheel.name.endswith("-any.whl"):
            raise RuntimeError("Only portable Python wheels are allowed in the Mac package.")
        with zipfile.ZipFile(wheel) as archive:
            for entry in archive.infolist():
                if not entry.is_dir():
                    result[entry.filename] = archive.read(entry)
    # PyYAML's pure Python implementation avoids any architecture-specific extension.
    metadata = read_json("https://pypi.org/pypi/PyYAML/6.0.3/json")
    sdist = next(item for item in metadata["urls"] if item["packagetype"] == "sdist")
    yaml_tar = download(sdist["url"], CACHE / sdist["filename"], sdist["digests"]["sha256"])
    with tarfile.open(yaml_tar, "r:gz") as archive:
        for member in archive:
            marker = "/lib/yaml/"
            if member.isfile() and marker in member.name and member.name.endswith(".py"):
                result["yaml/" + member.name.split(marker, 1)[1]] = archive.extractfile(member).read()
            elif member.isfile() and member.name.endswith("/LICENSE"):
                result["yaml/LICENSE"] = archive.extractfile(member).read()
    return result


def base_files():
    for source in (ROOT / "Base").rglob("*"):
        relative = source.relative_to(ROOT / "Base")
        if not source.is_file() or any(part in {"exe", "runtime", "__pycache__", "bug_snapshots"} for part in relative.parts):
            continue
        if source.suffix.lower() not in {".py", ".yaml", ".yml", ".json", ".txt", ".md"}:
            continue
        if any(word in source.name.lower() for word in ("credentials", "secret.bundle")):
            continue
        yield source, relative.as_posix()


def package(arch, electron_zip, app_asar):
    CACHE.mkdir(parents=True, exist_ok=True)
    runtime_tar, runtime_digest = runtime_asset(arch)
    dependencies = dependency_files()
    version = json.loads((ROOT / "package.json").read_text())["version"]
    output_dir = ROOT / "dist"
    output_dir.mkdir(exist_ok=True)
    destination = output_dir / f"TestRun-App-{version}-mac-{arch}.zip"
    prefix = BUNDLE + "/Contents/Resources/"
    print(f"Assembling {destination.name}...", flush=True)
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as output:
        with zipfile.ZipFile(electron_zip) as electron:
            for entry in electron.infolist():
                if entry.is_dir() or not entry.filename.startswith("Electron.app/"):
                    continue
                if entry.filename.startswith("Electron.app/Contents/_CodeSignature/"):
                    continue
                data = electron.read(entry)
                name = BUNDLE + entry.filename[len("Electron.app"):]
                helper_name = None
                relative = entry.filename[len("Electron.app/"):].split("/")
                if len(relative) > 2 and relative[1] in ("Frameworks", "Library"):
                    for part in relative:
                        if part.startswith("Electron ") and part.endswith("Helper.app"):
                            helper_name = part[:-4]
                        elif part.startswith("Electron Helper") and part.endswith(".app"):
                            helper_name = part[:-4]
                    if helper_name:
                        branded_helper = PRODUCT + helper_name[len("Electron"):]
                        name = name.replace(helper_name + ".app", branded_helper + ".app")
                        if name.endswith("/Contents/MacOS/" + helper_name):
                            name = name[:-len(helper_name)] + branded_helper
                if name.endswith("/Contents/Info.plist"):
                    info = plistlib.loads(data)
                    display = branded_helper if helper_name else PRODUCT
                    identifier = "com.playstation.qa-automation-suite"
                    if helper_name:
                        identifier = info["CFBundleIdentifier"].replace("com.github.Electron", identifier)
                    info.update(CFBundleDisplayName=display, CFBundleName=display,
                                CFBundleExecutable=display, CFBundleIdentifier=identifier,
                                CFBundleShortVersionString=version, CFBundleVersion=version)
                    data = plistlib.dumps(info)
                if name == BUNDLE + "/Contents/MacOS/Electron":
                    name = BUNDLE + "/Contents/MacOS/" + PRODUCT
                if name.endswith("/Contents/Resources/electron.icns") and (ROOT / "electron-src/icon.icns").is_file():
                    data = (ROOT / "electron-src/icon.icns").read_bytes()
                mode = (entry.external_attr >> 16) & 0o777 or 0o644
                symlink = stat.S_ISLNK(entry.external_attr >> 16)
                zip_entry(output, name, data, mode, symlink)
        zip_entry(output, prefix + "app.asar", Path(app_asar).read_bytes())
        zip_entry(output, prefix + "mac-entitlements.plist", (ROOT / "scripts/mac-entitlements.plist").read_bytes())
        zip_entry(output, prefix + "test-run-version.json", json.dumps({"runtimeVersion": version, "windowsBaseline": "1.0.41"}).encode())
        for source, relative in base_files():
            zip_entry(output, prefix + "Base/" + relative, source.read_bytes())
        with tarfile.open(runtime_tar, "r:gz") as runtime:
            for member in runtime:
                if not member.name.startswith("python/") or member.isdir():
                    continue
                relative = member.name[len("python/"):]
                # Runtime users do not need package installers or their Windows launchers.
                if relative.startswith(("lib/python3.12/ensurepip/", "bin/pip")):
                    continue
                if relative.startswith("lib/python3.12/site-packages/"):
                    package_name = relative.split("/")[3]
                    if package_name == "pip" or package_name.startswith("pip-"):
                        continue
                target = prefix + "Base/runtime/" + relative
                if member.issym():
                    if PurePosixPath(member.linkname).is_absolute():
                        raise RuntimeError("Python runtime contains an absolute symlink.")
                    zip_entry(output, target, member.linkname.encode(), member.mode, True)
                elif member.isfile():
                    zip_entry(output, target, runtime.extractfile(member).read(), member.mode)
                else:
                    raise RuntimeError(f"Unsupported runtime archive member: {member.name}")
        for relative, data in dependencies.items():
            zip_entry(output, prefix + "Base/runtime/lib/python3.12/site-packages/" + relative, data)
        zip_entry(output, "Install TestRun App.command", (ROOT / "scripts" / "install-mac.command").read_bytes(), 0o755)
        zip_entry(output, "MAC-ENTITLEMENTS.plist", (ROOT / "scripts" / "mac-entitlements.plist").read_bytes())
        zip_entry(output, "READ-ME-FIRST.md", (ROOT / "docs" / "MAC-INSTALL.md").read_bytes())
        manifest = {
            "app_version": version, "architecture": arch, "python_version": PYTHON_VERSION,
            "python_release": PYTHON_RELEASE, "python_archive_digest": runtime_digest,
            "electron_archive_sha256": hashlib.sha256(Path(electron_zip).read_bytes()).hexdigest(),
            "app_asar_sha256": hashlib.sha256(Path(app_asar).read_bytes()).hexdigest(),
            "signing": "Ad-hoc signed locally by Install TestRun App.command; not Apple notarized.",
        }
        zip_entry(output, "build-manifest.json", json.dumps(manifest, indent=2).encode())
    digest = hashlib.sha256(destination.read_bytes()).hexdigest()
    destination.with_suffix(".zip.sha256").write_text(f"{digest}  {destination.name}\n", encoding="utf-8")
    print(f"Created {destination.name} ({destination.stat().st_size / 1024**2:.1f} MB), SHA256 {digest}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("prepare", "package"))
    parser.add_argument("--arch", choices=("arm64", "x64"))
    parser.add_argument("--electron-zip")
    parser.add_argument("--asar")
    options = parser.parse_args()
    if options.action == "prepare":
        prepare()
    else:
        if not all((options.arch, options.electron_zip, options.asar)):
            parser.error("package requires --arch, --electron-zip, and --asar")
        package(options.arch, options.electron_zip, options.asar)
