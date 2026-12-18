#!/usr/bin/env python3
from __future__ import annotations

import csv
import io
import json
import re
import sys
import time
from datetime import datetime

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

TEST_DESIGN_HEADERS = [
    "Section",
    "Title",
    "Steps",
    "Expected Results",
    "Notes",
]


def debug_print(message: str) -> None:
    print(json.dumps({"debug": message}))


def error_print(message: str) -> None:
    print(json.dumps({"error": message}))


def success_print(data: dict) -> None:
    print(json.dumps({"success": True, "data": data}))


def parse_task_links(value) -> list[str]:
    links: list[str] = []
    seen: set[str] = set()
    for raw_line in str(value or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        link = re.sub(r"^\s*[-*]\s*", "", raw_line).strip()
        if not link:
            continue
        key = link.casefold()
        if key in seen:
            continue
        links.append(link)
        seen.add(key)
    return links


def format_task_links(value) -> str:
    return "\n".join(f"- {link}" for link in parse_task_links(value))


def append_task_links_to_notes(notes, task_links) -> str:
    cleaned_notes = str(notes or "").strip()
    links = parse_task_links(task_links)
    if not links:
        return cleaned_notes

    existing = cleaned_notes.casefold()
    missing_links = [link for link in links if link.casefold() not in existing]
    if not missing_links:
        return cleaned_notes

    link_block = "\n".join(f"- {link}" for link in missing_links)
    if "task links:" in existing:
        return f"{cleaned_notes}\n{link_block}".strip()
    return f"{cleaned_notes}\n\nTask links:\n{link_block}".strip()


def append_task_links_to_steps(steps, task_links) -> str:
    cleaned_steps = str(steps or "").strip()
    link_block = format_task_links(task_links)
    if not link_block or link_block.casefold() in cleaned_steps.casefold():
        return cleaned_steps
    return f"{cleaned_steps}\n\nReference links:\n{link_block}".strip()


def api_request(config: dict, method: str, endpoint: str, data: dict | None = None):
    url = f"{config['url']}index.php?/api/v2/{endpoint}"
    try:
        response = requests.request(
            method,
            url,
            json=data,
            auth=(config["username"], config["password"]),
            verify=False,
            timeout=30,
        )
        response.raise_for_status()
        return response.json() if response.text else None
    except requests.exceptions.RequestException as exc:
        debug_print(f"API request failed for {endpoint}: {exc}")
        return None


def ensure_safe_csv_content(csv_content):
    if isinstance(csv_content, bytes):
        csv_content = csv_content.decode("utf-8", errors="replace")
    csv_content = str(csv_content or "").replace("\ufeff", "")
    csv_content = csv_content.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    csv_content = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]", " ", csv_content)
    return csv_content


def sanitize_title(title: str, max_length: int = 250) -> str:
    value = str(title or "").strip()
    if not value:
        return "Untitled Test Case"
    value = re.sub(r"\s+", " ", value.replace("\r", " ").replace("\n", " ").replace("\t", " "))
    value = re.sub(r"<[^>]+>", "", value)
    value = re.sub(r"[^\w\s\-\.\,\:\;\(\)\[\]\'\"]+", " ", value)
    value = re.sub(r"\s+", " ", value).strip()
    return value[:max_length].rstrip()


def normalize_section_name(section_name: str) -> str:
    value = str(section_name or "Functionality").replace("\xa0", " ").strip()
    value = re.sub(r"[>/\\|]+", " ", value)
    value = re.sub(r"\s+", " ", value).strip()
    aliases = {
        "functional": "Functionality",
        "functionality": "Functionality",
        "gameplay": "Gameplay",
        "audio": "Audio",
        "presentation": "Presentation",
        "vfx": "Presentation",
        "ui": "UI",
        "art": "Art",
        "animation": "Animation",
        "stability": "Stability",
        "performance": "Performance",
    }
    key = re.sub(r"[\s/_-]+", "", value).casefold()
    if key in aliases:
        return aliases[key]
    if not value:
        return "Functionality"
    return value[:1].upper() + value[1:]


def section_cache_key(section_name: str) -> str:
    return normalize_section_name(section_name).casefold()


