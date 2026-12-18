"""Export or prepare RMI CSVs with complete Jira comments and one run per bug."""
import csv
import io
import json
from pathlib import Path
import re
import sys
from datetime import datetime
import requests
from jira_fields import jira_field_text
from testrail_import import normalize_steps_for_testrail, has_confirmation_count

JIRA_BASE = "https://jira.sds.ship.scea.com/jira"
RMI_JQL = 'project = "Console Bugs" AND type = "PSS QA Bug" AND status = "Requires more info" AND NOT summary ~ "xr"'
FIELDS = "summary,description,customfield_10933,customfield_10011,customfield_11113,customfield_10608,status,priority,assignee,created"
HEADERS = ["Key", "Summary", "Steps to Reproduce", "Notes", "Platform", "Class",
           "Status", "Priority", "Assignee", "Created", "Builds Verified", "Times in Confirmation"]


def body_text(value):
    if isinstance(value, str):
        return value.strip()
    if not isinstance(value, dict):
        return ""
    if value.get("type") == "text":
        return str(value.get("text", ""))
    if value.get("type") == "hardBreak":
        return "\n"
    text = "".join(body_text(item) for item in value.get("content", []))
    return text + ("\n" if value.get("type") in {"paragraph", "heading", "listItem"} else "")


def platform_codes(value):
    text = str(value or "").lower()
    codes = []
    patterns = {
        "PS5": r"\bps5\b|\bplaystation\s*5\b",
        "XBS": r"\bxbs\b|\b(?:xbox\s+)?series\s+s\b",
        "XBX": r"\bxbx\b|\b(?:xbox\s+)?series\s+x\b",
        "NS2": r"\bns2\b|\b(?:nintendo\s+)?switch\s*2\b",
        "NSW": r"\bnsw\b|\b(?:nintendo\s+)?switch\b(?!\s*2\b)",
        "PC": r"\b(?:pc|windows|steam)\b",
        "PS4": r"\bps4\b|\bplaystation\s*4\b",
        "XB1": r"\bxb1\b|\bxbox\s+one\b",
    }
    for code, pattern in patterns.items():
        if re.search(pattern, text):
            codes.append(code)
    xbox_text = re.sub(r"\bxbox\s+(?:series\s+[sx]|one)\b", "", text)
    if (re.search(r"\bxb2\b|\bxbox\b", xbox_text)
            or re.search(r"\bseries\s+[sx]\s*[/&+|]\s*[sx]\b", text)):
        codes = list(dict.fromkeys(codes + ["XBS", "XBX"]))
    return codes


def primary_run(row):
    affected = platform_codes(row.get("Platform"))
    verified = [] if has_confirmation_count(row.get("Times in Confirmation")) else platform_codes(row.get("Builds Verified"))
    eligible = [code for code in affected if code not in verified]
    if "PS5" in eligible:
        return "PS5"
    if "XBS" in eligible and "XBX" in eligible:
        return "XBS/XBX"
    for code in ["XBS", "XBX", "NS2", "NSW", "PC", "PS4", "XB1"]:
        if code in eligible:
            return code
    return ""


def combine_notes(*values):
    return "\n\n".join(dict.fromkeys(str(value).strip() for value in values if str(value or "").strip()))


def parse_csv(content, require_verified=False):
    reader = csv.DictReader(io.StringIO(str(content or "").lstrip("\ufeff")))
    headers = reader.fieldnames or []
    normalized = {re.sub(r"[^a-z0-9]", "", header.lower()): header for header in headers}
    aliases = {
        "Key": ["key", "issuekey", "references", "refs"],
        "Summary": ["summary", "title"],
        "Steps to Reproduce": ["stepstoreproduce", "description", "steps"],
        "Notes": ["notes", "comments", "comment"],
        "Platform": ["platform", "platforms", "customfieldplatform", "customfield10933"],
        "Class": ["class", "customfieldclass", "customfield10011"],
        "Builds Verified": ["buildsverified", "customfieldbuildsverified", "customfield11113"],
        "Times in Confirmation": ["timesinconfirmation", "customfieldtimesinconfirmation", "customfield10608"],
    }
    mapping = {name: next((normalized[a] for a in names if a in normalized), "") for name, names in aliases.items()}
    if not mapping["Key"]:
        raise ValueError("The RMI CSV must contain Key or Issue Key.")
    if require_verified and not mapping["Builds Verified"]:
        raise ValueError("Prepare this CSV on the RMI tab to read Builds Verified before importing.")
    by_key = {}
    for index, source in enumerate(reader, 2):
        if not any(str(v or "").strip() for v in source.values()):
            continue
        row = {name: str(source.get(mapping.get(name) or name, "") or "").strip() for name in HEADERS}
        key = row["Key"].upper()
        if not re.fullmatch(r"[A-Z][A-Z0-9]+-\d+", key):
            raise ValueError(f"Row {index} needs one valid Jira bug key.")
        row["Key"] = key
        # The Reports app's older RMI CSV used this column for its latest comment.
        legacy_comment = source.get(normalized.get("expectedresult", ""), "")
        if legacy_comment:
            row["Notes"] = combine_notes(row["Notes"], "Legacy RMI comment:\n" + legacy_comment.strip())
        if key in by_key:
            previous = by_key[key]
            for field in ["Platform", "Builds Verified"]:
                previous[field] = ", ".join(dict.fromkeys(
                    value.strip() for value in (previous[field] + ", " + row[field]).split(",") if value.strip()))
            previous["Notes"] = combine_notes(previous["Notes"], row["Notes"])
            for field in HEADERS:
                if not previous[field]:
                    previous[field] = row[field]
        else:
            by_key[key] = row
    if not by_key:
        raise ValueError("The RMI CSV has no bugs.")
    return list(by_key.values())


