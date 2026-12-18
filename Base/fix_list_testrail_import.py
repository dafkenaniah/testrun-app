import sys
import json
import csv
import io
import re
import time
from datetime import datetime

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

FIX_LIST_HEADERS = [
    "Section",
    "Title",
    "Template",
    "Type",
    "Priority",
    "Preconditions",
    "Steps",
    "Expected Result",
    "References",
    "Notes",
    "Owner",
]

VALID_SECTIONS = {
    "Functional",
    "Art/UI",
    "Animation",
    "Presentation/VFX",
    "Gameplay",
    "Audio",
    "Performance",
    "Stability",
    "General",
}


def debug_print(message):
    print(json.dumps({"debug": message}))


def error_print(message):
    print(json.dumps({"error": message}))


def success_print(data):
    print(json.dumps({"success": True, "data": data}))


def api_request(base_url, username, password, method, endpoint, data=None):
    url = f"{base_url}index.php?/api/v2/{endpoint}"
    try:
        response = requests.request(
            method,
            url,
            json=data,
            auth=(username, password),
            verify=False,
            timeout=30,
        )
        response.raise_for_status()
        return response.json() if response.text else None
    except requests.exceptions.RequestException as exc:
        debug_print(f"API request failed for {endpoint}: {str(exc)}")
        return None


def sanitize_title(title, max_length=250):
    value = str(title or "").strip()
    if not value:
        return "Untitled Test Case"
    value = re.sub(r"\s+", " ", value.replace("\r", " ").replace("\n", " ").replace("\t", " "))
    value = re.sub(r"<[^>]+>", "", value)
    value = re.sub(r"[^\w\s\-\.\,\:\;\(\)\[\]\'\"]+", " ", value)
    value = re.sub(r"\s+", " ", value).strip()
    if len(value) <= max_length:
        return value
    truncated = value[:max_length]
    last_space = truncated.rfind(" ")
    if last_space > max_length * 0.8:
        return f"{truncated[:last_space]}..."
    return f"{truncated}..."


def ensure_safe_csv_content(csv_content):
    if isinstance(csv_content, bytes):
        try:
            csv_content = csv_content.decode("utf-8", errors="replace")
        except Exception:
            csv_content = csv_content.decode("windows-1252", errors="replace")

    replacements = {
        "\x9d": " ",
        "\x92": "'",
        "\x93": '"',
        "\x94": '"',
        "\x96": "-",
        "\x97": "-",
        "\x85": "...",
        "\x91": "'",
        "\x95": "*",
        "\x99": "TM",
    }
    for bad_char, replacement in replacements.items():
        csv_content = csv_content.replace(bad_char, replacement)

    csv_content = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]", " ", csv_content)
    csv_content = csv_content.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    return csv_content


def split_reference_tokens(value):
    return [part.strip() for part in re.split(r"[\n\r;,|]+", str(value or "").strip()) if part.strip()]


def is_bug_reference(value):
    token = str(value or "").strip()
    if not token:
        return False
    if re.match(r"https?://", token, flags=re.IGNORECASE):
        return True
    if re.fullmatch(r"(?:CB|BUG|MLB|SDS|TS|TR)-\d+", token, flags=re.IGNORECASE):
        return True
    if re.fullmatch(r"\d{5,}", token):
        return True
    return False


def split_bug_references(value):
    bug_refs = []
    context_refs = []
    seen_bug_refs = set()

    for token in split_reference_tokens(value):
        if is_bug_reference(token):
            key = token.casefold()
            if key not in seen_bug_refs:
                bug_refs.append(token)
                seen_bug_refs.add(key)
        else:
            context_refs.append(token)

    return ", ".join(bug_refs), context_refs


def append_notes_bullets(notes, bullets):
    cleaned_notes = str(notes or "").strip()
    cleaned_bullets = [str(item or "").strip() for item in bullets if str(item or "").strip()]
    if not cleaned_bullets:
        return cleaned_notes

    existing = cleaned_notes.casefold()
    lines = [cleaned_notes] if cleaned_notes else []
    for item in cleaned_bullets:
        bullet = f"- Reference context: {item}"
        if bullet.casefold() not in existing:
            lines.append(bullet)
            existing += f"\n{bullet.casefold()}"
    return "\n".join(lines).strip()


def append_labeled_notes_bullets(notes, label, bullets):
    cleaned_notes = str(notes or "").strip()
    cleaned_bullets = [str(item or "").strip() for item in bullets if str(item or "").strip()]
    if not cleaned_bullets:
        return cleaned_notes

    existing = cleaned_notes.casefold()
    lines = [cleaned_notes] if cleaned_notes else []
    for item in cleaned_bullets:
        bullet = f"- {label}: {item}"
        if bullet.casefold() not in existing:
            lines.append(bullet)
            existing += f"\n{bullet.casefold()}"
    return "\n".join(lines).strip()


