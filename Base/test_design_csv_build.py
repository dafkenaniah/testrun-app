#!/usr/bin/env python3
from __future__ import annotations

import csv
import io
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

import requests
import yaml

from google_ai import generate_text_with_usage


EXPECTED_HEADERS = [
    "Section",
    "Title",
    "Steps",
    "Expected Results",
    "Notes",
]

SECTION_ALIASES = {
    "functional": "Functionality",
    "functionality": "Functionality",
    "rules": "Functionality",
    "logic": "Functionality",
    "gameplay": "Gameplay",
    "game": "Gameplay",
    "audio": "Audio",
    "sound": "Audio",
    "commentary": "Audio",
    "presentation": "Presentation",
    "vfx": "Presentation",
    "fx": "Presentation",
    "ui": "UI",
    "menus": "UI",
    "menu": "UI",
    "art": "Art",
    "assets": "Art",
    "animation": "Animation",
    "anim": "Animation",
    "stability": "Stability",
    "crash": "Stability",
    "performance": "Performance",
}


def bundled_path(relative_name: str) -> Path:
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        candidates = [
            exe_dir / relative_name,
            exe_dir.parent / relative_name,
            exe_dir.parent.parent / relative_name,
            exe_dir.parent.parent.parent / relative_name,
        ]
        for candidate in candidates:
            if candidate.exists():
                return candidate
    return Path(__file__).resolve().parent / relative_name


def clean(value: Any) -> str:
    return str(value or "").replace("\xa0", " ").strip()


def parse_task_links(value: Any) -> list[str]:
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


def append_task_links_to_notes(notes: Any, task_links: Any) -> str:
    cleaned_notes = clean(notes)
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


def append_task_links_to_rows(rows: list[dict[str, str]], task_links: Any) -> list[dict[str, str]]:
    if not parse_task_links(task_links):
        return rows
    for row in rows:
        row["Notes"] = append_task_links_to_notes(row.get("Notes", ""), task_links)
    return rows


def read_payload() -> dict[str, Any]:
    if len(sys.argv) < 2:
        raise RuntimeError("Expected temp JSON payload path.")
    payload_path = Path(sys.argv[1])
    return json.loads(payload_path.read_text(encoding="utf-8-sig"))


def load_text_file(path: Path) -> str:
    if not path.exists():
        return ""
    return path.read_text(encoding="utf-8")


def load_title_context(payload: dict[str, Any]) -> tuple[str, str]:
    path = Path(payload["titleYamlPath"]) if payload.get("titleYamlPath") else bundled_path("title_configs/mlb26.yaml")
    return load_text_file(path), str(path)


def load_generator_guidance(payload: dict[str, Any]) -> tuple[str, str]:
    path = Path(payload["generatorYamlPath"]) if payload.get("generatorYamlPath") else bundled_path("prompts/test_design_csv_generator.yaml")
    text = load_text_file(path)
    if text:
        yaml.safe_load(text)
    return text, str(path)


def extract_jira_key(value: str) -> str:
    match = re.search(r"\b([A-Z][A-Z0-9]+-\d+)\b", clean(value), flags=re.IGNORECASE)
    return match.group(1).upper() if match else ""


def stringify_jira_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, dict):
        for key in ("displayName", "name", "value", "key"):
            if value.get(key):
                return str(value[key])
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return ", ".join(stringify_jira_value(item) for item in value if stringify_jira_value(item))
    return str(value)


