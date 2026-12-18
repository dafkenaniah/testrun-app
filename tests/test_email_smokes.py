"""No live mail, Slack posts, or TestRail writes are made by these tests."""
import copy
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
sys.path.insert(0, str(ROOT / "tests"))
from notifications import MailError, announcement, in_window, local_time, parse_notification
from intake import handle, status_for
from storage import Conflict
import worker
from test_smoke_profiles import FakeApi, suite_builder

NOW = datetime(2026, 11, 20, 17, 20, tzinfo=timezone.utc)  # 09:20 PST
MAIL = {
    "sender": "Phelps, Alan <alan.phelps@sony.com>",
    "subject": "New MLB27 Builds Ready for Test 11/20", "messageId": "fixture-123",
    "receivedAt": "2026-11-20T17:15:00Z",
    "body": "<p>Hey all,</p><p>New MLB27 builds are ready for testing:</p>"
            "<ul><li>PS5<ul><li>SHIP: S:\\build\\PS5.pkg</li></ul></li>"
            "<li>XB2<ul><li>TEST: S:\\build\\XB2.mlbburn</li></ul></li>"
            "<li>NS2<ul><li>AUTO and SHIP: S:\\build\\NS2</li></ul></li>"
            "<li>The CL is 1371706</li><li>The last UI Export was CL 1371517</li></ul>",
}


class MemoryStore:
    def __init__(self):
        self.values = {}
        self.versions = {}

    def read(self, name):
        return copy.deepcopy(self.values.get(name)), self.versions.get(name)

    def write(self, name, value, etag=None):
        if (name in self.values and etag != self.versions[name]) or (name not in self.values and etag):
            raise Conflict()
        self.values[name] = copy.deepcopy(value)
        self.versions[name] = str(int(self.versions.get(name, "0")) + 1)
        return self.versions[name]


class Queue:
    def __init__(self):
        self.messages = []

    def send_message(self, **kwargs):
        self.messages.append(kwargs)