def parse_test_design_csv(csv_content) -> list[dict]:
    csv_content = ensure_safe_csv_content(csv_content)
    reader = csv.DictReader(io.StringIO(csv_content))
    headers = [str(header).strip() for header in (reader.fieldnames or [])]
    debug_print(f"CSV Headers: {headers}")
    if headers != TEST_DESIGN_HEADERS:
        raise RuntimeError(f"Unexpected Test Design headers: {headers}")

    rows: list[dict] = []
    seen: set[tuple[str, str, str]] = set()
    for row_number, row in enumerate(reader, start=1):
        title = str(row.get("Title", "") or "").strip()
        steps = str(row.get("Steps", "") or "").strip()
        notes = str(row.get("Notes", "") or "").strip()
        if not title:
            continue

        dedupe_key = (title.casefold(), steps.casefold(), notes.casefold())
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)

        rows.append(
            {
                "row_number": row_number,
                "section": normalize_section_name(row.get("Section", "")),
                "title": title,
                "steps": steps,
                "expected_result": str(row.get("Expected Results", "") or "").strip(),
                "notes": notes,
            }
        )

    return rows


def create_test_plan(config: dict, name: str):
    return api_request(config, "POST", f"add_plan/{config['projectId']}", {"name": name})


def create_suite(config: dict, name: str):
    return api_request(config, "POST", f"add_suite/{config['projectId']}", {"name": name})


def create_section(config: dict, suite_id: int, name: str):
    return api_request(config, "POST", f"add_section/{config['projectId']}", {"suite_id": suite_id, "name": name})


def extract_sections_response(response):
    if isinstance(response, list):
        return response
    if isinstance(response, dict):
        for key in ("sections", "items", "results"):
            if isinstance(response.get(key), list):
                return response[key]
    return []


def list_sections(config: dict, suite_id: int) -> list[dict]:
    sections: list[dict] = []
    offset = 0
    limit = 250
    while True:
        response = api_request(config, "GET", f"get_sections/{config['projectId']}&suite_id={suite_id}&limit={limit}&offset={offset}")
        batch = extract_sections_response(response)
        sections.extend(batch)
        if not isinstance(response, dict):
            break
        if (response.get("_links") or {}).get("next"):
            offset += limit
            continue
        if isinstance(response.get("size"), int) and response["size"] >= limit:
            offset += limit
            continue
        break
    return sections


def build_section_cache(config: dict, suite_id: int) -> dict:
    cache = {}
    for section in list_sections(config, suite_id):
        section_id = section.get("id")
        if not section_id:
            continue
        name = normalize_section_name(section.get("name"))
        cache.setdefault(section_cache_key(name), {"id": section_id, "name": name})
    return cache


def get_or_create_section(config: dict, suite_id: int, section_name: str, section_cache: dict):
    normalized_name = normalize_section_name(section_name)
    key = section_cache_key(normalized_name)
    if key in section_cache:
        return section_cache[key]["id"], section_cache[key]["name"]

    created = create_section(config, suite_id, normalized_name)
    if not created:
        return None, normalized_name
    section_cache[key] = {"id": created["id"], "name": normalized_name}
    return created["id"], normalized_name


def get_case_field_map(config: dict) -> dict:
    fields = api_request(config, "GET", "get_case_fields", None)
    if not isinstance(fields, list):
        return {}

    field_map = {}
    for field in fields:
        name = (field.get("name") or "").strip().lower()
        system_name = (field.get("system_name") or "").strip()
        if not name or not system_name:
            continue
        if "notes" in name:
            field_map.setdefault("notes", system_name)
        if "expected" in name and "result" in name:
            field_map.setdefault("expected_result", system_name)
    return field_map


def create_test_design_case(config: dict, section_id: int, case_data: dict, case_field_map: dict):
    task_links = case_data.get("task_links", "")
    notes = append_task_links_to_notes(case_data.get("notes", ""), task_links)
    steps = str(case_data.get("steps", "") or "").strip()
    if task_links and not case_field_map.get("notes"):
        steps = append_task_links_to_steps(steps, task_links)

    data = {
        "title": sanitize_title(case_data.get("title")),
        "template_id": 1,
        "type_id": 1,
        "priority_id": 2,
        "custom_steps": steps or None,
    }
    if notes and case_field_map.get("notes"):
        data[case_field_map["notes"]] = notes
    if case_data.get("expected_result") and case_field_map.get("expected_result"):
        data[case_field_map["expected_result"]] = case_data["expected_result"]
    data = {key: value for key, value in data.items() if value not in [None, ""]}

    for attempt in range(3):
        result = api_request(config, "POST", f"add_case/{section_id}", data)
        if result:
            return result
        if attempt == 0 and len(data.get("title", "")) > 100:
            data["title"] = sanitize_title(data["title"], 100)
        time.sleep(0.5)
    return None


