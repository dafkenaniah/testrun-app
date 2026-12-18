"""Offline checks for Jira export and verified-build TestRail eligibility."""
import contextlib
import csv
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, os.environ.get(
    "TESTRUN_BASE_PATH", str(Path(__file__).resolve().parents[1] / "Base")
))
import jira_export
import preview_jira_export
import testrail_import


def jira_response(data):
    class Response:
        status_code = 200
        def json(self):
            return data
    return Response()


def confirmation_csv(platforms, verified, counter="", header="Builds Verified", bug_class="A"):
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Key", "Summary", "Custom field (Platform)", "Custom field (Class)",
                     header, "Times in Confirmation"])
    writer.writerow(["CB-1", "Offline confirmation fixture", platforms, bug_class, verified, counter])
    return output.getvalue()


class BuildsVerifiedTests(unittest.TestCase):
    def test_preview_and_export_read_the_same_required_fields_with_legacy_mappings(self):
        issue = {"key": "CB-1", "fields": {
            "summary": "Offline fixture",
            "customfield_10933": [{"value": "PS5"}, {"name": "Xbox Series S"}],
            "customfield_11113": [{"value": "PS5"}, {"name": "Xbox Series S"}],
            "customfield_10608": 0,
            "customfield_99999": {"value": "PC"},
        }}
        mappings = json.dumps({
            "customfield_10933": "Custom field (Platform)",
            "customfield_11113": "Legacy label",
            "customfield_99999": "Builds Verified",
        })
        with patch.object(preview_jira_export.requests, "get",
                          return_value=jira_response({"issues": [issue], "total": 1})) as get:
            preview = preview_jira_export.preview_jira_export(
                "https://jira.invalid", "fixture", "fixture", "fixture", mappings)
            self.assertIn("customfield_11113", get.call_args.kwargs["params"]["fields"])
            self.assertIn("customfield_10608", get.call_args.kwargs["params"]["fields"])
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(jira_export.requests, "get", side_effect=[
                jira_response({"total": 1}), jira_response({"issues": [issue]})
            ]) as get:
                result = jira_export.export_jira_issues(
                    "https://jira.invalid", "fixture", "fixture", "fixture",
                    directory, "fixture.csv", mappings)
                self.assertIn("customfield_11113", get.call_args.kwargs["params"]["fields"])
            self.assertTrue(result["success"], result)
            with open(result["filePath"], newline="", encoding="utf-8") as source:
                reader = csv.DictReader(source)
                self.assertEqual(reader.fieldnames.count("Builds Verified"), 1)
                exported = next(reader)
        self.assertTrue(preview["success"], preview)
        self.assertEqual(exported["Builds Verified"], "PS5, Xbox Series S")
        self.assertEqual(exported["Times in Confirmation"], "0")
        self.assertEqual(preview["issues"][0]["Builds Verified"], exported["Builds Verified"])
        self.assertEqual(preview["issues"][0]["Times in Confirmation"], "0")

    def test_all_verified_rows_are_excluded_without_a_confirmation_counter(self):
        for bug_class in ["A", "B", "C"]:
            for counter in ["", " "]:
                with self.subTest(bug_class=bug_class, counter=counter), contextlib.redirect_stdout(io.StringIO()):
                    result = testrail_import.process_csv_data(confirmation_csv(
                        "PS5, Xbox Series S/X, NS2, PC", "PS5, XB2, Nintendo Switch, PC",
                        counter, bug_class=bug_class))
                    self.assertFalse(result)

    def test_partial_verification_preserves_only_unverified_platforms(self):
        for counter in ["", " "]:
            with self.subTest(counter=counter), contextlib.redirect_stdout(io.StringIO()):
                result = testrail_import.process_csv_data(confirmation_csv(
                    "PS5, Xbox Series S/X, PC", "PS5, Xbox Series S", counter))
                bug = result["A"][0]
                self.assertEqual(bug["platforms"], "Xbox Series X, PC")
                self.assertEqual(bug["builds_verified"], "PS5, Xbox Series S")
                self.assertEqual(bug["times_in_confirmation"], counter)

    def test_supported_jira_headers_cannot_be_shadowed_by_other_verified_fields(self):
        for header in ["Builds Verified", "Builds: Verified",
                       "Custom field (Builds: Verified)", "Verified Builds", "customfield_11113"]:
            with self.subTest(header=header):
                mapping = testrail_import.create_universal_column_mapping(
                    ["Key", header, "Verified Date", "Builds Verified (customfield_99999)"])
                self.assertEqual(mapping["builds_verified"], header)
                self.assertEqual(mapping["issue_key"], "Key")

    def test_run_creation_rechecks_verification_even_for_unfiltered_callers(self):
        cases = {101: {"class": "A", "platforms": "PS5, Xbox Series S/X, PC",
                       "builds_verified": "PS5, Xbox Series S", "times_in_confirmation": ""}}
        with patch.object(testrail_import, "add_run_to_plan", return_value={"id": 1, "runs": []}) as add, \
                contextlib.redirect_stdout(io.StringIO()):
            result = testrail_import.create_test_runs_for_class({}, 1, "A", 1, cases)
        self.assertEqual({run["platform"] for run in result}, {"XBX", "PC"})
        self.assertEqual(add.call_count, 2)
        self.assertTrue(all(call.args[-1] == [101] for call in add.call_args_list))
        for bug_class in ["A", "B", "C"]:
            cases[101].update({"class": bug_class, "builds_verified": "PS5, XB2, PC"})
            with self.subTest(bug_class=bug_class), \
                    patch.object(testrail_import, "add_run_to_plan") as add, \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(testrail_import.create_test_runs_for_class(
                    {}, 1, bug_class, 1, cases), [])
                add.assert_not_called()

    def test_class_b_never_combines_a_verified_xbox_variant_into_a_run(self):
        cases = {101: {"class": "B", "platforms": "Xbox Series S/X",
                       "builds_verified": "Xbox Series S", "times_in_confirmation": ""}}
        with patch.object(testrail_import, "add_run_to_plan", return_value={"id": 1}) as add, \
                contextlib.redirect_stdout(io.StringIO()):
            runs = testrail_import.create_test_runs_for_class({}, 1, "B", 1, cases)
        self.assertEqual([run["platform"] for run in runs], ["XBX"])
        add.assert_called_once()

    def test_verified_ps5_does_not_create_a_ps5_only_run(self):
        cases = {101: {"class": "A", "platforms": "PS5, PC",
                       "builds_verified": "PS5", "times_in_confirmation": ""}}
        with patch.object(testrail_import, "add_run_to_plan") as add, \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(testrail_import.create_test_runs_for_class(
                {}, 1, "A", 1, cases, run_platform_filter="PS5"), [])
            add.assert_not_called()

    def test_empty_eligibility_or_missing_header_stops_before_any_testrail_request(self):
        for content in [
            confirmation_csv("PS5, PC", "PS5, PC"),
            confirmation_csv("PS5", "", header="Verified Date"),
        ]:
            with tempfile.TemporaryDirectory() as directory:
                source = Path(directory) / "fixture.json"
                source.write_text(json.dumps({
                    "testrailConfig": {"url": "https://testrail.invalid/", "projectId": 250,
                                      "username": "fixture", "password": "fixture"},
                    "csvContent": content, "options": {"createTestPlan": True}
                }))
                with patch.object(sys, "argv", ["testrail_import.py", str(source)]), \
                        patch.object(testrail_import, "api_request") as api, \
                        contextlib.redirect_stdout(io.StringIO()), \
                        self.assertRaises(SystemExit):
                    testrail_import.main()
                api.assert_not_called()

    def test_times_in_confirmation_keeps_verified_builds_eligible_for_repeat_work(self):
        for counter in ["0", "1", "5", 0, 3]:
            for bug_class in ["A", "B", "C"]:
                with self.subTest(counter=counter, bug_class=bug_class), \
                        contextlib.redirect_stdout(io.StringIO()):
                    bugs = testrail_import.process_csv_data(confirmation_csv(
                        "PS5, Xbox Series S/X, PC", "PS5, XB2, PC",
                        counter, bug_class=bug_class))
                    self.assertEqual(len(bugs[bug_class]), 1)
                    self.assertEqual(bugs[bug_class][0]["platforms"], "PS5, Xbox Series S/X, PC")
                    cases = {101: {
                        "class": bug_class, "platforms": bugs[bug_class][0]["platforms"],
                        "builds_verified": "PS5, XB2, PC", "times_in_confirmation": counter
                    }}
                    with patch.object(testrail_import, "add_run_to_plan",
                                      return_value={"id": 1, "runs": []}) as add:
                        runs = testrail_import.create_test_runs_for_class(
                            {}, 1, bug_class, 1, cases)
                    self.assertTrue(runs)
                    self.assertTrue(add.called)
                    if bug_class == "A":
                        self.assertEqual({run["platform"] for run in runs},
                                         {"PS5", "XBS", "XBX", "PC"})


if __name__ == "__main__":
    unittest.main()
