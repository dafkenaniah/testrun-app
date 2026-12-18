"""Preview and append CSV bugs to an existing TestRail suite and open plan."""
import hashlib
import json
import re
import sys
from collections import defaultdict
from datetime import datetime
from urllib.parse import urlsplit

import requests
import testrail_import as rail
from rmi_export import combine_notes, parse_csv, platform_codes


RUN_OPTIONS = ("groupByPlatform", "ps5RunsOnly", "nswRunsOnly", "xboxNswFallbackRuns",
               "excludePs5Runs", "excludeXboxRuns", "excludeNswRuns")


def run_options(payload):
    options = payload.get("options") or {}
    return {name: bool(options.get(name, name == "groupByPlatform")) for name in RUN_OPTIONS}


def bug_class(row):
    value = str(row.get("Class") or "")[:1].upper()
    return value if value in {"A", "B", "C"} else "C"


def run_platforms(row, options):
    """Use the regular import's class, verification and platform filter rules."""
    affected = rail.platform_codes_from_text(row["Platform"])
    verified = set() if rail.has_confirmation_count(row["Times in Confirmation"]) else \
        rail.platform_codes_from_text(row["Builds Verified"])
    platforms = [code for code in rail.PLATFORM_CODE_ORDER if code in affected - verified]
    excluded = set()
    if options["excludePs5Runs"]:
        excluded.add("PS5")
    if options["excludeXboxRuns"]:
        excluded.update(("XBS", "XBX"))
    if options["excludeNswRuns"]:
        excluded.add("NSW")
    platforms = [code for code in platforms if code not in excluded]
    mode = rail.resolve_run_platform_filter(options)
    if mode in {"PS5", "NSW"}:
        platforms = [code for code in platforms if code == mode]
    elif mode == "PS5_XBOX_NSW":
        platforms, _ = rail.select_priority_run_platforms(row["Platform"], platforms, verified)
    if not platforms:
        return []
    filtered = bool(mode or excluded)
    if not filtered and (bug_class(row) == "C" or not options["groupByPlatform"]):
        return ["All Platforms"]
    if bug_class(row) == "B" and not ({"XBS", "XBX"} & verified) and \
            ({"XBS", "XBX"} & set(platforms)):
        platforms = [code for code in platforms if code not in {"XBS", "XBX"}] + ["XBS/XBX"]
    return list(dict.fromkeys(platforms))


def section_name(row):
    return "Class C Bugs (All Platforms)" if bug_class(row) == "C" else row["Platform"].strip()


def membership_platform(run, entry):
    """Recognize regular runs and the 1.0.44 additions for safe retry grouping."""
    name = str(run.get("name") or entry.get("name") or "")
    match = re.match(r"^(PS5|XBS/XBX|XBS|XBX|NSW|NS2|PC)\b", name, re.I)
    if match:
        platform = match.group(1).upper()
        return "NSW" if platform == "NS2" else platform
    if re.match(r"^Class [ABC]\b", name, re.I):
        return "All Platforms"
    return None


def compatible_destinations(entries, suite_id):
    """Append to simple existing class/platform runs; keep configured runs intact."""
    targets = {}
    for entry in entries:
        runs = entry.get("runs") or []
        if int(entry.get("suite_id") or 0) != suite_id or len(runs) != 1:
            continue
        run = runs[0]
        if run.get("is_completed") or run.get("config_ids") or entry.get("config_ids"):
            continue
        name = str(run.get("name") or entry.get("name") or "")
        match = re.match(r"^(?:(PS5|XBS/XBX|XBS|XBX|NSW|NS2|PC) )?Class ([ABC])\b", name, re.I)
        if not match:
            continue
        platform = (match.group(1) or "All Platforms").upper()
        platform = "NSW" if platform == "NS2" else platform
        if platform == "ALL PLATFORMS":
            platform = "All Platforms"
        targets.setdefault((match.group(2).upper(), platform),
            {"entryId": entry["id"], "runId": positive_id(run.get("id"), "Run ID"), "name": name})
    return targets


def positive_id(value, label):
    if not re.fullmatch(r"[1-9][0-9]*", str(value or "")):
        raise ValueError(f"{label} must be a positive whole number.")
    return int(value)


