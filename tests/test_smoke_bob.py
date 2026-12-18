"""Named coordinator recovery uses real hashes and preserves job receipts."""
import base64
import copy
import hashlib
import io
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "automation"))
from bob_watchdog import check_and_repair, PREFIX, NAME, SLACK_NAME
from telemetry import roi_event


class Missing(Exception):
    response = {"Error": {"Code": "ResourceNotFoundException"}}


class S3:
    def __init__(self):
        self.code = b"verified-coordinator-zip-fixture"
        self.pointer = {"schemaVersion": 1, "intakeKey": PREFIX + "generation/intake.zip",
            "intakeSha256": hashlib.sha256(self.code).hexdigest(),
            "intakeRoleArn": "arn:aws:iam::563535445231:role/testrun-email-smokes-IntakeRole-Abc123",
            "apiId": "abcdefghij", "queueUrl": "fixture", "enabled": False, "workerMode": "relay"}

    def get_object(self, Bucket, Key):
        return {"Body": io.BytesIO(json.dumps(self.pointer).encode() if Key.endswith("current.json") else self.code)}


class Lambda:
    def __init__(self, s3, missing=False, changed=False):
        self.calls = []
        self.config = None if missing else {
            "Handler": "intake.lambda_handler", "Runtime": "python3.13", "Role": s3.pointer["intakeRoleArn"],
            "CodeSha256": base64.b64encode(bytes.fromhex(s3.pointer["intakeSha256"])).decode(),
            "Environment": {"Variables": {"TESTRUN_BUCKET": "mlb-roi-dashboard-563535445231-us-west-2",
                "TESTRUN_QUEUE_URL": "fixture", "TESTRUN_ENABLED": "false", "TESTRUN_WORKER_MODE": "relay"}}}
        if changed:
            self.config["CodeSha256"] = "changed"

    def get_function(self, FunctionName):
        self.assert_named(FunctionName)
        if not self.config:
            raise Missing()
        return {"Configuration": copy.deepcopy(self.config)}

    def assert_named(self, name):
        if name != NAME:
            raise AssertionError("Recovery tried to touch another app.")

    def update_function_code(self, FunctionName, ZipFile):
        self.assert_named(FunctionName)
        self.calls.append("update_code")
        self.config["CodeSha256"] = base64.b64encode(hashlib.sha256(ZipFile).digest()).decode()

    def create_function(self, **value):
        self.assert_named(value["FunctionName"])
        self.calls.append("create")
        self.config = {key: value[key] for key in ("Handler", "Runtime", "Role", "Environment")}
        self.config["CodeSha256"] = base64.b64encode(hashlib.sha256(value["Code"]["ZipFile"]).digest()).decode()

    def add_permission(self, **value):
        self.assert_named(value["FunctionName"])
        self.calls.append("ses_permission" if value["Principal"] == "ses.amazonaws.com" else "api_permission")

    def get_waiter(self, name):
        return self

    def wait(self, **kwargs):
        pass

    def update_function_configuration(self, **value):
        self.assert_named(value["FunctionName"])
        self.config.update({key: value[key] for key in ("Handler", "Runtime", "Role", "Environment")})
        self.calls.append("update_config")


