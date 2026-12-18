"""Authenticated HTTP, SES and scheduled intake; mail never reaches TestRail directly."""
import base64
import hmac
import json
import os
from pathlib import Path
import re
import uuid

from notifications import MailError, announcement, in_window, local_time, parse_notification, utc_now
from storage import Conflict, Store
from relay_router import handle_relay, lease_alive
import inbound_mail

SETTINGS_PATH = Path(__file__).with_name("settings.json")


def response(status, body):
    return {"statusCode": status, "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
            "body": json.dumps(body)}


def status_for(store, settings, now):
    day = local_time(settings, now).strftime("%Y-%m-%d")
    daily, _ = store.read("days/" + day)
    job, _ = store.read("jobs/" + daily["jobKey"]) if daily else (None, None)
    status = job["status"] if job else "waiting"
    slack_enabled = settings.get("slackDeliveryMode") != "off"
    if status == "awaiting_slack" and not slack_enabled:
        status = "done"
    result = {"enabled": settings["enabled"], "inWindow": in_window(settings, now),
              "day": day, "status": status, "done": status == "done", "requiresReview": False}
    needs_mail = not settings.get("mailRecipient") and (
        status == "waiting" or (status == "queued" and settings.get("workerMode") == "direct"))
    result["canCheckMail"] = settings["enabled"] and result["inWindow"] and needs_mail
    if settings.get("mailRecipient"):
        candidate, _ = store.read("mail/" + day)
        result.update(mailIntake="ses", stagedMail=bool(candidate and candidate["recipient"] == settings["mailRecipient"]))
    if job:
        result.update(jobKey=job["job"]["jobKey"], clNumber=job["job"]["clNumber"],
                      planUrl=(job.get("result") or {}).get("url"),
                      requiresReview=job["status"] == "review_required" or
                          (job["status"] == "creating" and not lease_alive(job, now)))
        if slack_enabled and status in {"awaiting_slack", "done"} and job.get("channels"):
            result["message"] = announcement(job["job"], job["result"])
            result["channels"] = job["channels"]
            result["pendingChannels"] = [channel for channel, state in job["channels"].items() if state["status"] == "pending"]
            result["requiresReview"] = any(state["status"] in {"sending", "review_required"} for state in job["channels"].values())
    return result


def queue_job(job, store, sqs, queue_url, settings, now):
    day_name = "days/" + job["runDate"]
    daily, _ = store.read(day_name)
    if daily and daily["jobKey"] != job["jobKey"]:
        return {"accepted": False, "reason": "daily_job_already_selected"}
    receipt_name = "jobs/" + job["jobKey"]
    receipt, _ = store.read(receipt_name)
    if not receipt:
        receipt = {"schemaVersion": 1, "job": job, "status": "queued",
                   "queuedAt": now.isoformat(), "channels": {}}
        store.write(receipt_name, receipt)
    if not daily:
        # Persist the job before publishing its daily pointer. A failed write or
        # concurrent candidate cannot leave that pointer pointing at no job.
        store.write(day_name, {"jobKey": job["jobKey"]})
    if receipt["status"] == "queued" and settings.get("workerMode", "direct") == "direct":
        sqs.send_message(QueueUrl=queue_url, MessageBody=json.dumps({"jobKey": job["jobKey"]}),
            MessageGroupId="smoke-single-writer", MessageDeduplicationId=job["jobKey"])
    return {"accepted": True, "jobKey": job["jobKey"], "status": receipt["status"]}


