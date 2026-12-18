"""Migrate the existing Tech Test suite without deleting cases or recorded results."""
import argparse
import json
from pathlib import Path
import re
import sys
import warnings

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "Base"))
from append_testrail_plan import Api, destination
from tech_test_suite import (
    ARCHIVE_SECTION, GENERAL_SECTION, MARKER, PROJECT_ID, SOURCE_SUITE_ID,
    SCOPE, STADIUMS, REPEATED_SOURCE_IDS, SOURCE_CHECKS, build_specs, coverage_refs,
)


def clean_notes(value):
    value = re.sub(r"(?m)^Adapted from full smoke suite 262925, case C\d+:[^\n]*(?:\n|$)", "", str(value or ""))
    value = value.replace("Separate results are required for CLE, LAD, MIL, and TB.", "")
    value = value.replace("King of the Hill is outside the Tech Test scope.", "")
    return value.strip()


def migrate(config, evidence, apply=False):
    warnings.filterwarnings("ignore")
    api = Api(config, destination(config, "1")[0])
    suite_id = 290299
    suite = api.request("GET", f"get_suite/{suite_id}")
    if suite["project_id"] != PROJECT_ID or MARKER not in suite.get("description", ""):
        raise ValueError("The target suite identity changed.")
    cases = api.collection(f"get_cases/{PROJECT_ID}&suite_id={suite_id}", "cases")
    sections = api.collection(f"get_sections/{PROJECT_ID}&suite_id={suite_id}", "sections")
    source = api.collection(f"get_cases/{PROJECT_ID}&suite_id={SOURCE_SUITE_ID}", "cases")
    specs = build_specs(source)
    by_ref = {c["refs"]: c for c in cases}
    if len(by_ref) != len(cases):
        raise ValueError("Duplicate case references need review.")
    expected_legacy = {f"MLB27TECH:{sid}:{stadium}"
                       for sid, _ in SOURCE_CHECKS for stadium in STADIUMS}
    expected_migrated = coverage_refs() | {
        f"MLB27TECH:{sid}:{stadium}" for sid, _ in SOURCE_CHECKS
        if sid not in REPEATED_SOURCE_IDS for stadium in STADIUMS[1:]}
    if set(by_ref) not in (expected_legacy, expected_migrated):
        raise ValueError("The suite has unexpected coverage. No changes were made.")
    selected = {}
    for spec in specs:
        ref = spec["data"]["refs"]
        case = by_ref.get(ref) or by_ref.get(ref.replace(":ONCE", ":CLE"))
        selected[case["id"]] = spec
    active_ids = sorted(selected)
    archived = sorted(c["id"] for c in cases if c["id"] not in selected)
    plans = []
    runs = []
    for overview in api.collection(f"get_plans/{PROJECT_ID}&is_completed=0", "plans"):
        plan = api.request("GET", f"get_plan/{overview['id']}")
        targets = [e for e in plan.get("entries", []) if int(e.get("suite_id") or 0) == suite_id]
        if not targets:
            continue
        plans.append(plan)
        for entry in targets:
            if len(entry.get("runs", [])) != 1 or entry.get("config_ids"):
                raise ValueError("A configured Tech Test run needs review before migration.")
            run = entry["runs"][0]
            if run.get("is_completed") or run.get("config_ids"):
                raise ValueError("A Tech Test run is completed or configured.")
            tests = api.collection(f"get_tests/{run['id']}", "tests")
            results = api.collection(f"get_results_for_run/{run['id']}", "results")
            removed_tests = {t["id"] for t in tests if t["case_id"] in archived}
            if any(r.get("test_id") in removed_tests for r in results) or any(
                    t["id"] in removed_tests and t.get("status_id") != 3 for t in tests):
                raise ValueError("A redundant case has recorded progress. Its results must be preserved.")
            if {t["case_id"] for t in tests} not in (set(active_ids), {c["id"] for c in cases}):
                raise ValueError("A Tech Test run has unexpected membership.")
            runs.append({"planId": plan["id"], "entryId": entry["id"], "runId": run["id"],
                         "tests": tests, "results": results})
    evidence.mkdir(parents=True, exist_ok=True)
    snapshot = {"suite": suite, "sections": sections, "cases": cases, "plans": plans, "runs": runs}
    snapshot_file = evidence / "migration-before.json"
    if snapshot_file.exists():
        raise ValueError("Use a fresh evidence directory; preserve the prior migration snapshot.")
    snapshot_file.write_text(json.dumps(snapshot, indent=2))
    summary = {"activeCaseCount": len(active_ids), "archivedCaseCount": len(archived),
               "runIds": [r["runId"] for r in runs], "deletedCases": 0}
    if not apply:
        return dict(summary, applied=False)
    section_ids = {s["name"]: s["id"] for s in sections}
    for name in (GENERAL_SECTION, ARCHIVE_SECTION):
        if name not in section_ids:
            section_ids[name] = api.request("POST", f"add_section/{PROJECT_ID}",
                {"suite_id": suite_id, "name": name})["id"]
    general_ids = [cid for cid, spec in selected.items() if spec["stadium"] == "ONCE"]
    for name, ids in ((GENERAL_SECTION, general_ids), (ARCHIVE_SECTION, archived)):
        moved = [c["id"] for c in cases if c["id"] in ids and c["section_id"] != section_ids[name]]
        if moved:
            try:
                api.request("POST", f"move_cases_to_section/{section_ids[name]}", {"case_ids": moved})
            except ValueError as error:
                if "unreadable response" not in str(error):
                    raise
                # Some TestRail versions return HTTP 200 with an empty move response.
                # Accept it only after verifying every requested case's section.
                current = api.collection(f"get_cases/{PROJECT_ID}&suite_id={suite_id}", "cases")
                moved_sections = {c["id"]: c["section_id"] for c in current if c["id"] in moved}
                if moved_sections != {cid: section_ids[name] for cid in moved}:
                    raise ValueError("The case move returned no JSON and section read-back failed.") from None
    for case in cases:
        cid = case["id"]
        if cid in selected:
            data = dict(selected[cid]["data"])
            # Preserve any user notes beyond the generated text being removed.
            data["custom_notes"] = clean_notes(case.get("custom_notes"))
        else:
            data = {field: clean_notes(case.get(field)) for field in
                    ("custom_notes", "custom_preconds", "custom_steps", "custom_expected")}
        api.request("POST", f"update_case/{cid}", data)
    description = (MARKER + "\n\n" + SCOPE +
        "\n\nDD Play vs CPU and DD Play with Friends run in CLE, LAD, MIL, and TB. "
        "The other seven checks run once per platform: 15 active checks. "
        "Prior duplicate cases are archived and excluded from smoke runs.")
    api.request("POST", f"update_suite/{suite_id}", {"description": description})
    for run in runs:
        api.request("POST", f"update_plan_entry/{run['planId']}/{run['entryId']}",
                    {"include_all": False, "case_ids": active_ids})
    for plan in plans:
        api.request("POST", f"update_plan/{plan['id']}", {"description":
            "Tech Test Smoke Checks from suite 290299. DD Play vs CPU and DD Play with Friends "
            "require CLE, LAD, MIL, and TB. The other seven checks run once per platform. "
            "Only these four stadiums are allowed. Automation Viewer checks are excluded."})
    after_cases = api.collection(f"get_cases/{PROJECT_ID}&suite_id={suite_id}", "cases")
    after_by_id = {c["id"]: c for c in after_cases}
    if set(after_by_id) != {c["id"] for c in cases}:
        raise ValueError("Case identities changed during migration.")
    for cid, spec in selected.items():
        actual = after_by_id[cid]
        if actual["section_id"] != section_ids[spec["section"]]:
            raise ValueError("Case section read-back failed.")
        for field, value in spec["data"].items():
            expected = clean_notes(next(c for c in cases if c["id"] == cid).get(field)) \
                if field == "custom_notes" else value
            if str(actual.get(field) or "").replace("\r\n", "\n") != str(expected).replace("\r\n", "\n"):
                raise ValueError(f"Case field read-back failed: {field}.")
    for cid in archived:
        if after_by_id[cid]["section_id"] != section_ids[ARCHIVE_SECTION]:
            raise ValueError("Archive section read-back failed.")
    forbidden = ("Adapted from full smoke suite 262925", "Separate results are required for CLE",
                 "King of the Hill is outside the Tech Test scope.")
    if any(text in str(c.get(field) or "") for c in after_cases for field in
           ("custom_notes", "custom_preconds", "custom_steps", "custom_expected") for text in forbidden):
        raise ValueError("Removed notes are still present.")
    verified_runs = []
    for run in runs:
        tests = api.collection(f"get_tests/{run['runId']}", "tests")
        results = api.collection(f"get_results_for_run/{run['runId']}", "results")
        if {t["case_id"] for t in tests} != set(active_ids):
            raise ValueError("Run coverage read-back failed.")
        before_test_ids = {t["case_id"]: t["id"] for t in run["tests"] if t["case_id"] in selected}
        if {t["case_id"]: t["id"] for t in tests} != before_test_ids or results != run["results"]:
            raise ValueError("Existing test identities or results changed.")
        verified_runs.append({"runId": run["runId"], "caseCount": len(tests),
                              "testIdsPreserved": True, "resultsPreserved": True})
    profile = {"schemaVersion": 2, "projectId": PROJECT_ID, "suiteId": suite_id,
        "sourceSuiteId": SOURCE_SUITE_ID, "suiteName": suite["name"], "stadiums": list(STADIUMS),
        "areaCount": 9, "repeatedAreaCount": 2, "onceAreaCount": 7, "caseCount": len(active_ids),
        "caseIds": active_ids, "archivedCaseIds": archived}
    (evidence / "migration-after.json").write_text(json.dumps(
        {"cases": after_cases, "profile": profile, "runs": verified_runs}, indent=2))
    return dict(summary, applied=True, profile=profile, verifiedRuns=verified_runs, notesRemoved=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=Path.home() /
        "Library/Application Support/playstation-qa-automation-suite/config/userConfig.json")
    args = parser.parse_args()
    try:
        config = json.loads(args.config.read_text())["testrail"]
        print(json.dumps(migrate(config, args.evidence, args.apply), indent=2))
    except (ValueError, KeyError, OSError) as error:
        print(json.dumps({"success": False, "error": str(error)}))
        sys.exit(1)