def fetch_jira_issue(payload: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    jira_reference = clean(payload.get("jiraReference"))
    issue_key = extract_jira_key(jira_reference)
    if not issue_key:
        return "", {"provided": bool(jira_reference), "reference": jira_reference, "error": ""}

    jira_config = payload.get("jiraConfig") or {}
    base_url = clean(jira_config.get("baseUrl")).rstrip("/")
    api_key = clean(jira_config.get("apiKey"))
    username = clean(jira_config.get("username"))
    if not base_url or not api_key:
        return (
            f"Jira reference provided but not resolved because Jira base URL or API key is missing: {jira_reference}",
            {"provided": True, "issue_key": issue_key, "reference": jira_reference, "resolved": False, "error": "Missing Jira configuration."},
        )

    fields = [
        "summary",
        "description",
        "status",
        "priority",
        "assignee",
        "reporter",
        "created",
        "updated",
        "issuetype",
        "project",
        "labels",
        "components",
        "fixVersions",
        "versions",
    ]
    fields.extend((payload.get("fieldMappings") or {}).keys())
    url = f"{base_url}/rest/api/2/issue/{issue_key}"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "User-Agent": "TestRun-Test-Design/1.0",
    }

    try:
        response = requests.get(url, headers=headers, params={"fields": ",".join(fields)}, timeout=30)
        if response.status_code == 401 and username:
            response = requests.get(url, auth=(username, api_key), params={"fields": ",".join(fields)}, timeout=30)
        response.raise_for_status()
        issue = response.json()
    except Exception as exc:  # noqa: BLE001
        return (
            f"Jira reference provided but issue details could not be fetched: {jira_reference}. Error: {exc}",
            {"provided": True, "issue_key": issue_key, "reference": jira_reference, "resolved": False, "error": str(exc)},
        )

    issue_fields = issue.get("fields") or {}
    field_mappings = payload.get("fieldMappings") or {}
    mapped_fields = {
        display_name: stringify_jira_value(issue_fields.get(field_id))
        for field_id, display_name in field_mappings.items()
        if stringify_jira_value(issue_fields.get(field_id))
    }
    summary = stringify_jira_value(issue_fields.get("summary"))
    description = stringify_jira_value(issue_fields.get("description"))
    context = {
        "provided": True,
        "resolved": True,
        "issue_key": issue.get("key") or issue_key,
        "reference": jira_reference,
        "summary": summary,
        "status": stringify_jira_value(issue_fields.get("status")),
        "priority": stringify_jira_value(issue_fields.get("priority")),
        "issue_type": stringify_jira_value(issue_fields.get("issuetype")),
        "assignee": stringify_jira_value(issue_fields.get("assignee")),
        "reporter": stringify_jira_value(issue_fields.get("reporter")),
        "created": stringify_jira_value(issue_fields.get("created")),
        "updated": stringify_jira_value(issue_fields.get("updated")),
        "labels": stringify_jira_value(issue_fields.get("labels")),
        "components": stringify_jira_value(issue_fields.get("components")),
        "fix_versions": stringify_jira_value(issue_fields.get("fixVersions")),
        "mapped_fields": mapped_fields,
    }
    lines = [
        f"Issue: {context['issue_key']}",
        f"Summary: {summary}",
        f"Status: {context['status']}",
        f"Priority: {context['priority']}",
        f"Issue Type: {context['issue_type']}",
        f"Assignee: {context['assignee']}",
        f"Reporter: {context['reporter']}",
        f"Labels: {context['labels']}",
        f"Components: {context['components']}",
        f"Fix Versions: {context['fix_versions']}",
        f"Description:\n{description}",
    ]
    if mapped_fields:
        lines.append("Mapped Jira fields:")
        lines.extend(f"- {name}: {value}" for name, value in mapped_fields.items())
    return "\n".join(line for line in lines if line.strip()), context


def build_prompt(payload: dict[str, Any], title_yaml: str, generator_yaml: str, jira_context_text: str) -> str:
    test_design_text = clean(payload.get("testDesignText") or payload.get("qaTaskText"))
    feedback_notes = clean(payload.get("feedbackNotes"))
    existing_csv = clean(payload.get("existingCsvContent"))
    jira_reference = clean(payload.get("jiraReference"))
    task_links = clean(payload.get("taskLinks"))
    if not test_design_text and not jira_reference:
        raise RuntimeError("Test Design task, notes, or Jira reference are required.")

    adjustment_block = ""
    if feedback_notes:
        adjustment_block = (
            "\nThe user supplied feedback for an adjustment pass. Apply the feedback directly and return a full replacement CSV, not a diff.\n"
            "Preserve good existing coverage and only add, remove, rename, or rewrite cases when the feedback asks for it.\n"
            f"Feedback notes:\n{feedback_notes}\n\n"
            f"Current generated CSV:\n{existing_csv or 'Not provided.'}\n"
        )

    return (
        "You are creating TestRail import CSV rows from a Test Design task or notes.\n"
        "Use the generator guidance YAML as the output contract and use the MLB title YAML as game context.\n"
        "Critical correction: create one test case for each distinct check. Do not duplicate the same check across Offline, Online, RTTS, Franchise, or other modes. The user will duplicate the folder or run later if they need those modes.\n"
        "Return only CSV text.\n\n"
        f"Generator guidance YAML:\n{generator_yaml or 'Not provided.'}\n\n"
        f"MLB title YAML context:\n{title_yaml or 'Not provided.'}\n\n"
        f"Test Design task or notes:\n{test_design_text or 'Not provided.'}\n\n"
        f"Jira reference or resolved Jira issue context:\n{jira_context_text or jira_reference or 'Not provided.'}\n"
        f"Task links to attach to created cases:\n{task_links or 'Not provided.'}\n"
        "When task links are provided, include them in the Notes column for every generated CSV row without creating duplicate link-only test cases.\n"
        f"{adjustment_block}"
    )