def handle(event, settings, store, sqs, queue_url, key, now=None, worker_key=None):
    now = now or utc_now()
    headers = {k.lower(): str(v) for k, v in (event.get("headers") or {}).items()}
    path = event.get("rawPath", "")
    worker_route = path.startswith("/worker/")
    supplied_key = headers.get("x-testrun-worker-key" if worker_route else "x-testrun-key", "")
    expected_key = worker_key if worker_route else key
    if not expected_key or not hmac.compare_digest(supplied_key, expected_key):
        return response(401, {"error": "Authentication required."})
    method = event.get("requestContext", {}).get("http", {}).get("method")
    if method == "GET" and path == "/status":
        return response(200, status_for(store, settings, now))
    worker_paths = {"/worker/claim", "/worker/heartbeat", "/worker/creating", "/worker/result"}
    if method != "POST" or path not in {"/notify", "/slack/claim", "/slack/ack", "/slack/fail", *worker_paths}:
        return response(404, {"error": "Unknown operation."})
    if path == "/notify" and settings.get("mailRecipient"):
        return response(200, {"accepted": False, "reason": "using_ses"})
    # No new mailbox jobs after 10 AM. An in-flight successful Slack post can
    # still be acknowledged after the cutoff without risking another post.
    if not settings["enabled"] or (path == "/notify" and not in_window(settings, now)):
        return response(200, {"accepted": False, "reason": "disabled" if not settings["enabled"] else "outside_window"})
    if path.startswith("/slack/") and settings.get("slackDeliveryMode") == "off":
        return response(200, {"post": False, "status": "disabled"})
    try:
        raw = event.get("body") or "{}"
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw, validate=True).decode()
        if len(raw.encode()) > 220_000:
            return response(413, {"error": "Notification is too large."})
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise ValueError()
    except (ValueError, UnicodeError):
        return response(400, {"error": "A JSON object is required."})
    try:
        if path in worker_paths:
            return response(200, handle_relay(path, body, store, settings, now))
        if path == "/notify":
            job = parse_notification(body, settings, now)
            result = queue_job(job, store, sqs, queue_url, settings, now)
            return response(202 if result["accepted"] else 200, result)
        job_key, channel = str(body.get("jobKey") or ""), str(body.get("channel") or "")
        if not re.fullmatch(r"[a-f0-9]{64}", job_key) or channel not in settings["slackChannels"]:
            raise MailError("Invalid job or Slack channel.")
        daily, _ = store.read("days/" + local_time(settings, now).strftime("%Y-%m-%d"))
        if not daily or daily["jobKey"] != job_key:
            raise MailError("This job is not today's selected build.")
        receipt, etag = store.read("jobs/" + job_key)
        if not receipt or receipt["status"] not in {"awaiting_slack", "done"}:
            raise MailError("The smoke plan is not verified for announcement.")
        delivery = receipt.get("channels", {}).get(channel)
        if not delivery:
            return response(200, {"post": False, "status": "no_delivery_scheduled"})
        if path == "/slack/claim":
            if delivery["status"] != "pending":
                return response(200, {"post": False, "status": delivery["status"]})
            delivery.update(status="sending", deliveryId=str(uuid.uuid4()), startedAt=now.isoformat())
            store.write("jobs/" + job_key, receipt, etag)
            return response(200, {"post": True, "deliveryId": delivery["deliveryId"],
                                  "message": announcement(receipt["job"], receipt["result"])})
        if delivery.get("deliveryId") != body.get("deliveryId"):
            raise MailError("Slack delivery ID does not match the saved attempt.")
        if path == "/slack/ack" and delivery["status"] == "sent":
            return response(200, {"done": receipt["status"] == "done"})
        if delivery["status"] != "sending":
            raise MailError("This Slack delivery needs manual review.")
        delivery.update(status="sent" if path == "/slack/ack" else "review_required", finishedAt=now.isoformat())
        if all(item["status"] == "sent" for item in receipt["channels"].values()):
            receipt.update(status="done", completedAt=now.isoformat())
        store.write("jobs/" + job_key, receipt, etag)
        return response(200, {"done": receipt["status"] == "done"})
    except MailError as error:
        return response(422, {"error": str(error)})
    except Conflict:
        return response(409, {"error": "Concurrent operation; check status before retrying."})


def lambda_handler(event, context):
    import boto3
    settings = json.loads(SETTINGS_PATH.read_text())
    settings["enabled"] = os.environ.get("TESTRUN_ENABLED") == "true"
    settings["workerMode"] = os.environ.get("TESTRUN_WORKER_MODE", "relay")
    settings["slackDeliveryMode"] = os.environ.get("TESTRUN_SLACK_MODE", "aws")
    recipient = os.environ.get("TESTRUN_MAIL_RECIPIENT", "")
    if recipient:
        settings["mailRecipient"] = recipient
    if "Records" in event or event == inbound_mail.POLL_EVENT:
        if not recipient:
            return {"accepted": False, "reason": "mail_route_not_configured"}
        try:
            s3 = boto3.client("s3")
            store = Store(s3, os.environ["TESTRUN_BUCKET"], settings["statePrefix"])
            now = utc_now()
            if event == inbound_mail.POLL_EVENT:
                return inbound_mail.poll(settings, store, boto3.client("sqs"), os.environ["TESTRUN_QUEUE_URL"],
                                         now, queue_job)
            return inbound_mail.capture(event["Records"], settings, store, s3,
                                        os.environ["TESTRUN_MAIL_BUCKET"], recipient, now)
        except Exception:
            # Trigger AWS retries for transient failures without logging raw MIME.
            raise RuntimeError("TestRun mail processing did not complete.") from None
    try:
        secrets = boto3.client("secretsmanager", region_name=settings["awsRegion"])
        key = json.loads(secrets.get_secret_value(SecretId=settings["ingestSecret"])["SecretString"])["key"]
        worker_key = json.loads(secrets.get_secret_value(SecretId="testrun-automation/worker")["SecretString"])["key"]
        store = Store(boto3.client("s3"), os.environ["TESTRUN_BUCKET"], settings["statePrefix"])
        result = handle(event, settings, store, boto3.client("sqs"), os.environ["TESTRUN_QUEUE_URL"], key, worker_key=worker_key)
        if result["statusCode"] in {200, 202}:
            try:
                daily, _ = store.read("days/" + local_time(settings).strftime("%Y-%m-%d"))
                if daily:
                    from telemetry import publish_roi
                    roi_key = json.loads(secrets.get_secret_value(SecretId=settings["roiSecret"])["SecretString"]).get("key")
                    publish_roi(store, "jobs/" + daily["jobKey"], settings, roi_key)
            except Exception:
                pass  # Stable event ID and receipt permit safe later delivery.
        return result
    except Exception:
        # Do not emit raw AWS exceptions or event bodies into CloudWatch.
        return response(503, {"error": "Automation state is unavailable; no new job is confirmed."})
