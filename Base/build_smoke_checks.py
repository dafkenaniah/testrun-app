"""Preview and build smoke runs without Automation Viewer or retired PlayGo checks."""
import hashlib
import json
import re
import sys
from datetime import datetime

from append_testrail_plan import Api, destination, positive_id
from tech_test_suite import (STADIUMS, GENERAL_SECTION, ARCHIVE_SECTION,
                             coverage_refs, archived_refs)
from tech_test_smoke_profile import PROFILE

CONSOLES = {"ps5": "PS5", "xb2": "XB2", "nsw": "NSW", "pc": "PC"}
MODE_TO_MODE_GROUP = "mode_to_mode"
MODE_TO_MODE_SECTION = r"^\s*mode[\s_-]+to[\s_-]+mode\s*$"
MODE_TO_MODE_DESCRIPTION = (
    "Run each check once on any supported console. If a check fails, repeat the same transition "
    "on another supported console using the same CL and record both results."
)
PLAYGO_CASE_IDS = frozenset((21168135,))
SMOKE_PROFILE_LABELS = {
    "full": "Full Smoke Checks",
    "high_priority": "High Priority Smokes",
    "tech": "Tech Test Smoke Checks",
}
HIGH_PRIORITY_SECTION = (
    r"^\s*high[\s_-]+priority[\s_-]+"
    r"(?:(?:(?:online[\s_-]+)?single[\s_-]+player|multi[\s_-]*player)[\s_-]+)?"
    r"smokes?(?:[\s_-]+checks?)?\s*$"
)

def load_tech_profile():
    return dict(PROFILE)


def matches_smoke_section(current, sections, pattern):
    seen = set()
    while current and current not in seen:
        seen.add(current)
        section = sections.get(int(current), {})
        if re.search(pattern, str(section.get("name") or ""), re.I):
            return True
        current = section.get("parent_id")
    return False


def matches_smoke_area(case, sections, pattern):
    return bool(re.search(pattern, str(case.get("title") or ""), re.I)) or \
        matches_smoke_section(case.get("section_id"), sections, pattern)


def is_viewer_case(case, sections):
    return matches_smoke_area(case, sections, r"automation\s*viewer")


def is_playgo_case(case, sections):
    return str(case.get("id")) in {str(value) for value in PLAYGO_CASE_IDS} or \
        matches_smoke_area(case, sections, r"\bplay[\s_-]*go\b")


