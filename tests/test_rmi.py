"""Offline RMI export and TestRail API payload regressions."""
import contextlib
import csv
import io
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
sys.path.insert(0, os.environ.get("TESTRUN_BASE_PATH", str(Path(__file__).resolve().parents[1] / "Base")))
import rmi_export as rmi
import rmi_testrail_import as importer


def row(key="CB-1", platform="PS5, Xbox Series S/X, NS2", verified="", counter=""):
    result = dict.fromkeys(rmi.HEADERS, "")
    result.update({"Key": key, "Summary": "RMI fixture", "Notes": "Tester — 2026-11-19\nPlease provide a video.",
                   "Platform": platform, "Builds Verified": verified, "Times in Confirmation": counter, "Class": "A"})
    return result


def config():
    return {"url": "https://rail.invalid/", "username": "fixture", "password": "fixture", "projectId": 250}


class RmiTests(unittest.TestCase):
    def test_primary_platform_and_verification_rules(self):
        cases = [
            ("PS5, Xbox Series S/X, NS2", "", "", "PS5"),
            ("Xbox Series S/X, NS2", "", "", "XBS/XBX"),
            ("Xbox Series X", "", "", "XBX"),
            ("NS2, NSW", "", "", "NS2"),
            ("NSW", "", "", "NSW"), ("PC", "", "", "PC"),
            ("PS4", "", "", "PS4"), ("Xbox One", "", "", "XB1"),
            ("PS5, Xbox Series S/X", "PS5, Xbox Series S", "", "XBX"),
            ("PS5, NS2", "PS5, NS2", "", ""),
            ("PS5, NS2", "PS5, NS2", "0", "PS5"),
            ("Unknown", "", "", ""),
        ]
        for platforms, verified, counter, expected in cases:
            with self.subTest(platforms=platforms, verified=verified, counter=counter):
                self.assertEqual(rmi.primary_run(row(platform=platforms, verified=verified, counter=counter)), expected)

    def test_duplicate_rows_merge_platforms_before_ps5_selection(self):
        rows = rmi.parse_csv(rmi.csv_text([row(platform="Xbox Series X"), row(key="cb-1", platform="PS5")]), True)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rmi.primary_run(rows[0]), "PS5")

    def test_legacy_latest_comment_moves_to_notes_without_becoming_steps(self):
        rows = rmi.parse_csv("Key,Summary,Steps to Reproduce,Expected Result,Platform\n"
                             'CB-1,Fixture,1. Launch,Please attach a video,PS5\n')
        self.assertIn("Please attach a video", rows[0]["Notes"])
        self.assertNotIn("Please attach", rows[0]["Steps to Reproduce"])

    def test_export_reads_all_search_and_comment_pages(self):
        issue = lambda key: {"key": key, "fields": {"summary": "Fixture", "description": "1. Launch",
            "customfield_10933": [{"value": "PS5"}], "customfield_11113": [],
            "customfield_10608": None, "customfield_10011": {"value": "A"}}}
        requests_seen = []
        def get(url, **kwargs):
            requests_seen.append((url, kwargs.get("params", {})))
            params = kwargs["params"]
            if url.endswith("/search"):
                data = {"issues": [issue("CB-" + str(params["startAt"] + 1))], "total": 2}
            else:
                start = params["startAt"]
                data = {"total": 2, "comments": [{"created": f"2026-11-19T0{start}:00:00Z",
                    "author": {"displayName": "QA"}, "body": "First question" if start == 0 else "Second question"}]}
            return type("Response", (), {"status_code": 200, "json": lambda self: data})()
        import tempfile
        with tempfile.TemporaryDirectory() as directory, patch.object(rmi.requests, "get", side_effect=get):
            result = rmi.prepare({"mode": "export", "outputDirectory": directory,
                                  "jiraConfig": {"baseUrl": rmi.JIRA_BASE, "apiKey": "fixture"}})
            self.assertEqual(result["totalBugs"], 2)
            self.assertTrue(Path(result["filePath"]).exists())
            self.assertIn("First question", result["rows"][0]["notes"])
            self.assertIn("Second question", result["rows"][0]["notes"])
        self.assertEqual(len(requests_seen), 6)
        self.assertEqual([params["startAt"] for url, params in requests_seen if url.endswith("/search")], [0, 1])

    def test_one_case_and_one_run_membership_per_bug_including_all_classes(self):
        rows = [row("CB-1"), row("cb-1", platform="Xbox Series X"),
                row("CB-2", platform="Xbox Series S/X"), row("CB-3", platform="PC")]
        rows[2]["Class"] = "B"
        rows[3]["Class"] = "C"
        calls, next_case = [], [100]
        def api(base, username, password, method, endpoint, data=None):
            calls.append((method, endpoint, data))
            if endpoint.startswith("get_project"): return {"id": 250}
            if endpoint == "get_case_fields": return [{"name": "notes", "system_name": "custom_notes"}]
            if endpoint.startswith("get_sections"): return []
            if endpoint.startswith("add_suite"): return {"id": 10}
            if endpoint.startswith("add_plan/"): return {"id": 20}
            if endpoint.startswith("add_section"): return {"id": 30}
            if endpoint.startswith("add_case"):
                next_case[0] += 1
                return {"id": next_case[0]}
            if endpoint.startswith("add_plan_entry"): return {"id": 40, "runs": [{"id": 50}]}
            raise AssertionError(endpoint)
        with patch.object(importer.rail, "api_request", side_effect=api), contextlib.redirect_stdout(io.StringIO()):
            result = importer.import_rmi({"csvContent": rmi.csv_text(rows), "testrailConfig": config()})
        self.assertTrue(result["success"])
        cases = [data for method, endpoint, data in calls if endpoint.startswith("add_case")]
        runs = [data for method, endpoint, data in calls if endpoint.startswith("add_plan_entry")]
        self.assertEqual(len(cases), 3)
        self.assertEqual(len({case["refs"] for case in cases}), 3)
        self.assertEqual(sum(len(run["case_ids"]) for run in runs), 3)
        self.assertEqual(len({case_id for run in runs for case_id in run["case_ids"]}), 3)
        self.assertTrue(all("Please provide a video" in case["custom_notes"] for case in cases))
        self.assertEqual([run["name"].split()[0] for run in runs], ["PS5", "XBS/XBX", "PC"])

    def test_notes_field_failure_stops_before_any_write(self):
        with patch.object(importer.rail, "api_request", return_value={"id": 250}) as api, \
                patch.object(importer.rail, "get_case_field_map", return_value={}), \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(ValueError, "Notes"):
                importer.import_rmi({"csvContent": rmi.csv_text([row()]), "testrailConfig": config()})
            self.assertTrue(all(call.args[3] == "GET" for call in api.call_args_list))

    def test_all_verified_or_unknown_platforms_create_nothing(self):
        for source in [row(verified="PS5, Xbox Series S/X, NS2"), row(platform="Unknown")]:
            with patch.object(importer.rail, "api_request") as api:
                with self.assertRaisesRegex(ValueError, "No eligible"):
                    importer.import_rmi({"csvContent": rmi.csv_text([source]), "testrailConfig": config()})
                api.assert_not_called()

    def test_partial_failure_never_reports_a_complete_import(self):
        def api(base, username, password, method, endpoint, data=None):
            if endpoint.startswith("get_project"): return {"id": 250}
            if endpoint.startswith("get_case_fields"): return [{"name": "notes", "system_name": "custom_notes"}]
            if endpoint.startswith("add_suite"): return {"id": 10}
            if endpoint.startswith("add_plan/"): return {"id": 20}
            if endpoint.startswith("get_sections"): return []
            if endpoint.startswith("add_section"): return {"id": 30}
            if endpoint.startswith("add_case"): return {"id": 100}
            if endpoint.startswith("add_plan_entry"): return None
            raise AssertionError(endpoint)
        with patch.object(importer.rail, "api_request", side_effect=api), contextlib.redirect_stdout(io.StringIO()):
            result = importer.import_rmi({"csvContent": rmi.csv_text([row()]), "testrailConfig": config()})
        self.assertFalse(result["success"])
        self.assertTrue(result["partial"])
        self.assertEqual(result["data"]["total_cases"], 1)
        self.assertEqual(result["data"]["run_count"], 0)


if __name__ == "__main__":
    unittest.main()