def extract_game_mode_context(text):
    value = f" {str(text or '').casefold()} "
    contexts = []
    if any(term in value for term in ["equipment", "batting glove", "fielding glove", "loadout", "equip"]):
        return ["RTTS", "Diamond Dynasty", "Co-Op / Online"]
    checks = [
        ("Diamond Dynasty", ["diamond dynasty", " dd ", "pack", "packs", "shop", "stub", "stubs", "card", "mini seasons"]),
        ("RTTS", ["rtts", "road to the show", "loadout", "equipment", "goals", "combine", "draft"]),
        ("Franchise", ["franchise", "trade", "aav", "prospect", "roster update", "transactions"]),
        ("Co-Op / Online", ["co-op", "coop", "online", "invite", "remote pause", "migration", "servoy"]),
        ("Stadium Creator", ["stadium creator"]),
    ]
    for name, terms in checks:
        if any(term in value for term in terms):
            contexts.append(name)
    return contexts


def split_context_refs(context_refs):
    mode_refs = []
    other_refs = []
    seen_modes = set()
    section_keys = {
        "functional",
        "functionality",
        "artui",
        "ui",
        "art",
        "assets",
        "artassets",
        "animation",
        "anim",
        "presentation",
        "presentationvfx",
        "vfx",
        "gameplay",
        "audio",
        "commentary",
        "performance",
        "stability",
        "general",
    }

    for item in context_refs:
        if re.sub(r"[\s/_-]+", "", str(item or "")).casefold() in section_keys:
            continue
        modes = extract_game_mode_context(item)
        if modes:
            for mode in modes:
                key = mode.casefold()
                if key not in seen_modes:
                    mode_refs.append(mode)
                    seen_modes.add(key)
        else:
            other_refs.append(item)

    return mode_refs, other_refs


def create_test_plan(config, name):
    return api_request(
        config["url"], config["username"], config["password"], "POST", f"add_plan/{config['projectId']}", {"name": name}
    )


def create_suite(config, name):
    return api_request(
        config["url"], config["username"], config["password"], "POST", f"add_suite/{config['projectId']}", {"name": name}
    )


def create_section(config, suite_id, name):
    return api_request(
        config["url"],
        config["username"],
        config["password"],
        "POST",
        f"add_section/{config['projectId']}",
        {"suite_id": suite_id, "name": name},
    )


def normalize_section_name(section_name):
    value = str(section_name or "General").replace("\xa0", " ").strip()
    key = re.sub(r"[\s/_-]+", "", value).casefold()
    aliases = {
        "functional": "Functional",
        "functionality": "Functional",
        "artui": "Art/UI",
        "ui": "Art/UI",
        "art": "Art/UI",
        "assets": "Art/UI",
        "artassets": "Art/UI",
        "animation": "Animation",
        "anim": "Animation",
        "presentation": "Presentation/VFX",
        "presentationvfx": "Presentation/VFX",
        "vfx": "Presentation/VFX",
        "gameplay": "Gameplay",
        "audio": "Audio",
        "commentary": "Audio",
        "performance": "Performance",
        "stability": "Stability",
        "general": "General",
    }
    return aliases.get(key, "General")


def section_cache_key(section_name):
    return normalize_section_name(section_name).casefold()


def extract_sections_response(response):
    if isinstance(response, list):
        return response
    if isinstance(response, dict):
        for key in ("sections", "items", "results"):
            if isinstance(response.get(key), list):
                return response[key]
    return []


def list_sections(config, suite_id):
    sections = []
    offset = 0
    limit = 250

    while True:
        endpoint = f"get_sections/{config['projectId']}&suite_id={suite_id}&limit={limit}&offset={offset}"
        response = api_request(config["url"], config["username"], config["password"], "GET", endpoint, None)
        batch = extract_sections_response(response)
        sections.extend(batch)

        if not isinstance(response, dict):
            break

        size = response.get("size")
        next_link = (response.get("_links") or {}).get("next")
        if next_link:
            offset += limit
            continue
        if isinstance(size, int) and size >= limit:
            offset += limit
            continue
        break

    return sections


def build_section_cache(config, suite_id):
    cache = {}
    duplicate_names = {}

    for section in list_sections(config, suite_id):
        section_id = section.get("id")
        name = normalize_section_name(section.get("name"))
        key = section_cache_key(name)
        if not section_id:
            continue
        if key not in cache:
            cache[key] = {"id": section_id, "name": name}
        else:
            duplicate_names[name] = duplicate_names.get(name, 1) + 1

    if duplicate_names:
        debug_print(f"Existing duplicate sections detected and will be reused by first match only: {duplicate_names}")

    return cache


