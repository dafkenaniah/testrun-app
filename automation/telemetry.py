"""Smoke setup ROI, delivered with a stable ID after successful verification."""
import hashlib
import json
import urllib.request


def roi_event(receipt):
    result, job = receipt["result"], receipt["job"]
    seconds = float(receipt.get("elapsedSeconds") or 0)
    return {
        "eventId": "smoke-mail-" + job["jobKey"], "occurredAt": receipt["verifiedAt"],
        "appId": "testrun-app", "appName": "TestRun App", "appVersion": "email-smokes-1",
        "environment": "mlb27", "source": "aws-email-worker", "eventType": "time-savings-action",
        "user": {"userId": hashlib.sha256(b"testrun-build-automation").hexdigest(),
                 "userLabel": "TestRun build automation", "machineId": "testrun-smoke-relay"},
        "action": {"id": "smokeTests", "label": "Smoke Tests"},
        "count": 1, "minutesSaved": round(max(0, 8 - seconds / 60), 3),
        "details": {"manualMinutes": 8, "actualSeconds": seconds, "runCount": len(result["createdRuns"]),
                    "caseCount": result["totalCases"], "caseAssignments": result["caseAssignments"],
                    "clNumber": job["clNumber"], "planUrl": result["url"],
                    "estimateComponents": "Sign in/find suite 2m; start run 1m; name plan/platform runs 4m; verify 1m.",
                    "defensibility": "Uses the app's 8-minute smoke setup estimate; excludes smoke execution."},
    }


def publish_roi(store, name, settings, key):
    receipt, etag = store.read(name)
    if not key or not receipt or not receipt.get("verifiedAt") or receipt.get("roiPosted"):
        return
    request = urllib.request.Request(settings["roiEndpoint"], data=json.dumps(roi_event(receipt)).encode(),
        headers={"Content-Type": "application/json", "x-api-key": key}, method="POST")
    with urllib.request.urlopen(request, timeout=10) as response:
        if response.status != 200:
            return
    receipt["roiPosted"] = True
    store.write(name, receipt, etag)