def add_run_to_plan(config: dict, plan_id: int, suite_id: int, name: str, case_ids: list[int]):
    return api_request(
        config,
        "POST",
        f"add_plan_entry/{plan_id}",
        {"suite_id": suite_id, "name": name, "include_all": False, "case_ids": case_ids},
    )


def add_run_direct(config: dict, suite_id: int, name: str, case_ids: list[int]):
    return api_request(
        config,
        "POST",
        f"add_run/{config['projectId']}",
        {"suite_id": suite_id, "name": name, "include_all": False, "case_ids": case_ids},
    )


def extract_run_id(plan_entry_result):
    if not isinstance(plan_entry_result, dict):
        return None
    runs = plan_entry_result.get("runs") or []
    if runs and isinstance(runs[0], dict):
        return runs[0].get("id")
    return None


def main() -> None:
    if len(sys.argv) != 2:
        error_print("Usage: python test_design_testrail_import.py <json_file>")
        sys.exit(1)

    try:
        with open(sys.argv[1], "r", encoding="utf-8", errors="replace") as handle:
            payload = json.load(handle)

        config = payload["testrailConfig"]
        csv_content = payload["csvContent"]
        options = payload.get("options", {})
        task_links = options.get("taskLinks") or payload.get("taskLinks") or ""
        task_link_count = len(parse_task_links(task_links))

        if not api_request(config, "GET", f"get_project/{config['projectId']}", None):
            error_print("Connection error - check TestRail URL and network")
            sys.exit(1)

        rows = parse_test_design_csv(csv_content)
        if not rows:
            error_print("No valid Test Design rows found in CSV")
            sys.exit(1)

        today = datetime.now().strftime("%Y-%m-%d")
        custom_name = options.get("customTestRunName")
        suite_id = config.get("suiteId")
        if suite_id:
            suite_id = int(suite_id)
            debug_print(f"Using existing suite ID: {suite_id}")
        else:
            suite = create_suite(config, custom_name or f"Test Design Suite ({today})")
            if not suite:
                error_print("Failed to create Test Design suite")
                sys.exit(1)
            suite_id = suite["id"]
            debug_print(f"Created suite with ID: {suite_id}")

        case_field_map = get_case_field_map(config)
        section_cache = build_section_cache(config, suite_id)
        case_ids: list[int] = []
        section_case_counts: dict[str, int] = {}

        for row in rows:
            row["task_links"] = task_links
            row["notes"] = append_task_links_to_notes(row.get("notes", ""), task_links)
            section_id, canonical_section = get_or_create_section(config, suite_id, row["section"], section_cache)
            if section_id is None:
                debug_print(f"Skipping row due to missing section: {row['section']}")
                continue
            created_case = create_test_design_case(config, section_id, row, case_field_map)
            if not created_case:
                debug_print(f"Failed to create case: {row['title']}")
                continue
            case_ids.append(created_case["id"])
            section_case_counts[canonical_section] = section_case_counts.get(canonical_section, 0) + 1
            time.sleep(0.1)

        if not case_ids:
            error_print("No Test Design cases were created in TestRail")
            sys.exit(1)

        run_name = custom_name or f"Test Design ({today})"
        plan_id = None
        run_id = None
        if options.get("createTestPlan", True):
            plan = create_test_plan(config, run_name)
            if not plan:
                error_print("Failed to create Test Design test plan")
                sys.exit(1)
            plan_id = plan["id"]
            plan_entry = add_run_to_plan(config, plan_id, suite_id, run_name, case_ids)
            if not plan_entry:
                error_print("Failed to create Test Design plan entry/run")
                sys.exit(1)
            run_id = extract_run_id(plan_entry)
        else:
            run = add_run_direct(config, suite_id, run_name, case_ids)
            if not run:
                error_print("Failed to create Test Design run")
                sys.exit(1)
            run_id = run.get("id")

        run_url = f"{config['url']}index.php?/runs/view/{run_id}&group_by=cases:section_id&group_order=asc" if run_id else None
        success_print(
            {
                "message": "Test Design TestRail import completed successfully",
                "plan_id": plan_id,
                "suite_id": suite_id,
                "run_id": run_id,
                "total_cases": len(case_ids),
                "task_links_count": task_link_count,
                "sections": section_case_counts,
                "url": run_url or (f"{config['url']}index.php?/plans/view/{plan_id}" if plan_id else f"{config['url']}index.php?/suites/view/{suite_id}"),
            }
        )
    except Exception as exc:
        error_print(f"Unexpected error: {exc}")
        import traceback
        debug_print(f"Traceback: {traceback.format_exc()}")
        sys.exit(1)


if __name__ == "__main__":
    main()
