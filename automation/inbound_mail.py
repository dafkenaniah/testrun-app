"""Stage verified SES redirects and select a build on the Pacific schedule."""
from datetime import datetime, timedelta
from email import policy
from email.parser import BytesParser
from re import fullmatch

from notifications import MailError, in_window, local_time, parse_notification
from storage import Conflict

MAX_MESSAGE_BYTES = 5 * 1024 * 1024
POLL_EVENT = {"testrunMailPoll": 1}
ADDRESS_PATTERN = r"[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}"
RULE_SET_PATTERN = r"[a-zA-Z0-9](?:[a-zA-Z0-9_-]{0,62}[a-zA-Z0-9])?"
RULE_NAME = "testrun-smoke-redirect"


def valid_route(recipient, rule_set):
    return (len(recipient) <= 254 and fullmatch(ADDRESS_PATTERN, recipient)
            and fullmatch(RULE_SET_PATTERN, rule_set))


def receipt_key(record, recipient):
    """Use the SES envelope, never the user-controlled To/Received headers."""
    if record.get("eventSource") != "aws:ses":
        raise MailError("Not an SES receipt.")
    mail, receipt = record["ses"]["mail"], record["ses"]["receipt"]
    if [value.lower() for value in receipt["recipients"]] != [recipient]:
        raise MailError("Not addressed to the dedicated mailbox.")
    message_id = mail["messageId"]
    if not fullmatch(r"[a-zA-Z0-9]{16,128}", message_id):
        raise MailError("Invalid SES message identifier.")
    return "inbound/" + message_id


def receive_job(record, raw, settings, now):
    """SES verdicts are provider metadata. Do not read Authentication-Results."""
    mail, receipt = record["ses"]["mail"], record["ses"]["receipt"]
    for verdict in ("dmarcVerdict", "dkimVerdict", "spamVerdict", "virusVerdict"):
        if receipt.get(verdict, {}).get("status") != "PASS":
            raise MailError(f"SES {verdict} did not pass.")
    if len(raw) > MAX_MESSAGE_BYTES:
        raise MailError("The message is too large.")
    received = datetime.fromisoformat(mail["timestamp"].replace("Z", "+00:00"))
    message = BytesParser(policy=policy.default).parsebytes(raw)
    from_headers = message.get_all("From", [])
    if len(from_headers) != 1 or from_headers[0].defects or len(from_headers[0].addresses) != 1:
        raise MailError("Expected exactly one original sender.")
    sender = from_headers[0].addresses[0].addr_spec.lower()
    if message.get("Sender"):
        # Allow standard Redirect (Resent-*), while rejecting From/Sender mismatches.
        senders = message.get_all("Sender", [])
        if (len(senders) != 1 or senders[0].defects or len(senders[0].addresses) != 1 or
            senders[0].addresses[0].addr_spec.lower() != sender):
            raise MailError("The original sender is ambiguous.")
    sent = message["Date"].datetime if len(message.get_all("Date", [])) == 1 else None
    if (sent is None or sent.tzinfo is None or received.tzinfo is None or
        local_time(settings, sent).date() != local_time(settings, received).date() or
        sent > received + timedelta(minutes=5)):
        raise MailError("The original message is stale or has an invalid date.")
    body = message.get_body(preferencelist=("plain", "html"))
    if not body or len(message.get_all("Subject", [])) != 1:
        raise MailError("The original build email is missing its subject or body.")
    return parse_notification({"sender": sender, "subject": str(message["Subject"]),
        "messageId": str(message.get("Message-ID", "")) or mail["messageId"],
        "receivedAt": received.isoformat(), "body": body.get_content()}, settings, now)


def stage_job(store, job, recipient):
    if store.read("days/" + job["runDate"])[0] or store.read("jobs/" + job["jobKey"])[0]:
        return False  # The day is already selected or the build was already recorded.
    name = "mail/" + job["runDate"]
    priority = (datetime.fromisoformat(job["receivedAt"]), job["messageIdHash"])
    for _ in range(4):
        candidate, etag = store.read(name)
        if candidate and candidate["recipient"] == recipient:
            prior = candidate["job"]
            if priority <= (datetime.fromisoformat(prior["receivedAt"]), prior["messageIdHash"]):
                return False
        try:
            store.write(name, {"recipient": recipient, "job": job}, etag)
            return True
        except Conflict:
            continue
    raise Conflict("Concurrent email delivery; retry staging.")


def capture(records, settings, store, raw_s3, bucket, recipient, now):
    captured = 0
    local_now = local_time(settings, now)
    useful = ((not settings["enabled"] or local_now.hour < settings["endHour"]) and
              not store.read("days/" + local_now.date().isoformat())[0])
    for record in records:
        try:
            key = receipt_key(record, recipient)
        except (MailError, KeyError, AttributeError, TypeError):
            continue
        try:
            if not useful:
                raw_s3.delete_object(Bucket=bucket, Key=key)
                continue
            response = raw_s3.get_object(Bucket=bucket, Key=key)
        except Exception as error:
            code = getattr(error, "response", {}).get("Error", {}).get("Code")
            if code in {"NoSuchKey", "404"}:  # Duplicate invocation after removal.
                continue
            raise
        body = response["Body"]
        try:
            if response["ContentLength"] <= MAX_MESSAGE_BYTES:
                try:
                    job = receive_job(record, body.read(MAX_MESSAGE_BYTES + 1), settings, now)
                except (ValueError, LookupError, TypeError, AttributeError):
                    pass
                else:
                    captured += stage_job(store, job, recipient)
        finally:
            body.close()
        # Keep raw data only when staging failed transiently so Lambda can retry.
        raw_s3.delete_object(Bucket=bucket, Key=key)
    return {"captured": captured}


def poll(settings, store, sqs, queue_url, now, queue_job):
    if not settings["enabled"] or not in_window(settings, now):
        return {"accepted": False, "reason": "inactive"}
    day = local_time(settings, now).date().isoformat()
    daily, _ = store.read("days/" + day)
    if daily:
        receipt, _ = store.read("jobs/" + daily["jobKey"])
        if receipt and receipt["status"] == "queued" and settings["workerMode"] == "direct":
            return queue_job(receipt["job"], store, sqs, queue_url, settings, now)
        return {"accepted": False, "reason": "day_already_selected"}
    candidate, _ = store.read("mail/" + day)
    if not candidate or candidate["recipient"] != settings["mailRecipient"]:
        return {"accepted": False, "reason": "no_eligible_email"}
    return queue_job(candidate["job"], store, sqs, queue_url, settings, now)
