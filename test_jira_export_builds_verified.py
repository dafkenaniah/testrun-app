import csv
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock


sys.path.insert(0, str(Path(__file__).resolve().parent / "Base"))

import jira_export
import testrail_import


class ConfirmationExportTests(unittest.TestCase):
    @mock.patch.object(jira_export.requests, "get")
    def test_legacy_export_mapping_excludes_verified_xbox_and_pc_from_import(self, get):
        count_response = mock.Mock(status_code=200)
        count_response.json.return_value = {"total": 1}
        issue_response = mock.Mock(status_code=200)
        issue_response.json.return_value = {
            "issues": [{
                "key": "CB-26414",
                "fields": {
                    "summary": "Confirmation should target only unverified PS5",
                    "customfield_10011": {"value": "B"},
                    "customfield_10933": [
                        {"value": "PS5"},
                        {"value": "Xbox Series X"},
                        {"value": "PC"},
                    ],
                    "customfield_11113": [
                        {"value": "Xbox Series X"},
                        {"value": "PC"},
                    ],
                },
            }],
        }
        mappings = {
            "customfield_10011": "Custom field (Class)",
            "customfield_10933": "Custom field (Platform)",
        }

        for saved_label in (None, "Previously completed consoles"):
            with self.subTest(saved_label=saved_label), tempfile.TemporaryDirectory() as tmp:
                saved_mappings = dict(mappings)
                if saved_label:
                    saved_mappings["customfield_11113"] = saved_label
                get.reset_mock()
                get.side_effect = [count_response, issue_response]
                result = jira_export.export_jira_issues(
                    "https://jira.invalid", "user", "test-key", "project = CB",
                    tmp, "confirmation.csv", json.dumps(saved_mappings),
                )
                self.assertTrue(result["success"], result)
                requested_fields = get.call_args.kwargs["params"]["fields"].split(",")
                self.assertIn("customfield_11113", requested_fields)
                self.assertIn("customfield_10608", requested_fields)
                csv_content = Path(result["filePath"]).read_text(encoding="utf-8")
                row = next(csv.DictReader(io.StringIO(csv_content)))
                self.assertEqual(row["Builds Verified"], "Xbox Series X, PC")
                self.assertEqual(row["Times in Confirmation"], "")
                with redirect_stdout(io.StringIO()):
                    bugs = testrail_import.process_csv_data(csv_content)
                self.assertEqual(bugs["B"][0]["platforms"], "PS5")

    @mock.patch.object(jira_export.requests, "get")
    def test_legacy_or_renamed_mapping_exports_repeat_counter_including_zero(self, get):
        for count in (None, 0, 1, 2, 3):
            for saved_label in (None, "Old repeat counter label"):
                with self.subTest(count=count, saved_label=saved_label), tempfile.TemporaryDirectory() as tmp:
                    count_response = mock.Mock(status_code=200)
                    count_response.json.return_value = {"total": 1}
                    issues_response = mock.Mock(status_code=200)
                    issues_response.json.return_value = {"issues": [{
                        "key": "LOWFREQ-1", "fields": {
                            "summary": "Fully verified low-frequency bug",
                            "customfield_10011": {"value": "B"},
                            "customfield_10933": [{"value": "PS5"}, {"value": "PC"}],
                            "customfield_11113": [{"value": "PS5"}, {"value": "PC"}],
                            "customfield_10608": count,
                        },
                    }]}
                    mappings = {"customfield_10011": "Class", "customfield_10933": "Platform"}
                    if saved_label:
                        mappings["customfield_10608"] = saved_label
                    get.reset_mock()
                    get.side_effect = [count_response, issues_response]
                    result = jira_export.export_jira_issues(
                        "https://jira.invalid", "user", "test-key", "project = CB",
                        tmp, "confirmation.csv", json.dumps(mappings),
                    )
                    self.assertTrue(result["success"], result)
                    self.assertIn("customfield_10608", get.call_args.kwargs["params"]["fields"].split(","))
                    content = Path(result["filePath"]).read_text(encoding="utf-8")
                    reader = csv.DictReader(io.StringIO(content))
                    self.assertEqual(reader.fieldnames.count("Times in Confirmation"), 1)
                    row = next(reader)
                    self.assertEqual(row["Times in Confirmation"], "" if count is None else str(count))
                    with redirect_stdout(io.StringIO()):
                        bugs = testrail_import.process_csv_data(content)
                    if count is None:
                        self.assertNotIn("B", bugs)
                    else:
                        self.assertEqual(bugs["B"][0]["platforms"], "PS5, PC")


if __name__ == "__main__":
    unittest.main()
