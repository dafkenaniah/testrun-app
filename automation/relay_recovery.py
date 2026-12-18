"""BOB recovery for the dedicated TestRun relay; never clears cloud job receipts."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile

from bob_rebuild import verify_archive

LABEL = "com.sie.testrun.smoke-relay"


def launchctl(*args):
    return subprocess.run(["launchctl", *args], capture_output=True, text=True)


def rebuild(config):
    root = Path(config["root"])
    source = Path(config["packagePath"])
    expected_sha = config["packageSha256"]
    release = root / "releases" / expected_sha
    uid = os.getuid()
    plist_path = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
    with tempfile.TemporaryDirectory(prefix="testrun-relay-recovery-") as tmp:
        stage = Path(tmp) / "code"
        manifest = verify_archive(source, expected_sha, stage)
        intact = release.is_dir()
        for item in manifest["files"]:
            path = release / item["path"]
            try:
                if hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
                    intact = False
                    break
            except OSError:
                intact = False
                break
        if not intact:
            launchctl("bootout", f"gui/{uid}/{LABEL}")
            release.parent.mkdir(parents=True, exist_ok=True)
            replacement = release.with_name(expected_sha + ".rebuild")
            if replacement.exists():
                shutil.rmtree(replacement)
            shutil.copytree(stage, replacement)
            if release.exists():
                release.rename(release.with_name(expected_sha + ".damaged-" + str(os.getpid())))
            replacement.rename(release)
    runtime = root / "runtime"
    runtime_python = runtime / "bin/python"
    runtime_ok = runtime_python.exists() and subprocess.run(
        [str(runtime_python), "-B", "-s", "-c", "import requests, urllib3"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
    if not runtime_ok:
        launchctl("bootout", f"gui/{uid}/{LABEL}")
        replacement = root / "runtime.rebuild"
        if replacement.exists():
            shutil.rmtree(replacement)
        subprocess.run([config["python"], "-m", "venv", str(replacement)], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run([str(replacement / "bin/python"), "-m", "pip", "install", "--no-index",
                        "--find-links", str(release / "mac-wheelhouse"), "requests==2.34.2"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if runtime.exists():
            runtime.rename(root / ("runtime.damaged-" + str(os.getpid())))
        replacement.rename(runtime)
    logs = root / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    expected_plist = {
        "Label": LABEL, "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 30,
        "ProgramArguments": [str(runtime_python), "-B", "-s", str(release / "relay.py"),
                             "--config", str(root / "connection.json")],
        "EnvironmentVariables": {"PYTHONDONTWRITEBYTECODE": "1"},
        "StandardOutPath": str(logs / "relay.log"), "StandardErrorPath": str(logs / "relay-error.log"),
    }
    plist_data = plistlib.dumps(expected_plist)
    plist_changed = not plist_path.exists() or plist_path.read_bytes() != plist_data
    plist_path.parent.mkdir(parents=True, exist_ok=True)
    if plist_changed:
        launchctl("bootout", f"gui/{uid}/{LABEL}")
        plist_path.write_bytes(plist_data)
    active = launchctl("print", f"gui/{uid}/{LABEL}").returncode == 0
    if not active:
        result = launchctl("bootstrap", f"gui/{uid}", str(plist_path))
        if result.returncode:
            raise RuntimeError("The dedicated relay service could not be started.")
    return {"verified": True, "dedicatedRelay": True, "repaired": not intact or not runtime_ok or plist_changed or not active}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(rebuild(json.loads(args.config.read_text()))))
    except Exception:
        print(json.dumps({"verified": False, "error": "Relay recovery dependency unavailable; cloud receipts preserved."}))
        raise SystemExit(1)
