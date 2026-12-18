"""Single SQS worker invoking the SAME preview/create backend as the desktop app."""
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time

from notifications import in_window, local_time, mark_verified, utc_now
from storage import Conflict, Store

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "Base" if (ROOT / "Base").is_dir() else ROOT.parent / "Base"))
import build_smoke_checks as smoke


def run_job(store, settings, job_key, config, now=None, builder=None):
    now = now or utc_now()
    name = "jobs/" + job_key
    receipt, etag = store.read(name)
    if not receipt or receipt["status"] != "queued":
        return "skipped"
    if not settings["enabled"] or not in_window(settings, now):
        return "deferred"
    job = receipt["job"]
    if job["runDate"] != local_time(settings, now).strftime("%Y-%m-%d"):
        receipt.update(status="expired", error="The notification's daily window ended.")
        store.write(name, receipt, etag)
        return "expired"
    payload = {key: job[key] for key in ("profile", "projectId", "suiteId", "consoles", "clNumber", "runDate")}
    payload.update(mode="preview", excludedCases=[], testRailConfig=config)
    build = builder or smoke.build
    started = time.monotonic()
    try:
        review = build(payload)
        if not review.get("success") or not review.get("previewHash"):
            raise ValueError()
    except Exception:
        # Preview performs GETs only, so a connectivity failure can retry safely.
        receipt.update(lastPreviewError="TestRail preview failed; no plan creation was attempted.",
                       lastPreviewAt=now.isoformat())
        store.write(name, receipt, etag)
        return "retry_preview"
    # Recheck the cutoff immediately before the first write.
    actual_now = now if now is not None and builder is not None else utc_now()
    if not in_window(settings, actual_now):
        return "deferred"
    receipt.update(status="creating", creatingAt=actual_now.isoformat(),
                   preview={"previewHash": review["previewHash"], "caseCount": review["caseCount"],
                            "runCount": review["runCount"], "groups": review["groups"]})
    creating_etag = store.write(name, receipt, etag)
    payload.update(mode="create", previewHash=review["previewHash"])
    try:
        result = build(payload)
    except Exception:
        result = {"success": False, "error": "Creation outcome is uncertain. Inspect TestRail before retrying."}
    # No automatic second create after any failed/uncertain POST, even if no
    # plan ID was returned. TestRail has no atomic idempotency-key support.
    receipt["result"] = {key: result[key] for key in (
        "success", "planId", "url", "partial", "createdPlans", "createdRuns", "totalCases",
        "caseAssignments", "viewerExcluded", "playgoExcluded") if key in result}
    receipt["elapsedSeconds"] = round(time.monotonic() - started, 3)
    if result.get("success"):
        mark_verified(receipt, settings, utc_now())
    else:
        receipt.update(status="review_required",
                       error="Creation failed or was partial. Review the saved plan link and TestRail before retrying.")
    store.write(name, receipt, creating_etag)
    return receipt["status"]


def roi_event(receipt):
    result, job = receipt["result"], receipt["job"]
    seconds = float(receipt.get("elapsedSeconds") or 0)
    return {
        "eventId": "smoke-mail-" + job["jobKey"], "occurredAt": receipt["verifiedAt"],
        "appId": "testrun-app", "appName": "TestRun App", "appVersion": "email-smokes-1",
        "environment": "mlb27", "source": "aws-email-worker", "eventType": "time-savings-action",
        "user": {"userId": hashlib.sha256(b"testrun-build-automation").hexdigest(),
                 "userLabel": "TestRun build automation", "machineId": "aws-smoke-worker"},
        "action": {"id": "smokeTests", "label": "Smoke Tests"},
        "count": 1, "minutesSaved": round(max(0, 8 - seconds / 60), 3),
        "details": {"manualMinutes": 8, "actualSeconds": seconds, "runCount": len(result["createdRuns"]),
                    "caseCount": result["totalCases"], "caseAssignments": result["caseAssignments"],
                    "clNumber": job["clNumber"], "planUrl": result["url"],
                    "estimateComponents": "Sign in/find suite 2m; start run 1m; name plan/platform runs 4m; verify 1m.",
                    "defensibility": "Uses the app's 8-minute smoke setup estimate; excludes smoke execution time."},
    }


def publish_roi(store, name, settings, roi_key):
    import requests
    receipt, etag = store.read(name)
    if not roi_key or not receipt or not receipt.get("verifiedAt") or receipt.get("roiPosted"):
        return
    try:
        response = requests.post(settings["roiEndpoint"], headers={"x-api-key": roi_key},
                                 json=roi_event(receipt), timeout=20)
        response.raise_for_status()
        receipt["roiPosted"] = True
        store.write(name, receipt, etag)
    except Conflict:
        pass  # Same event ID may be delivered again; ROI deduplicates it.
    except Exception:
        pass  # Keep the receipt for a later safe retry; never log credentials.


def main():
    import boto3
    settings = json.loads((ROOT / "settings.json").read_text())
    settings["enabled"] = os.environ.get("TESTRUN_ENABLED") == "true"
    settings["slackDeliveryMode"] = os.environ.get("TESTRUN_SLACK_MODE", "aws")
    settings["workerMode"] = os.environ.get("TESTRUN_WORKER_MODE", "direct")
    region = settings["awsRegion"]
    secrets = boto3.client("secretsmanager", region_name=region)
    sqs, s3 = boto3.client("sqs", region_name=region), boto3.client("s3", region_name=region)
    store = Store(s3, os.environ["TESTRUN_BUCKET"], settings["statePrefix"])
    queue_url = os.environ["TESTRUN_QUEUE_URL"]
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    while not stop.is_set():
        if not settings["enabled"] or settings["workerMode"] != "direct" or not in_window(settings):
            stop.wait(30)
            continue
        try:
            # Re-read credentials for rotation; never put them in argv or files.
            config = json.loads(secrets.get_secret_value(SecretId=settings["credentialSecret"])["SecretString"])
            roi_key = ""
            try:
                roi_key = json.loads(secrets.get_secret_value(SecretId=settings["roiSecret"])["SecretString"])["key"]
            except Exception:
                pass
            day, _ = store.read("days/" + local_time(settings).strftime("%Y-%m-%d"))
            if day:
                publish_roi(store, "jobs/" + day["jobKey"], settings, roi_key)
            messages = sqs.receive_message(QueueUrl=queue_url, MaxNumberOfMessages=1,
                                          WaitTimeSeconds=20, VisibilityTimeout=180).get("Messages", [])
            for message in messages:
                job_key = json.loads(message["Body"])["jobKey"]
                # Extend visibility while the app's paginated backend runs.
                heartbeat_stop = threading.Event()
                def heartbeat():
                    while not heartbeat_stop.wait(45):
                        try:
                            sqs.change_message_visibility(QueueUrl=queue_url,
                                ReceiptHandle=message["ReceiptHandle"], VisibilityTimeout=180)
                        except Exception:
                            pass
                thread = threading.Thread(target=heartbeat, daemon=True)
                thread.start()
                try:
                    outcome = run_job(store, settings, job_key, config)
                    publish_roi(store, "jobs/" + job_key, settings, roi_key)
                    if outcome not in {"deferred", "retry_preview"}:
                        sqs.delete_message(QueueUrl=queue_url, ReceiptHandle=message["ReceiptHandle"])
                finally:
                    heartbeat_stop.set()
                    thread.join(timeout=2)
        except Exception:
            print(json.dumps({"event": "worker_retry", "message": "Dependency unavailable; durable receipts preserved."}), flush=True)
            stop.wait(30)


if __name__ == "__main__":
    main()
