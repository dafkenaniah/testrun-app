"""TestRun companion on the BOB relay host. No mailbox access or Slack credentials."""
import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit

import requests
from notifications import in_window

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "Base" if (ROOT / "Base").is_dir() else ROOT.parent / "Base"))
import build_smoke_checks as smoke

KEYCHAIN_SERVICE = "TestRun Smoke Connector"


class Router:
    def __init__(self, url, key):
        parsed = urlsplit(url)
        if parsed.scheme != "https" or not parsed.hostname or not (
            parsed.hostname.endswith(".lambda-url.us-west-2.on.aws") or
            parsed.hostname.endswith(".execute-api.us-west-2.amazonaws.com")):
            raise ValueError("A registered TestRun router URL is required.")
        self.url, self.key = url.rstrip("/"), key
        self.session = requests.Session()
        self.session.trust_env = False

    def post(self, path, payload):
        # Never retry TestRail POSTs here. These finite state endpoints only
        # commit/replay receipts, so result delivery is safe to retry.
        response = self.session.post(self.url + path, json=payload,
            headers={"x-testrun-worker-key": self.key}, timeout=(10, 35), allow_redirects=False)
        if response.status_code != 200:
            raise RuntimeError("The TestRun router did not accept this operation.")
        return response.json()


def desktop_credentials(path):
    value = json.loads(Path(path).read_text())["testrail"]
    config = {key: value[key] for key in ("url", "username", "password")}
    if config["url"].rstrip("/") != "https://wwsqatestrail.wws.sony.com/testrail":
        raise ValueError("The relay must use the app's Sony TestRail connection.")
    return config


def process(router, work, config, state_dir, stop):
    job = work["job"]
    binding = {"jobKey": job["jobKey"], "leaseId": work["leaseId"]}
    heartbeat_stop = threading.Event()
    def heartbeat():
        while not heartbeat_stop.wait(45):
            try:
                router.post("/worker/heartbeat", binding)
            except Exception:
                pass
    thread = threading.Thread(target=heartbeat, daemon=True)
    thread.start()
    started = time.monotonic()
    try:
        payload = {key: job[key] for key in ("profile", "projectId", "suiteId", "consoles", "clNumber", "runDate")}
        # The cloud cannot turn this companion into an arbitrary TestRail writer.
        expected_suite = 262925 if job["profile"] == "full" else 290299
        if job["profile"] not in {"full", "tech"} or (job["projectId"], job["suiteId"]) != (250, expected_suite):
            raise ValueError("Unapproved smoke destination.")
        payload.update(mode="preview", excludedCases=[], testRailConfig=config)
        review = smoke.build(payload)
        preview = {key: review[key] for key in ("previewHash", "caseCount", "runCount", "groups")}
        if stop.is_set() or not router.post("/worker/creating", dict(binding, preview=preview)).get("create"):
            return
        payload.update(mode="create", previewHash=review["previewHash"])
        try:
            result = smoke.build(payload)
        except Exception:
            result = {"success": False}
        # Persist only safe identifiers/counts, never passwords or provider text.
        from relay_router import normalize_result
        try:
            safe_result = normalize_result(job, preview, result)
        except Exception:
            safe_result = {"success": False}
        packet = dict(binding, result=safe_result, elapsedSeconds=round(time.monotonic() - started, 3))
        state_dir.mkdir(parents=True, exist_ok=True)
        receipt_path = state_dir / (job["jobKey"] + ".json")
        temp_path = receipt_path.with_suffix(".new")
        temp_path.write_text(json.dumps(packet) + "\n")
        temp_path.chmod(0o600)
        temp_path.replace(receipt_path)
        deliver_saved(router, state_dir)
    finally:
        heartbeat_stop.set()
        thread.join(timeout=2)


def deliver_saved(router, state_dir):
    for path in sorted(state_dir.glob("*.json")):
        try:
            packet = json.loads(path.read_text())
            if router.post("/worker/result", packet).get("saved"):
                # Keep local success evidence for BOB recovery; exclude it from
                # future delivery scans without losing the result.
                path.replace(path.with_suffix(".delivered"))
        except Exception:
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--read-only", action="store_true")
    args = parser.parse_args()
    connection = json.loads(args.config.read_text())
    settings = json.loads((ROOT / "settings.json").read_text())
    if args.read_only:
        payload = {"mode": "preview", "projectId": 250, "suiteId": 262925, "profile": "full",
                   "consoles": ["ps5", "xb2", "nsw"], "testRailConfig": desktop_credentials(connection["desktopConfig"])}
        result = smoke.build(payload)
        print(json.dumps({key: result[key] for key in ("success", "caseCount", "runCount", "viewerExcluded", "playgoExcluded")}))
        return
    key = subprocess.run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
                         capture_output=True, text=True, check=True).stdout.strip()
    router = Router(connection["apiUrl"], key)
    state_dir = Path(connection["stateDir"])
    state_dir.mkdir(parents=True, exist_ok=True)
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    while not stop.is_set():
        try:
            # Finish an already-created job's result delivery even after 10 AM.
            deliver_saved(router, state_dir)
            if in_window(settings):
                work = router.post("/worker/claim", {})
                if work.get("work"):
                    process(router, work, desktop_credentials(connection["desktopConfig"]), state_dir, stop)
        except Exception:
            print(json.dumps({"event": "relay_wait", "message": "Relay dependency unavailable; no creation retry was started."}), flush=True)
        stop.wait(30)


if __name__ == "__main__":
    main()
