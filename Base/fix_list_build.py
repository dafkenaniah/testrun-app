#!/usr/bin/env python3
from __future__ import annotations

import csv
import io
import json
import re
import sys
from pathlib import Path
from typing import Any

import openpyxl
import yaml

from google_ai import generate_text_with_usage


EXPECTED_HEADERS = [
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

SUBSECTION_NAMES = [
    "Functional",
    "Art/UI",
    "Animation",
    "Presentation/VFX",
    "Gameplay",
    "Audio",
    "Performance",
    "Stability",
    "General",
]

GAME_MODE_CONTEXTS = [
    "Diamond Dynasty",
    "RTTS",
    "Franchise",
    "Co-Op / Online",
    "Mini Seasons",
    "Road to the Show",
    "Stadium Creator",
    "Online",
    "Shop",
    "Packs",
    "Roster Update",
]

IGNORED_FIX_LIST_PATTERNS = [
    re.compile(r"\blive\s+textures?\b", re.IGNORECASE),
    re.compile(r"\baction[\s_-]*shots?\b", re.IGNORECASE),
]

CB_BUG_REFERENCE_PATTERN = re.compile(r"\bCB-\d+\b", re.IGNORECASE)

ROSTER_TRANSACTION_GUIDANCE = (
    "Look at the latest MLB transactions and verify roster accuracy against the current roster update."
)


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


def row_search_text(row: dict[str, str]) -> str:
    return " ".join(clean(value) for value in row.values())


def should_ignore_fix_list_row(row: dict[str, str]) -> bool:
    text = row_search_text(row)
    return any(pattern.search(text) for pattern in IGNORED_FIX_LIST_PATTERNS)


def has_cb_bug_reference(value: str) -> bool:
    return bool(CB_BUG_REFERENCE_PATTERN.search(clean(value)))


def row_has_cb_bug_reference(row: dict[str, str]) -> bool:
    return any(has_cb_bug_reference(value) for value in row.values())


def filter_source_rows(rows: list[dict[str, str]], exclude_cb_rows: bool = True) -> tuple[list[dict[str, str]], int, int]:
    kept_rows: list[dict[str, str]] = []
    ignored_count = 0
    ignored_cb_count = 0
    for row in rows:
        if should_ignore_fix_list_row(row):
            ignored_count += 1
            continue
        if exclude_cb_rows and row_has_cb_bug_reference(row):
            ignored_cb_count += 1
            continue
        kept_rows.append(row)
    return kept_rows, ignored_count, ignored_cb_count


def is_roster_update_text(text: str) -> bool:
    value = clean(text).casefold()
    return bool(re.search(r"\broster\s+updates?\b", value)) or (
        "roster" in value and "transactions" in value
    )


def read_payload() -> dict[str, Any]:
    if len(sys.argv) < 2:
        raise RuntimeError("Expected temp JSON payload path.")
    payload_path = Path(sys.argv[1])
    return json.loads(payload_path.read_text(encoding="utf-8-sig"))


def load_rows(source_path: Path) -> list[dict[str, str]]:
    workbook = openpyxl.load_workbook(source_path, data_only=True)
    if "New This Build" not in workbook.sheetnames:
        raise RuntimeError("Workbook is missing the 'New This Build' sheet.")
    ws = workbook["New This Build"]
    rows: list[dict[str, str]] = []
    for row_index in range(2, ws.max_row + 1):
        issue = clean(ws.cell(row_index, 1).value)
        description = clean(ws.cell(row_index, 2).value)
        owner = clean(ws.cell(row_index, 3).value)
        status = clean(ws.cell(row_index, 4).value)
        verified_by = clean(ws.cell(row_index, 5).value)
        other_notes = clean(ws.cell(row_index, 6).value)
        if not any([issue, description, owner, status, verified_by, other_notes]):
            continue
        rows.append(
            {
                "Issue #": issue,
                "Description": description,
                "Programmer/Artist": owner,
                "Status": status,
                "Verified By": verified_by,
                "Other Notes": other_notes,
            }
        )
    return rows


def rows_to_prompt_block(rows: list[dict[str, str]]) -> str:
    lines = [
        "Issue # | Description | Programmer/Artist | Status | Verified By | Other Notes"
    ]
    for row in rows:
        parts = [
            row["Issue #"],
            row["Description"],
            row["Programmer/Artist"],
            row["Status"],
            row["Verified By"],
            row["Other Notes"],
        ]
        lines.append(" | ".join(part.replace("\n", " ") for part in parts))
    return "\n".join(lines)


def load_title_context(payload: dict[str, Any]) -> str:
    yaml_path = payload.get("titleYamlPath")
    if yaml_path:
        path = Path(yaml_path)
    else:
        path = bundled_path("title_configs/mlb26.yaml")
    if not path.exists():
        return ""
    return path.read_text(encoding="utf-8")


def load_prompt_template(payload: dict[str, Any]) -> str:
    prompt_path = payload.get("promptTemplatePath")
    if prompt_path:
        path = Path(prompt_path)
    else:
        path = bundled_path("prompts/fix_list_build_prompt.txt")
    if not path.exists():
        raise RuntimeError(f"Prompt template not found: {path}")
    return path.read_text(encoding="utf-8")


def load_game_testing_reference_guide() -> str:
    path = bundled_path("prompts/game_testing_reference_guide.txt")
    if not path.exists():
        return ""
    return path.read_text(encoding="utf-8")


def build_prompt(payload: dict[str, Any], rows: list[dict[str, str]], yaml_text: str, template: str, testing_guide: str) -> str:
    dedupe_rule = (
        "Deduplicate rows by the final tester-facing `Title`. If two rows would produce the same "
        "`Title` and the same `Notes`, keep only one. If the `Title` matches but the `Notes` differ, keep both."
    )
    return (
        f"{template}\n\n"
        f"Additional rules for this run:\n"
        f"- Exclude rows tied to ABug/Jira bug references whose id starts with `CB-`, including `CB-####` values in any workbook field.\n"
        f"- {dedupe_rule}\n"
        f"- Preserve the original fix-list description in the `Notes` column.\n"
        f"- Ignore rows for live texture updates. Do not create TestRail cases for rows whose fix-list text says `live texture` or `live textures`.\n"
        f"- Ignore action shot updates. Do not create TestRail cases for rows whose fix-list text says `actionshot`, `action shot`, or `action shots`.\n"
        f"- For roster update rows, create a roster-accuracy verification case. Tell the tester to look at the latest MLB transactions and verify roster accuracy against the current roster update.\n"
        f"- Return only CSV text with the exact headers and no markdown fences.\n\n"
        f"Game testing reference guide:\n{testing_guide or 'Not provided.'}\n\n"
        f"Title YAML context:\n{yaml_text or 'Not provided.'}\n\n"
        f"Workbook rows from `New This Build`:\n{rows_to_prompt_block(rows)}\n"
    )


def strip_code_fences(text: str) -> str:
    cleaned = text.strip().replace("\ufeff", "")
    cleaned = re.sub(r"^```(?:csv)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def parse_csv_response(text: str) -> list[dict[str, str]]:
    cleaned = strip_code_fences(text)
    if not cleaned:
        raise RuntimeError("LLM returned an empty response.")
    reader = csv.DictReader(io.StringIO(cleaned))
    if reader.fieldnames != EXPECTED_HEADERS:
        raise RuntimeError(f"Unexpected CSV headers: {reader.fieldnames}")
    rows: list[dict[str, str]] = []
    for row in reader:
        rows.append({header: clean(row.get(header, "")) for header in EXPECTED_HEADERS})
    return rows


def split_reference_tokens(value: str) -> list[str]:
    return [part.strip() for part in re.split(r"[\n\r;,|]+", clean(value)) if part.strip()]


def is_bug_reference(value: str) -> bool:
    token = value.strip()
    if not token:
        return False
    if re.match(r"https?://", token, flags=re.IGNORECASE):
        return True
    if re.fullmatch(r"(?:CB|BUG|MLB|SDS|TS|TR)-\d+", token, flags=re.IGNORECASE):
        return True
    if re.fullmatch(r"\d{5,}", token):
        return True
    return False


def split_bug_references(value: str) -> tuple[str, list[str]]:
    bug_refs: list[str] = []
    context_refs: list[str] = []
    seen_bug_refs: set[str] = set()

    for token in split_reference_tokens(value):
        if is_bug_reference(token):
            key = token.casefold()
            if key not in seen_bug_refs:
                bug_refs.append(token)
                seen_bug_refs.add(key)
        else:
            context_refs.append(token)

    return ", ".join(bug_refs), context_refs


def append_notes_bullets(notes: str, bullets: list[str]) -> str:
    cleaned_notes = clean(notes)
    cleaned_bullets = [clean(item) for item in bullets if clean(item)]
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


def append_labeled_notes_bullets(notes: str, label: str, bullets: list[str]) -> str:
    cleaned_bullets = [clean(item) for item in bullets if clean(item)]
    if not cleaned_bullets:
        return clean(notes)

    cleaned_notes = clean(notes)
    existing = cleaned_notes.casefold()
    lines = [cleaned_notes] if cleaned_notes else []
    for item in cleaned_bullets:
        bullet = f"- {label}: {item}"
        if bullet.casefold() not in existing:
            lines.append(bullet)
            existing += f"\n{bullet.casefold()}"
    return "\n".join(lines).strip()


def normalize_subsection_name(value: str) -> str:
    cleaned = clean(value)
    key = re.sub(r"[\s/_-]+", "", cleaned).casefold()
    aliases = {
        "functional": "Functional",
        "functionality": "Functional",
        "artui": "Art/UI",
        "ui": "Art/UI",
        "art": "Art/UI",
        "assets": "Art/UI",
        "artassets": "Art/UI",
        "uinavigation": "Art/UI",
        "animation": "Animation",
        "anim": "Animation",
        "presentation": "Presentation/VFX",
        "presentationcamera": "Presentation/VFX",
        "presentationvfx": "Presentation/VFX",
        "vfx": "Presentation/VFX",
        "gameplay": "Gameplay",
        "audio": "Audio",
        "audiocommentary": "Audio",
        "commentary": "Audio",
        "performance": "Performance",
        "stability": "Stability",
        "general": "General",
    }
    return aliases.get(key, "")


def extract_game_mode_context(text: str) -> list[str]:
    value = text.casefold()
    contexts: list[str] = []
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


def split_context_refs(context_refs: list[str]) -> tuple[list[str], list[str]]:
    mode_refs: list[str] = []
    other_refs: list[str] = []
    seen_modes: set[str] = set()

    for item in context_refs:
        if normalize_subsection_name(item):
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


def infer_subsection(text: str) -> str:
    value = text.lower()
    explicit = normalize_subsection_name(text)
    if explicit:
        return explicit
    checks = [
        ("Functional", ["roster update", "transactions", "roster accuracy", "player data"]),
        ("Stability", ["crash", "assert", "hang", "freeze", "softlock", "deadlock", "stuck", "disconnect"]),
        ("Performance", ["performance", "fps", "frame", "stutter", "hitch", "lag", "loading", "memory"]),
        ("Audio", ["audio", "pxp", "commentary", "sound", "music", "pa announcer"]),
        ("Presentation/VFX", ["presentation", "vfx", "fx", "scene", "camera", "props", "batting view", "dof", "overlay"]),
        ("Animation", ["animation", "anim", "motion", "pose", "stance", "swing", "celebration"]),
        ("Gameplay", ["gameplay", "batting", "pitcher", "pitching", "runner", "runners", "fielding", "throw", "catch"]),
        ("Art/UI", ["art", "ui", "menu", "nav", "button", "footer", "popup", "screen", "options", "export", "logo", "texture", "asset", "actionshot", "character", ".tga", "uniform", "equipment", "scan", "mural", "card", "pack", "glove"]),
    ]
    for name, terms in checks:
        if any(term in value for term in terms):
            return name
    return "General"


def infer_platform_context(text: str) -> str:
    value = text.lower()
    if any(term in value for term in ["pc", "steam"]):
        return "PC"
    return "any platform"


def build_preconditions(section: str, notes: str) -> str:
    value = section.lower()
    platform_context = infer_platform_context(notes)
    build_text = (
        f"MLB The Show 26 {platform_context} build is updated"
        if platform_context != "any platform"
        else "MLB The Show 26 build is updated on any platform"
    )
    notes_value = notes.lower()
    if is_roster_update_text(notes):
        return f"{build_text} and the tester has the latest official MLB transactions available for reference."
    if any(term in notes_value for term in ["equipment", "batting glove", "fielding glove", "loadout", "equip"]):
        return f"{build_text} and the user can access RTTS equipment flows plus Diamond Dynasty or Co-Op equipment and loadout screens."
    if "diamond dynasty" in notes_value:
        return f"{build_text} and the user can access Diamond Dynasty and the affected live-content screens."
    if "franchise" in notes_value:
        return f"{build_text} and the user can access the affected Franchise flow or screen."
    if "rtts" in notes_value or "road to the show" in notes_value:
        return f"{build_text} and the user has an RTTS save that can reach the affected flow."
    if "presentation" in value:
        return f"{build_text} and the user can trigger the affected presentation or camera flow."
    if "audio" in value:
        return f"{build_text}, audio is enabled, and the affected gameplay or menu scenario is reachable."
    if "art" in value or "ui" in value:
        return f"{build_text} and the user can access the affected asset, player, equipment, or content screen."
    if "co-op" in notes_value or "online" in notes_value:
        return f"{build_text} and any required online or service state is available."
    return f"{build_text} and the user can reach the affected mode or screen."


def normalize_output_row(row: dict[str, str], allow_subsection_inference: bool = False) -> dict[str, str]:
    normalized = {header: clean(row.get(header, "")) for header in EXPECTED_HEADERS}
    original_section = normalized["Section"]
    notes = normalized["Notes"]
    bug_refs, context_refs = split_bug_references(normalized["References"])
    context_mode_refs, other_context_refs = split_context_refs(context_refs)
    mode_context = extract_game_mode_context(f"{original_section} {notes}")
    section = normalize_subsection_name(original_section)
    if not section and allow_subsection_inference:
        section = infer_subsection(f"{original_section} {notes}")
    if not section:
        section = "General"
    normalized["Section"] = section
    normalized["References"] = bug_refs
    normalized["Notes"] = append_notes_bullets(notes, other_context_refs)
    if original_section and not normalize_subsection_name(original_section):
        normalized["Notes"] = append_labeled_notes_bullets(normalized["Notes"], "Game mode/context", [original_section])
    normalized["Notes"] = append_labeled_notes_bullets(normalized["Notes"], "Game mode/context", context_mode_refs)
    normalized["Notes"] = append_labeled_notes_bullets(normalized["Notes"], "Game mode/context", mode_context)
    normalized["Preconditions"] = build_preconditions(section, notes)
    roster_text = " ".join([normalized["Title"], normalized["Notes"], normalized["References"], original_section])
    if is_roster_update_text(roster_text):
        normalized["Section"] = "Functional"
        normalized["Title"] = "Verify latest MLB transactions match roster update accuracy"
        normalized["Preconditions"] = build_preconditions(normalized["Section"], roster_text)
        normalized["Steps"] = build_roster_update_steps()
        normalized["Expected Result"] = build_roster_update_expected()
        normalized["Notes"] = append_labeled_notes_bullets(
            normalized["Notes"],
            "Roster verification guidance",
            [ROSTER_TRANSACTION_GUIDANCE],
        )
    return normalized


def normalize_output_rows(rows: list[dict[str, str]], allow_subsection_inference: bool = False) -> list[dict[str, str]]:
    return [normalize_output_row(row, allow_subsection_inference) for row in rows]


def build_roster_update_steps() -> str:
    return "\n".join(
        [
            "1. Open the latest official MLB transactions before testing.",
            "2. Open the affected roster update content in MLB The Show 26.",
            "3. Compare player team assignments, call-ups, options, injured-list/status changes, and other row-specific player data.",
            "4. Confirm the in-game roster accurately reflects the latest MLB transactions for the affected players or teams.",
        ]
    )


def build_steps(section: str, notes: str = "") -> str:
    if is_roster_update_text(notes):
        return build_roster_update_steps()
    value = section.lower()
    if "presentation" in value:
        return "\n".join(
            [
                "1. Enter the affected mode or camera flow.",
                "2. Trigger the scene or presentation.",
                "3. Let it play through once, then back out and re-enter.",
                "4. Check adjacent transitions for missing or repeated moments.",
            ]
        )
    if "audio" in value:
        return "\n".join(
            [
                "1. Enter the affected mode or gameplay situation.",
                "2. Trigger the audio or commentary event.",
                "3. Repeat after backing out or changing state.",
                "4. Listen for missing, wrong, duplicated, or lingering audio.",
            ]
        )
    if "art" in value or "ui" in value:
        return "\n".join(
            [
                "1. Open the affected screen, asset, item, or UI flow.",
                "2. Verify the updated art, labels, focus, or visual behavior.",
                "3. Back out and re-enter the area.",
                "4. Check for placeholder, stale, incorrect, or misaligned visuals.",
            ]
        )
    if "animation" in value:
        return "\n".join(
            [
                "1. Enter the affected flow or gameplay situation.",
                "2. Trigger the animation or motion update.",
                "3. Repeat once from a clean state.",
                "4. Confirm animation timing, pose, and transitions look correct.",
            ]
        )
    if "performance" in value:
        return "\n".join(
            [
                "1. Enter the affected flow or scenario.",
                "2. Perform the action that previously caused performance concern.",
                "3. Repeat once after backing out or changing state.",
                "4. Watch for frame drops, hitching, long loading, or responsiveness issues.",
            ]
        )
    if "stability" in value:
        return "\n".join(
            [
                "1. Enter the affected flow or scenario.",
                "2. Trigger the condition that previously caused instability.",
                "3. Repeat once after backing out or changing state.",
                "4. Confirm there is no crash, hang, softlock, disconnect, or blocked state.",
            ]
        )
    if "gameplay" in value:
        return "\n".join(
            [
                "1. Enter the gameplay situation tied to this change.",
                "2. Trigger the condition once in a normal case.",
                "3. Repeat in an edge case or unusual timing case.",
                "4. Confirm gameplay resolves correctly.",
            ]
        )
    return "\n".join(
        [
            "1. Enter the affected mode or screen.",
            "2. Trigger the updated flow.",
            "3. Back out and repeat once.",
            "4. Check nearby behavior for regressions.",
        ]
    )


def build_roster_update_expected() -> str:
    return "Roster data matches the latest MLB transactions, with correct player team assignments, status, and roster accuracy for the affected update."


def build_expected(section: str, notes: str = "") -> str:
    if is_roster_update_text(notes):
        return build_roster_update_expected()
    value = section.lower()
    if "presentation" in value:
        return "The sequence plays once with correct timing, camera framing, and presentation elements, with no missing, repeated, or mistimed moments."
    if "audio" in value:
        return "The correct audio or commentary plays at the correct time with no missing lines, duplicate lines, or lingering audio."
    if "art" in value or "ui" in value:
        return "The updated art, UI, asset, labels, focus, and visual behavior appear correctly with no placeholder, stale, incorrect, or misaligned content."
    if "animation" in value:
        return "The animation plays with correct timing, pose, and transitions, with no missing, broken, or incorrect motion."
    if "performance" in value:
        return "The flow remains responsive with no noticeable frame drops, hitching, long loading, or performance regression."
    if "stability" in value:
        return "The flow remains stable with no crash, hang, softlock, disconnect, or blocked state."
    if "gameplay" in value:
        return "Gameplay resolves correctly in both normal and edge cases with no incorrect outcomes or side effects."
    return "The updated flow works as intended and nearby behavior remains stable with no regression."


def clearer_title(note: str, section: str) -> str:
    value = re.sub(r"Integrate Mainline CL #\d+:\s*", "", note, flags=re.IGNORECASE).strip()
    lower = value.lower()
    if "live upcoming pack art" in lower or "live pack art" in lower:
        return "Verify live pack art displays correctly"
    if "shop" in lower and "odds" in lower:
        return "Verify Shop pack odds match the updated card rarity"
    if "dof barely noticeable" in lower:
        return "Verify batting view depth of field is visually noticeable"
    if "character :" in lower:
        name = value.split("Character :", 1)[-1].strip()
        return f"Verify updated player asset loads for {name}"
    if is_roster_update_text(value):
        return "Verify latest MLB transactions match roster update accuracy"
    if "texture" in lower:
        return "Verify updated textures appear correctly"
    if "actionshot" in lower or "action shot" in lower:
        return "Verify updated actionshot art appears correctly"
    if "trafficcone" in lower or "hrdchain" in lower or "pres props" in lower:
        return "Verify new presentation props appear correctly"
    if "servoy" in lower:
        return "Verify shared servoy types remain locked and stable"
    if "stub amounts" in lower or "commas" in lower:
        return "Verify large stub values display with commas"
    if "equipment updates" in lower or "equipment ui" in lower:
        return "Verify equipment content and UI update correctly in RTTS and Diamond Dynasty / Co-Op"
    if any(term in lower for term in ["gloves", "glove", "fielding glove", "batting gloves"]):
        return "Verify new equipment items appear correctly in RTTS and Diamond Dynasty / Co-Op"
    if "mural card" in lower or "card art" in lower:
        return "Verify updated card art appears correctly"
    if "mustache hair update" in lower or "new scan" in lower:
        return "Verify updated player likeness loads correctly"
    if "ui export" in lower:
        return "Verify UI export changes appear correctly in game"
    if "art" in section.lower() or "asset" in section.lower():
        return "Verify updated art and assets appear correctly"
    if "diamond dynasty" in section.lower():
        return "Verify Diamond Dynasty flow behaves correctly"
    if "ui" in section.lower():
        return "Verify UI navigation and display behavior are correct"
    return "Verify updated flow behaves correctly"


def fallback_rows(source_rows: list[dict[str, str]], exclude_cb_rows: bool) -> list[dict[str, str]]:
    output: list[dict[str, str]] = []
    for row in source_rows:
        if should_ignore_fix_list_row(row):
            continue
        if exclude_cb_rows and row_has_cb_bug_reference(row):
            continue
        issue = row["Issue #"]
        notes = row["Description"]
        owner = row["Programmer/Artist"]
        if owner == "--------------":
            owner = ""
        section = infer_subsection(notes)
        references, reference_context = split_bug_references(issue)
        reference_mode_context, other_reference_context = split_context_refs(reference_context)
        mode_context = extract_game_mode_context(notes)
        all_mode_context = reference_mode_context + mode_context
        output.append(
            {
                "Section": section,
                "Title": clearer_title(notes, section),
                "Template": "Test Case (Steps)",
                "Type": "Regression",
                "Priority": "Medium",
                "Preconditions": build_preconditions(section, notes),
                "Steps": build_steps(section, notes),
                "Expected Result": build_expected(section, notes),
                "References": references,
                "Notes": append_labeled_notes_bullets(append_notes_bullets(notes, other_reference_context), "Game mode/context", all_mode_context),
                "Owner": owner,
            }
        )
    return dedupe_rows(output)


def dedupe_rows(rows: list[dict[str, str]], allow_subsection_inference: bool = False) -> list[dict[str, str]]:
    seen: set[tuple[str, str]] = set()
    deduped: list[dict[str, str]] = []
    for row in rows:
        normalized_row = normalize_output_row(row, allow_subsection_inference)
        key = (normalized_row["Title"].lower(), normalized_row["Notes"].lower())
        if key in seen:
            continue
        seen.add(key)
        deduped.append(normalized_row)
    return deduped


def filter_cb_output_rows(rows: list[dict[str, str]]) -> tuple[list[dict[str, str]], int]:
    kept_rows: list[dict[str, str]] = []
    ignored_count = 0
    for row in rows:
        if row_has_cb_bug_reference(row):
            ignored_count += 1
            continue
        kept_rows.append(row)
    return kept_rows, ignored_count


def write_csv(rows: list[dict[str, str]], path: Path) -> None:
    with path.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=EXPECTED_HEADERS)
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    payload = read_payload()
    source_path = Path(payload["sourcePath"])
    exclude_cb_rows = True
    source_rows = load_rows(source_path)
    rows, ignored_non_actionable_source_rows, ignored_cb_source_rows = filter_source_rows(source_rows, exclude_cb_rows)
    yaml_text = load_title_context(payload)
    template = load_prompt_template(payload)
    testing_guide = load_game_testing_reference_guide()
    prompt = build_prompt(payload, rows, yaml_text, template, testing_guide)

    if payload.get("mode") == "preview_prompt":
        print(json.dumps({"success": True, "prompt": prompt}))
        return

    llm_error = None
    ai_usage: dict[str, Any] | None = None
    output_rows: list[dict[str, str]] | None = None

    try:
        llm_result = generate_text_with_usage(prompt, max_output_tokens=6000, temperature=0.2)
        ai_usage = llm_result.get("usage")
        llm_response = llm_result.get("text", "")
        output_rows = dedupe_rows(normalize_output_rows(parse_csv_response(llm_response)))
    except Exception as exc:  # noqa: BLE001
        llm_error = str(exc)
        output_rows = normalize_output_rows(fallback_rows(rows, exclude_cb_rows), True)

    output_rows, ignored_cb_output_rows = filter_cb_output_rows(output_rows)

    output_dir = Path(payload.get("outputDirectory") or source_path.parent)
    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / f"{source_path.stem}_TestRail_Import_Clean.csv"
    write_csv(output_rows, output_path)

    result = {
        "success": True,
        "csv_path": str(output_path),
        "row_count": len(output_rows),
        "source_row_count": len(source_rows),
        "ignored_source_row_count": ignored_non_actionable_source_rows + ignored_cb_source_rows,
        "ignored_non_actionable_source_row_count": ignored_non_actionable_source_rows,
        "ignored_cb_source_row_count": ignored_cb_source_rows,
        "ignored_cb_output_row_count": ignored_cb_output_rows,
        "used_fallback": bool(llm_error),
        "llm_error": llm_error,
        "ai_usage": ai_usage or {"usedAi": False, "error": llm_error},
        "title_yaml_path": payload.get("titleYamlPath") or str(bundled_path("title_configs/mlb26.yaml")),
        "prompt_template_path": payload.get("promptTemplatePath") or str(bundled_path("prompts/fix_list_build_prompt.txt")),
        "testing_guide_path": str(bundled_path("prompts/game_testing_reference_guide.txt")),
    }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