def strip_code_fences(text: str) -> str:
    cleaned = text.strip().replace("\ufeff", "")
    cleaned = re.sub(r"^```(?:csv)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def canonical_header(value: str) -> str:
    key = re.sub(r"[\s_]+", "", clean(value)).casefold()
    aliases = {
        "section": "Section",
        "title": "Title",
        "steps": "Steps",
        "expectedresult": "Expected Results",
        "expectedresults": "Expected Results",
        "notes": "Notes",
    }
    return aliases.get(key, clean(value))


def normalize_section_name(value: str) -> str:
    cleaned = re.sub(r"[>/\\|]+", " ", clean(value))
    key = re.sub(r"[\s/_-]+", "", cleaned).casefold()
    if key in SECTION_ALIASES:
        return SECTION_ALIASES[key]
    for alias, section in SECTION_ALIASES.items():
        if alias in key:
            return section
    if not cleaned:
        return "Functionality"
    return cleaned[:1].upper() + cleaned[1:]


def normalize_steps(value: str) -> str:
    text = clean(value)
    if not text:
        return ""
    if re.search(r"(?m)^\s*1[\.\)]\s+", text):
        return text
    parts = [part.strip() for part in re.split(r"\s*(?:\n+|;\s+)\s*", text) if part.strip()]
    if len(parts) <= 1:
        return text
    return "\n".join(f"{index}. {part}" for index, part in enumerate(parts, start=1))


def normalize_row(row: dict[str, str]) -> dict[str, str]:
    normalized = {header: clean(row.get(header, "")) for header in EXPECTED_HEADERS}
    normalized["Section"] = normalize_section_name(normalized["Section"])
    normalized["Title"] = sanitize_title(normalized["Title"])
    normalized["Steps"] = normalize_steps(normalized["Steps"])
    normalized["Expected Results"] = clean(normalized["Expected Results"])
    normalized["Notes"] = clean(normalized["Notes"])
    return normalized


def parse_csv_response(text: str) -> list[dict[str, str]]:
    cleaned = strip_code_fences(text)
    if not cleaned:
        raise RuntimeError("LLM returned an empty response.")

    reader = csv.DictReader(io.StringIO(cleaned))
    fieldnames = [canonical_header(header) for header in (reader.fieldnames or [])]
    if fieldnames != EXPECTED_HEADERS:
        raise RuntimeError(f"Unexpected CSV headers: {reader.fieldnames}")

    rows: list[dict[str, str]] = []
    for raw_row in reader:
        canonical_row = {
            canonical_header(key): value
            for key, value in raw_row.items()
            if key is not None
        }
        row = normalize_row(canonical_row)
        if row["Title"] and row["Steps"]:
            rows.append(row)
    return dedupe_rows(rows)


def dedupe_rows(rows: list[dict[str, str]]) -> list[dict[str, str]]:
    seen: set[tuple[str, str]] = set()
    deduped: list[dict[str, str]] = []
    for row in rows:
        key = (row["Title"].casefold(), row["Steps"].casefold())
        if key in seen:
            continue
        seen.add(key)
        deduped.append(row)
    return deduped


def infer_section(text: str) -> str:
    value = text.casefold()
    def has_term(term: str) -> bool:
        if re.fullmatch(r"[a-z0-9]+", term) and len(term) <= 7:
            return bool(re.search(rf"\b{re.escape(term)}\b", value))
        return term in value

    checks = [
        ("Audio", ["audio", "commentary", "announcer", "music", "sound", "sfx", "crowd"]),
        ("Presentation", ["presentation", "vfx", "fx", "camera", "overlay", "broadcast", "transition", "scorebug", "bracket"]),
        ("UI", ["ui", "menu", "screen", "label", "prompt", "button", "focus", "hud", "display", "leaderboard", "seed"]),
        ("Art", ["art", "asset", "texture", "uniform", "card", "icon", "portrait", "prop"]),
        ("Animation", ["animation", "anim", "motion", "pose", "stance", "celebration"]),
        ("Stability", ["crash", "hang", "freeze", "softlock", "disconnect", "deep link", "screen stack"]),
        ("Performance", ["performance", "fps", "hitch", "stutter", "loading", "memory", "latency"]),
        ("Gameplay", ["swing", "home run", "out", "batter", "pitch", "hit", "gameplay"]),
    ]
    for section, terms in checks:
        if any(has_term(term) for term in terms):
            return section
    return "Functionality"


def sanitize_title(title: str) -> str:
    value = clean(title)
    value = re.sub(r"\s+", " ", value)
    value = re.sub(r"^(?:HR Derby Logic Changes 2026|HRD Logic Changes 2026|QA Task)\s*[-:>]\s*", "", value, flags=re.IGNORECASE)
    if not value:
        return "Verify updated behavior"
    if not value.casefold().startswith("verify "):
        value = f"Verify {value[:1].lower() + value[1:]}"
    return value[:250].rstrip()


def split_checks(text: str) -> list[str]:
    normalized = clean(text)
    normalized = re.sub(
        r"\s+(?=(?:First Round|Second Round|Semifinals|Finals|Format|Bonus Swings|Advancement|Tiebreakers|Seeding|Audio|Presentation|VFX|UI|Art|Animation|Stability|Performance)\s*:)",
        "\n",
        normalized,
        flags=re.IGNORECASE,
    )
    candidates: list[str] = []
    for line in re.split(r"\r?\n", normalized):
        cleaned = re.sub(r"^[\s\-*•·]+", "", clean(line))
        cleaned = re.sub(r"^\d+[\.\)]\s*", "", cleaned)
        if len(cleaned) >= 12:
            candidates.append(cleaned)
    if len(candidates) > 1:
        return candidates
    if len(candidates) == 1 and len(candidates[0]) <= 180:
        return candidates
    sentence_source = candidates[0] if candidates else normalized
    return [part.strip() for part in re.split(r"(?<=[.!?])\s+", sentence_source) if len(part.strip()) >= 12]


def fallback_title(check: str) -> str:
    value = re.sub(r"^(?:Format|Bonus Swings|Advancement|Tiebreakers|Seeding)\s*:\s*", "", check, flags=re.IGNORECASE)
    value = re.sub(r"\s+", " ", value).strip(" .")
    words = value.split()
    if len(words) > 14:
        value = " ".join(words[:14])
    return sanitize_title(value)


def fallback_steps(section: str, check: str) -> str:
    if section == "Audio":
        return "\n".join([
            "1. Reach the gameplay or front-end state described by the QA task.",
            "2. Trigger the check described in the source note.",
            "3. Repeat once after backing out or changing state.",
            "4. Listen for missing, incorrect, duplicated, or lingering audio.",
        ])
    if section == "Presentation":
        return "\n".join([
            "1. Reach the flow or moment described by the QA task.",
            "2. Trigger the presentation, VFX, camera, overlay, or transition check.",
            "3. Let the sequence play through without skipping.",
            "4. Repeat once and watch nearby presentation elements for regressions.",
        ])
    if section == "UI":
        return "\n".join([
            "1. Open the screen or flow described by the QA task.",
            "2. Perform the specific check described in the source note.",
            "3. Verify labels, focus, counts, prompts, and displayed state.",
            "4. Back out and re-enter to confirm the UI state persists correctly.",
        ])
    if section == "Stability":
        return "\n".join([
            "1. Reach the flow or state described by the QA task.",
            "2. Perform the action or transition tied to the check.",
            "3. Repeat once from a clean state.",
            "4. Confirm the app remains stable with no crash, hang, softlock, or blocked state.",
        ])
    return "\n".join([
        "1. Reach the mode, screen, or gameplay state described by the QA task.",
        "2. Perform the specific check described in the source note.",
        "3. Repeat once from a clean state or adjacent state.",
        "4. Confirm the behavior matches the updated requirement.",
    ])


def fallback_expected(section: str) -> str:
    expected = {
        "Audio": "The correct audio plays at the correct time with no missing, incorrect, duplicated, or lingering audio.",
        "Presentation": "The presentation, VFX, camera, overlay, and transitions appear with correct timing and no visual regression.",
        "UI": "The UI shows the correct labels, counts, focus, prompts, and state with no stale or misleading information.",
        "Art": "The relevant art or asset appears correctly with no placeholder, stale, incorrect, or misaligned content.",
        "Animation": "The animation plays with correct pose, timing, transitions, and no broken or incorrect motion.",
        "Stability": "The flow remains stable with no crash, hang, softlock, disconnect, or blocked state.",
        "Performance": "The flow remains responsive with no noticeable hitching, long loading, or performance regression.",
        "Gameplay": "Gameplay resolves according to the updated requirement with no incorrect scoring, progression, or side effects.",
    }
    return expected.get(section, "The updated behavior matches the QA task, and adjacent behavior remains stable.")


def fallback_rows(payload: dict[str, Any]) -> list[dict[str, str]]:
    existing_csv = clean(payload.get("existingCsvContent"))
    feedback_notes = clean(payload.get("feedbackNotes"))
    if existing_csv and feedback_notes:
        try:
            rows = parse_csv_response(existing_csv)
            for row in rows:
                row["Notes"] = f"{row['Notes']}\nFeedback notes to consider: {feedback_notes}".strip()
            return dedupe_rows(rows)
        except Exception:
            pass

    rows: list[dict[str, str]] = []
    source_text = clean(
        payload.get("testDesignText")
        or payload.get("qaTaskText")
        or payload.get("resolvedJiraContextText")
        or payload.get("jiraReference")
    )
    for check in split_checks(source_text):
        section = infer_section(check)
        rows.append(
            {
                "Section": section,
                "Title": fallback_title(check),
                "Steps": fallback_steps(section, check),
                "Expected Results": fallback_expected(section),
                "Notes": f"Source check: {check}\nAdjacent checks: Watch nearby UI, audio, presentation, and stability behavior while executing this case. Do not duplicate this case by mode unless the run owner asks for separate mode folders.",
            }
        )
    return dedupe_rows(rows)


def output_file_name(payload: dict[str, Any]) -> str:
    explicit = clean(payload.get("outputFileName"))
    if explicit:
        name = explicit if explicit.lower().endswith(".csv") else f"{explicit}.csv"
    else:
        raw_name = clean(payload.get("taskName")) or "test_design"
        name = f"{raw_name}_TestRail_Import_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
    safe_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", name).strip(" ._")
    return safe_name or f"test_design_testrail_import_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"


def write_csv(rows: list[dict[str, str]], path: Path) -> None:
    with path.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=EXPECTED_HEADERS)
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    payload = read_payload()
    title_yaml, title_yaml_path = load_title_context(payload)
    generator_yaml, generator_yaml_path = load_generator_guidance(payload)
    jira_context_text, jira_context = fetch_jira_issue(payload)
    payload["resolvedJiraContextText"] = jira_context_text
    prompt = build_prompt(payload, title_yaml, generator_yaml, jira_context_text)

    if payload.get("mode") == "preview_prompt":
        print(json.dumps({
            "success": True,
            "prompt": prompt,
            "title_yaml_path": title_yaml_path,
            "generator_yaml_path": generator_yaml_path,
            "jira_context": jira_context,
        }))
        return

    llm_error = None
    ai_usage: dict[str, Any] | None = None
    output_rows: list[dict[str, str]]

    try:
        llm_result = generate_text_with_usage(prompt, max_output_tokens=8000, temperature=0.2)
        ai_usage = llm_result.get("usage")
        output_rows = parse_csv_response(llm_result.get("text", ""))
        if not output_rows:
            raise RuntimeError("AI response did not include any usable rows.")
    except Exception as exc:  # noqa: BLE001
        llm_error = str(exc)
        output_rows = fallback_rows(payload)

    output_rows = append_task_links_to_rows(output_rows, payload.get("taskLinks"))

    output_dir = Path(payload.get("outputDirectory") or Path.home() / "Desktop")
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / output_file_name(payload)
    write_csv(output_rows, output_path)

    print(json.dumps({
        "success": True,
        "csv_path": str(output_path),
        "row_count": len(output_rows),
        "used_fallback": bool(llm_error),
        "llm_error": llm_error,
        "ai_usage": ai_usage or {"usedAi": False, "error": llm_error},
        "title_yaml_path": title_yaml_path,
        "generator_yaml_path": generator_yaml_path,
        "jira_context": jira_context,
        "csv_headers": EXPECTED_HEADERS,
        "one_case_per_check": True,
    }))


if __name__ == "__main__":
    main()
