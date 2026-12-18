"""Smoke profile coverage, source filtering and safe TestRail creation."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, os.environ.get("TESTRUN_BASE_PATH", str(Path(__file__).resolve().parents[1] / "Base")))
import tech_test_suite as suite_builder
import build_smoke_checks as runner


class FakeApi:
    collection = runner.Api.collection

    def __init__(self):
        self.suites = [{"id": 262925, "project_id": 250, "name": "MLB27 Full Smoke Tests"}]
        self.sections = {262925: [
            {"id": 1, "name": "Full Smoke"},
            {"id": 2, "name": "Automation Viewer Smokes"},
            {"id": 3, "name": "Nested visual checks", "parent_id": 2}]}
        self.cases = {262925: [{"id": case_id, "title": "Source " + area, "section_id": 1,
            "custom_steps": "1. Select any stadium\n2. Enter game\n3. Complete check",
            "custom_preconds": "Existing source requirement", "template_id": 1, "type_id": 7}
            for case_id, area in suite_builder.SOURCE_CHECKS]}
        self.cases[262925] += [
            {"id": 10, "section_id": 2, "title": "Stadium verification"},
            {"id": 11, "section_id": 3, "title": "Nested visual verification"},
            {"id": 12, "section_id": 1, "title": "Full-only King of the Hill"},
        ]
        self.calls, self.plans, self.tests = [], {}, {}
        self.paginate = False
        self.fail_console = None

    def request(self, method, endpoint, data=None):
        self.calls.append((method, endpoint, copy.deepcopy(data)))
        if endpoint.startswith("get_suite/"):
            return copy.deepcopy(next(s for s in self.suites if s["id"] == int(endpoint.split("/")[1])))
        if endpoint == "get_case_fields":
            return [{"system_name": field} for field in
                    ["custom_preconds", "custom_steps", "custom_expected", "custom_notes"]]
        if endpoint.startswith("get_plan/"):
            return copy.deepcopy(self.plans[int(endpoint.split("/")[1])])
        if method == "GET":
            if endpoint.startswith("get_suites/"): name, items = "suites", self.suites
            elif endpoint.startswith("get_sections/"):
                name, items = "sections", self.sections[int(endpoint.split("suite_id=")[1].split("&")[0])]
            elif endpoint.startswith("get_cases/"):
                name, items = "cases", self.cases[int(endpoint.split("suite_id=")[1].split("&")[0])]
            elif endpoint.startswith("get_tests/"):
                name, items = "tests", self.tests[int(endpoint.split("/")[1].split("&")[0])]
            else: raise AssertionError(endpoint)
            if not self.paginate: return copy.deepcopy(items)
            offset = int(endpoint.split("offset=")[1])
            return {name: copy.deepcopy(items[offset:offset+2]),
                    "_links": {"next": "next" if offset + 2 < len(items) else None}}
        if endpoint.startswith("add_suite/"):
            suite = dict(data, id=300001, project_id=250)
            self.suites.append(suite)
            self.sections[suite["id"]], self.cases[suite["id"]] = [], []
            return copy.deepcopy(suite)
        if endpoint.startswith("add_section/"):
            section = dict(data, id=100 + sum(map(len, self.sections.values())))
            self.sections[data["suite_id"]].append(section)
            return copy.deepcopy(section)
        if endpoint.startswith("add_case/"):
            sid = int(endpoint.split("/")[1])
            suite = next(key for key, values in self.sections.items() if any(s["id"] == sid for s in values))
            case = dict(data, id=400000 + len(self.cases[suite]), section_id=sid)
            self.cases[suite].append(case)
            return copy.deepcopy(case)
        if endpoint.startswith("update_case/"):
            cid = int(endpoint.split("/")[1])
            case = next(c for values in self.cases.values() for c in values if c["id"] == cid)
            case.update(data)
            return copy.deepcopy(case)
        if endpoint.startswith("add_plan/"):
            pid = 500000 + len(self.plans)
            self.plans[pid] = dict(data, id=pid, is_completed=False, entries=[])
            return copy.deepcopy(self.plans[pid])
        if endpoint.startswith("add_plan_entry/"):
            if self.fail_console and data["name"].startswith(self.fail_console):
                raise ValueError("Fixture platform run failure")
            pid, rid = int(endpoint.split("/")[1]), 600000 + len(self.tests)
            entry = {"suite_id": data["suite_id"], "runs": [{"id": rid}]}
            self.plans[pid]["entries"].append(entry)
            self.tests[rid] = [{"case_id": cid, "status_id": 3} for cid in data["case_ids"]]
            return copy.deepcopy(entry)
        raise AssertionError(endpoint)


class SmokeTests(unittest.TestCase):
    def setUp(self):
        self.api = FakeApi()
        self.config = {"url": "https://rail.invalid/testrail/", "username": "fixture", "password": "fixture"}
        self.payload = {"testRailConfig": self.config, "projectId": 250, "suiteId": 262925,
            "profile": "full", "consoles": ["ps5", "pc"], "clNumber": "1371706", "runDate": "2026-11-22"}
        for module in [runner, suite_builder]:
            patcher = patch.object(module, "Api", side_effect=lambda *_: self.api)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.profile = Path(self.temp.name) / "tech.json"
        patcher = patch.object(runner, "load_tech_profile", lambda: json.loads(self.profile.read_text()))
        patcher.start()
        self.addCleanup(patcher.stop)

    def tech(self):
        result = suite_builder.create_suite({"testRailConfig": self.config, "mode": "create"})
        self.profile.write_text(json.dumps(result["profile"]))
        self.payload.update(profile="tech", suiteId=result["profile"]["suiteId"])
        return result

    def create(self):
        preview = runner.build(dict(self.payload, mode="preview"))
        return runner.build(dict(self.payload, mode="create", previewHash=preview["previewHash"]))

    def test_only_cpu_and_friends_repeat_four_stadiums_and_other_seven_run_once(self):
        original = copy.deepcopy(self.api.cases[262925])
        result = self.tech()
        cases = self.api.cases[result["profile"]["suiteId"]]
        self.assertEqual(len(cases), 15)
        self.assertEqual(self.api.cases[262925], original)
        self.assertEqual({s["name"] for s in self.api.sections[300001]},
                         {"CLE Stadium Checks", "LAD Stadium Checks", "MIL Stadium Checks",
                          "TB Stadium Checks", "General Checks"})
        self.assertFalse(any("uniform checks" in case["title"].lower() for case in cases))
        for stadium in suite_builder.STADIUMS:
            selected = [case for case in cases if case["refs"].endswith(":" + stadium)]
            self.assertEqual(len(selected), 2)
            for case in selected:
                self.assertTrue("DD Play vs CPU" in case["title"] or "DD Play with Friends" in case["title"])
                self.assertIn(f"Required stadium: {stadium}", case["custom_steps"])
                self.assertNotIn("any stadium", case["custom_steps"])
                self.assertIn("legacy lighting", case["custom_preconds"])
        general = [c for c in cases if c["refs"].endswith(":ONCE")]
        self.assertEqual(len(general), 7)
        for case in general:
            self.assertIn("Complete this check once per platform run.", case["custom_steps"])
            self.assertNotIn("Required stadium:", case["custom_steps"])
            self.assertNotIn("must all be completed", case["custom_steps"])
            self.assertNotIn(" - CLE", case["title"])
        for case in cases:
            self.assertEqual(case["custom_notes"], "")
            self.assertNotIn("King of the Hill", case["custom_preconds"])
            self.assertNotIn("Adapted from", case["custom_notes"])
        self.assertFalse(any("King of the Hill" in case["title"] for case in cases))

    def test_suite_preview_is_read_only_and_missing_source_stops_creation(self):
        preview = suite_builder.create_suite({"mode": "preview", "testRailConfig": self.config})
        self.assertEqual(preview["caseCount"], 15)
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))
        self.api.cases[262925] = self.api.cases[262925][1:]
        with self.assertRaisesRegex(ValueError, "missing source"):
            suite_builder.create_suite({"mode": "create", "testRailConfig": self.config})
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_suite_setup_is_idempotent_without_duplicate_cases(self):
        first = self.tech()
        count = len(self.api.calls)
        second = suite_builder.create_suite({"mode": "create", "testRailConfig": self.config})
        self.assertEqual(first["profile"], second["profile"])
        self.assertEqual(second["createdCaseIds"], [])
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls[count:]))

    def test_suite_refresh_removes_generated_notes_from_existing_cases(self):
        self.tech()
        case = self.api.cases[300001][0]
        case["custom_notes"] = "Adapted from full smoke suite 262925.\nSeparate results are required."
        case["custom_preconds"] += "\nKing of the Hill is outside the Tech Test scope."
        suite_builder.create_suite({"mode": "create", "testRailConfig": self.config})
        self.assertEqual(case["custom_notes"], "")
        self.assertNotIn("King of the Hill", case["custom_preconds"])
        self.assertEqual(len(self.api.cases[300001]), 15)

    def test_full_preview_excludes_viewer_ancestors_and_never_appends_external_ids(self):
        self.payload["automationViewerCases"] = [18798348]
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertEqual(preview["viewerExcluded"], 2)
        self.assertEqual(preview["caseCount"], 10)
        self.assertNotIn(18798348, preview["groups"]["ps5"])
        self.assertIn(12, preview["groups"]["ps5"])  # Full smoke scope is preserved.
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_full_build_creates_one_shared_mode_to_mode_run(self):
        self.api.sections[262925] += [
            {"id": 4, "name": "Low Priority Smokes"},
            {"id": 5, "name": "Mode to Mode", "parent_id": 4},
            {"id": 6, "name": "Exhibition transitions", "parent_id": 5},
        ]
        self.api.cases[262925] += [
            {"id": 21, "section_id": 5, "title": "KOTH exit"},
            {"id": 22, "section_id": 6, "title": "RTTS to Exhibition"},
        ]
        self.payload["excludedCases"] = [21]
        preview = runner.build(dict(self.payload, mode="preview"))
        shared_ids = [21, 22]
        self.assertEqual(preview["groups"]["mode_to_mode"], shared_ids)
        self.assertEqual(preview["runCount"], 3)
        for platform in ("ps5", "pc"):
            self.assertTrue(set(shared_ids).isdisjoint(preview["groups"][platform]))
            self.assertIn(12, preview["groups"][platform])
        for row in preview["rows"]:
            if row["id"] in shared_ids:
                self.assertEqual(row["platforms"], ["Any supported console"])

        result = runner.build(dict(self.payload, mode="create", previewHash=preview["previewHash"]))
        self.assertTrue(result["success"], result)
        self.assertEqual(result["caseAssignments"], preview["caseAssignments"])
        shared_run, = [run for run in result["createdRuns"] if run["console"] == "mode_to_mode"]
        self.assertEqual([test["case_id"] for test in self.api.tests[shared_run["id"]]], shared_ids)
        self.assertEqual(shared_run["name"], "Mode to Mode 2026-11-22 CL:1371706")
        entries = [data for method, endpoint, data in self.api.calls
                   if method == "POST" and endpoint.startswith("add_plan_entry/")]
        shared_entry, = [entry for entry in entries if entry["name"] == shared_run["name"]]
        self.assertIn("another supported console", shared_entry["description"])

    def test_high_priority_build_uses_only_cases_in_the_three_smoke_folders(self):
        self.api.sections[262925] += [
            {"id": 4, "name": "High Priority Single Player Smokes"},
            {"id": 5, "name": "High Priority Online Single Player Smokes"},
            {"id": 6, "name": "High Priority Multiplayer  Smokes"},
            {"id": 7, "name": "Nested cases", "parent_id": 6},
            {"id": 8, "name": "Mode to Mode"},
        ]
        self.api.cases[262925] += [
            {"id": 21, "section_id": 4, "title": "Offline smoke"},
            {"id": 22, "section_id": 5, "title": "Online smoke"},
            {"id": 23, "section_id": 7, "title": "Multiplayer smoke"},
            {"id": 24, "section_id": 1, "title": "High Priority Multiplayer Smokes"},
            {"id": 25, "section_id": 4, "title": "PlayGo"},
            {"id": 26, "section_id": 8, "title": "KOTH exit"},
        ]
        self.payload.update(profile="high_priority", excludedCases=[21])
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertEqual(preview["groups"], {"ps5": [22, 23], "pc": [21, 22, 23]})
        self.assertEqual(preview["playgoExcluded"], 1)
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

        result = runner.build(dict(self.payload, mode="create", previewHash=preview["previewHash"]))
        self.assertTrue(result["success"], result)
        self.assertIn("High Priority Smokes", result["createdPlans"][0]["name"])
        for run, expected in zip(result["createdRuns"], ([22, 23], [21, 22, 23])):
            self.assertEqual([test["case_id"] for test in self.api.tests[run["id"]]], expected)

    def test_high_priority_profile_without_matching_sections_stops_before_creation(self):
        self.payload.update(profile="high_priority")
        with self.assertRaisesRegex(ValueError, "No High Priority Smokes were found"):
            self.create()
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_legacy_smoke_helper_also_excludes_viewer_cases(self):
        import mlb26smokes as legacy
        self.api.cases[262925].append({"id":21168135,"section_id":1,"title":"Smoke Check - PlayGo"})
        with patch.object(legacy, "PROJECT_ID", 250), patch.object(legacy, "api_request",
                side_effect=lambda method, endpoint, data=None: self.api.request(method, endpoint, data)):
            ids = legacy.get_unique_cases_for_suite(262925)
        self.assertEqual(len(ids), 10)
        self.assertFalse({10, 11, 18798348, 21168135} & set(ids))

    def test_playgo_is_excluded_on_every_platform_without_changing_source_cases(self):
        self.api.cases[262925].append({"id":21168135,"section_id":1,"title":"Smoke Check - PlayGo"})
        original = copy.deepcopy(self.api.cases[262925])
        self.payload["consoles"] = ["ps5", "xb2", "nsw", "pc"]
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertEqual(preview["playgoExcluded"], 1)
        self.assertEqual(preview["viewerExcluded"], 2)
        self.assertEqual(preview["caseCount"], 10)
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))
        result = runner.build(dict(self.payload, mode="create", previewHash=preview["previewHash"]))
        self.assertTrue(result["success"], result)
        self.assertEqual(result["playgoExcluded"], 1)
        self.assertEqual(result["caseAssignments"], 40)
        for tests in self.api.tests.values():
            self.assertNotIn(21168135, {t["case_id"] for t in tests})
        self.assertEqual(self.api.cases[262925], original)

    def test_retired_playgo_id_cannot_reenter_smokes_after_a_title_change(self):
        self.api.cases[262925].append({"id":21168135,"section_id":1,"title":"Install verification"})
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertEqual(preview["playgoExcluded"], 1)
        self.assertNotIn(21168135, preview["groups"]["pc"])

    def test_playgo_title_variants_and_nested_sections_are_excluded(self):
        self.api.sections[262925] += [{"id":4,"name":"Play-Go Checks"},
                                      {"id":5,"name":"Nested install checks","parent_id":4}]
        self.api.cases[262925] += [{"id":13,"section_id":5,"title":"Install verification"},
                                   {"id":14,"section_id":1,"title":"Smoke Check - PLAY GO"},
                                   {"id":15,"section_id":1,"title":"Smoke Check - Gameplay goals"}]
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertEqual(preview["playgoExcluded"], 2)
        self.assertNotIn(13, preview["groups"]["ps5"])
        self.assertNotIn(14, preview["groups"]["pc"])
        self.assertIn(15, preview["groups"]["pc"])

    def test_creation_reads_back_exact_run_membership_and_plan_association(self):
        result = self.create()
        self.assertTrue(result["success"], result)
        self.assertEqual(len(result["createdPlans"]), 1)
        self.assertEqual(len(result["createdRuns"]), 2)
        self.assertEqual(result["caseAssignments"], 20)
        for tests in self.api.tests.values():
            self.assertFalse({10, 11, 18798348} & {t["case_id"] for t in tests})

    def test_tech_runs_require_eight_stadium_checks_plus_seven_general_checks(self):
        self.tech()
        result = self.create()
        self.assertTrue(result["success"], result)
        self.assertEqual(result["caseAssignments"], 30)
        self.assertEqual(result["stadiums"], ["CLE", "LAD", "MIL", "TB"])
        for tests in self.api.tests.values(): self.assertEqual(len(tests), 15)
        description = next(iter(self.api.plans.values()))["description"]
        self.assertIn("The other seven checks run once per platform", description)
        self.assertNotIn("All checks require", description)

    def test_archived_duplicate_cases_are_preserved_but_excluded_from_runs(self):
        self.tech()
        self.api.sections[300001].append({"id": 999, "name": suite_builder.ARCHIVE_SECTION})
        self.api.cases[300001].append({"id": 999999, "section_id": 999,
                                      "refs": "MLB27TECH:21168096:LAD", "title": "Old duplicate"})
        profile = json.loads(self.profile.read_text())
        profile["archivedCaseIds"] = [999999]
        self.profile.write_text(json.dumps(profile))
        result = self.create()
        self.assertTrue(result["success"], result)
        self.assertEqual(result["totalCases"], 15)
        self.assertTrue(all(999999 not in {t["case_id"] for t in tests} for tests in self.api.tests.values()))
        self.assertEqual(len(self.api.cases[300001]), 16)
        self.api.cases[300001][-1]["section_id"] = self.api.sections[300001][0]["id"]
        with self.assertRaisesRegex(ValueError, "archived"):
            runner.build(dict(self.payload, mode="preview"))

    def test_general_check_cannot_regain_four_stadium_requirement(self):
        self.tech()
        general = next(c for c in self.api.cases[300001] if c["refs"].endswith(":ONCE"))
        general["custom_steps"] = "Required stadium: CLE. Complete all four stadiums."
        with self.assertRaisesRegex(ValueError, "requirement"):
            runner.build(dict(self.payload, mode="preview"))
        self.assertFalse(any(endpoint.startswith("add_plan/") for _, endpoint, _ in self.api.calls))

    def test_tech_rejects_missing_cases_exclusions_and_foreign_suite_before_plan_writes(self):
        self.tech()
        self.payload["excludedCases"] = [400000]
        with self.assertRaisesRegex(ValueError, "Clear excluded"):
            runner.build(dict(self.payload, mode="preview"))
        self.payload["excludedCases"] = []
        self.api.cases[300001].pop()
        with self.assertRaisesRegex(ValueError, "coverage"):
            runner.build(dict(self.payload, mode="preview"))
        self.payload["suiteId"] = 262925
        with self.assertRaisesRegex(ValueError, "dedicated"):
            runner.build(dict(self.payload, mode="preview"))
        self.assertFalse(any(endpoint.startswith("add_plan/") for _, endpoint, _ in self.api.calls))

    def test_tech_rejects_other_stadium_or_removed_stadium_instructions(self):
        self.tech()
        original = copy.deepcopy(self.api.cases[300001][0])
        self.api.cases[300001][0]["refs"] = original["refs"].replace(":CLE", ":NYY")
        with self.assertRaisesRegex(ValueError, "coverage"):
            runner.build(dict(self.payload, mode="preview"))
        self.api.cases[300001][0] = copy.deepcopy(original)
        self.api.cases[300001][0]["custom_steps"] = "Select any stadium"
        with self.assertRaisesRegex(ValueError, "requirement"):
            runner.build(dict(self.payload, mode="preview"))
        self.assertFalse(any(endpoint.startswith("add_plan/") for _, endpoint, _ in self.api.calls))

    def test_exclusions_apply_only_to_ps5_and_xbox_in_full_smoke(self):
        self.payload.update(consoles=["ps5", "xb2", "nsw", "pc"], excludedCases=[21168084])
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertNotIn(21168084, preview["groups"]["ps5"])
        self.assertNotIn(21168084, preview["groups"]["xb2"])
        self.assertIn(21168084, preview["groups"]["nsw"])
        self.assertIn(21168084, preview["groups"]["pc"])

    def test_stale_preview_invalidates_before_creation(self):
        preview = runner.build(dict(self.payload, mode="preview"))
        self.api.cases[262925][0]["custom_steps"] += "\nUpdated source step"
        with self.assertRaisesRegex(ValueError, "Preview"):
            runner.build(dict(self.payload, mode="create", previewHash=preview["previewHash"]))
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_empty_filtered_platform_does_not_create_plan(self):
        self.payload["excludedCases"] = [case["id"] for case in self.api.cases[262925]]
        with self.assertRaisesRegex(ValueError, "No plan"):
            runner.build(dict(self.payload, mode="preview"))
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))

    def test_partial_failure_reports_only_verified_run_assignments(self):
        self.api.fail_console = "PC "
        result = self.create()
        self.assertFalse(result["success"])
        self.assertTrue(result["partial"])
        self.assertEqual(len(result["createdRuns"]), 1)
        self.assertEqual(result["caseAssignments"], 10)

    def test_pagination_does_not_drop_source_or_viewer_cases(self):
        self.api.paginate = True
        preview = runner.build(dict(self.payload, mode="preview"))
        self.assertEqual((preview["caseCount"], preview["viewerExcluded"]), (10, 2))
        self.assertTrue(any("offset=2" in endpoint for _, endpoint, _ in self.api.calls))

    def test_required_cl_and_valid_platforms_are_checked_before_writes(self):
        self.payload["clNumber"] = ""
        with self.assertRaisesRegex(ValueError, "CL number"): self.create()
        self.payload.update(clNumber="1371706", consoles=["unknown"])
        with self.assertRaisesRegex(ValueError, "supported platform"):
            runner.build(dict(self.payload, mode="preview"))
        self.assertFalse(any(method == "POST" for method, _, _ in self.api.calls))


if __name__ == "__main__":
    unittest.main()
