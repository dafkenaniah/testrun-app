"""Build the MLB27 Tech Test suite from selected full-smoke checks."""
import json
from pathlib import Path
import re
import sys

from append_testrail_plan import Api, destination, positive_id

PROJECT_ID = 250
SOURCE_SUITE_ID = 262925
SUITE_NAME = "MLB 27 Tech Test Smoke Checks"
STADIUMS = ("CLE", "LAD", "MIL", "TB")
MARKER = "TestRun MLB27 Tech Test profile v1"
GENERAL_SECTION = "General Checks"
ARCHIVE_SECTION = "Archived Prior Stadium Copies"
REPEATED_SOURCE_IDS = frozenset((21168084, 21168127))
SOURCE_CHECKS = (
    (21168084, "DD Play vs CPU"),
    (21168127, "DD Play with Friends"),
    (21168096, "DD Manage Squad"),
    (21168097, "DD Customize Team"),
    (21168125, "Ranked Single Player"),
    (21168129, "Ranked Co-Op"),
    (21168089, "Community Market"),
    (21168106, "Pack Shop"),
    (21168104, "Inventory"),
)

SCOPE = (
    "Use the MLB 27 Tech Test build with legacy lighting only; unified lighting is not used. "
    "Only CLE, LAD, MIL, and TB stadiums are allowed. "
    "Available uniforms are the official Home and Away uniforms for all 30 MLB teams only."
)


def coverage_refs():
    return {f"MLB27TECH:{source_id}:{context}"
            for source_id, _ in SOURCE_CHECKS
            for context in (STADIUMS if source_id in REPEATED_SOURCE_IDS else ("ONCE",))}


def archived_refs():
    return {f"MLB27TECH:{source_id}:{stadium}"
            for source_id, _ in SOURCE_CHECKS if source_id not in REPEATED_SOURCE_IDS
            for stadium in STADIUMS[1:]}


def build_specs(cases):
    by_id = {int(case["id"]): case for case in cases}
    missing = [case_id for case_id, _ in SOURCE_CHECKS if case_id not in by_id]
    if missing:
        raise ValueError(f"The full smoke suite is missing source checks: {missing}.")
    specs = []
    contexts = [(stadium, source_id, area) for stadium in STADIUMS
                for source_id, area in SOURCE_CHECKS if source_id in REPEATED_SOURCE_IDS]
    contexts += [("ONCE", source_id, area) for source_id, area in SOURCE_CHECKS
                 if source_id not in REPEATED_SOURCE_IDS]
    for stadium, source_id, area in contexts:
        source = by_id[source_id]
        steps = str(source.get("custom_steps") or "").strip()
        if not steps:
            raise ValueError(f"Source case {source_id} has no steps to reuse.")
        if area == "DD Play vs CPU":
            steps = steps.replace("Enter Journeys", "Enter Play vs CPU")
        repeated = stadium != "ONCE"
        stadium_choice = f"{stadium} stadium only" if repeated else "one of CLE, LAD, MIL, or TB"
        steps = re.sub(r"any team or stadium", f"a team and {stadium_choice}", steps, flags=re.I)
        steps = re.sub(r"any stadium", stadium_choice, steps, flags=re.I)
        if area == "DD Customize Team":
            steps = steps.replace("Uniforms, Team Equipment",
                "official MLB Home/Away Uniforms only, Team Equipment")
        requirement = (
            f"Required stadium: {stadium}. Complete this check in the {stadium} test context. "
            f"If a game is entered, it must load {stadium}; coordinate the online lobby/host as needed. "
            "Do not substitute a different stadium. The matching CLE, LAD, MIL, and TB cases "
            "must all be completed before this area is considered covered."
        ) if repeated else (
            "Complete this check once per platform run. If a game is entered, use only "
            "CLE, LAD, MIL, or TB."
        )
        expected = str(source.get("custom_expected") or "").strip()
        expected = "\n\n".join(filter(None, [expected,
            f"The {area} check completes successfully" +
            (f" in the {stadium} context" if repeated else "") + ", without a crash, "
            "hang, or blocking functional failure. Menus, transitions, and audio behave correctly. "
            "Use only the supported Tech Test content. If required content cannot be accessed, "
            "record the block instead of substituting another mode or stadium."]))
        data = {
            "title": f"Tech Test - {area}" + (f" - {stadium}" if repeated else ""),
            "refs": f"MLB27TECH:{source_id}:{stadium}",
            "template_id": int(source.get("template_id") or 1),
            "type_id": int(source.get("type_id") or 7),
            "priority_id": int(source.get("priority_id") or 2),
            "custom_preconds": "\n\n".join(filter(None,
                [source.get("custom_preconds"), SCOPE, requirement])),
            "custom_steps": requirement + "\n\n" + steps,
            "custom_expected": expected,
            "custom_notes": "",
        }
        for field in ("custom_class", "custom_comptags"):
            if source.get(field) is not None:
                data[field] = source[field]
        specs.append({"stadium": stadium, "area": area, "sourceId": source_id,
                      "section": stadium + " Stadium Checks" if repeated else GENERAL_SECTION,
                      "data": data})
    return specs


