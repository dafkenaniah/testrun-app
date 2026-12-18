"""Finite TestRun jobs for a separately enrolled VPN-side companion."""
from datetime import datetime, timedelta
import hashlib
import hmac
import json
import re
import uuid

from notifications import MailError, in_window, local_time, mark_verified

MODE_TO_MODE_GROUP = "mode_to_mode"


def expiry(now):
    return (now + timedelta(minutes=3)).isoformat()


def lease_alive(receipt, now):
    try:
        return datetime.fromisoformat(receipt["leaseUntil"]) > now
    except (KeyError, ValueError, TypeError):
        return False


def expected_run_groups(job, groups):
    expected = set(job["consoles"])
    if job.get("profile") == "full" and MODE_TO_MODE_GROUP in groups:
        expected.add(MODE_TO_MODE_GROUP)
    return expected


def normalize_result(job, preview, value):
    if not isinstance(value, dict):
        raise MailError("Invalid worker result.")
    # Reconstruct names/links locally; do not persist provider error text or
    # arbitrary nested fields that might reflect credentials.
    result = {"success": value.get("success") is True}
    plan_id = value.get("planId")
    if type(plan_id) is int and plan_id > 0:
        result.update(planId=plan_id,
            url=f"https://wwsqatestrail.wws.sony.com/testrail/index.php?/plans/view/{plan_id}")
    if not result["success"]:
        result["partial"] = bool(plan_id)
        return result
    runs = value.get("createdRuns")
    plans = value.get("createdPlans")
    groups = preview.get("groups") or {}
    expected_groups = expected_run_groups(job, groups)
    if (set(groups) != expected_groups or not isinstance(runs, list) or len(runs) != len(expected_groups) or
        not isinstance(plans, list) or len(plans) != 1 or not result.get("planId") or
        plans[0].get("id") != plan_id or
        {run.get("console") for run in runs} != expected_groups or
        value.get("totalCases") != preview["caseCount"]):
        raise MailError("The result does not match the selected smoke plan.")
    clean_runs = []
    ids = set()
    for run in runs:
        run_id, console = run.get("id"), run["console"]
        if type(run_id) is not int or run_id <= 0 or run_id in ids or run.get("caseCount") != len(groups[console]):
            raise MailError("Smoke run verification is incomplete.")
        ids.add(run_id)
        clean_runs.append({"id": run_id, "console": console, "caseCount": run["caseCount"]})
    assignments = sum(run["caseCount"] for run in clean_runs)
    if value.get("caseAssignments") != assignments:
        raise MailError("The run membership totals do not match the preview.")
    result.update(createdRuns=clean_runs, createdPlans=[{"id": plan_id}],
                  totalCases=preview["caseCount"], caseAssignments=assignments)
    for key in ("viewerExcluded", "playgoExcluded"):
        if type(value.get(key)) is int and value[key] >= 0:
            result[key] = value[key]
    return result


def handle_relay(path, body, store, settings, now):
    # Delivery of an already-created result may resume after a VPN outage or
    # after midnight. A matching saved lease is still required.
    late_delivery = path in {"/worker/result", "/worker/heartbeat"}
    if late_delivery and re.fullmatch(r"[a-f0-9]{64}", str(body.get("jobKey") or "")):
        daily = {"jobKey": body["jobKey"]}
    else:
        daily, _ = store.read("days/" + local_time(settings, now).strftime("%Y-%m-%d"))
    if not daily:
        return {"work": False, "reason": "no_daily_job"}
    name = "jobs/" + daily["jobKey"]
    receipt, etag = store.read(name)
    if not receipt:
        raise MailError("The selected job receipt is unavailable.")
    if path == "/worker/claim":
        if settings.get("workerMode") != "relay" or not settings["enabled"] or not in_window(settings, now):
            return {"work": False, "reason": "disabled_or_outside_window"}
        claimable = receipt["status"] == "queued" or (receipt["status"] == "claimed" and not lease_alive(receipt, now))
        if not claimable:
            return {"work": False, "reason": receipt["status"]}
        receipt.update(status="claimed", leaseId=str(uuid.uuid4()), leaseUntil=expiry(now))
        store.write(name, receipt, etag)
        return {"work": True, "job": receipt["job"], "leaseId": receipt["leaseId"]}
    if (body.get("jobKey") != daily["jobKey"] or
        not receipt.get("leaseId") or not hmac.compare_digest(str(body.get("leaseId") or ""), receipt["leaseId"])):
        raise MailError("The worker claim does not match this job.")
    if path == "/worker/heartbeat":
        if receipt["status"] in {"claimed", "creating"}:
            receipt["leaseUntil"] = expiry(now)
            store.write(name, receipt, etag)
        return {"status": receipt["status"]}
    if path == "/worker/creating":
        if not settings["enabled"] or not in_window(settings, now):
            return {"create": False, "reason": "disabled_or_outside_window"}
        if receipt["status"] != "claimed" or not lease_alive(receipt, now):
            return {"create": False, "reason": "claim_not_active"}
        preview = body.get("preview")
        job = receipt["job"]
        groups = preview.get("groups") if isinstance(preview, dict) else None
        if (not isinstance(preview, dict) or not re.fullmatch(r"[a-f0-9]{64}", str(preview.get("previewHash") or "")) or
            type(preview.get("caseCount")) is not int or preview["caseCount"] <= 0 or
            not isinstance(groups, dict) or preview.get("runCount") != len(groups) or
            set(groups) != expected_run_groups(job, groups)):
            raise MailError("The smoke preview does not match this job.")
        for case_ids in groups.values():
            if (not isinstance(case_ids, list) or not case_ids or any(type(value) is not int or value <= 0 for value in case_ids) or
                len(case_ids) != len(set(case_ids)) or
                len(case_ids) > preview["caseCount"]):
                raise MailError("Invalid preview case membership.")
        shared_ids = set(groups.get(MODE_TO_MODE_GROUP, []))
        if any(shared_ids.intersection(groups[console]) for console in job["consoles"]):
            raise MailError("Mode to Mode checks must belong to only the shared run.")
        receipt.update(status="creating", creatingAt=now.isoformat(), preview=preview)
        store.write(name, receipt, etag)
        return {"create": True}
    if path == "/worker/result":
        normalized = normalize_result(receipt["job"], receipt.get("preview") or {}, body.get("result"))
        result_hash = hashlib.sha256(json.dumps(normalized, sort_keys=True).encode()).hexdigest()
        if receipt["status"] in {"awaiting_slack", "done", "review_required"}:
            if receipt.get("resultHash") != result_hash:
                raise MailError("A different result was already saved.")
            return {"saved": True, "status": receipt["status"]}
        if receipt["status"] != "creating":
            raise MailError("No creating receipt exists for this result.")
        seconds = body.get("elapsedSeconds")
        if not isinstance(seconds, (int, float)) or not 0 <= seconds <= 86400:
            raise MailError("Invalid worker elapsed time.")
        receipt.update(result=normalized, resultHash=result_hash, elapsedSeconds=seconds)
        if normalized["success"]:
            mark_verified(receipt, settings, now)
        else:
            receipt.update(status="review_required", error="Creation was unsuccessful or uncertain. Review TestRail before retrying.")
        store.write(name, receipt, etag)
        return {"saved": True, "status": receipt["status"]}
    raise MailError("Unsupported worker operation.")
