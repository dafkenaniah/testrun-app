"""Offline checks for additive CSV imports into active TestRail plans."""
import copy
import csv
import io
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.environ.get("TESTRUN_BASE_PATH", str(Path(__file__).resolve().parents[1] / "Base")))
import append_testrail_plan as importer


def csv_content(rows):
    stream = io.StringIO()
    writer = csv.writer(stream)
    writer.writerow(["Key", "Summary", "Platform", "Builds Verified", "Times in Confirmation", "Notes", "Class"])
    writer.writerows([row if len(row) == 7 else row + ["A"] for row in rows])
    return stream.getvalue()


class FixtureApi:
    def __init__(self):
        self.plan = {"id": 456306, "project_id": 250, "name": "Active fixture plan",
            "is_completed": False, "entries": [{"id": "original", "suite_id": 77,
                "runs": [{"id": 700, "suite_id": 77, "is_completed": False}]}]}
        self.cases = [{"id": 101, "refs": "CB-1", "title": "Existing active bug"},
            {"id": 102, "refs": "CB-2", "title": "Existing suite bug"}]
        self.tests = {700: [{"case_id": 101, "status_id": 1}]}
        self.sections = []
        self.calls = []
        self.fail_entry = False
        self.paginated = False
        self.fields = [{"name": "notes", "system_name": "custom_notes"}]

    def request(self, method, endpoint, data=None):
        self.calls.append((method, endpoint, copy.deepcopy(data)))
        if method == "GET":
            if endpoint == "get_plan/456306": return copy.deepcopy(self.plan)
            if endpoint == "get_suite/77": return {"id": 77, "project_id": 250, "name": "Existing fixture suite"}
            if endpoint == "get_case_fields": return self.fields
            if endpoint.startswith("get_cases/"): name, items = "cases", self.cases
            elif endpoint.startswith("get_sections/"): name, items = "sections", self.sections
            elif endpoint.startswith("get_tests/"):
                name, items = "tests", self.tests[int(endpoint.split("/", 1)[1].split("&")[0])]
            else: raise AssertionError(endpoint)
            if not self.paginated:
                return copy.deepcopy(items)
            offset = int(endpoint.split("&offset=")[-1])
            return {name: copy.deepcopy(items[offset:offset + 1]), "limit": 1,
                "_links": {"next": "next" if offset + 1 < len(items) else None}}
        if endpoint.startswith("add_section/"):
            self.sections.append({"id": 99 + len(self.sections), "name": data["name"], "parent_id": None})
            return copy.deepcopy(self.sections[-1])
        if endpoint.startswith("add_case/"):
            case = dict(data, id=103 + len(self.cases), section_id=int(endpoint.split("/")[1]))
            self.cases.append(case)
            return copy.deepcopy(case)
        if endpoint == "add_plan_entry/456306":
            if self.fail_entry: raise ValueError("Fixture plan entry failure")
            run_id = 800 + len(self.tests)
            entry = {"id": "new-" + str(run_id), "suite_id": 77, "name": data["name"],
                "runs": [{"id": run_id, "suite_id": 77, "name": data["name"], "is_completed": False}]}
            self.plan["entries"].append(entry)
            self.tests[run_id] = [{"case_id": case_id, "status_id": 3} for case_id in data["case_ids"]]
            return copy.deepcopy(entry)
        if endpoint.startswith("update_plan_entry/456306/"):
            entry = next(e for e in self.plan["entries"] if e["id"] == endpoint.split("/")[-1])
            rid = entry["runs"][0]["id"]
            existing = {t["case_id"]: t for t in self.tests[rid]}
            self.tests[rid] = [existing.get(cid, {"id": 10000 + cid, "case_id": cid, "status_id": 3})
                               for cid in data["case_ids"]]
            return copy.deepcopy(entry)
        raise AssertionError(f"Unexpected mutation: {endpoint}")

    collection = importer.Api.collection


