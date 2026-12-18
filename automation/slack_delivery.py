"""AWS delivery for an approved TestRun Slack bot, using durable per-channel receipts."""
import json
import os
from pathlib import Path
import re
import urllib.request

from intake import handle, status_for
from notifications import in_window, utc_now
from storage import Store

CHANNELS = frozenset(("G010HE1R77G", "C09BNFYTP5Y"))
WORKSPACE = "T025FCT8A"
APP_ID = "A0CL5TCSLSG"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


class SlackBot:
    def __init__(self, credential):
        self.token = str(credential.get("botToken") or "")
        if not self.token.startswith("xoxb-") or credential.get("workspaceId") != WORKSPACE:
            raise ValueError("The approved TestRun bot connection is required.")
        if credential.get("appId") != APP_ID:
            raise ValueError("A registered TestRun Slack app is required.")
        self.opener = urllib.request.build_opener(NoRedirect())

    def post(self, channel, message):
        if channel not in CHANNELS:
            raise ValueError("Unapproved notification channel.")
        payload = {"channel": channel, "text": message, "mrkdwn": True,
                   "unfurl_links": False, "unfurl_media": False}
        request = urllib.request.Request("https://slack.com/api/chat.postMessage",
            data=json.dumps(payload).encode(), method="POST",
            headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"})
        with self.opener.open(request, timeout=12) as response:
            result = json.load(response)
        if result.get("ok") is not True or result.get("channel") != channel or not re.fullmatch(
                r"[0-9]+\.[0-9]+", str(result.get("ts") or "")):
            raise RuntimeError("Slack delivery was not confirmed.")


def deliver(settings, store, client, now=None):
    now = now or utc_now()
    if not settings["enabled"] or not in_window(settings, now):
        return {"status": "inactive", "posted": 0}
    status = status_for(store, settings, now)
    if status["status"] != "awaiting_slack" or status.get("requiresReview"):
        return {"status": status["status"], "posted": 0}
    if set(settings["slackChannels"]) != CHANNELS:
        raise ValueError("Only the two approved destination channels are allowed.")

    def operation(path, body):
        event = {"rawPath": path, "requestContext": {"http": {"method": "POST"}},
                 "headers": {"x-testrun-key": "internal-approved-slack-worker"},
                 "body": json.dumps(body)}
        result = handle(event, settings, store, None, None,
                        "internal-approved-slack-worker", now)
        if result["statusCode"] != 200:
            raise RuntimeError("The delivery receipt could not be committed.")
        return json.loads(result["body"])

    posted = 0
    for channel in status.get("pendingChannels", []):
        binding = {"jobKey": status["jobKey"], "channel": channel}
        claim = operation("/slack/claim", binding)
        if not claim.get("post"):
            continue
        binding["deliveryId"] = claim["deliveryId"]
        try:
            client.post(channel, claim["message"])
            operation("/slack/ack", binding)
            posted += 1
        except Exception:
            try:
                operation("/slack/fail", binding)
            except Exception:
                pass
            return {"status": "review_required", "posted": posted}
    return {"status": status_for(store, settings, now)["status"], "posted": posted}


def lambda_handler(event, context):
    settings = json.loads(Path(__file__).with_name("settings.json").read_text())
    settings["enabled"] = os.environ.get("TESTRUN_ENABLED") == "true"
    if (os.environ.get("TESTRUN_SLACK_MODE") != "aws" or not settings["enabled"]
            or os.environ.get("TESTRUN_SLACK_APPROVED") != "true"):
        return {"status": "disabled", "posted": 0}
    if not in_window(settings):
        return {"status": "outside_window", "posted": 0}
    try:
        import boto3
        store = Store(boto3.client("s3"), os.environ["TESTRUN_BUCKET"], settings["statePrefix"])
        status = status_for(store, settings, utc_now())
        if status["status"] != "awaiting_slack" or status.get("requiresReview"):
            return {"status": status["status"], "posted": 0}
        secret = boto3.client("secretsmanager").get_secret_value(
            SecretId="testrun-automation/slack")["SecretString"]
        return deliver(settings, store, SlackBot(json.loads(secret)))
    except Exception:
        return {"status": "dependency_unavailable", "posted": 0}
