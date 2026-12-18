"""Parse build notifications as data; no commands or URLs from mail are executed."""
import hashlib
from html.parser import HTMLParser
import json
import re
from datetime import datetime, timezone
from email.utils import parseaddr
from zoneinfo import ZoneInfo

PLATFORMS = (
    ("ps5", r"\b(?:PS5|PlayStation\s*5)\b"),
    ("xb2", r"\b(?:XB2|XBS|XBX|Xbox\s+Series(?:\s+[XS])?)\b"),
    ("nsw", r"\b(?:NS2|NSW|Switch\s*2|Nintendo\s+Switch)\b"),
    ("pc", r"\b(?:PC|Windows)\b"),
)


class MailError(ValueError):
    pass


class TextBody(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.hidden = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.hidden += 1
        if tag in {"br", "p", "div", "tr", "li", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style"}:
            self.hidden = max(0, self.hidden - 1)
        if tag in {"p", "div", "tr", "li", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def utc_now():
    return datetime.now(timezone.utc)


def local_time(settings, now=None):
    value = now or utc_now()
    if value.tzinfo is None:
        raise MailError("A timezone-aware time is required.")
    return value.astimezone(ZoneInfo(settings["timezone"]))


def in_window(settings, now=None):
    value = local_time(settings, now)
    return settings["startHour"] <= value.hour < settings["endHour"]


def parse_notification(mail, settings, now=None):
    sender = mail.get("sender") or mail.get("from") or ""
    if isinstance(sender, dict):
        sender = (sender.get("emailAddress") or sender).get("address", "")
    sender = str(sender).strip()
    bracketed = re.fullmatch(r"[^<>]*<([^<>\s]+)>", sender)
    sender = (bracketed.group(1) if bracketed else parseaddr(sender)[1]).lower()
    if sender not in settings["allowedSenders"]:
        raise MailError("Sender is not an approved build notifier.")
    subject = str(mail.get("subject") or "").strip()
    if not re.match(settings["subjectPattern"], subject, re.I):
        raise MailError("Subject is not an MLB27 build notification.")
    # Forwarded/replied threads can contain stale build lines.
    if re.search(r"(?im)^\s*(?:from:|on .+wrote:|[-_]{3,}\s*(?:original|forwarded))", str(mail.get("body") or "")):
        raise MailError("Forwarded or quoted build notifications need review.")
    body = mail.get("body") or ""
    if isinstance(body, dict):
        body = body.get("content") or ""
    if not isinstance(body, str) or len(body.encode()) > 200_000:
        raise MailError("The email body is missing or too large.")
    parser = TextBody()
    parser.feed(body)
    text = "".join(parser.parts).replace("\xa0", " ")
    lines = [re.sub(r"^\s*[-•●]\s+", "", line) for line in text.splitlines()]
    if any(re.match(r"\s*(?:from:|on .+wrote:|[-_]{3,}\s*(?:original|forwarded))", line, re.I) for line in lines):
        raise MailError("Forwarded or quoted build notifications need review.")
    candidates = set()
    for line in lines:
        if re.search(r"\bUI[\s_-]*Export\b", line, re.I):
            continue
        # Anchor to the labelled build line. CLs in paths, links, or instructions
        # are not evidence of the build CL.
        match = re.fullmatch(
            r"\s*(?:(?:The|Build)\s+)?CL(?:\s+number)?\s*(?:is\s*|[:=]\s*)"
            r"([1-9][0-9]{3,11})\s*[.!]?\s*", line, re.I)
        if match:
            candidates.add(match.group(1))
    if len(candidates) != 1:
        raise MailError("No unique labelled build CL was found; UI Export CLs are ignored.")
    # Platform headings only. A platform mentioned incidentally in prose should
    # not create an extra run.
    consoles = []
    for code, pattern in PLATFORMS:
        for line in lines:
            heading = line.strip()
            if re.fullmatch(rf"(?:{pattern})\s*(?:builds?)?\s*:?\s*", heading, re.I):
                consoles.append(code)
                break
    if not consoles:
        raise MailError("No supported platform headings were found.")
    received_raw = str(mail.get("receivedAt") or mail.get("receivedDateTime") or "")
    try:
        received = datetime.fromisoformat(received_raw.replace("Z", "+00:00"))
        if received.tzinfo is None:
            raise ValueError()
    except ValueError:
        raise MailError("The email received timestamp is missing or invalid.") from None
    current = local_time(settings, now)
    if received.astimezone(ZoneInfo(settings["timezone"])).date() != current.date() or received > (now or utc_now()):
        raise MailError("Only today's already-received build notifications can be used.")
    tech_build = re.search(r"\btech[\s-]+test\b", subject, re.I) or re.search(
        r"\b(?:tech[\s-]+test\s+builds?|builds?\s+(?:are\s+)?(?:ready\s+)?"
        r"for\s+(?:the\s+)?tech[\s-]+test)\b", text, re.I)
    profile = "tech" if tech_build else "full"
    destination = settings["smokeProfiles"][profile]
    job = {
        "schemaVersion": 1, "clNumber": candidates.pop(), "consoles": consoles,
        "runDate": current.strftime("%Y-%m-%d"), "profile": profile,
        "projectId": destination["projectId"], "suiteId": destination["suiteId"],
        "sender": sender, "receivedAt": received.isoformat(),
        "messageIdHash": hashlib.sha256(str(mail.get("messageId") or mail.get("id") or "").encode()).hexdigest(),
    }
    # CL/profile/platform deduplication survives retries, new emails, new days,
    # EC2 replacement, and a mailbox message ID changing.
    identity = {key: job[key] for key in ("clNumber", "profile", "projectId", "suiteId")}
    identity["consoles"] = sorted(consoles)
    job["jobKey"] = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    return job


def mark_verified(receipt, settings, now):
    timestamp = now.isoformat()
    receipt["verifiedAt"] = timestamp
    if settings.get("slackDeliveryMode") == "off":
        receipt.update(status="done", completedAt=timestamp)
    else:
        receipt.update(status="awaiting_slack",
                       channels={channel: {"status": "pending"} for channel in settings["slackChannels"]})


def announcement(job, result):
    expected = "https://wwsqatestrail.wws.sony.com/testrail/index.php?/plans/view/"
    url = str(result.get("url") or "")
    if not url.startswith(expected) or not re.fullmatch(r"[1-9][0-9]*", url[len(expected):]):
        raise MailError("The verified result is missing a valid TestRail plan link.")
    value = datetime.strptime(job["runDate"], "%Y-%m-%d")
    months = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
    date_label = f"{value.day:02d}-{months[value.month-1]}-{value.year % 100:02d}"
    label = "Tech Test Smoke Checks" if job["profile"] == "tech" else "Full Smoke Checks"
    title = f"MLB 27 {label} {date_label} CL:{job['clNumber']}"
    return f"Good Morning Everyone\n\n<{url}|{title}>"