def destination(config, link):
    base = str(config.get("url") or "").strip().rstrip("/") + "/"
    server = urlsplit(base)
    if server.scheme != "https" or not server.hostname or server.username or server.password or server.query or server.fragment:
        raise ValueError("Save a valid HTTPS TestRail URL in TestRail settings.")
    link = str(link or "").strip()
    if re.fullmatch(r"[1-9][0-9]*", link):
        return base, int(link)
    target = urlsplit(link)
    if target.username or target.password or target.scheme != "https" or target.netloc.lower() != server.netloc.lower():
        raise ValueError("The plan link must use the same TestRail server as your saved settings.")
    prefix = server.path.rstrip("/")
    match = None
    if target.path == prefix + "/index.php":
        match = re.fullmatch(r"/plans/view/([1-9][0-9]*)/?", target.query.split("&", 1)[0])
    else:
        match = re.fullmatch(re.escape(prefix) + r"/plans/view/([1-9][0-9]*)/?", target.path)
    if not match:
        raise ValueError("Paste a TestRail plan link ending in plans/view/ followed by its plan ID.")
    return base, int(match.group(1))


class Api:
    def __init__(self, config, base):
        if not config.get("username") or not config.get("password"):
            raise ValueError("Save your TestRail username and password before reviewing the plan.")
        self.config, self.base = config, base

    def request(self, method, endpoint, data=None):
        try:
            # Match the existing internal TestRail client's TLS behavior.
            response = requests.request(method, self.base + "index.php?/api/v2/" + endpoint,
                auth=(self.config["username"], self.config["password"]), json=data,
                verify=False, timeout=45, allow_redirects=False)
        except requests.RequestException:
            raise ValueError("TestRail request failed. Check your network and saved connection settings.") from None
        if response.status_code != 200:
            raise ValueError(f"TestRail returned HTTP {response.status_code}. Check access and saved connection settings.")
        try:
            return response.json()
        except ValueError:
            raise ValueError("TestRail returned an unreadable response. Check the server URL and sign-in.") from None

    def collection(self, endpoint, name):
        items, offset = [], 0
        for _ in range(10000):
            page = self.request("GET", endpoint + f"&limit=250&offset={offset}")
            if isinstance(page, list):
                return items + page  # Older TestRail versions return the full list.
            if not isinstance(page, dict) or not isinstance(page.get(name), list):
                raise ValueError(f"TestRail did not return a complete {name} list. No import was started.")
            batch = page[name]
            items.extend(batch)
            links = page.get("_links", {})
            if "next" in links:
                more = bool(links["next"])
            elif "total" in page:
                more = len(items) < int(page["total"])
            else:
                more = len(batch) >= int(page.get("limit") or 250)
            if not more:
                return items
            if not batch:
                raise ValueError(f"TestRail pagination stopped before all {name} were read.")
            offset += len(batch)
        raise ValueError("TestRail returned too many pages. No import was started.")


def case_keys(case):
    value = case.get("refs") or case.get("title") or ""
    return set(re.findall(r"\b[A-Z][A-Z0-9]+-[0-9]+\b", str(value).upper()))


