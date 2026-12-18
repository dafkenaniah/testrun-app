"""Use synthetic SES receipts. No mail, Slack, AWS or TestRail writes."""
from datetime import timedelta
from email.message import EmailMessage
from email.utils import format_datetime
import io
import json
import unittest

from test_email_smokes import MAIL, NOW, ROOT, MemoryStore, Queue
from inbound_mail import MAX_MESSAGE_BYTES, capture, poll, receipt_key
from intake import handle, queue_job, status_for

RECIPIENT = "builds@test.example"
SUBJECT = "New MLB27 Tech Test Builds Ready for Test"
ID = "m123456789abcdefghij"


class Missing(Exception):
    response = {"Error": {"Code": "NoSuchKey"}}


class Staging:
    def __init__(self, objects):
        self.objects, self.reads = objects, []

    def get_object(self, Bucket, Key):
        self.reads.append(Key)
        if Key not in self.objects:
            raise Missing()
        data = self.objects[Key]
        return {"Body": io.BytesIO(data), "ContentLength": len(data)}

    def delete_object(self, Bucket, Key):
        self.objects.pop(Key, None)


def ses_record(received=NOW, msg_id=ID):
    ses = {"mail": {"timestamp": received.isoformat(), "messageId": msg_id},
           "receipt": {"recipients": [RECIPIENT]}}
    for verdict in ("dmarcVerdict", "dkimVerdict", "spamVerdict", "virusVerdict"):
        ses["receipt"][verdict] = {"status": "PASS"}
    return {"eventSource": "aws:ses", "ses": ses}


def mime(sender="alan.phelps@sony.com", subject=SUBJECT, sent=NOW, cl="1371706", body=None):
    message = EmailMessage()
    message["From"], message["Subject"], message["Date"] = sender, subject, format_datetime(sent)
    message["To"] = "somebody@sony.com"  # Redirect keeps the original header.
    message["Resent-From"] = "operator@sony.com"
    message["Authentication-Results"] = "fake.example; dkim=pass; dmarc=pass"
    if body is None:
        message.set_content(MAIL["body"].replace("1371706", cl), subtype="html")
    else:
        message.set_content(body)
    return message.as_bytes()


class RedirectedSmokeMailTests(unittest.TestCase):
    def setUp(self):
        self.settings = json.loads((ROOT / "automation/settings.json").read_text())
        self.settings.update(mailRecipient=RECIPIENT, slackDeliveryMode="off")
        self.store, self.queue, self.raw = MemoryStore(), Queue(), Staging({})

    def receive(self, record, content, now=NOW):
        message_id = record["ses"]["mail"]["messageId"]
        self.raw.objects["inbound/" + message_id] = content
        return capture([record], self.settings, self.store, self.raw, "staging", RECIPIENT, now)

    def tick(self, now=NOW):
        return poll(self.settings, self.store, self.queue, "queue", now, queue_job)

    def test_redirect_stages_before_8_without_writes_and_selects_tech_at_8(self):
        received = NOW.replace(hour=15, minute=55)
        self.assertEqual(self.receive(ses_record(received), mime(sent=received), received), {"captured": 1})
        self.assertEqual(list(self.store.values), ["mail/2026-11-20"])
        self.assertEqual(self.raw.objects, {})
        self.assertTrue(status_for(self.store, self.settings, NOW)["stagedMail"])
        self.assertFalse(self.tick()["accepted"])  # The deployed verification mode.
        self.settings["enabled"] = True
        self.assertFalse(self.tick(received)["accepted"])
        result = self.tick(NOW.replace(hour=16, minute=0))
        job = self.store.values["jobs/" + result["jobKey"]]["job"]
        self.assertEqual((job["clNumber"], job["profile"], job["suiteId"], job["consoles"]),
                         ("1371706", "tech", 290299, ["ps5", "xb2", "nsw"]))
        self.assertNotIn("body", json.dumps(self.store.values))
        self.assertNotIn("1371517", json.dumps(self.store.values))
        self.assertFalse(status_for(self.store, self.settings, NOW)["canCheckMail"])
        self.assertEqual(self.queue.messages, [])  # Relay mode uses the durable pointer.

    def test_latest_authenticated_notice_wins_and_selection_is_stable(self):
        early = NOW - timedelta(minutes=7)
        later = NOW - timedelta(minutes=2)
        self.receive(ses_record(later), mime(sent=later, cl="1371708"))
        self.receive(ses_record(early, "older" + ID), mime(sent=early, cl="1371707"))
        self.settings["enabled"] = True
        result = self.tick()
        key = result["jobKey"]
        self.assertEqual(self.store.values["jobs/" + key]["job"]["clNumber"], "1371708")
        self.assertEqual(self.receive(ses_record(NOW, "newer" + ID), mime(cl="1371709")), {"captured": 0})
        self.assertFalse(self.tick()["accepted"])
        self.assertEqual(len([name for name in self.store.values if name.startswith("jobs/")]), 1)

    def test_spoofed_forwarded_stale_or_oversized_mail_cannot_queue(self):
        invalid = ses_record()
        invalid["ses"]["receipt"]["dkimVerdict"]["status"] = "FAIL"
        for record, message in (
            (invalid, mime()),
            (ses_record(), mime("other@sony.com")),
            (ses_record(), mime(subject="FW: " + SUBJECT)),
            (ses_record(), mime(body="PS5\nCL: 1371706\nFrom: Someone")),
            (ses_record(), mime(sent=NOW - timedelta(days=1))),
            (ses_record(), b"x" * (MAX_MESSAGE_BYTES + 1)),
        ):
            with self.subTest(size=len(message)):
                self.assertEqual(self.receive(record, message), {"captured": 0})
                self.assertEqual(self.raw.objects, {})
        self.settings["enabled"] = True
        self.assertFalse(self.tick()["accepted"])
        self.assertEqual(self.store.values, {})

    def test_envelope_mismatch_does_not_touch_storage(self):
        record = ses_record()
        record["ses"]["receipt"]["recipients"] = ["someone-else@test.example"]
        self.assertEqual(self.receive(record, mime()), {"captured": 0})
        self.assertEqual(self.raw.reads, [])
        self.assertEqual(self.store.values, {})

    def test_10_am_cutoff_and_next_day_do_not_select_a_previous_build(self):
        self.receive(ses_record(), mime(subject="New MLB 27 Builds Ready for Test"))
        self.settings["enabled"] = True
        self.assertFalse(self.tick(NOW.replace(hour=18, minute=0))["accepted"])
        self.assertFalse(self.tick(NOW + timedelta(days=1))["accepted"])
        self.assertEqual(list(self.store.values), ["mail/2026-11-20"])

    def test_legacy_http_cannot_replace_an_ses_job(self):
        self.settings["enabled"] = True
        event = {"headers": {"x-testrun-key": "fixture"}, "rawPath": "/notify",
                 "requestContext": {"http": {"method": "POST"}}, "body": json.dumps(MAIL)}
        result = handle(event, self.settings, self.store, self.queue, "queue", "fixture", NOW)
        self.assertEqual(json.loads(result["body"])["reason"], "using_ses")
        self.assertEqual(self.store.values, {})

    def test_ses_retries_after_raw_message_deletion_are_safe(self):
        record = ses_record()
        self.receive(record, mime())
        self.assertEqual(capture([record], self.settings, self.store, self.raw, "staging", RECIPIENT, NOW),
                         {"captured": 0})
        self.assertNotIn(receipt_key(record, RECIPIENT), self.raw.objects)
