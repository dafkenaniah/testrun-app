"""Power Automate package contracts and protections before tenant-side import."""
import copy
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
from build_flow_package import actions, package_files, validate, PLACEHOLDER
from build_flow_solution import source_tree
from build_flow import build as build_reference

API = "https://7u4hgm87xd.execute-api.us-west-2.amazonaws.com"


class FlowPackageTests(unittest.TestCase):
    def setUp(self):
        self.reference = json.loads((ROOT / "automation/power-automate-flow.json").read_text())
        self.files = package_files(self.reference, API)
        self.flow_id = validate(self.files)
        self.definition = self.files[f"Microsoft.Flow/flows/{self.flow_id}/definition.json"]["properties"]["definition"]

    def test_import_maps_resolve_only_owner_selected_outlook_and_slack(self):
        manifest = self.files["manifest.json"]
        self.assertEqual(len(self.files), 5)
        connections = [resource for resource in manifest["resources"].values()
                       if resource["type"] == "Microsoft.PowerApps/apis/connections"]
        self.assertEqual(len(connections), 2)
        self.assertTrue(all(resource["suggestedCreationType"] == "Existing" for resource in connections))
        self.assertTrue(all(resource["configurableBy"] == "User" for resource in connections))
        self.assertEqual(manifest["resources"][self.flow_id]["suggestedCreationType"], "New")

    def test_setup_has_one_protected_placeholder_and_no_unbound_custom_parameters(self):
        key = self.definition["actions"]["Automation_key"]
        self.assertEqual(key["inputs"], PLACEHOLDER)
        self.assertEqual(key["runtimeConfiguration"]["secureData"]["properties"], ["inputs", "outputs"])
        self.assertEqual(set(self.definition["parameters"]), {"$connections", "$authentication"})
        text = json.dumps(self.definition)
        self.assertNotIn("parameters('ApiUrl')", text)
        self.assertNotIn("parameters('IngestKey')", text)

    def test_http_targets_stay_on_router_and_slack_posts_never_retry(self):
        posts = 0
        for action in actions(self.definition["actions"]):
            if action["type"] == "Http":
                self.assertTrue(action["inputs"]["uri"].startswith(API + "/"))
                self.assertEqual(action["inputs"]["headers"]["x-testrun-key"], "@outputs('Automation_key')")
                self.assertEqual(action["inputs"]["retryPolicy"], {"type": "none"})
            if action["type"] == "OpenApiConnection" and action["inputs"]["host"]["operationId"] == "PostMessage_V2":
                posts += 1
                self.assertEqual(action["inputs"]["retryPolicy"], {"type": "none"})
        self.assertEqual(posts, 1)  # One action runs over the two pending channel receipts.

    def test_schedule_and_daily_success_guard_survive_export(self):
        trigger = next(iter(self.definition["triggers"].values()))
        self.assertEqual(trigger["recurrence"]["timeZone"], "Pacific Standard Time")
        self.assertEqual(trigger["recurrence"]["schedule"], {"hours": [8, 9], "minutes": list(range(0, 60, 5))})
        self.assertEqual(trigger["runtimeConfiguration"]["concurrency"]["runs"], 1)
        self.assertIn("['done']", self.definition["actions"]["If_active"]["expression"])
        self.assertIn("['enabled']", self.definition["actions"]["If_active"]["expression"])
        self.assertIn("['requiresReview']", self.definition["actions"]["If_active"]["expression"])

    def test_real_key_or_auto_retry_is_rejected(self):
        files = copy.deepcopy(self.files)
        key = files[f"Microsoft.Flow/flows/{self.flow_id}/definition.json"]["properties"]["definition"]["actions"]["Automation_key"]
        key["inputs"] = "a-real-credential-must-not-be-packaged"
        with self.assertRaises(ValueError):
            validate(files)

    def test_unrelated_or_credential_bearing_router_is_rejected(self):
        for url in ["http://7u4hgm87xd.execute-api.us-west-2.amazonaws.com",
                    "https://attacker.invalid", API + "?key=private",
                    "https://user:password@7u4hgm87xd.execute-api.us-west-2.amazonaws.com"]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                package_files(self.reference, url)

    def test_cli_solution_contains_only_stopped_smoke_flow_and_its_connections(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            report = source_tree(self.reference, API, path)
            self.assertEqual(report["flowState"], "Stopped")
            workflows = list((path / "Workflows").glob("*.data.xml"))
            self.assertEqual(len(workflows), 1)
            metadata = ET.parse(workflows[0]).getroot()
            self.assertEqual(metadata.findtext("StateCode"), "0")
            self.assertEqual(metadata.findtext("StatusCode"), "1")
            self.assertEqual(metadata.findtext("Category"), "5")
            connections = ET.parse(path / "Other/Customizations.xml").getroot().find("connectionreferences")
            self.assertEqual(len(connections), 2)
            self.assertEqual({node.get("connectionreferencelogicalname") for node in connections},
                             {"trs_testrun_outlook", "trs_testrun_slack"})

    def test_mail_search_does_not_exclude_tech_test_build_notifications(self):
        check = self.definition["actions"]["If_active"]["actions"]["If_check_mail"]["actions"]
        query = check["Get_emails"]["inputs"]["parameters"]["searchQuery"]
        self.assertIn("cody.sheppard@sony.com", query)
        self.assertIn("alan.phelps@sony.com", query)
        self.assertNotIn('subject:"New MLB27 Builds Ready for Test"', query)
        where = check["Filter_today"]["inputs"]["where"]
        self.assertIn("ready for tech test", where)
        self.assertIn("ready for tech-test", where)

    def test_approved_aws_delivery_flow_has_only_outlook_connector(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            reference_path = root / "aws.json"
            with patch("sys.stdout", new=io.StringIO()):
                build_reference("aws", reference_path)
            reference = json.loads(reference_path.read_text())
            files = package_files(reference, API)
            flow_id = validate(files)
            properties = files[f"Microsoft.Flow/flows/{flow_id}/definition.json"]["properties"]
            self.assertEqual(set(properties["connectionReferences"]), {"shared_office365"})
            self.assertEqual(set(properties["definition"]["actions"]["If_active"]["actions"]), {"If_check_mail"})
            self.assertFalse(any(a["type"] == "OpenApiConnection" and
                a["inputs"]["host"]["operationId"] == "PostMessage_V2"
                for a in actions(properties["definition"]["actions"])))
            report = source_tree(reference, API, root / "solution")
            self.assertEqual(set(report["connectionReferenceLogicalNames"]), {"shared_office365"})


if __name__ == "__main__":
    unittest.main()