def prepare(payload):
    config = dict(payload.get("testrailConfig") or {})
    base, plan_id = destination(config, payload.get("planUrl"))
    rows = parse_csv(payload.get("csvContent"), require_verified=True)
    api = Api(config, base)
    plan = api.request("GET", f"get_plan/{plan_id}")
    if not isinstance(plan, dict) or positive_id(plan.get("id"), "Returned plan ID") != plan_id:
        raise ValueError("TestRail returned a different plan. Check the plan link.")
    if plan.get("is_completed"):
        raise ValueError("This TestRail plan is closed. Choose an active plan.")
    project_id = positive_id(plan.get("project_id"), "Plan project ID")
    if config.get("projectId") and positive_id(config["projectId"], "Project ID") != project_id:
        raise ValueError("This plan belongs to a different project than your TestRail settings.")
    config["projectId"] = project_id
    options = run_options(payload)
    entries = plan.get("entries") or []
    suite_ids = {int(item["suite_id"]) for item in entries if item.get("suite_id")}
    suite_ids.update(int(run["suite_id"]) for item in entries for run in item.get("runs", []) if run.get("suite_id"))
    selected = rail.parse_optional_suite_id(config.get("suiteId"))
    if selected is None:
        if len(suite_ids) != 1:
            raise ValueError("This plan has multiple suites or no suite yet. Enter the existing Suite ID in TestRail settings, then preview again.")
        selected = next(iter(suite_ids))
    if suite_ids and selected not in suite_ids:
        raise ValueError("The selected Suite ID is not in this plan. Choose one of the plan's existing suites.")
    suite = api.request("GET", f"get_suite/{selected}")
    if not isinstance(suite, dict) or int(suite.get("id") or 0) != selected or int(suite.get("project_id") or 0) != project_id:
        raise ValueError("The selected suite does not belong to this plan's project.")
    cases = api.collection(f"get_cases/{project_id}&suite_id={selected}", "cases")
    sections = api.collection(f"get_sections/{project_id}&suite_id={selected}", "sections")
    section_names = {int(item["id"]): item.get("name", "") for item in sections}
    by_key, by_id = defaultdict(list), {}
    for case in cases:
        case_id = positive_id(case.get("id"), "Case ID")
        by_id[case_id] = case
        for key in case_keys(case):
            by_key[key].append(case_id)
    active_keys, membership = set(), []
    active_platforms, unknown_memberships = defaultdict(set), set()
    for entry in entries:
        entry_suite = int(entry.get("suite_id") or 0)
        for run in entry.get("runs", []):
            if run.get("is_completed") or int(run.get("suite_id") or entry_suite) != selected:
                continue
            run_id = positive_id(run.get("id"), "Run ID")
            tests = api.collection(f"get_tests/{run_id}", "tests")
            platform = membership_platform(run, entry)
            case_ids = []
            for test in tests:
                case_id = positive_id(test.get("case_id"), "Run case ID")
                case_ids.append(case_id)
                keys = case_keys(test) | case_keys(by_id.get(case_id, {}))
                active_keys.update(keys)
                for key in keys:
                    if platform is None:
                        unknown_memberships.add(key)
                    else:
                        active_platforms[key].add(platform)
            membership.append({"runId": run_id, "platform": platform,
                               "caseIds": sorted(set(case_ids))})
    preview = []
    targets = compatible_destinations(entries, selected)
    for row in rows:
        key, platforms = row["Key"], run_platforms(row, options)
        case_id = min(by_key[key]) if by_key[key] else None
        existing = active_platforms[key]
        # A legacy unclassified run cannot safely be redistributed automatically.
        missing = [platform for platform in platforms if platform not in existing and
                   "All Platforms" not in existing and
                   not (platform in {"XBS", "XBX"} and "XBS/XBX" in existing)]
        if key in active_keys and (key in unknown_memberships or not missing):
            action, reason = "already-in-plan", "Already in the applicable active runs in this plan."
            missing = []
        elif not platforms:
            action, reason = "skipped", "No eligible affected platform. Check Builds Verified and Platform."
            missing = []
        else:
            action, reason = ("reuse-case" if case_id else "create-case"), ""
            if existing:
                reason = "Add missing platform memberships; existing tests and results are preserved."
        actual_section = section_names.get(int(by_id[case_id].get("section_id") or 0), "Existing suite section") \
            if case_id is not None else section_name(row)
        preview.append({"key": key, "summary": row["Summary"], "class": bug_class(row),
            "platform": ", ".join(missing), "platforms": missing, "existingPlatforms": sorted(existing),
            "section": actual_section, "action": action, "reason": reason, "caseId": case_id,
            "runs": [{"platform": platform, "action": "update" if (bug_class(row), platform) in targets else "create",
                      "name": targets.get((bug_class(row), platform), {}).get("name", "")}
                     for platform in missing]})
    run_name = str(payload.get("runName") or f"CSV additions ({datetime.now():%Y-%m-%d})").strip()
    selected_groups = {(row["class"], platform) for row in preview
                       if row["action"] in {"create-case", "reuse-case"} for platform in row["platforms"]}
    counts = {
        "newCases": sum(row["action"] == "create-case" for row in preview),
        "reusedCases": sum(row["action"] == "reuse-case" for row in preview),
        "alreadyInPlan": sum(row["action"] == "already-in-plan" for row in preview),
        "skipped": sum(row["action"] == "skipped" for row in preview),
        "bugsToAdd": sum(row["action"] in {"create-case", "reuse-case"} for row in preview),
        "newRuns": len(selected_groups - targets.keys()),
        "updatedRuns": len(selected_groups & targets.keys()),
        "caseAssignments": sum(len(row["platforms"]) for row in preview
                               if row["action"] in {"create-case", "reuse-case"}),
    }
    destinations = [{"class": classification, "platform": platform, **target}
                    for (classification, platform), target in sorted(targets.items())]
    snapshot = {"planId": plan_id, "projectId": project_id, "suiteId": selected,
        "planName": plan.get("name", ""), "rows": rows, "preview": preview,
        "membership": sorted(membership, key=lambda item: item["runId"]),
        "runName": run_name, "options": options, "sections": sections, "destinations": destinations,
        "platformMappings": payload.get("platformMappings") or {}}
    digest = hashlib.sha256(json.dumps(snapshot, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    review = {"success": True, "planId": plan_id, "projectId": project_id, "suiteId": selected,
        "planName": plan.get("name", ""), "suiteName": suite.get("name", ""), "rows": preview,
        "counts": counts, "previewHash": digest,
        "url": base + f"index.php?/plans/view/{plan_id}", "runName": run_name, "options": options,
        "destinations": destinations}
    return review, rows, api


def case_payload(row, mappings, notes_field):
    normalized = rail.normalize_steps_for_testrail(row["Steps to Reproduce"])
    bug_class = row["Class"][:1].upper()
    data = {"title": rail.sanitize_title(f"{row['Key']}: {row['Summary']}"),
        "refs": row["Key"], "template_id": 1, "type_id": 1, "priority_id": 2,
        "custom_class": {"A": "1", "B": "2", "C": "3"}.get(bug_class, "3"),
        "custom_steps": normalized["steps"]}
    mapping = mappings or {"ps5": "119", "xbs": "121", "xbx": "125",
        "xbox series s": "121", "xbox series x": "125", "xb2": "123",
        "nintendo switch": "124", "nsw": "124", "ns2": "124", "pc": "126"}
    defaults = {"PS5": "119", "XBS": "121", "XBX": "125", "NS2": "124", "NSW": "124", "PC": "126"}
    names = {"PS5": ("ps5", "playstation 5"), "XBS": ("xbs", "xbox series s"),
        "XBX": ("xbx", "xbox series x"), "NS2": ("ns2", "nintendo switch"),
        "NSW": ("nsw", "nintendo switch"), "PC": ("pc",)}
    tags = set()
    for code in platform_codes(row["Platform"]):
        value = next((mapping[name] for name in names.get(code, ()) if name in mapping), defaults.get(code))
        if value:
            tags.add(str(value))
    tags = sorted(tags)
    if tags:
        data["custom_comptags"] = tags
    notes = combine_notes(normalized["notes"], row["Notes"])
    if notes and notes_field:
        data[notes_field] = notes
    return data


def append(payload):
    review, rows, api = prepare(payload)
    if payload.get("mode") == "preview":
        return review
    if payload.get("mode") != "append" or payload.get("previewHash") != review["previewHash"]:
        raise ValueError("The CSV, settings, or plan changed after preview. Preview the existing plan again before adding bugs.")
    result = {"plan_id": review["planId"], "suite_id": review["suiteId"],
        "total_cases": 0, "reused_cases": 0, "bugs_added": 0, "case_assignments": 0, "created_runs": [],
        "updated_runs": [], "updated_run_count": 0,
        "run_count": 0, "created_case_ids": [], "already_in_plan": review["counts"]["alreadyInPlan"],
        "skipped_bugs": review["counts"]["skipped"], "url": review["url"]}
    selected = [(row, choice) for row, choice in zip(rows, review["rows"])
                if choice["action"] in {"create-case", "reuse-case"}]
    if not selected:
        return {"success": True, "data": result}
    fields = api.request("GET", "get_case_fields")
    notes_field = next((field.get("system_name") for field in fields
        if "notes" in str(field.get("name", "")).lower() and field.get("system_name")), None) if isinstance(fields, list) else None
    if not notes_field and any(combine_notes(row["Notes"], rail.normalize_steps_for_testrail(row["Steps to Reproduce"])["notes"])
                              for row, choice in selected if choice["action"] == "create-case"):
        raise ValueError("TestRail Notes is unavailable. No content was created; CSV notes must be retained.")
    sections = api.collection(f"get_sections/{review['projectId']}&suite_id={review['suiteId']}", "sections")
    section_ids = {}
    for item in sections:
        if not item.get("parent_id"):
            section_ids.setdefault(item.get("name"), item["id"])
    writes_started = False
    try:
        groups = defaultdict(list)
        keys_by_case = {}
        for row, choice in selected:
            case_id = choice["caseId"]
            if case_id is None:
                name = choice["section"]
                if name not in section_ids:
                    writes_started = True
                    section = api.request("POST", f"add_section/{review['projectId']}",
                        {"suite_id": review["suiteId"], "name": name})
                    section_ids[name] = positive_id(section.get("id"), "Created section ID")
                writes_started = True
                case = api.request("POST", f"add_case/{section_ids[name]}",
                    case_payload(row, payload.get("platformMappings") or {}, notes_field))
                case_id = positive_id(case.get("id"), "Created case ID")
                result["created_case_ids"].append(case_id)
                result["total_cases"] += 1
            else:
                result["reused_cases"] += 1
            keys_by_case[case_id] = row["Key"]
            for platform in choice["platforms"]:
                groups[(choice["class"], platform)].append(case_id)
        # New entries are additive: existing runs and their results are preserved.
        current_plan = api.request("GET", f"get_plan/{review['planId']}")
        if current_plan.get("is_completed"):
            raise ValueError("The plan was closed during import.")
        added_keys = set()
        targets = {(target["class"], target["platform"]): target for target in review["destinations"]}
        for (classification, platform), case_ids in groups.items():
            case_ids = list(dict.fromkeys(case_ids))
            prefix = "" if platform == "All Platforms" else platform + " "
            name = f"{prefix}Class {classification} {review['runName']}"
            target = targets.get((classification, platform))
            prior_tests = []
            if target:
                current_entry = next((entry for entry in current_plan.get("entries", [])
                                      if entry.get("id") == target["entryId"]), None)
                current_targets = compatible_destinations([current_entry] if current_entry else [], review["suiteId"])
                expected = {key: target[key] for key in ("entryId", "runId", "name")}
                if current_targets.get((classification, platform)) != expected:
                    raise ValueError("A destination run changed during import. Preview the plan again.")
                prior_tests = api.collection(f"get_tests/{target['runId']}", "tests")
                combined_ids = sorted({int(test["case_id"]) for test in prior_tests} | set(case_ids))
                writes_started = True
                api.request("POST", f"update_plan_entry/{review['planId']}/{target['entryId']}",
                    {"include_all": False, "case_ids": combined_ids})
                name = target["name"]
                entry = {"runs": [{"id": target["runId"]}]}
            else:
                writes_started = True
                entry = api.request("POST", f"add_plan_entry/{review['planId']}",
                    {"suite_id": review["suiteId"], "name": name, "include_all": False, "case_ids": case_ids})
            record = rail.build_created_run_record(entry, name, classification, platform, case_ids)
            result["updated_runs" if target else "created_runs"].append(record)
            result["updated_run_count" if target else "run_count"] += 1
            if not record["run_ids"]:
                raise ValueError("TestRail did not return the new plan run IDs.")
            for run_id in record["run_ids"]:
                tests = api.collection(f"get_tests/{run_id}", "tests")
                if not set(case_ids).issubset({int(test.get("case_id") or 0) for test in tests}):
                    raise ValueError("The new plan run could not be verified. Review the plan before retrying.")
                after_ids = {test.get("id") for test in tests}
                if not {test.get("id") for test in prior_tests}.issubset(after_ids):
                    raise ValueError("Existing test identities could not be verified. Review the plan before retrying.")
            added_keys.update(keys_by_case[case_id] for case_id in case_ids)
            result["bugs_added"] = len(added_keys)
            result["case_assignments"] += len(case_ids)
        verified_plan = api.request("GET", f"get_plan/{review['planId']}")
        active_runs = {int(run["id"]) for entry in verified_plan.get("entries", [])
            if int(entry.get("suite_id") or 0) == review["suiteId"]
            for run in entry.get("runs", []) if not run.get("is_completed")}
        created_runs = {int(run_id) for record in result["created_runs"] + result["updated_runs"]
                        for run_id in record["run_ids"]}
        if verified_plan.get("is_completed") or not created_runs.issubset(active_runs):
            raise ValueError("The new runs could not be verified in the active plan. Review the plan before retrying.")
        return {"success": True, "data": result}
    except (ValueError, KeyError, TypeError) as error:
        return {"success": False, "partial": writes_started,
            "error": str(error) + (" Review the plan and suite before preparing another import." if writes_started else ""),
            "data": result}


def main():
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            result = append(json.load(source))
    except (ValueError, KeyError, TypeError, OSError, IndexError) as error:
        result = {"success": False, "error": str(error)}
    print(json.dumps(result))
    return 0 if result["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
