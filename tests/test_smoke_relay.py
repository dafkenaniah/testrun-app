"""Dedicated relay admission, lease, creation boundary and result recovery."""
import copy
from datetime import timedelta
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
from relay_router import handle_relay
from storage import Store
from bob_rebuild import verify_archive
from test_email_smokes import MemoryStore, Queue, MAIL, NOW
from notifications import parse_notification
from intake import handle, status_for
import install_relay


class DedicatedRelayTests(unittest.TestCase):
    def setUp(self):
        self.settings = json.loads((ROOT / "automation/settings.json").read_text())
        self.settings["enabled"] = True
        self.store, self.queue = MemoryStore(), Queue()
        event = {"headers": {"x-testrun-key": "mail-key"}, "rawPath": "/notify",
            "requestContext": {"http": {"method": "POST"}}, "body": json.dumps(MAIL)}
        self.assertEqual(handle(event, self.settings, self.store, self.queue, "fixture", "mail-key", NOW)["statusCode"], 202)
        self.job = parse_notification(MAIL, self.settings, NOW)
        self.preview = {"previewHash": "a" * 64, "caseCount": 57, "runCount": 3,
                        "groups": {console: list(range(1, 58)) for console in self.job["consoles"]}}
        self.result = {"success": True, "planId": 500000, "createdPlans": [{"id": 500000}],
            "createdRuns": [{"id": 600000 + i, "console": c, "caseCount": 57}
                            for i, c in enumerate(self.job["consoles"])],
            "totalCases": 57, "caseAssignments": 171}

    def claim(self):
        claim = handle_relay("/worker/claim", {}, self.store, self.settings, NOW)
        self.assertTrue(claim["work"])
        return {"jobKey": self.job["jobKey"], "leaseId": claim["leaseId"]}

    def test_dedicated_auth_is_required_and_queue_does_not_use_title_health(self):
        self.assertEqual(self.queue.messages, [])
        event = {"headers": {"x-testrun-key": "mail-key"}, "rawPath": "/worker/claim",
                 "requestContext": {"http": {"method": "POST"}}, "body": "{}"}
        self.assertEqual(handle(event, self.settings, self.store, self.queue, "fixture", "mail-key", NOW,
                                worker_key="worker-key")["statusCode"], 401)
        event["headers"] = {"x-testrun-worker-key": "worker-key"}
        self.assertEqual(handle(event, self.settings, self.store, self.queue, "fixture", "mail-key", NOW,
                                worker_key="worker-key")["statusCode"], 200)

    def test_only_expired_readonly_claim_can_be_reclaimed(self):
        binding = self.claim()
        self.assertFalse(handle_relay("/worker/claim", {}, self.store, self.settings, NOW)["work"])
        new_claim = handle_relay("/worker/claim", {}, self.store, self.settings, NOW + timedelta(minutes=4))
        self.assertTrue(new_claim["work"])
        self.assertNotEqual(new_claim["leaseId"], binding["leaseId"])

    def test_creation_never_reclaimed_and_cutoff_rechecked(self):
        binding = self.claim()
        self.assertTrue(handle_relay("/worker/creating", dict(binding, preview=self.preview),
                                    self.store, self.settings, NOW)["create"])
        self.assertFalse(handle_relay("/worker/claim", {}, self.store, self.settings,
                                     NOW + timedelta(minutes=4))["work"])
        self.assertFalse(status_for(self.store, self.settings, NOW)["requiresReview"])
        self.assertTrue(status_for(self.store, self.settings, NOW + timedelta(minutes=4))["requiresReview"])

    def test_no_new_create_at_ten(self):
        binding = self.claim()
        self.assertFalse(handle_relay("/worker/creating", dict(binding, preview=self.preview),
                                     self.store, self.settings, NOW.replace(hour=18))["create"])

    def test_results_validate_memberships_and_replay_after_midnight(self):
        binding = self.claim()
        handle_relay("/worker/creating", dict(binding, preview=self.preview), self.store, self.settings, NOW)
        packet = dict(binding, result=self.result, elapsedSeconds=35)
        self.assertTrue(handle_relay("/worker/result", packet, self.store, self.settings, NOW)["saved"])
        self.assertTrue(handle_relay("/worker/result", packet, self.store, self.settings,
                                    NOW + timedelta(days=1))["saved"])
        status = status_for(self.store, self.settings, NOW)
        self.assertEqual(status["status"], "awaiting_slack")
        self.assertEqual(len(status["pendingChannels"]), 2)
        self.assertIn("CL:1371706", status["message"])

    def test_full_job_admits_one_shared_mode_to_mode_run(self):
        binding = self.claim()
        preview = copy.deepcopy(self.preview)
        preview.update(caseCount=59, runCount=4)
        preview["groups"]["mode_to_mode"] = [58, 59]
        preview["groups"]["ps5"].append(58)
        with self.assertRaisesRegex(ValueError, "only the shared run"):
            handle_relay("/worker/creating", dict(binding, preview=preview), self.store, self.settings, NOW)
        preview["groups"]["ps5"].pop()
        self.assertTrue(handle_relay("/worker/creating", dict(binding, preview=preview),
                                    self.store, self.settings, NOW)["create"])
        result = copy.deepcopy(self.result)
        result.update(totalCases=59, caseAssignments=173)
        result["createdRuns"].append({"id": 600003, "console": "mode_to_mode", "caseCount": 2})
        packet = dict(binding, result=result, elapsedSeconds=35)
        self.assertTrue(handle_relay("/worker/result", packet, self.store, self.settings, NOW)["saved"])

    def test_creation_only_completes_the_day_without_scheduling_slack(self):
        self.settings["slackDeliveryMode"] = "off"
        binding = self.claim()
        handle_relay("/worker/creating", dict(binding, preview=self.preview), self.store, self.settings, NOW)
        packet = dict(binding, result=self.result, elapsedSeconds=35)
        completed = handle_relay("/worker/result", packet, self.store, self.settings, NOW)
        self.assertEqual(completed, {"saved": True, "status": "done"})
        status = status_for(self.store, self.settings, NOW)
        self.assertTrue(status["done"])
        self.assertFalse(status["canCheckMail"])
        self.assertTrue(status["planUrl"].endswith("/500000"))
        self.assertFalse(handle_relay("/worker/claim", {}, self.store, self.settings, NOW)["work"])
        self.assertEqual(handle_relay("/worker/result", packet, self.store, self.settings, NOW), completed)
        channel = self.settings["slackChannels"][0]
        event = {"headers": {"x-testrun-key": "mail-key"}, "rawPath": "/slack/claim",
                 "requestContext": {"http": {"method": "POST"}},
                 "body": json.dumps({"jobKey": self.job["jobKey"], "channel": channel})}
        reply = handle(event, self.settings, self.store, self.queue, "fixture", "mail-key", NOW)
        self.assertEqual(json.loads(reply["body"]), {"post": False, "status": "disabled"})
        self.settings["slackDeliveryMode"] = "aws"
        reply = handle(event, self.settings, self.store, self.queue, "fixture", "mail-key", NOW)
        self.assertEqual(json.loads(reply["body"]), {"post": False, "status": "no_delivery_scheduled"})

    def test_tech_test_job_uses_its_suite_and_slack_title(self):
        self.store = MemoryStore()
        mail = dict(MAIL, subject="New MLB27 Tech Test Builds Ready for Test 11/20")
        event = {"headers": {"x-testrun-key": "mail-key"}, "rawPath": "/notify",
            "requestContext": {"http": {"method": "POST"}}, "body": json.dumps(mail)}
        self.assertEqual(handle(event, self.settings, self.store, self.queue,
                                "fixture", "mail-key", NOW)["statusCode"], 202)
        self.job = parse_notification(mail, self.settings, NOW)
        self.assertEqual((self.job["profile"], self.job["suiteId"]), ("tech", 290299))
        binding = self.claim()
        preview = dict(self.preview, caseCount=15,
                       groups={console: list(range(1, 16)) for console in self.job["consoles"]})
        self.assertTrue(handle_relay("/worker/creating", dict(binding, preview=preview),
                                    self.store, self.settings, NOW)["create"])
        result = copy.deepcopy(self.result)
        result.update(totalCases=15, caseAssignments=45)
        for run in result["createdRuns"]:
            run["caseCount"] = 15
        self.assertTrue(handle_relay("/worker/result", dict(binding, result=result, elapsedSeconds=35),
                                    self.store, self.settings, NOW)["saved"])
        status = status_for(self.store, self.settings, NOW)
        self.assertIn("|MLB 27 Tech Test Smoke Checks 20-NOV-26 CL:1371706>", status["message"])

    def test_incomplete_result_does_not_announce(self):
        binding = self.claim()
        handle_relay("/worker/creating", dict(binding, preview=self.preview), self.store, self.settings, NOW)
        result = copy.deepcopy(self.result)
        result["createdRuns"][1]["caseCount"] = 56
        with self.assertRaises(ValueError):
            handle_relay("/worker/result", dict(binding, result=result, elapsedSeconds=10), self.store, self.settings, NOW)
        self.assertNotIn("message", status_for(self.store, self.settings, NOW))

    def test_failed_result_strips_arbitrary_provider_text_and_credentials(self):
        binding = self.claim()
        handle_relay("/worker/creating", dict(binding, preview=self.preview), self.store, self.settings, NOW)
        packet = dict(binding, result={"success": False, "planId": 500000, "password": "never-save",
                                      "error": "server echoed never-save"}, elapsedSeconds=10)
        self.assertTrue(handle_relay("/worker/result", packet, self.store, self.settings, NOW)["saved"])
        receipt, _ = self.store.read("jobs/" + self.job["jobKey"])
        self.assertNotIn("never-save", json.dumps(receipt))
        self.assertTrue(receipt["result"]["partial"])
        self.assertEqual(receipt["status"], "review_required")


