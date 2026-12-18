"""Install a dedicated Mac companion with its own Keychain identity and BOB timer."""
import argparse
import hmac
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess

ROOT = Path(__file__).resolve().parent
DEFAULT_ROOT = Path.home() / "Library/Application Support/TestRun Smoke Relay"
LABEL = "com.sie.testrun.smoke-relay.bob"
SERVICE = "TestRun Smoke Connector"


def install(args):
    pointer = json.loads((args.build / "deployment.json").read_text())
    result = subprocess.run([args.aws, "secretsmanager", "get-secret-value", "--secret-id",
        "testrun-automation/worker", "--region", "us-west-2", "--profile", args.profile,
        "--query", "SecretString", "--output", "text"], capture_output=True, text=True, check=True)
    key = json.loads(result.stdout)["key"]
    if not key.isalnum() or len(key) != 48:
        raise ValueError("Invalid dedicated relay credential.")
    existing = subprocess.run(["security", "find-generic-password", "-s", SERVICE, "-w"],
                              capture_output=True, text=True)
    readback = existing.stdout.strip() if existing.returncode == 0 else ""
    if not hmac.compare_digest(key, readback):
        # Feed the secret over stdin, not argv, environment, a source file, or logs.
        # Routine code updates reuse an already matching Keychain identity.
        command = f'add-generic-password -U -s "{SERVICE}" -a "testrun-relay" -T /usr/bin/security -w "{key}"\n'
        subprocess.run(["security", "-i"], input=command, capture_output=True, text=True, check=True)
        readback = subprocess.run(["security", "find-generic-password", "-s", SERVICE, "-w"],
                                  capture_output=True, text=True, check=True).stdout.strip()
    if not hmac.compare_digest(key, readback):
        raise RuntimeError("The relay credential could not be verified in Keychain.")
    root = args.root
    root.mkdir(parents=True, exist_ok=True)
    root.chmod(0o700)
    package = root / "worker.zip"
    shutil.copy2(args.build / "worker.zip", package)
    package.chmod(0o600)
    connection = {"apiUrl": pointer["apiUrl"], "desktopConfig": str(args.desktop_config),
                  "stateDir": str(root / "outbox")}
    (root / "connection.json").write_text(json.dumps(connection, indent=2) + "\n")
    (root / "connection.json").chmod(0o600)
    config = {"root": str(root), "packagePath": str(package), "packageSha256": pointer["workerSha256"],
              "python": str(args.python)}
    path = root / "recovery-config.json"
    path.write_text(json.dumps(config, indent=2) + "\n")
    path.chmod(0o600)
    # Small trusted bootstrap copies. A reinstall recovers these from the
    # versioned AWS package if the disk itself is lost.
    for name in ("relay_recovery.py", "bob_rebuild.py"):
        shutil.copy2(ROOT / name, root / name)
    subprocess.run([str(args.python), "-B", "-s", str(root / "relay_recovery.py"), "--config", str(path)], check=True)
    logs = root / "logs"
    agent = {"Label": LABEL, "RunAtLoad": True, "StartInterval": 300,
        "ProgramArguments": [str(args.python), "-B", "-s", str(root / "relay_recovery.py"), "--config", str(path)],
        "StandardOutPath": str(logs / "bob-recovery.log"), "StandardErrorPath": str(logs / "bob-recovery-error.log")}
    plist_path = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)
    plist_path.write_bytes(plistlib.dumps(agent))
    subprocess.run(["launchctl", "bootstrap", f"gui/{os.getuid()}", str(plist_path)], check=True)
    print(json.dumps({"installed": True, "dedicated": True, "bobRecoveryIntervalMinutes": 5,
                      "credentials": "Mac Keychain", "root": str(root)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, default=ROOT.parent / "build/email-smokes")
    parser.add_argument("--aws", default="aws")
    parser.add_argument("--profile", default="testrun-automation-deployment")
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--python", type=Path, required=True)
    parser.add_argument("--desktop-config", type=Path,
        default=Path.home() / "Library/Application Support/playstation-qa-automation-suite/config/userConfig.json")
    install(parser.parse_args())
