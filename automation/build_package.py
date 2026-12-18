"""Freeze the app's real smoke backend, flow, infrastructure and offline wheels."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import urllib.request
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
BASE_FILES = (
    "build_smoke_checks.py", "append_testrail_plan.py", "testrail_import.py",
    "rmi_export.py", "jira_fields.py", "tech_test_suite.py", "tech_test_smoke_profile.py",
)
AUTOMATION_FILES = (
    "settings.json", "notifications.py", "storage.py", "intake.py", "worker.py",
    "requirements.txt", "bob_rebuild.py", "cloudformation.json", "power-automate-flow.json",
    "build_package.py", "deploy.py", "README.md", "RECOVERY.md",
    "relay.py", "relay_router.py", "relay_recovery.py", "build_flow.py", "install_relay.py",
    "telemetry.py", "bob_watchdog.py",
    "build_flow_package.py", "build_flow_solution.py",
    "slack_delivery.py", "install_slack_cli.py",
    "power-automate-flow-aws.json", "slack-app-manifest.json", "SLACK_SETUP.md",
    "publish_flow.py", "inbound_mail.py", "MAIL_REDIRECT.md",
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_zip(path, files, purpose):
    manifest = {"schemaVersion": 1, "purpose": purpose,
        "files": [{"path": name, "bytes": len(data), "sha256": digest(data)}
                  for name, data in sorted(files.items())]}
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w", ZIP_DEFLATED) as archive:
        for name, data in sorted(files.items()):
            archive.writestr(name, data)
        archive.writestr("package-manifest.json", json.dumps(manifest, indent=2) + "\n")
    with ZipFile(path) as archive:
        for item in manifest["files"]:
            assert digest(archive.read(item["path"])) == item["sha256"]
    return digest(path.read_bytes())


def build(output, download=True):
    wheels = output / "wheelhouse"
    wheels.mkdir(parents=True, exist_ok=True)
    if download:
        subprocess.run([sys.executable, "-m", "pip", "download", "--dest", str(wheels),
            "--only-binary=:all:", "--platform", "manylinux2014_x86_64",
            "--python-version", "3.11", "--implementation", "cp",
            "-r", str(ROOT / "requirements.txt")], check=True)
    if not list(wheels.glob("*.whl")):
        raise ValueError("Offline dependency wheels are required for BOB recovery.")
    mac_wheels = output / "mac-wheelhouse"
    mac_wheels.mkdir(parents=True, exist_ok=True)
    if download:
        subprocess.run([sys.executable, "-m", "pip", "download", "--dest", str(mac_wheels),
            "--only-binary=:all:", "--platform", "macosx_11_0_arm64", "--python-version", "3.12",
            "--implementation", "cp", "requests==2.34.2"], check=True)
    if not list(mac_wheels.glob("*.whl")):
        raise ValueError("Offline Mac relay dependency wheels are required.")
    files = {name: (ROOT / name).read_bytes() for name in AUTOMATION_FILES}
    from install_slack_cli import ARCHIVE_SHA256, VERSION
    cli_archive = output / f"slack-cli-linux-amd64-{VERSION}.tar.gz"
    if not cli_archive.exists() and download:
        with urllib.request.urlopen(
                f"https://downloads.slack-edge.com/slack-cli/slack_cli_{VERSION}_linux_amd64.tar.gz",
                timeout=30) as response:
            cli_archive.write_bytes(response.read())
    cli_data = cli_archive.read_bytes()
    if digest(cli_data) != ARCHIVE_SHA256:
        raise ValueError("The pinned Slack CLI recovery archive does not match.")
    files["tools/" + cli_archive.name] = cli_data
    for name in BASE_FILES:
        files["Base/" + name] = (ROOT.parent / "Base" / name).read_bytes()
    for wheel in wheels.glob("*.whl"):
        files["wheelhouse/" + wheel.name] = wheel.read_bytes()
    for wheel in mac_wheels.glob("*.whl"):
        files["mac-wheelhouse/" + wheel.name] = wheel.read_bytes()
    worker_sha = write_zip(output / "worker.zip", files, "TestRun email smoke worker and complete recovery source")
    intake_files = {name: files[name] for name in (
        "settings.json", "notifications.py", "storage.py", "intake.py", "relay_router.py", "telemetry.py",
        "bob_watchdog.py", "slack_delivery.py", "inbound_mail.py")}
    intake_sha = write_zip(output / "intake.zip", intake_files, "TestRun email intake Lambda")
    receipt = {"schemaVersion": 1, "workerSha256": worker_sha, "intakeSha256": intake_sha,
               "sharedBackend": {name: digest(files["Base/" + name]) for name in BASE_FILES}}
    (output / "build-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT.parent / "build/email-smokes")
    parser.add_argument("--reuse-wheels", action="store_true")
    args = parser.parse_args()
    build(args.output, not args.reuse_wheels)