class EmailSmokeTests(unittest.TestCase):
    def setUp(self):
        self.settings = json.loads((ROOT / "automation/settings.json").read_text())
        self.settings["enabled"] = True
        self.settings["workerMode"] = "direct"
        self.store, self.queue = MemoryStore(), Queue()

    def call(self, path, data=None, method="POST", now=NOW, key="fixture-key"):
        event = {"headers": {"X-TestRun-Key": key}, "rawPath": path,
                 "requestContext": {"http": {"method": method}}, "body": json.dumps(data or {})}
        result = handle(event, self.settings, self.store, self.queue, "queue-fixture", "fixture-key", now)
        return result["statusCode"], json.loads(result["body"])

    def queued(self):
        self.assertEqual(self.call("/notify", MAIL)[0], 202)
        return parse_notification(MAIL, self.settings, NOW)

    def test_screenshot_selects_build_cl_and_all_three_platforms(self):
        job = parse_notification(MAIL, self.settings, NOW)
        self.assertEqual(job["clNumber"], "1371706")
        self.assertEqual(job["consoles"], ["ps5", "xb2", "nsw"])
        self.assertNotIn("1371517", json.dumps(job))
        self.assertEqual((job["profile"], job["suiteId"]), ("full", 262925))

    def test_tech_test_subject_and_body_select_dedicated_suite(self):
        for changes in [
            {"subject": "New MLB27 Tech Test Builds Ready for Test 11/20"},
            {"subject": "New MLB 27 Builds Ready for Tech Test 11/20"},
            {"subject": "MLB27 Tech-Test Build Ready for Test 11/20"},
            {"body": "<p>These are Tech Test builds.</p>" + MAIL["body"]},
            {"body": "Builds ready for the Tech Test\nPS5\nThe CL is 1371706"},
        ]:
            with self.subTest(changes=changes):
                job = parse_notification(dict(MAIL, **changes), self.settings, NOW)
                self.assertEqual((job["profile"], job["projectId"], job["suiteId"]),
                                 ("tech", 250, 290299))
                self.assertEqual(job["clNumber"], "1371706")

    def test_incidental_tech_test_reference_keeps_full_smokes(self):
        mail = dict(MAIL, body=MAIL["body"] + "<p>Tech Test coverage will be discussed later.</p>")
        self.assertEqual(parse_notification(mail, self.settings, NOW)["profile"], "full")

    def test_same_cl_full_and_tech_have_distinct_recovery_identity(self):
        full = parse_notification(MAIL, self.settings, NOW)
        tech = parse_notification(dict(MAIL, subject="New MLB27 Tech Test Builds Ready for Test"),
                                  self.settings, NOW)
        self.assertNotEqual(full["jobKey"], tech["jobKey"])

    def test_plain_text_bullets_are_supported(self):
        mail = dict(MAIL, body="• PS5\n• XB2\n• NS2\n• The CL is 1371706\n• The last UI Export was CL 1371517")
        self.assertEqual(parse_notification(mail, self.settings, NOW)["consoles"], ["ps5", "xb2", "nsw"])

    def test_wrong_sender_reply_subject_old_mail_and_future_mail_rejected(self):
        for changes in [{"sender": "other@sony.com"}, {"subject": "RE: " + MAIL["subject"]},
                        {"receivedAt": "2026-11-19T17:15:00Z"}, {"receivedAt": "2026-11-20T18:15:00Z"}]:
            with self.subTest(changes=changes), self.assertRaises(MailError):
                parse_notification(dict(MAIL, **changes), self.settings, NOW)

    def test_ui_export_only_conflicting_cls_and_thread_rejected(self):
        for body in ["PS5\nThe last UI Export was CL 1371517",
                     "PS5\nThe CL is 1371706\nBuild CL:1371777",
                     "PS5\nThe CL is 1371706\nFrom: Alan Phelps"]:
            with self.subTest(body=body), self.assertRaises(MailError):
                parse_notification(dict(MAIL, body=body), self.settings, NOW)

    def test_mail_instructions_and_paths_do_not_add_platforms_or_cls(self):
        mail = dict(MAIL, body="PS5\nThe CL is 1371706\nPlease run PC tools with CL:1371777.\n"
                              "SHIP: S:\\build\\NS2\\CL1371888")
        job = parse_notification(mail, self.settings, NOW)
        self.assertEqual(job["consoles"], ["ps5"])
        self.assertEqual(job["clNumber"], "1371706")

    def test_schedule_pacific_boundaries_and_dst(self):
        for utc_hour, expected in [(15, False), (16, True), (17, True), (18, False)]:  # PST
            self.assertEqual(in_window(self.settings, NOW.replace(hour=utc_hour)), expected)
        for utc_hour, expected in [(14, False), (15, True), (16, True), (17, False)]:  # PDT
            self.assertEqual(in_window(self.settings, datetime(2026, 7, 20, utc_hour, tzinfo=timezone.utc)), expected)

    def test_unauthenticated_disabled_and_outside_window_do_not_queue(self):
        self.assertEqual(self.call("/notify", MAIL, key="wrong")[0], 401)
        self.settings["enabled"] = False
        self.assertFalse(self.call("/notify", MAIL)[1]["accepted"])
        self.settings["enabled"] = True
        self.assertFalse(self.call("/notify", MAIL, now=NOW.replace(hour=18))[1]["accepted"])
        self.assertEqual(self.queue.messages, [])

    def test_duplicate_email_and_two_senders_resolve_to_one_job(self):
        job = self.queued()
        mail = dict(MAIL, sender="cody.sheppard@sony.com", messageId="other-id")
        self.assertEqual(self.call("/notify", mail)[1]["jobKey"], job["jobKey"])
        self.assertEqual(len([name for name in self.store.values if name.startswith("jobs/")]), 1)
        self.assertEqual(self.queue.messages[0]["MessageDeduplicationId"], self.queue.messages[1]["MessageDeduplicationId"])

    def test_only_one_daily_build_selected(self):
        self.queued()
        mail = dict(MAIL, body=MAIL["body"].replace("1371706", "1371777"))
        self.assertEqual(self.call("/notify", mail)[1]["reason"], "daily_job_already_selected")
        self.assertEqual(len(self.queue.messages), 1)

    def run_shared_backend(self, job):
        api = FakeApi()
        api.cases[262925].append({"id": 21168135, "title": "Renamed retired check", "section_id": 1})
        profile = worker.smoke.load_tech_profile()
        if job["profile"] == "tech":
            with patch.object(suite_builder, "Api", lambda *_: api):
                profile = suite_builder.create_suite({"testRailConfig": {
                    "url": "https://rail.invalid/testrail/", "username": "fixture", "password": "fixture"},
                    "mode": "create"})["profile"]
            source_id = profile["suiteId"]
            next(s for s in api.suites if s["id"] == source_id)["id"] = 290299
            api.sections[290299] = api.sections.pop(source_id)
            api.cases[290299] = api.cases.pop(source_id)
            profile["suiteId"] = 290299
        with patch.object(worker.smoke, "Api", lambda *_: api), \
                patch.object(worker.smoke, "load_tech_profile", return_value=profile):
            def builder(payload):
                return worker.smoke.build(payload)
            outcome = worker.run_job(self.store, self.settings, job["jobKey"],
                {"url": "https://wwsqatestrail.wws.sony.com/testrail/", "username": "fixture", "password": "fixture"},
                NOW, builder)
        return api, outcome

    def test_tech_mail_uses_app_coverage_and_announces_tech_link(self):
        mail = dict(MAIL, body="<p>New MLB27 Tech Test builds are ready.</p>" + MAIL["body"])
        self.assertEqual(self.call("/notify", mail)[0], 202)
        job = parse_notification(mail, self.settings, NOW)
        api, outcome = self.run_shared_backend(job)
        self.assertEqual(outcome, "awaiting_slack")
        self.assertEqual(len(api.plans), 1)
        self.assertEqual(len(api.tests), 3)
        self.assertTrue(all(len(tests) == 15 for tests in api.tests.values()))
        entries = next(iter(api.plans.values()))["entries"]
        self.assertTrue(all(entry["suite_id"] == 290299 for entry in entries))
        code, claim = self.call("/slack/claim", {
            "jobKey": job["jobKey"], "channel": self.settings["slackChannels"][0]})
        self.assertEqual(code, 200)
        self.assertIn("|MLB 27 Tech Test Smoke Checks 20-NOV-26 CL:1371706>", claim["message"])

    def test_worker_uses_exact_app_backend_filters_and_memberships(self):
        job = self.queued()
        api, outcome = self.run_shared_backend(job)
        self.assertEqual(outcome, "awaiting_slack")
        self.assertEqual(len(api.plans), 1)
        self.assertEqual(len(api.tests), 3)
        for tests in api.tests.values():
            ids = {test["case_id"] for test in tests}
            self.assertNotIn(21168135, ids)
            self.assertNotIn(10, ids)  # Automation Viewer ancestry
            self.assertNotIn(11, ids)
        calls_before = len(api.calls)
        self.assertEqual(worker.run_job(self.store, self.settings, job["jobKey"], {}, NOW,
                                      lambda *_: self.fail("Duplicate creation")), "skipped")
        self.assertEqual(len(api.calls), calls_before)

    def test_partial_and_unknown_creation_are_not_retried(self):
        for result in [
            {"success": False, "partial": True, "planId": 500000,
             "url": "https://wwsqatestrail.wws.sony.com/testrail/index.php?/plans/view/500000"},
            {"success": False, "partial": False},
        ]:
            self.store, self.queue = MemoryStore(), Queue()
            job = self.queued()
            def builder(payload):
                if payload["mode"] == "preview":
                    return {"success": True, "previewHash": "hash", "caseCount": 57,
                            "runCount": 3, "groups": {"ps5": [1], "xb2": [1], "nsw": [1]}}
                return result
            self.assertEqual(worker.run_job(self.store, self.settings, job["jobKey"], {}, NOW, builder), "review_required")
            self.assertEqual(worker.run_job(self.store, self.settings, job["jobKey"], {}, NOW,
                                           lambda *_: self.fail("Unsafe retry")), "skipped")
            status = status_for(self.store, self.settings, NOW)
            self.assertTrue(status["requiresReview"])
            self.assertNotIn("message", status)

    def test_crash_during_create_preserves_creating_receipt(self):
        job = self.queued()
        name = "jobs/" + job["jobKey"]
        receipt, etag = self.store.read(name)
        receipt["status"] = "creating"
        self.store.write(name, receipt, etag)
        self.assertEqual(worker.run_job(self.store, self.settings, job["jobKey"], {}, NOW,
                                       lambda *_: self.fail("Crash retry")), "skipped")
        self.assertTrue(status_for(self.store, self.settings, NOW)["requiresReview"])

    def test_slack_dedup_ack_and_stop_on_success(self):
        job = self.queued()
        self.run_shared_backend(job)
        channels = self.settings["slackChannels"]
        self.assertEqual(len(channels), 2)
        for index, channel in enumerate(channels):
            code, claim = self.call("/slack/claim", {"jobKey": job["jobKey"], "channel": channel})
            self.assertEqual(code, 200)
            self.assertTrue(claim["post"])
            self.assertTrue(claim["message"].startswith("Good Morning Everyone\n\n<https://"))
            self.assertIn("|MLB 27 Full Smoke Checks 20-NOV-26 CL:1371706>", claim["message"])
            data = {"jobKey": job["jobKey"], "channel": channel, "deliveryId": claim["deliveryId"]}
            self.assertFalse(self.call("/slack/claim", data)[1]["post"])
            self.assertEqual(self.call("/slack/ack", dict(data, deliveryId="wrong"))[0], 422)
            self.assertEqual(self.call("/slack/ack", data)[1]["done"], index == 1)
            self.assertEqual(self.call("/slack/ack", data)[1]["done"], index == 1)
        status = status_for(self.store, self.settings, NOW)
        self.assertTrue(status["done"])
        self.assertFalse(status["canCheckMail"])
        self.assertEqual(status["pendingChannels"], [])
        self.assertEqual(self.call("/notify", MAIL)[1]["status"], "done")
        self.assertEqual(len(self.queue.messages), 1)

    def test_slack_unknown_outcome_requires_review_without_duplicate_post(self):
        job = self.queued()
        self.run_shared_backend(job)
        data = {"jobKey": job["jobKey"], "channel": self.settings["slackChannels"][0]}
        claim = self.call("/slack/claim", data)[1]
        self.assertTrue(status_for(self.store, self.settings, NOW)["requiresReview"])
        self.assertFalse(self.call("/slack/claim", data)[1]["post"])
        self.call("/slack/fail", dict(data, deliveryId=claim["deliveryId"]))
        self.assertFalse(self.call("/slack/claim", data)[1]["post"])

    def test_inflight_slack_ack_after_ten_is_saved(self):
        job = self.queued()
        self.run_shared_backend(job)
        data = {"jobKey": job["jobKey"], "channel": self.settings["slackChannels"][0]}
        claim = self.call("/slack/claim", data)[1]
        self.assertEqual(self.call("/slack/ack", dict(data, deliveryId=claim["deliveryId"]),
                                  now=NOW.replace(hour=18))[0], 200)

    def test_roi_setup_estimate_has_stable_id_and_real_counts(self):
        job = self.queued()
        self.run_shared_backend(job)
        receipt, _ = self.store.read("jobs/" + job["jobKey"])
        event = worker.roi_event(receipt)
        self.assertEqual(event["eventId"], worker.roi_event(receipt)["eventId"])
        self.assertEqual(event["details"]["runCount"], 3)
        self.assertEqual(event["details"]["manualMinutes"], 8)
        self.assertLessEqual(event["minutesSaved"], 8)
        self.assertNotIn("password", json.dumps(event))


if __name__ == "__main__":
    unittest.main()