def create_suite(payload):
    config = payload.get("testRailConfig") or {}
    base, _ = destination(config, "1")
    api = Api(config, base)
    source = api.request("GET", f"get_suite/{SOURCE_SUITE_ID}")
    if int(source.get("project_id") or 0) != PROJECT_ID:
        raise ValueError("The full smoke source suite belongs to a different project.")
    specs = build_specs(api.collection(f"get_cases/{PROJECT_ID}&suite_id={SOURCE_SUITE_ID}", "cases"))
    if payload.get("mode") == "preview":
        return {"success": True, "suiteName": SUITE_NAME, "caseCount": len(specs),
                "stadiums": list(STADIUMS), "checks": [spec["data"]["title"] for spec in specs]}
    if payload.get("mode") != "create":
        raise ValueError("Choose preview or create.")
    fields = {field.get("system_name") for field in api.request("GET", "get_case_fields")}
    required = {"custom_preconds", "custom_steps", "custom_expected", "custom_notes"}
    if not required.issubset(fields):
        raise ValueError("TestRail is missing required fields. No suite was created.")
    existing = [suite for suite in api.collection(f"get_suites/{PROJECT_ID}", "suites")
                if suite.get("name") == SUITE_NAME]
    if len(existing) > 1 or (existing and MARKER not in str(existing[0].get("description") or "")):
        raise ValueError("A conflicting Tech Test suite exists. Review it before creating another.")
    suite = existing[0] if existing else api.request("POST", f"add_suite/{PROJECT_ID}",
        {"name": SUITE_NAME, "description": MARKER + "\n\n" + SCOPE +
         "\n\nDD Play vs CPU and DD Play with Friends run in CLE, LAD, MIL, and TB. "
         "The other seven smoke checks run once per platform: 15 checks total. "
         "Automation Viewer checks are excluded."})
    suite_id = positive_id(suite.get("id"), "Tech Test suite ID")
    sections = api.collection(f"get_sections/{PROJECT_ID}&suite_id={suite_id}", "sections")
    section_ids = {section["name"]: section["id"] for section in sections if not section.get("parent_id")}
    cases = api.collection(f"get_cases/{PROJECT_ID}&suite_id={suite_id}", "cases")
    by_ref = {}
    desired = {spec["data"]["refs"] for spec in specs}
    for case in cases:
        ref = case.get("refs")
        if (ref in archived_refs() and
                int(case.get("section_id") or 0) == int(section_ids.get(ARCHIVE_SECTION) or 0)):
            continue
        if ref not in desired or ref in by_ref:
            raise ValueError("The Tech Test suite contains unexpected or duplicate cases. Review it before continuing.")
        by_ref[ref] = case
    created_ids = []
    for spec in specs:
        name = spec["section"]
        if name not in section_ids:
            section = api.request("POST", f"add_section/{PROJECT_ID}",
                {"suite_id": suite_id, "name": name})
            section_ids[name] = positive_id(section.get("id"), "Section ID")
        if spec["data"]["refs"] not in by_ref:
            case = api.request("POST", f"add_case/{section_ids[name]}", spec["data"])
            created_ids.append(positive_id(case.get("id"), "Created case ID"))
        else:
            actual = by_ref[spec["data"]["refs"]]
            if any(actual.get(field) != value for field, value in spec["data"].items()):
                api.request("POST", f"update_case/{actual['id']}", spec["data"])
    # Read back both coverage and full case content before publishing the profile.
    verified = api.collection(f"get_cases/{PROJECT_ID}&suite_id={suite_id}", "cases")
    active = [case for case in verified if case.get("refs") in desired]
    by_ref = {case.get("refs"): case for case in active}
    if len(active) != len(specs) or set(by_ref) != desired:
        raise ValueError("The Tech Test case matrix could not be verified.")
    for spec in specs:
        actual = by_ref[spec["data"]["refs"]]
        if int(actual.get("section_id") or 0) != int(section_ids[spec["section"]]):
            raise ValueError("A Tech Test case is in the wrong stadium section.")
        for field in ("title", "custom_preconds", "custom_steps", "custom_expected", "custom_notes"):
            if str(actual.get(field) or "").replace("\r\n", "\n") != spec["data"][field].replace("\r\n", "\n"):
                raise ValueError(f"Tech Test field read-back did not match: {field}.")
    profile = {"schemaVersion": 2, "projectId": PROJECT_ID, "suiteId": suite_id,
        "sourceSuiteId": SOURCE_SUITE_ID, "suiteName": SUITE_NAME,
        "stadiums": list(STADIUMS), "areaCount": len(SOURCE_CHECKS), "caseCount": len(specs),
        "repeatedAreaCount": 2, "onceAreaCount": 7,
        "caseIds": sorted(int(case["id"]) for case in active),
        "archivedCaseIds": sorted(int(case["id"]) for case in verified if case not in active)}
    return {"success": True, "profile": profile, "createdCaseIds": created_ids,
            "url": base + f"index.php?/suites/view/{suite_id}"}


def main():
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            result = create_suite(json.load(source))
    except (ValueError, KeyError, TypeError, OSError, IndexError) as error:
        result = {"success": False, "error": str(error)}
    print(json.dumps(result))
    return 0 if result["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