def prepare(payload):
    config = payload.get("testRailConfig") or {}
    base, _ = destination(config, "1")
    api = Api(config, base)
    project_id = positive_id(payload.get("projectId"), "Project ID")
    suite_id = positive_id(payload.get("suiteId"), "Suite ID")
    profile = str(payload.get("profile") or "full")
    if profile not in SMOKE_PROFILE_LABELS:
        raise ValueError("Choose Full Smoke Checks, High Priority Smokes, or Tech Test Smoke Checks.")
    consoles = list(dict.fromkeys(payload.get("consoles") or []))
    if not consoles or any(console not in CONSOLES for console in consoles):
        raise ValueError("Select at least one supported platform.")
    excluded = {positive_id(value, "Excluded case ID") for value in payload.get("excludedCases") or []}
    cl = str(payload.get("clNumber") or "").strip()
    if cl and not re.fullmatch(r"[0-9]+", cl):
        raise ValueError("CL number must contain only digits.")
    run_date = str(payload.get("runDate") or datetime.now().strftime("%Y-%m-%d"))
    try:
        datetime.strptime(run_date, "%Y-%m-%d")
    except ValueError:
        raise ValueError("Run date must use YYYY-MM-DD.") from None
    suite = api.request("GET", f"get_suite/{suite_id}")
    if int(suite.get("project_id") or 0) != project_id:
        raise ValueError("This suite belongs to a different TestRail project.")
    sections = api.collection(f"get_sections/{project_id}&suite_id={suite_id}", "sections")
    section_map = {int(section["id"]): section for section in sections}
    all_cases = api.collection(f"get_cases/{project_id}&suite_id={suite_id}", "cases")
    if profile == "high_priority":
        all_cases = [
            case for case in all_cases
            if matches_smoke_section(case.get("section_id"), section_map, HIGH_PRIORITY_SECTION)
        ]
        if not all_cases:
            raise ValueError("No High Priority Smokes were found in this TestRail suite. Check the selected suite.")
    viewer = {int(case["id"]) for case in all_cases if is_viewer_case(case, section_map)}
    playgo = {int(case["id"]) for case in all_cases if is_playgo_case(case, section_map)} - viewer
    retired = viewer | playgo
    cases = [case for case in all_cases if int(case["id"]) not in retired]
    tech = None
    if profile == "tech":
        tech = load_tech_profile()
        if (project_id, suite_id) != (tech["projectId"], tech["suiteId"]):
            raise ValueError("Tech Test requires the dedicated MLB27 Tech Test suite.")
        if excluded:
            raise ValueError("Tech Test requires all 15 checks. Clear excluded cases.")
        archived = set(tech.get("archivedCaseIds") or [])
        for case in cases:
            if int(case["id"]) in archived and (
                    case.get("refs") not in archived_refs() or
                    section_map.get(int(case.get("section_id") or 0), {}).get("name") != ARCHIVE_SECTION):
                raise ValueError("The archived Tech Test coverage changed. Review the suite.")
        if retired or {int(case["id"]) for case in cases} != set(tech["caseIds"]) | archived:
            raise ValueError("The dedicated Tech Test suite changed. Its complete four-stadium coverage must be restored.")
        cases = [case for case in cases if int(case["id"]) not in archived]
        expected_refs = coverage_refs()
        if len(cases) != len(expected_refs) or {case.get("refs") for case in cases} != expected_refs:
            raise ValueError("The Tech Test stadium coverage changed. Restore CLE, LAD, MIL, and TB only.")
        for case in cases:
            stadium = case["refs"].rsplit(":", 1)[1]
            repeated = stadium in STADIUMS
            section = stadium + " Stadium Checks" if repeated else GENERAL_SECTION
            requirement = f"Required stadium: {stadium}" if repeated else "Complete this check once per platform run."
            if section_map.get(int(case.get("section_id") or 0), {}).get("name") != section or \
                    requirement not in str(case.get("custom_steps") or "") or \
                    "Only CLE, LAD, MIL, and TB stadiums" not in str(case.get("custom_preconds") or ""):
                raise ValueError("A Tech Test stadium requirement changed. Restore its required stadium instructions.")
    mode_to_mode_ids = set()
    if profile == "full":
        mode_to_mode_ids = {
            int(case["id"]) for case in cases
            if matches_smoke_section(case.get("section_id"), section_map, MODE_TO_MODE_SECTION)
        }
    groups = {}
    for console in consoles:
        ids = sorted({int(case["id"]) for case in cases if int(case["id"]) not in mode_to_mode_ids
                      and (console not in {"ps5", "xb2"} or int(case["id"]) not in excluded)})
        if not ids:
            raise ValueError(f"No smoke checks remain for {CONSOLES[console]}. No plan was created.")
        groups[console] = ids
    if mode_to_mode_ids:
        groups[MODE_TO_MODE_GROUP] = sorted(mode_to_mode_ids)
    snapshot = {"projectId": project_id, "suiteId": suite_id, "profile": profile, "groups": groups,
        "clNumber": cl, "runDate": run_date, "cases": [
            {key: case.get(key) for key in ("id", "title", "section_id", "refs",
                "custom_steps", "custom_preconds", "custom_expected", "custom_notes")} for case in cases]}
    digest = hashlib.sha256(json.dumps(snapshot, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    review = {"success": True, "profile": profile, "profileLabel": SMOKE_PROFILE_LABELS[profile], "projectId": project_id,
        "suiteId": suite_id, "suiteName": suite.get("name") or "", "caseCount": len(cases),
        "viewerExcluded": len(viewer), "playgoExcluded": len(playgo),
        "runCount": len(groups), "caseAssignments": sum(map(len, groups.values())),
        "stadiums": tech["stadiums"] if tech else [], "previewHash": digest,
        "rows": [{"id": case["id"], "title": case.get("title") or "",
                  "section": section_map.get(int(case.get("section_id") or 0), {}).get("name", ""),
                  "platforms": (["Any supported console"] if int(case["id"]) in mode_to_mode_ids else
                                [CONSOLES[c] for c in consoles if int(case["id"]) in groups[c]])}
                 for case in cases],
        "groups": groups, "clNumber": cl, "runDate": run_date}
    return review, api, base


def build(payload):
    review, api, base = prepare(payload)
    if payload.get("mode") == "preview":
        return review
    if payload.get("mode") != "create" or payload.get("previewHash") != review["previewHash"]:
        raise ValueError("The configuration or suite changed. Preview the smoke checks again.")
    if not review["clNumber"]:
        raise ValueError("Enter a CL number before creating a smoke plan.")
    title = {228: "MLB 26", 250: "MLB 27"}.get(review["projectId"], f"Project {review['projectId']}")
    name = f"{title} {review['profileLabel']} {review['runDate']} CL:{review['clNumber']}"
    result = {"success": False, "createdPlans": [], "createdRuns": [], "totalCases": review["caseCount"],
        "viewerExcluded": review["viewerExcluded"], "playgoExcluded": review["playgoExcluded"], "caseAssignments": 0,
        "excludedCount": len(payload.get("excludedCases") or []), "profile": review["profile"],
        "stadiums": review["stadiums"]}
    try:
        plan = api.request("POST", f"add_plan/{review['projectId']}",
            {"name": name, "description": f"{review['profileLabel']} from suite {review['suiteId']}. "
             "Automation Viewer and PlayGo checks are excluded." +
             (" DD Play vs CPU and DD Play with Friends require CLE, LAD, MIL, and TB. "
              "The other seven checks run once per platform. Only these four stadiums are allowed."
              if review["stadiums"] else "")})
        plan_id = positive_id(plan.get("id"), "Created plan ID")
        result.update(planId=plan_id, url=base + f"index.php?/plans/view/{plan_id}")
        for group, case_ids in review["groups"].items():
            shared = group == MODE_TO_MODE_GROUP
            label = "Mode to Mode" if shared else f"{CONSOLES[group]} {review['profileLabel']}"
            run_name = f"{label} {review['runDate']} CL:{review['clNumber']}"
            entry_data = {"suite_id": review["suiteId"], "name": run_name, "include_all": False, "case_ids": case_ids}
            if shared:
                entry_data["description"] = MODE_TO_MODE_DESCRIPTION
            entry = api.request("POST", f"add_plan_entry/{plan_id}", entry_data)
            runs = entry.get("runs") or []
            if len(runs) != 1:
                raise ValueError(f"TestRail did not return exactly one run for {label}.")
            run_id = positive_id(runs[0].get("id"), "Created run ID")
            tests = api.collection(f"get_tests/{run_id}", "tests")
            if {int(test.get("case_id") or 0) for test in tests} != set(case_ids):
                raise ValueError("Created smoke run membership did not match the preview.")
            result["createdRuns"].append({"id": run_id, "name": run_name, "console": group,
                                         "caseCount": len(case_ids)})
            result["caseAssignments"] += len(case_ids)
        verified_plan = api.request("GET", f"get_plan/{plan_id}")
        run_ids = {int(run["id"]) for entry in verified_plan.get("entries", [])
                   for run in entry.get("runs", [])}
        if verified_plan.get("is_completed") or not {run["id"] for run in result["createdRuns"]}.issubset(run_ids):
            raise ValueError("The smoke runs could not be verified in the requested active plan.")
        result.update(success=True, createdPlans=[{"id": plan_id, "name": name,
            "console": ", ".join(group for group in review["groups"] if group in CONSOLES),
            "caseCount": review["caseCount"]}])
    except (ValueError, KeyError, TypeError) as error:
        result.update(error=str(error) + " Review the partial plan before retrying.",
                      partial=bool(result.get("planId")))
    return result


def main():
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            result = build(json.load(source))
    except (ValueError, KeyError, TypeError, OSError, IndexError) as error:
        result = {"success": False, "error": str(error)}
    print(json.dumps(result))
    return 0 if result["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
