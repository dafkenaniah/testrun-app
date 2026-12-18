#!/usr/bin/env python3
"""BOB's deterministic, checksum-verified TestRun worker recovery."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

BUCKET = "mlb-roi-dashboard-563535445231-us-west-2"
REGION = "us-west-2"
PREFIX = "testrun-automation/recovery/"
APP = Path("/opt/testrun-automation")


def aws(*args):
    result = subprocess.run(["aws", *args, "--region", REGION], capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError("AWS recovery dependency is unavailable.")
    return result.stdout


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verify_archive(path, expected_sha, stage):
    if sha(path.read_bytes()) != expected_sha:
        raise ValueError("Recovery ZIP checksum mismatch.")
    with ZipFile(path) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError("Duplicate recovery archive paths.")
        for name in names:
            parts = PurePosixPath(name).parts
            if name.startswith("/") or "\\" in name or ".." in parts:
                raise ValueError("Unsafe recovery archive path.")
            if (archive.getinfo(name).external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError("Recovery symlinks are prohibited.")
        manifest = json.loads(archive.read("package-manifest.json"))
        if manifest.get("schemaVersion") != 1 or not manifest.get("files"):
            raise ValueError("Invalid recovery manifest.")
        expected_names = {"package-manifest.json"}
        for item in manifest["files"]:
            data = archive.read(item["path"])
            expected_names.add(item["path"])
            if len(data) != item["bytes"] or sha(data) != item["sha256"]:
                raise ValueError("Recovery file checksum mismatch.")
        if set(names) != expected_names:
            raise ValueError("Unmanifested recovery files.")
        archive.extractall(stage)
    return manifest


def intact(release, manifest):
    try:
        for item in manifest["files"]:
            data = (release / item["path"]).read_bytes()
            if sha(data) != item["sha256"] or len(data) != item["bytes"]:
                return False
        return (release / "venv/bin/python").is_file()
    except OSError:
        return False


def rebuild(install=False):
    # A lost receipt must be restored from its S3 object version, never replaced
    # by an empty state database or a synthesized "not created" record.
    pointer = json.loads(aws("s3", "cp", f"s3://{BUCKET}/{PREFIX}current.json", "-", "--only-show-errors"))
    if pointer.get("schemaVersion") != 1 or not re.fullmatch(r"[a-f0-9]{64}", pointer.get("workerSha256", "")):
        raise ValueError("Invalid BOB recovery pointer.")
    key = pointer.get("workerKey", "")
    if not key.startswith(PREFIX) or not re.fullmatch(r"[A-Za-z0-9/_+.-]+", key) or ".." in key:
        raise ValueError("Invalid BOB recovery package key.")
    queue_url = pointer.get("queueUrl", "")
    if not re.fullmatch(r"https://sqs\.us-west-2\.amazonaws\.com/563535445231/testrun-email-smokes\.fifo", queue_url):
        raise ValueError("Invalid recovery queue.")
    with tempfile.TemporaryDirectory(prefix="testrun-bob-") as tmp:
        stage = Path(tmp) / "stage"
        archive = Path(tmp) / "worker.zip"
        aws("s3", "cp", f"s3://{BUCKET}/{key}", str(archive), "--only-show-errors")
        manifest = verify_archive(archive, pointer["workerSha256"], stage)
        if not install:
            return {"verified": True, "files": len(manifest["files"]), "installed": False}
        release = APP / "releases" / pointer["workerSha256"]
        service_present = Path("/etc/systemd/system/testrun-smoke-worker.service").exists()
        was_intact = intact(release, manifest)
        active = subprocess.run(["systemctl", "is-active", "--quiet", "testrun-smoke-worker.service"]).returncode == 0
        if not was_intact:
            # Stop before touching a possibly executing worker. A 'creating'
            # receipt survives and prevents a second TestRail POST after restart.
            if service_present:
                subprocess.run(["systemctl", "stop", "testrun-smoke-worker.service"], check=True)
            release.parent.mkdir(parents=True, exist_ok=True)
            rebuilt = release.with_name(release.name + ".rebuild")
            if rebuilt.exists():
                shutil.rmtree(rebuilt)
            shutil.copytree(stage, rebuilt)
            subprocess.run(["/usr/bin/python3.11", "-m", "venv", str(rebuilt / "venv")], check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run([str(rebuilt / "venv/bin/python"), "-m", "pip", "install", "--no-index",
                            "--find-links", str(rebuilt / "wheelhouse"), "-r", str(rebuilt / "requirements.txt")],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if release.exists():
                damaged = release.with_name(release.name + ".damaged-" + str(os.getpid()))
                release.rename(damaged)  # Preserve evidence until manual cleanup.
            rebuilt.rename(release)
        APP.mkdir(parents=True, exist_ok=True)
        current = APP / "current"
        changed_release = not current.is_symlink() or current.resolve() != release.resolve()
        temporary_link = APP / "current.new"
        temporary_link.unlink(missing_ok=True)
        temporary_link.symlink_to(release)
        temporary_link.replace(current)
        env_path = Path("/etc/testrun-automation.env")
        enabled = "true" if pointer.get("enabled") is True else "false"
        slack_mode = pointer.get("slackDeliveryMode", "aws")
        if slack_mode not in {"aws", "flow", "off"}:
            raise ValueError("Invalid Slack delivery mode.")
        content = (f"TESTRUN_BUCKET={BUCKET}\nTESTRUN_QUEUE_URL={queue_url}\n"
                   f"TESTRUN_ENABLED={enabled}\nTESTRUN_SLACK_MODE={slack_mode}\n")
        config_changed = not env_path.exists() or env_path.read_text() != content
        env_path.write_text(content)
        env_path.chmod(0o640)
        subprocess.run(["chown", "root:testrun-automation", str(env_path)], check=True)
        unit = """[Unit]
Description=TestRun build notification smoke worker
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
User=testrun-automation
Group=testrun-automation
EnvironmentFile=/etc/testrun-automation.env
Environment=PYTHONDONTWRITEBYTECODE=1
ExecStart=/opt/testrun-automation/current/venv/bin/python -B -s /opt/testrun-automation/current/worker.py
Restart=always
RestartSec=15
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
[Install]
WantedBy=multi-user.target
"""
        unit_path = Path("/etc/systemd/system/testrun-smoke-worker.service")
        unit_changed = not unit_path.exists() or unit_path.read_text() != unit
        unit_path.write_text(unit)
        subprocess.run(["systemctl", "daemon-reload"], check=True)
        subprocess.run(["systemctl", "enable", "testrun-smoke-worker.service"], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not was_intact or not active or changed_release or config_changed or unit_changed:
            subprocess.run(["systemctl", "restart", "testrun-smoke-worker.service"], check=True)
        return {"verified": True, "installed": True, "enabled": enabled == "true",
                "repaired": not was_intact or not active or changed_release or config_changed or unit_changed}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true")
    args = parser.parse_args()
    try:
        print(json.dumps(rebuild(args.install)))
    except Exception:
        print(json.dumps({"verified": False, "error": "BOB recovery failed; durable receipts were preserved."}))
        raise SystemExit(1)