class RecoveryTests(unittest.TestCase):
    def test_code_update_reuses_matching_keychain_identity(self):
        key = "x" * 48
        calls = []
        def run(command, **kwargs):
            calls.append(command)
            self.assertNotIn(key, " ".join(command))
            if command == ["security", "-i"]:
                self.fail("A matching identity must not be rewritten.")
            if "get-secret-value" in command:
                return SimpleNamespace(returncode=0, stdout=json.dumps({"key": key}))
            return SimpleNamespace(returncode=0, stdout=key if command[0] == "security" else "")
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            (home / "Library/LaunchAgents").mkdir(parents=True)
            build = home / "build"
            build.mkdir()
            (build / "deployment.json").write_text(json.dumps({
                "apiUrl": "https://7u4hgm87xd.execute-api.us-west-2.amazonaws.com",
                "workerSha256": "a" * 64}))
            (build / "worker.zip").write_bytes(b"fixture")
            args = SimpleNamespace(build=build, aws="aws", profile="fixture",
                root=home / "relay", python=Path("/fixture/python3.12"),
                desktop_config=home / "desktop.json")
            with patch.object(install_relay.subprocess, "run", side_effect=run), \
                    patch.object(install_relay.Path, "home", return_value=home), \
                    patch("sys.stdout", new=io.StringIO()):
                install_relay.install(args)
        self.assertTrue(any("bootstrap" in command for command in calls))

    def make_package(self, path, name="worker.py"):
        data = b"pass\n"
        manifest = {"schemaVersion": 1, "files": [{"path": name, "bytes": len(data),
                                                 "sha256": hashlib.sha256(data).hexdigest()}]}
        with ZipFile(path, "w") as archive:
            archive.writestr(name, data)
            archive.writestr("package-manifest.json", json.dumps(manifest))
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def test_bob_accepts_complete_generation_and_rejects_changed_package(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "worker.zip"
            digest = self.make_package(archive)
            self.assertEqual(len(verify_archive(archive, digest, root / "stage")["files"]), 1)
            with self.assertRaises(ValueError):
                verify_archive(archive, "0" * 64, root / "rejected")

    def test_bob_rejects_traversal_and_unmanifested_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "worker.zip"
            digest = self.make_package(archive, "../outside.py")
            with self.assertRaises(ValueError):
                verify_archive(archive, digest, root / "stage")
            self.make_package(archive)
            with ZipFile(archive, "a") as z:
                z.writestr("extra.py", b"pass")
            with self.assertRaises(ValueError):
                verify_archive(archive, hashlib.sha256(archive.read_bytes()).hexdigest(), root / "stage")

    def test_absent_s3_receipt_uses_only_scoped_listing_and_denied_existing_fails_closed(self):
        class Denied(Exception):
            response = {"Error": {"Code": "AccessDenied"}}
        class S3:
            existing = False
            def get_object(self, **kwargs):
                raise Denied()
            def list_objects_v2(self, **kwargs):
                self.prefix = kwargs["Prefix"]
                return {"Contents": [{"Key": self.prefix}]} if self.existing else {}
        client = S3()
        store = Store(client, "fixture", "testrun-automation/state/")
        self.assertEqual(store.read("days/2026-11-20"), (None, None))
        self.assertEqual(client.prefix, "testrun-automation/state/days/2026-11-20.json")
        client.existing = True
        with self.assertRaises(Denied):
            store.read("days/2026-11-20")


if __name__ == "__main__":
    unittest.main()