class BobTests(unittest.TestCase):
    def test_healthy_coordinator_is_read_only(self):
        s3 = S3()
        client = Lambda(s3)
        result = check_and_repair(s3, client)
        self.assertTrue(result["verified"])
        self.assertFalse(result["repaired"])
        self.assertEqual(client.calls, [])

    def test_changed_code_is_rebuilt_and_read_back(self):
        s3 = S3()
        client = Lambda(s3, changed=True)
        self.assertTrue(check_and_repair(s3, client)["repaired"])
        self.assertEqual(client.calls, ["update_code"])

    def test_missing_coordinator_is_recreated_with_stable_gateway(self):
        s3 = S3()
        client = Lambda(s3, missing=True)
        result = check_and_repair(s3, client)
        self.assertTrue(result["receiptsPreserved"])
        self.assertEqual(client.calls, ["create", "api_permission"])
        self.assertEqual(client.config["Environment"]["Variables"]["TESTRUN_ENABLED"], "false")

    def test_coordinator_rebuild_keeps_the_approved_redirect_and_creation_off(self):
        s3 = S3()
        s3.pointer.update(mailRecipient="builds@test.example", mailRuleSet="Test-Active",
                          mailBucket="testrun-smoke-mail-563535445231-us-west-2")
        client = Lambda(s3, missing=True)
        self.assertTrue(check_and_repair(s3, client)["receiptsPreserved"])
        self.assertEqual(client.calls, ["create", "api_permission", "ses_permission"])
        variables = client.config["Environment"]["Variables"]
        self.assertEqual(variables["TESTRUN_MAIL_RECIPIENT"], "builds@test.example")
        self.assertEqual(variables["TESTRUN_ENABLED"], "false")

    def test_bad_recovery_checksum_never_updates_code(self):
        s3 = S3()
        client = Lambda(s3, changed=True)
        s3.code = b"corrupt"
        with self.assertRaises(ValueError):
            check_and_repair(s3, client)
        self.assertEqual(client.calls, [])

    def test_setup_savings_are_once_per_plan_with_actual_elapsed_time(self):
        receipt = {"job": {"jobKey": "a" * 64, "clNumber": "1371706"},
            "result": {"createdRuns": [{}, {}, {}], "totalCases": 57, "caseAssignments": 171,
                       "url": "https://wwsqatestrail.wws.sony.com/testrail/index.php?/plans/view/500000"},
            "elapsedSeconds": 60, "verifiedAt": "2026-11-20T17:20:00Z"}
        event = roi_event(receipt)
        self.assertEqual(event["count"], 1)
        self.assertEqual(event["minutesSaved"], 7)
        self.assertEqual(event["details"]["runCount"], 3)
        self.assertEqual(event["eventId"], roi_event(receipt)["eventId"])

    def slack_fixture(self, missing=False, changed=False):
        s3 = S3()
        s3.pointer.update(
            slackRoleArn="arn:aws:iam::563535445231:role/testrun-email-smokes-SlackRole-Abc123",
            slackScheduleArn="arn:aws:events:us-west-2:563535445231:rule/testrun-email-smokes-SlackSchedule-Abc123",
            slackDeliveryMode="aws", slackAppApproved=False)
        class SlackLambda(Lambda):
            def assert_named(self, name):
                if name != SLACK_NAME:
                    raise AssertionError("Slack recovery touched an unrelated function.")
        client = SlackLambda(s3, missing, changed)
        if client.config:
            client.config.update(Handler="slack_delivery.lambda_handler",
                Role=s3.pointer["slackRoleArn"], Environment={"Variables": {
                    "TESTRUN_BUCKET": "mlb-roi-dashboard-563535445231-us-west-2",
                    "TESTRUN_ENABLED": "false", "TESTRUN_SLACK_MODE": "aws",
                    "TESTRUN_SLACK_APPROVED": "false"}})
        return s3, client

    def test_slack_worker_repair_preserves_disabled_and_unapproved_state(self):
        s3, client = self.slack_fixture(changed=True)
        result = check_and_repair(s3, client, SLACK_NAME)
        self.assertTrue(result["repaired"])
        self.assertEqual(client.calls, ["update_code"])
        self.assertEqual(client.config["Environment"]["Variables"]["TESTRUN_SLACK_APPROVED"], "false")
        self.assertEqual(client.config["Environment"]["Variables"]["TESTRUN_ENABLED"], "false")

    def test_missing_slack_worker_is_rebuilt_with_receipts_preserved(self):
        s3, client = self.slack_fixture(missing=True)
        result = check_and_repair(s3, client, SLACK_NAME)
        self.assertTrue(result["receiptsPreserved"])
        self.assertEqual(client.calls, ["create", "api_permission"])
        self.assertEqual(client.config["Handler"], "slack_delivery.lambda_handler")

    def test_invalid_slack_schedule_and_unrelated_function_cannot_be_repaired(self):
        s3, client = self.slack_fixture(missing=True)
        s3.pointer["slackScheduleArn"] = "arn:aws:events:us-west-2:563535445231:rule/another-app"
        with self.assertRaises(ValueError):
            check_and_repair(s3, client, SLACK_NAME)
        self.assertEqual(client.calls, [])
        with self.assertRaises(ValueError):
            check_and_repair(s3, client, "another-app")


if __name__ == "__main__":
    unittest.main()