def get_or_create_section(config, suite_id, section_name, section_cache):
    normalized_name = normalize_section_name(section_name)
    key = section_cache_key(normalized_name)
    if key in section_cache:
        return section_cache[key]["id"], section_cache[key]["name"]

    created = create_section(config, suite_id, normalized_name)
    if not created:
        return None, normalized_name

    section_cache[key] = {"id": created["id"], "name": normalized_name}
    return created["id"], normalized_name


def add_run_to_plan(config, plan_id, suite_id, name, case_ids):
    return api_request(
        config["url"],
        config["username"],
        config["password"],
        "POST",
        f"add_plan_entry/{plan_id}",
        {"suite_id": suite_id, "name": name, "include_all": False, "case_ids": case_ids},
    )


def add_run_direct(config, suite_id, name, case_ids):
    return api_request(
        config["url"],
        config["username"],
        config["password"],
        "POST",
        f"add_run/{config['projectId']}",
        {"suite_id": suite_id, "name": name, "include_all": False, "case_ids": case_ids},
    )


def get_case_field_map(config):
    fields = api_request(config["url"], config["username"], config["password"], "GET", "get_case_fields", None)
    if not isinstance(fields, list):
        return {}

    field_map = {}
    for field in fields:
        name = (field.get("name") or "").strip().lower()
        system_name = (field.get("system_name") or "").strip()
        if not name or not system_name:
            continue
        if name == "notes":
            field_map["notes"] = system_name
        elif name == "preconditions":
            field_map["preconditions"] = system_name
        elif name in ["expected result", "expected results"]:
            field_map["expected_result"] = system_name

        if "notes" not in field_map and "notes" in name:
            field_map["notes"] = system_name
        if "preconditions" not in field_map and "precondition" in name:
            field_map["preconditions"] = system_name
        if "expected_result" not in field_map and "expected" in name and "result" in name:
            field_map["expected_result"] = system_name

    return field_map


def create_fix_list_case(config, section_id, case_data, case_field_map):
    title = sanitize_title(case_data.get("title"))
    refs = str(case_data.get("refs", "") or "").strip()[:100]
    notes = str(case_data.get("notes", "") or "").strip()
    owner = str(case_data.get("owner", "") or "").strip()
    if owner:
        notes = f"{notes}\n\nOwner: {owner}".strip() if notes else f"Owner: {owner}"

    data = {
        "title": title,
        "template_id": 1,
        "type_id": 1,
        "priority_id": 2,
        "refs": refs,
        "custom_steps": str(case_data.get("steps", "") or "").strip() or None,
    }

    if notes and case_field_map.get("notes"):
        data[case_field_map["notes"]] = notes
    if case_data.get("preconditions") and case_field_map.get("preconditions"):
        data[case_field_map["preconditions"]] = case_data["preconditions"]
    if case_data.get("expected_result") and case_field_map.get("expected_result"):
        data[case_field_map["expected_result"]] = case_data["expected_result"]

    data = {key: value for key, value in data.items() if value not in [None, ""]}

    for attempt in range(3):
        result = api_request(config["url"], config["username"], config["password"], "POST", f"add_case/{section_id}", data)
        if result:
            return result
        if attempt == 0 and len(title) > 100:
            data["title"] = sanitize_title(title, 100)
        elif attempt == 1:
            data["title"] = sanitize_title(f"Fix List Case {case_data.get('row_number', 'Unknown')}", 50)
        time.sleep(0.5)

    return None


def parse_fix_list_csv(csv_content):
    csv_content = ensure_safe_csv_content(csv_content)
    reader = csv.DictReader(io.StringIO(csv_content))
    headers = [str(header).strip() for header in (reader.fieldnames or [])]
    debug_print(f"CSV Headers: {headers}")
    if headers != FIX_LIST_HEADERS:
        raise RuntimeError(f"Unexpected Fix List headers: {headers}")

    rows = []
    seen = set()
    for row_number, row in enumerate(reader, start=1):
        title = str(row.get("Title", "") or "").strip()
        original_section = str(row.get("Section", "") or "").strip()
        section = normalize_section_name(original_section)
        notes = str(row.get("Notes", "") or "").strip()
        refs, reference_context = split_bug_references(row.get("References", ""))
        reference_mode_context, other_reference_context = split_context_refs(reference_context)
        notes_mode_context = extract_game_mode_context(f"{original_section} {notes}")
        notes = append_notes_bullets(notes, other_reference_context)
        if original_section and original_section not in VALID_SECTIONS and section == "General":
            notes = append_labeled_notes_bullets(notes, "Game mode/context", [original_section])
        notes = append_labeled_notes_bullets(notes, "Game mode/context", reference_mode_context)
        notes = append_labeled_notes_bullets(notes, "Game mode/context", notes_mode_context)
        if not title:
            continue

        dedupe_key = (title.lower(), notes.lower())
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)

        rows.append(
            {
                "row_number": row_number,
                "section": section,
                "title": title,
                "steps": str(row.get("Steps", "") or "").strip(),
                "expected_result": str(row.get("Expected Result", "") or "").strip(),
                "preconditions": str(row.get("Preconditions", "") or "").strip(),
                "refs": refs,
                "notes": notes,
                "owner": str(row.get("Owner", "") or "").strip(),
            }
        )

    return rows


