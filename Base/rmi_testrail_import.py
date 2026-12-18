"""Create one RMI case and one run membership per eligible Jira bug."""
import json
import sys
from datetime import datetime
from collections import defaultdict
import testrail_import as rail
from rmi_export import parse_csv, primary_run, combine_notes, preview


def import_rmi(payload):
    rows = parse_csv(payload.get("csvContent"), require_verified=True)
    if payload.get("mode") == "preview":
        return {"success": True, "rows": preview(rows)}
    selected = [(row, primary_run(row)) for row in rows if primary_run(row)]
    if not selected:
        raise ValueError("No eligible RMI bugs. Check affected platforms and Builds Verified; no TestRail content was created.")
    config = payload["testrailConfig"]
    if not all(config.get(field) for field in ["url", "username", "password", "projectId"]):
        raise ValueError("Save TestRail connection settings before importing.")
    if not str(config["projectId"]).isdigit() or int(config["projectId"]) <= 0:
        raise ValueError("Project ID must be a positive whole number.")
    suite_id = rail.parse_optional_suite_id(config.get("suiteId"))
    if not rail.api_request(config["url"], config["username"], config["password"], "GET",
                            "get_project/" + str(config["projectId"])):
        raise ValueError("TestRail connection failed; no content was created.")
    if suite_id is not None:
        rail.validate_existing_suite(config, suite_id)
    field_map = rail.get_case_field_map(config)
    if not field_map.get("notes"):
        raise ValueError("TestRail Notes field is unavailable. No content was created; bug comments must be retained.")
    name = str(payload.get("runName") or f"RMI Follow-up ({datetime.now():%Y-%m-%d})").strip()
    result = {"plan_id": None, "suite_id": suite_id, "total_cases": 0,
              "created_runs": [], "run_count": 0, "skipped_bugs": len(rows) - len(selected)}
    try:
        if suite_id is None:
            suite = rail.create_suite(config, name)
            if not suite:
                raise ValueError("Could not create the RMI suite.")
            suite_id = result["suite_id"] = suite["id"]
        plan = rail.create_test_plan(config, name)
        if not plan:
            raise ValueError("Could not create the RMI plan.")
        result["plan_id"] = plan["id"]
        grouped = defaultdict(list)
        for row, platform in selected:
            grouped[platform].append(row)
        for platform, bugs in grouped.items():
            section = rail.get_or_create_section(config, suite_id, "RMI - " + platform)
            if section is None:
                raise ValueError("Could not create the RMI section.")
            case_ids = []
            for row in bugs:
                normalized = rail.normalize_steps_for_testrail(row["Steps to Reproduce"])
                bug_class = row["Class"][:1].upper()
                case = rail.create_test_case(config, section, {
                    "refs": row["Key"], "title": f"{row['Key']}: {row['Summary']}",
                    "class": bug_class if bug_class in {"A", "B", "C"} else "C",
                    "platforms": row["Platform"], "steps": normalized["steps"],
                    "notes": combine_notes(normalized["notes"], row["Notes"])
                }, payload.get("platformMappings", {}), field_map)
                if not case:
                    raise ValueError(f"Could not create the RMI case for {row['Key']}.")
                result["total_cases"] += 1
                case_ids.append(case["id"])
            run_name = f"{platform} {name}"
            run = rail.add_run_to_plan(config, plan["id"], suite_id, run_name, case_ids)
            if not run:
                raise ValueError(f"Could not create the {platform} RMI run.")
            result["created_runs"].append(rail.build_created_run_record(run, run_name, "RMI", platform, case_ids))
            result["run_count"] += 1
        result["url"] = config["url"].rstrip("/") + f"/index.php?/plans/view/{plan['id']}"
        return {"success": True, "data": result}
    except ValueError as error:
        return {"success": False, "error": str(error) + " Review the partially created TestRail content before retrying.",
                "partial": True, "data": result}


def main():
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            result = import_rmi(json.load(source))
    except (ValueError, KeyError, OSError, IndexError) as error:
        result = {"success": False, "error": str(error)}
    print(json.dumps(result))
    return 0 if result["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