class Jira:
    def __init__(self, config):
        if str(config.get("baseUrl", "")).rstrip("/") != JIRA_BASE:
            raise ValueError("Save the MLB Jira Base URL in Jira Export settings.")
        key = str(config.get("apiKey", "")).strip()
        if not key:
            raise ValueError("Save your Jira API Key in Jira Export settings.")
        self.headers = {"Authorization": "Bearer " + key, "Accept": "application/json"}

    def get(self, endpoint, params=None):
        response = requests.get(JIRA_BASE + "/rest/api/2/" + endpoint, headers=self.headers,
                                params=params, timeout=45, allow_redirects=False)
        if response.status_code != 200:
            raise ValueError(f"Jira lookup failed (HTTP {response.status_code}). No export was prepared.")
        return response.json()

    def comments(self, key):
        comments, start = [], 0
        while True:
            page = self.get("issue/" + key + "/comment", {"startAt": start, "maxResults": 100})
            items = page.get("comments", [])
            comments.extend(items)
            start += len(items)
            if start >= page.get("total", start):
                break
            if not items:
                raise ValueError("Jira comments pagination stopped before all comments were read.")
        def comment_time(comment):
            try:
                return datetime.fromisoformat(comment["created"].replace("Z", "+00:00")).timestamp()
            except (KeyError, ValueError):
                return 0
        blocks = []
        for comment in sorted(comments, key=comment_time):
            text = body_text(comment.get("body")).strip()
            if text:
                author = jira_field_text(comment.get("author")) or "Unknown author"
                blocks.append(f"{author} — {comment.get('created', '')}\n{text}")
        return "Jira comments:\n\n" + "\n\n".join(blocks) if blocks else "Jira comments: No comments visible to the reporting account."


def issue_row(issue, notes, uploaded=None):
    fields = issue.get("fields", {})
    original = uploaded or {}
    description = original.get("Steps to Reproduce") or body_text(fields.get("description"))
    normalized = normalize_steps_for_testrail(description)
    return {
        "Key": issue["key"].upper(), "Summary": original.get("Summary") or fields.get("summary", ""),
        "Steps to Reproduce": normalized["steps"],
        "Notes": combine_notes(normalized["notes"], original.get("Notes"), notes),
        "Platform": jira_field_text(fields.get("customfield_10933")),
        "Class": jira_field_text(fields.get("customfield_10011")),
        "Status": jira_field_text(fields.get("status")), "Priority": jira_field_text(fields.get("priority")),
        "Assignee": jira_field_text(fields.get("assignee")) or "Unassigned",
        "Created": str(fields.get("created", ""))[:10],
        "Builds Verified": jira_field_text(fields.get("customfield_11113")),
        "Times in Confirmation": jira_field_text(fields.get("customfield_10608")),
    }


def csv_text(rows):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=HEADERS)
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue()


def preview(rows):
    return [{"key": row["Key"], "summary": row["Summary"], "platforms": row["Platform"],
             "run": primary_run(row), "notes": row["Notes"],
             "skipReason": "" if primary_run(row) else
                 ("All affected platforms are verified." if platform_codes(row["Platform"])
                  else "No recognized affected platform. Check the Jira Platform field.")}
            for row in rows]


def prepare(payload):
    jira = Jira(payload.get("jiraConfig", {}))
    rows = []
    if payload.get("mode") == "upload":
        for uploaded in parse_csv(payload.get("csvContent")):
            issue = jira.get("issue/" + uploaded["Key"], {"fields": FIELDS})
            rows.append(issue_row(issue, jira.comments(issue["key"]), uploaded))
    elif payload.get("mode") == "export":
        start = 0
        while True:
            page = jira.get("search", {"jql": RMI_JQL, "fields": FIELDS, "startAt": start, "maxResults": 100})
            issues = page.get("issues", [])
            for issue in issues:
                rows.append(issue_row(issue, jira.comments(issue["key"])))
            start += len(issues)
            if start >= page.get("total", start):
                break
            if not issues:
                raise ValueError("Jira pagination stopped before all RMI bugs were read.")
    else:
        raise ValueError("Choose Export RMI Bugs or Upload RMI CSV.")
    if not rows:
        raise ValueError("No Requires More Info bugs were found.")
    # A moved Jira reference or a paginated search may repeat a canonical key.
    rows = parse_csv(csv_text(rows), require_verified=True)
    content = csv_text(rows)
    file_path = ""
    if payload.get("mode") == "export":
        directory = Path(payload.get("outputDirectory") or "").expanduser()
        if not str(payload.get("outputDirectory") or "").strip():
            raise ValueError("Choose an export folder.")
        directory.mkdir(parents=True, exist_ok=True)
        target = directory / ("rmi_bugs_" + datetime.now().strftime("%Y%m%d_%H%M%S_%f") + ".csv")
        target.write_text(content, encoding="utf-8-sig", newline="")
        file_path = str(target.resolve())
    return {"success": True, "csvContent": content, "filePath": file_path,
            "totalBugs": len(rows), "rows": preview(rows)}


def main():
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            result = prepare(json.load(source))
    except ValueError as error:
        result = {"success": False, "error": str(error)}
    except (KeyError, requests.RequestException, OSError, IndexError):
        # Network exceptions can include request details; never echo credentials.
        result = {"success": False, "error": "RMI preparation failed. Check the CSV, Jira connection, and output folder; no TestRail content was created."}
    print(json.dumps(result))
    return 0 if result["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