def extract_run_id(plan_entry_result):
    if not isinstance(plan_entry_result, dict):
        return None
    runs = plan_entry_result.get("runs") or []
    if runs and isinstance(runs[0], dict):
        return runs[0].get("id")
    return None


def main():
    if len(sys.argv) != 2:
        error_print("Usage: python fix_list_testrail_import.py <json_file>")
        sys.exit(1)

    try:
        with open(sys.argv[1], "r", encoding="utf-8", errors="replace") as handle:
            payload = json.load(handle)

        config = payload["testrailConfig"]
        csv_content = payload["csvContent"]
        options = payload.get("options", {})

        test_response = api_request(config["url"], config["username"], config["password"], "GET", f"get_project/{config['projectId']}", None)
        if not test_response:
            error_print("Connection error - check TestRail URL and network")
            sys.exit(1)

        rows = parse_fix_list_csv(csv_content)
        if not rows:
            error_print("No valid Fix List rows found in CSV")
            sys.exit(1)

        today = datetime.now().strftime("%Y-%m-%d")
        custom_name = options.get("customTestRunName")
        suite_id = config.get("suiteId")
        if suite_id:
            suite_id = int(suite_id)
            debug_print(f"Using existing suite ID: {suite_id}")
        else:
            suite_name = custom_name or f"Fix List Build Suite ({today})"
            suite = create_suite(config, suite_name)
            if not suite:
                error_print("Failed to create Fix List suite")
                sys.exit(1)
            suite_id = suite["id"]
            debug_print(f"Created suite with ID: {suite_id}")

        case_field_map = get_case_field_map(config)
        debug_print(f"Resolved case field map: {case_field_map}")

        section_cache = build_section_cache(config, suite_id)
        debug_print(f"Loaded {len(section_cache)} existing section name(s) for suite {suite_id}")

        case_ids = []
        section_case_counts = {}
        for row in rows:
            section_id, canonical_section = get_or_create_section(config, suite_id, row["section"], section_cache)
            if section_id is None:
                debug_print(f"Skipping row due to missing section: {row['section']}")
                continue

            row["section"] = canonical_section
            created_case = create_fix_list_case(config, section_id, row, case_field_map)
            if not created_case:
                debug_print(f"Failed to create case: {row['title']}")
                continue

            case_ids.append(created_case["id"])
            section_case_counts[canonical_section] = section_case_counts.get(canonical_section, 0) + 1
            time.sleep(0.1)

        if not case_ids:
            error_print("No Fix List cases were created in TestRail")
            sys.exit(1)

        run_name = custom_name or f"Fix List Build ({today})"
        run_id = None
        plan_id = None
        if options.get("createTestPlan", True):
            plan = create_test_plan(config, run_name)
            if not plan:
                error_print("Failed to create Fix List test plan")
                sys.exit(1)
            plan_id = plan["id"]
            plan_entry = add_run_to_plan(config, plan_id, suite_id, run_name, case_ids)
            if not plan_entry:
                error_print("Failed to create Fix List plan entry/run")
                sys.exit(1)
            run_id = extract_run_id(plan_entry)
        else:
            run = add_run_direct(config, suite_id, run_name, case_ids)
            if not run:
                error_print("Failed to create Fix List run")
                sys.exit(1)
            run_id = run.get("id")

        run_url = f"{config['url']}index.php?/runs/view/{run_id}&group_by=cases:section_id&group_order=asc" if run_id else None
        success_print(
            {
                "message": "Fix List TestRail import completed successfully",
                "plan_id": plan_id,
                "suite_id": suite_id,
                "run_id": run_id,
                "total_cases": len(case_ids),
                "sections": section_case_counts,
                "url": run_url or (f"{config['url']}index.php?/plans/view/{plan_id}" if plan_id else f"{config['url']}index.php?/suites/view/{suite_id}"),
            }
        )
    except Exception as exc:
        error_print(f"Unexpected error: {str(exc)}")
        import traceback
        debug_print(f"Traceback: {traceback.format_exc()}")
        sys.exit(1)


if __name__ == "__main__":
    main()