class ExistingPlanTests(unittest.TestCase):
    def setUp(self):
        self.api = FixtureApi()
        self.payload = {"testrailConfig": {"url": "https://rail.invalid/testrail/",
            "username": "fixture", "password": "fixture", "projectId": 250, "suiteId": ""},
            "planUrl": "https://rail.invalid/testrail/index.php?/plans/view/456306",
            "csvContent": csv_content([
                ["CB-1", "Already active", "PS5", "", "", ""],
                ["CB-2", "Reuse suite case", "PS5, Xbox Series X", "", "", ""],
                ["CB-3", "New PC bug", "PC", "", "", "Jira comments: fixture"],
                ["CB-4", "Fully verified", "PS5", "PS5", "", ""],
                ["CB-5", "Repeat confirmation", "PS5", "PS5", "0", ""],
            ])}
        self.patcher = patch.object(importer, "Api", side_effect=lambda *_: self.api)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def review(self):
        return importer.append(dict(self.payload, mode="preview"))

    def execute(self, review=None):
        review = review or self.review()
        return importer.append(dict(self.payload, mode="append", previewHash=review["previewHash"]))

    def test_preview_reads_without_writing_and_distinguishes_reuse_and_skips(self):
        review = self.review()
        self.assertEqual(review["suiteId"], 77)
        self.assertEqual(review["counts"], {"newCases": 2, "reusedCases": 1,
            "alreadyInPlan": 1, "skipped": 1, "bugsToAdd": 3, "newRuns": 3,
            "updatedRuns": 0, "caseAssignments": 4})
        self.assertEqual(review["rows"][-1]["platform"], "PS5")
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_append_reuses_cases_and_preserves_original_run_and_results(self):
        prior = copy.deepcopy(self.api.tests[700])
        result = self.execute()
        self.assertTrue(result["success"], result)
        data = result["data"]
        self.assertEqual((data["total_cases"], data["reused_cases"], data["bugs_added"], data["run_count"]), (2, 1, 3, 3))
        self.assertEqual(data["case_assignments"], 4)
        self.assertEqual(self.api.tests[700], prior)
        writes = [(endpoint, data) for method, endpoint, data in self.api.calls if method == "POST"]
        self.assertTrue(all(endpoint.startswith(("add_section/", "add_case/", "add_plan_entry/")) for endpoint, _ in writes))
        new_case = next(case for case in self.api.cases if case["refs"] == "CB-3")
        self.assertIn("Jira comments: fixture", new_case["custom_notes"])
        self.assertEqual(self.review()["counts"]["bugsToAdd"], 0)

    def test_duplicate_rows_merge_and_choose_one_eligible_ps5_membership(self):
        self.payload["options"] = {"xboxNswFallbackRuns": True}
        self.payload["csvContent"] = csv_content([
            ["cb-10", "Fixture", "Xbox Series S/X", "", "", ""],
            ["CB-10", "Fixture", "PS5", "", "", ""],
        ])
        result = self.execute()
        self.assertEqual(result["data"]["total_cases"], 1)
        self.assertEqual(result["data"]["bugs_added"], 1)
        self.assertEqual(result["data"]["created_runs"][0]["platform"], "PS5")
        case = self.api.cases[-1]
        self.assertEqual(set(case["custom_comptags"]), {"119", "121", "125"})

    def test_platform_grouping_matches_classes_and_creates_one_case_per_bug(self):
        self.payload["csvContent"] = csv_content([
            ["CB-10", "A multi", "PS5, NS2, Xbox Series S/X, PC", "", "", "", "A"],
            ["CB-11", "B multi", "PS5, NS2, Xbox Series S/X, PC", "", "", "", "B"],
            ["CB-12", "C multi", "PS5, PC", "", "", "", "C"],
        ])
        review = self.review()
        self.assertEqual([row["platforms"] for row in review["rows"]], [
            ["PS5", "XBS", "XBX", "NSW", "PC"], ["PS5", "NSW", "PC", "XBS/XBX"], ["All Platforms"]])
        result = self.execute(review)
        self.assertTrue(result["success"], result)
        self.assertEqual(result["data"]["total_cases"], 3)
        self.assertEqual(result["data"]["bugs_added"], 3)
        self.assertEqual(result["data"]["case_assignments"], 10)
        self.assertEqual([section["name"] for section in self.api.sections], [
            "PS5, NS2, Xbox Series S/X, PC", "Class C Bugs (All Platforms)"])
        names = [data["name"] for method, endpoint, data in self.api.calls
                 if endpoint.startswith("add_plan_entry/")]
        self.assertTrue(any(name.startswith("XBS Class A ") for name in names))
        self.assertTrue(any(name.startswith("XBX Class A ") for name in names))
        self.assertTrue(any(name.startswith("XBS/XBX Class B ") for name in names))
        self.assertTrue(any(name.startswith("Class C ") for name in names))
        self.assertEqual(self.review()["counts"]["bugsToAdd"], 0)

    def test_switch_only_and_exclusions_are_applied_to_all_classes(self):
        self.payload["csvContent"] = csv_content([
            [f"CB-{i}", "Mixed", "PS5, NS2, Xbox Series S/X, PC", "", "", "", classification]
            for i, classification in enumerate(("A", "B", "C"), start=10)
        ])
        self.payload["options"] = {"nswRunsOnly": True}
        self.assertEqual([row["platforms"] for row in self.review()["rows"]], [["NSW"]] * 3)
        self.payload["options"] = {"excludePs5Runs": True, "excludeXboxRuns": True}
        self.assertEqual([row["platforms"] for row in self.review()["rows"]], [["NSW", "PC"]] * 3)
        self.payload["options"] = {"ps5RunsOnly": True}
        self.assertEqual([row["platforms"] for row in self.review()["rows"]], [["PS5"]] * 3)

    def test_filtered_class_b_keeps_its_verified_platform_and_combined_xbox_rules(self):
        self.payload["options"] = {"excludePs5Runs": True}
        self.payload["csvContent"] = csv_content([
            ["CB-10", "B mixed", "PS5, Xbox Series S/X", "PS5, Xbox Series S", "", "", "B"],
            ["CB-11", "B repeat", "PS5, Xbox Series S/X", "PS5, Xbox Series S", "0", "", "B"],
            ["CB-12", "C repeat", "PS5, Xbox Series S/X", "PS5, Xbox Series S", "0", "", "C"],
        ])
        self.assertEqual([row["platforms"] for row in self.review()["rows"]], [
            ["XBX"], ["XBS/XBX"], ["XBS", "XBX"]])

    def test_default_class_b_append_adds_only_missing_platforms(self):
        self.api.plan["entries"][0]["name"] = "PS5 Class B Older Confirmation"
        self.payload["csvContent"] = csv_content([
            ["CB-1", "Already scheduled", "PS5, Xbox Series S/X", "", "", "", "B"],
        ])
        review = self.review()
        self.assertEqual(review["rows"][0]["action"], "reuse-case")
        self.assertEqual(review["rows"][0]["platforms"], ["XBS/XBX"])
        result = self.execute(review)
        self.assertTrue(result["success"], result)
        self.assertEqual(result["data"]["case_assignments"], 1)
        self.assertEqual(self.api.tests[700], [{"case_id": 101, "status_id": 1}])
        self.assertEqual(self.review()["counts"]["bugsToAdd"], 0)

    def test_previous_single_platform_import_adds_only_missing_memberships(self):
        self.api.plan["entries"][0]["name"] = "PS5 - CSV additions (2026-11-20)"
        self.payload["csvContent"] = csv_content([
            ["CB-1", "Already PS5", "PS5, Nintendo Switch, Xbox Series X", "", "", "", "A"],
        ])
        review = self.review()
        self.assertEqual(review["rows"][0]["platforms"], ["XBX", "NSW"])
        self.assertEqual(review["rows"][0]["action"], "reuse-case")
        result = self.execute(review)
        self.assertTrue(result["success"], result)
        self.assertEqual(result["data"]["total_cases"], 0)
        self.assertEqual(result["data"]["case_assignments"], 2)
        self.assertEqual(self.api.tests[700], [{"case_id": 101, "status_id": 1}])
        self.assertEqual(self.review()["counts"]["bugsToAdd"], 0)

    def test_partial_multiplatform_import_retries_only_unfinished_groups(self):
        self.payload["csvContent"] = csv_content([
            ["CB-10", "Multi", "PS5, NS2, PC", "", "", "", "A"],
        ])
        original = self.api.request
        def request(method, endpoint, data=None):
            if endpoint.startswith("add_plan_entry/") and data["name"].startswith("NSW "):
                raise ValueError("Fixture second run failure")
            return original(method, endpoint, data)
        self.api.request = request
        result = self.execute()
        self.assertFalse(result["success"])
        self.assertEqual(result["data"]["case_assignments"], 1)
        self.api.request = original
        review = self.review()
        self.assertEqual(review["rows"][0]["platforms"], ["NSW", "PC"])
        result = self.execute(review)
        self.assertTrue(result["success"], result)
        self.assertEqual((result["data"]["total_cases"], result["data"]["case_assignments"]), (0, 2))
        self.assertEqual(self.review()["counts"]["bugsToAdd"], 0)

    def test_changed_run_filters_invalidate_preview_before_writes(self):
        review = self.review()
        self.payload["options"] = {"ps5RunsOnly": True}
        with self.assertRaisesRegex(ValueError, "changed after preview"): self.execute(review)
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_existing_platform_section_is_reused(self):
        self.api.sections = [{"id": 98, "name": "PC", "parent_id": None}]
        result = self.execute()
        self.assertTrue(result["success"], result)
        case = next(case for case in self.api.cases if case["refs"] == "CB-3")
        self.assertEqual(case["section_id"], 98)
        self.assertEqual(sum(section["name"] == "PC" for section in self.api.sections), 1)

    def test_matching_existing_run_is_extended_without_resetting_results(self):
        self.api.plan["entries"][0]["name"] = "PS5 Class A Existing fixture"
        self.api.tests[700][0].update(id=900, status_id=1)
        self.payload["csvContent"] = csv_content([
            ["CB-10", "New PS5 bug", "PS5", "", "", "", "A"],
        ])
        prior = copy.deepcopy(self.api.tests[700][0])
        review = self.review()
        self.assertEqual((review["counts"]["newRuns"], review["counts"]["updatedRuns"]), (0, 1))
        self.assertEqual(review["rows"][0]["runs"][0]["name"], "PS5 Class A Existing fixture")
        result = self.execute(review)
        self.assertTrue(result["success"], result)
        self.assertEqual((result["data"]["run_count"], result["data"]["updated_run_count"]), (0, 1))
        self.assertEqual(self.api.tests[700][0], prior)
        self.assertEqual(len(self.api.plan["entries"]), 1)
        self.assertEqual(self.review()["counts"]["bugsToAdd"], 0)

    def test_configured_existing_run_gets_separate_followup(self):
        self.api.plan["entries"][0]["name"] = "PS5 Class A Configured fixture"
        self.api.plan["entries"][0]["runs"][0]["config_ids"] = [1]
        self.payload["csvContent"] = csv_content([["CB-10", "PS5 bug", "PS5", "", "", "", "A"]])
        review = self.review()
        self.assertEqual((review["counts"]["newRuns"], review["counts"]["updatedRuns"]), (1, 0))

    def test_paginated_cases_and_tests_do_not_drop_existing_memberships(self):
        self.api.paginated = True
        self.api.tests[700].append({"case_id": 102, "status_id": 1})
        review = self.review()
        self.assertEqual(review["counts"]["alreadyInPlan"], 2)
        self.assertTrue(any("&offset=1" in endpoint for _, endpoint, _ in self.api.calls))

    def test_closed_plan_stops_before_writes(self):
        self.api.plan["is_completed"] = True
        with self.assertRaisesRegex(ValueError, "closed"):
            self.review()
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_wrong_project_or_suite_stops_before_writes(self):
        for field, value in [("projectId", 999), ("suiteId", 99)]:
            with self.subTest(field=field):
                self.payload["testrailConfig"][field] = value
                with self.assertRaises(ValueError): self.review()
                self.payload["testrailConfig"][field] = 250 if field == "projectId" else ""
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_multi_suite_plan_requires_explicit_suite_choice(self):
        self.api.plan["entries"].append({"suite_id": 88, "runs": []})
        with self.assertRaisesRegex(ValueError, "multiple suites"): self.review()
        self.payload["testrailConfig"]["suiteId"] = 77
        self.assertEqual(self.review()["suiteId"], 77)

    def test_changed_plan_or_csv_invalidates_review_before_writes(self):
        review = self.review()
        self.api.tests[700].append({"case_id": 102})
        with self.assertRaisesRegex(ValueError, "changed after preview"): self.execute(review)
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_partial_failure_reports_created_ids_and_fresh_retry_reuses_them(self):
        self.api.fail_entry = True
        result = self.execute()
        self.assertFalse(result["success"])
        self.assertTrue(result["partial"])
        self.assertEqual(len(result["data"]["created_case_ids"]), 2)
        count = len(self.api.cases)
        self.api.fail_entry = False
        retried = self.execute()
        self.assertTrue(retried["success"], retried)
        self.assertEqual(retried["data"]["total_cases"], 0)
        self.assertEqual(len(self.api.cases), count)

    def test_missing_verified_column_and_missing_notes_stop_before_writes(self):
        original = self.payload["csvContent"]
        self.payload["csvContent"] = "Key,Summary,Platform\nCB-1,Fixture,PS5\n"
        with self.assertRaisesRegex(ValueError, "Builds Verified"): self.review()
        self.payload["csvContent"] = original
        self.api.fields = []
        with self.assertRaisesRegex(ValueError, "Notes"): self.execute()
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_failed_readback_is_partial_and_does_not_claim_added_bugs(self):
        original = self.api.request
        def request(method, endpoint, data=None):
            if endpoint.startswith("get_tests/8"): return []
            return original(method, endpoint, data)
        self.api.request = request
        result = self.execute()
        self.assertFalse(result["success"])
        self.assertTrue(result["partial"])
        self.assertEqual(result["data"]["bugs_added"], 0)

    def test_foreign_links_and_invalid_ids_are_rejected(self):
        config = {"url": "https://rail.invalid/testrail/"}
        for link in ["https://other.invalid/testrail/index.php?/plans/view/456306",
                     "https://fixture@rail.invalid/testrail/index.php?/plans/view/456306",
                     "http://rail.invalid/testrail/index.php?/plans/view/456306",
                     "https://rail.invalid/testrail/index.php?/runs/view/456306",
                     "0"]:
            with self.subTest(link=link), self.assertRaises(ValueError):
                importer.destination(config, link)
        self.assertEqual(importer.destination(config, "456306")[1], 456306)

    def test_runs_must_be_read_back_inside_the_requested_active_plan(self):
        original = self.api.request
        def request(method, endpoint, data=None):
            result = original(method, endpoint, data)
            if endpoint == "get_plan/456306" and len(result["entries"]) > 1:
                result["entries"] = result["entries"][:1]
            return result
        self.api.request = request
        result = self.execute()
        self.assertFalse(result["success"])
        self.assertTrue(result["partial"])
        self.assertIn("active plan", result["error"])


if __name__ == "__main__":
    unittest.main()
