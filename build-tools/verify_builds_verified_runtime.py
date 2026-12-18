#!/usr/bin/env python3
"""Verify the compiled Jira export -> TestRail import path without external APIs.

Both executables receive only a temporary loopback URL. The primary import uses
the CSV written by jira_export.exe with an old saved mapping that omits Builds
Verified and Times in Confirmation. Nonblank counts bypass verification, while
blank and whitespace-only counts keep excluding verified platforms.
"""

import argparse
import copy
import csv
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import traceback
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


APP_ROOT = Path(__file__).resolve().parents[1]
WORK = APP_ROOT / "build" / "patch-work" / "testrun-app-1.0.35-confirmation-count"
CLASS_FIELD = "customfield_10011"
PLATFORM_FIELD = "customfield_10933"
VERIFIED_FIELD = "customfield_11113"
COUNT_FIELD = "customfield_10608"
CLASS_COLUMN = "Custom field (Class)"
PLATFORM_COLUMN = "Custom field (Platform)"
VERIFIED_COLUMN = "Builds Verified"
COUNT_COLUMN = "Times in Confirmation"
COUNTER_REF = "CB-90000"
BLANK_COUNT_MEMBERSHIP = {
    "CB-26414": ["PS5"],
    "CB-22781": ["NSW"],
    COUNTER_REF: ["XBX"],
}
COUNTED_MEMBERSHIP = {
    "CB-26414": ["PS5"],
    "CB-22781": ["NSW"],
    COUNTER_REF: ["XBS/XBX"],
    "CB-90001": ["PS5"],
    "CB-90002": ["PC"],
    "CB-90003": ["NSW"],
    "CB-90004": ["XBS", "XBX"],
}


class VerificationError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise VerificationError(message)


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def make_issue(key, summary, bug_class, platforms, verified, prior_count=None):
    fields = {
        "summary": summary,
        "status": {"name": "Open"},
        "priority": {"name": "High"},
        "description": "Steps to reproduce: open the affected mode.",
        CLASS_FIELD: {"value": bug_class},
        PLATFORM_FIELD: [{"value": value} for value in platforms],
        VERIFIED_FIELD: [{"value": value} for value in verified],
    }
    if prior_count is not None:
        fields[COUNT_FIELD] = prior_count
    return {"key": key, "fields": fields}


ISSUES = [
    make_issue(
        "CB-26414", "Offline PS5 confirmation fixture", "A",
        ["PS5", "Xbox Series X", "PC"], ["Xbox Series X", "PC"],
    ),
    make_issue(
        "CB-22781", "Offline Switch confirmation fixture", "A",
        ["PS5", "Nintendo Switch", "Xbox Series X"],
        ["PS5", "Xbox Series X"],
    ),
    make_issue(
        COUNTER_REF, "Offline prior-confirmation counter fixture", "B",
        ["Xbox Series S", "Xbox Series X"], ["Xbox Series S"], 3,
    ),
    make_issue(
        "CB-90001", "Offline fully verified low-frequency PS5 fixture", "A",
        ["PS5"], ["PS5"], 1,
    ),
    make_issue(
        "CB-90002", "Offline fully verified low-frequency PC fixture", "A",
        ["PC"], ["PC"], 2,
    ),
    make_issue(
        "CB-90003", "Offline fully verified low-frequency Switch fixture", "A",
        ["Nintendo Switch"], ["Nintendo Switch"], 3,
    ),
    make_issue(
        "CB-90004", "Offline fully verified zero-count Xbox fixture", "A",
        ["Xbox Series S", "Xbox Series X"], ["Xbox Series S", "Xbox Series X"], 0,
    ),
    make_issue(
        "CB-90005", "Offline fully verified whitespace-count fixture", "A",
        ["PS5", "PC", "Nintendo Switch", "Xbox Series S", "Xbox Series X"],
        ["PS5", "PC", "Nintendo Switch", "Xbox Series S", "Xbox Series X"], " \t ",
    ),
]
ISSUES_BY_KEY = {issue["key"]: issue for issue in ISSUES}


class MockState:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests = []
        self.next_section = 3000
        self.next_case = 4000
        self.next_entry = 5000

    def record(self, request):
        with self.lock:
            self.requests.append(request)
        return request

    def assign_id(self, request, kind):
        with self.lock:
            attribute = "next_" + kind
            value = getattr(self, attribute) + 1
            setattr(self, attribute, value)
            request["responseId"] = value
        return value

    def snapshot(self):
        with self.lock:
            return copy.deepcopy(self.requests)


def make_handler(state):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def send_json(self, status, data):
            body = json.dumps(data).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            parsed = urlsplit(self.path)
            if parsed.path == "/rest/api/2/search":
                query = parse_qs(parsed.query)
                fields = [field for field in query.get("fields", [""])[0].split(",") if field]
                state.record({
                    "service": "jira", "method": "GET", "endpoint": parsed.path,
                    "maxResults": query.get("maxResults", [""])[0],
                    "startAt": query.get("startAt", [""])[0],
                    "requestedFields": fields,
                })
                if query.get("maxResults") == ["0"]:
                    self.send_json(200, {"total": len(ISSUES), "issues": []})
                    return
                start = int(query.get("startAt", ["0"])[0])
                limit = int(query.get("maxResults", ["100"])[0])
                selected = copy.deepcopy(ISSUES[start:start + limit])
                # Jira honors the fields query. Omitting Builds Verified from the
                # export request must therefore produce an empty CSV value.
                for issue in selected:
                    issue["fields"] = {
                        key: value for key, value in issue["fields"].items()
                        if key in fields
                    }
                self.send_json(200, {"total": len(ISSUES), "issues": selected})
                return

            prefix = "/index.php?/api/v2/"
            if self.path.startswith(prefix):
                endpoint = self.path[len(prefix):]
                state.record({"service": "testrail", "method": "GET", "endpoint": endpoint})
                if endpoint.startswith("get_project/"):
                    self.send_json(200, {"id": 1, "name": "Offline Project"})
                elif endpoint == "get_case_fields" or endpoint.startswith("get_sections/"):
                    self.send_json(200, [])
                else:
                    self.send_json(404, {"error": "Unexpected TestRail GET: " + endpoint})
                return

            state.record({"service": "unexpected", "method": "GET", "endpoint": self.path})
            self.send_json(404, {"error": "Unexpected GET: " + self.path})

        def do_POST(self):
            prefix = "/index.php?/api/v2/"
            try:
                size = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(size).decode("utf-8"))
            except (ValueError, UnicodeDecodeError) as exc:
                state.record({"service": "unexpected", "method": "POST", "endpoint": self.path})
                self.send_json(400, {"error": "Invalid JSON body: " + str(exc)})
                return
            if not self.path.startswith(prefix):
                state.record({
                    "service": "unexpected", "method": "POST",
                    "endpoint": self.path, "body": body,
                })
                self.send_json(404, {"error": "Unexpected POST: " + self.path})
                return

            endpoint = self.path[len(prefix):]
            request = state.record({
                "service": "testrail", "method": "POST",
                "endpoint": endpoint, "body": body,
            })
            if endpoint.startswith("add_plan/"):
                request["responseId"] = 1001
                self.send_json(200, {"id": 1001})
            elif endpoint.startswith("add_suite/"):
                request["responseId"] = 2001
                self.send_json(200, {"id": 2001})
            elif endpoint.startswith("add_section/"):
                self.send_json(200, {"id": state.assign_id(request, "section")})
            elif endpoint.startswith("add_case/"):
                self.send_json(200, {"id": state.assign_id(request, "case")})
            elif endpoint.startswith("add_plan_entry/"):
                entry_id = state.assign_id(request, "entry")
                self.send_json(200, {"id": entry_id, "runs": [{"id": entry_id + 10000}]})
            else:
                self.send_json(404, {"error": "Unexpected TestRail POST: " + endpoint})

    return Handler


@contextmanager
def loopback_server():
    state = MockState()
    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(state))
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield "http://127.0.0.1:" + str(server.server_port), state
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def run_exe(exe, arguments, timeout):
    env = os.environ.copy()
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        env.pop(key, None)
    env["NO_PROXY"] = "127.0.0.1,localhost"
    env["no_proxy"] = env["NO_PROXY"]
    try:
        return subprocess.run(
            [str(exe), *arguments], cwd=str(APP_ROOT), env=env,
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace", timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise VerificationError(f"{exe.name} exceeded the {timeout}s timeout") from exc


def json_lines(output):
    values = []
    for line in output.splitlines():
        try:
            value = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(value, dict):
            values.append(value)
    return values


def process_tail(process):
    return {"exitCode": process.returncode,
            "stdoutTail": process.stdout[-4000:], "stderrTail": process.stderr[-2000:]}


def csv_text(headers, rows):
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=headers, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue()


def import_csv(exe, csv_content, base_url, temporary_dir, label, timeout):
    input_path = temporary_dir / (label + ".json")
    input_path.write_text(json.dumps({
        "testrailConfig": {
            "url": base_url + "/", "username": "offline-user",
            "password": "offline-password", "projectId": 1, "suiteId": "",
        },
        "csvContent": csv_content,
        "platformMappings": {},
        "options": {
            "createTestPlan": True, "groupByPlatform": True,
            "customTestRunName": "Offline Builds Verified",
        },
    }), encoding="utf-8")
    return run_exe(exe, [str(input_path)], timeout)


def check_import_success(process, requests, label, expected_membership):
    objects = json_lines(process.stdout)
    success = next((item for item in reversed(objects) if item.get("success") is True), None)
    require(process.returncode == 0 and success is not None,
            label + " compiled importer failed: " + json.dumps(process_tail(process)))
    require(all(item["service"] == "testrail" for item in requests),
            label + " used an unexpected API path")

    case_posts = [item for item in requests
                  if item["method"] == "POST" and item["endpoint"].startswith("add_case/")]
    run_posts = [item for item in requests
                 if item["method"] == "POST" and item["endpoint"].startswith("add_plan_entry/")]
    require(len(case_posts) == len(expected_membership),
            f"{label}: expected {len(expected_membership)} add_case POSTs, got {len(case_posts)}")
    cases_by_ref = {item["body"].get("refs"): item.get("responseId") for item in case_posts}
    require(set(cases_by_ref) == set(expected_membership),
            f"{label}: wrong TestRail case refs: {cases_by_ref}")
    require(len(set(cases_by_ref.values())) == len(expected_membership),
            f"{label}: duplicate or missing mock case IDs")
    refs_by_id = {value: key for key, value in cases_by_ref.items()}

    expected_groups = {
        (platform, ISSUES_BY_KEY[ref]["fields"][CLASS_FIELD]["value"])
        for ref, platforms in expected_membership.items() for platform in platforms
    }
    actual_groups = set()
    membership = {ref: set() for ref in expected_membership}
    for item in run_posts:
        body = item["body"]
        name = body.get("name", "")
        platform = name.split(" Class ", 1)[0]
        bug_class = name.split(" Class ", 1)[-1].split(" ", 1)[0]
        group = (platform, bug_class)
        require(group in expected_groups and " Class " in name,
                f"{label}: unexpected platform run name: {name!r}")
        require(group not in actual_groups, f"{label}: duplicate platform/class run: {group}")
        actual_groups.add(group)
        require(body.get("include_all") is False and body.get("case_ids"),
                f"{label}: run does not specify explicit case_ids: {body}")
        for case_id in body["case_ids"]:
            require(case_id in refs_by_id,
                    f"{label}: run {name!r} includes unknown case ID {case_id}")
            ref = refs_by_id[case_id]
            require(ISSUES_BY_KEY[ref]["fields"][CLASS_FIELD]["value"] == bug_class,
                    f"{label}: run {name!r} has a case with the wrong class: {ref}")
            membership[refs_by_id[case_id]].add(platform)

    actual = {ref: sorted(platforms) for ref, platforms in membership.items()}
    require(actual == expected_membership,
            f"{label}: wrong platform membership: expected {expected_membership}, got {actual}")
    require(actual_groups == expected_groups,
            f"{label}: wrong platform/class groups: expected {expected_groups}, got {actual_groups}")
    require(len(run_posts) == len(expected_groups),
            f"{label}: expected exactly {len(expected_groups)} platform runs")
    require(success.get("data", {}).get("run_count") == len(expected_groups),
            f"{label}: importer did not report {len(expected_groups)} created runs")
    return {
        "exitCode": process.returncode,
        "caseIdsByRef": cases_by_ref,
        "runMembershipByRef": actual,
        "reportedRunCount": success["data"]["run_count"],
        "apiRequestCount": len(requests),
        "apiPostBodies": [
            {"endpoint": item["endpoint"], "responseId": item.get("responseId"),
             "body": item["body"]}
            for item in requests if item["method"] == "POST"
        ],
    }


def check_rejected_import(exe, content, base_url, temporary_dir, label, timeout, state):
    before = len(state.snapshot())
    process = import_csv(exe, content, base_url, temporary_dir, label, timeout)
    api_calls = len(state.snapshot()) - before
    errors = [str(item["error"]) for item in json_lines(process.stdout)
              if isinstance(item.get("error"), str)]
    message = " | ".join(errors)
    result = {"exitCode": process.returncode, "apiCalls": api_calls, "errors": errors}
    require(api_calls == 0,
            f"{label}: unsafe import made {api_calls} API calls before rejecting the CSV")
    require(process.returncode != 0 and errors,
            f"{label}: compiled importer did not fail clearly: {process_tail(process)}")
    lowered = message.lower()
    if label == "missing-builds-verified":
        require("builds verified" in lowered and
                any(word in lowered for word in ("missing", "required", "include")),
                f"{label}: error did not identify the missing Builds Verified column: {message}")
    else:
        require((("no eligible cases" in lowered and "builds verified" in lowered) or
                 "verified platforms" in lowered) and
                ("no testrail runs" in lowered or "no test rail runs" in lowered),
                f"{label}: error did not explain that no eligible cases or TestRail runs remain: {message}")
    return result


def verify(jira_exe, testrail_exe, timeout, report):
    for exe in (jira_exe, testrail_exe):
        require(exe.is_file(), "Compiled executable is missing: " + str(exe))
    report["executables"] = {
        "jiraExport": {"path": str(jira_exe), "sha256": sha256_file(jira_exe)},
        "testrailImport": {"path": str(testrail_exe), "sha256": sha256_file(testrail_exe)},
    }
    saved_mappings = {CLASS_FIELD: CLASS_COLUMN, PLATFORM_FIELD: PLATFORM_COLUMN}
    report["savedMappings"] = saved_mappings

    with tempfile.TemporaryDirectory(prefix="testrun-builds-verified-") as temp_name:
        temporary_dir = Path(temp_name)
        with loopback_server() as (base_url, state):
            process = run_exe(jira_exe, [
                base_url, "offline-user", "offline-token", "project = CB",
                str(temporary_dir), "jira-export.csv", json.dumps(saved_mappings),
            ], timeout)
            export_result = next(
                (item for item in reversed(json_lines(process.stdout)) if "success" in item), None
            )
            require(process.returncode == 0 and export_result and export_result.get("success") is True,
                    "Compiled Jira exporter failed: " + json.dumps(process_tail(process)))
            export_path = temporary_dir / "jira-export.csv"
            require(export_path.is_file(), "Jira exporter did not write its CSV")
            content = export_path.read_text(encoding="utf-8-sig")
            reader = csv.DictReader(io.StringIO(content))
            headers = reader.fieldnames or []
            rows = list(reader)
            require(headers.count(VERIFIED_COLUMN) == 1,
                    "Exported CSV does not contain exactly one Builds Verified column")
            require(headers.count(COUNT_COLUMN) == 1,
                    "Exported CSV does not contain exactly one Times in Confirmation column")
            require(len(rows) == len(ISSUES), "Exported CSV does not contain all mock issues")
            by_key = {row.get("Key"): row for row in rows}
            require(set(by_key) == set(ISSUES_BY_KEY),
                    "Exported CSV has unexpected issue keys")
            for ref, issue in ISSUES_BY_KEY.items():
                value = ", ".join(item["value"] for item in issue["fields"][VERIFIED_FIELD])
                require(by_key[ref].get(VERIFIED_COLUMN) == value,
                        f"Exporter lost Builds Verified for {ref}: {by_key[ref].get(VERIFIED_COLUMN)!r}")
                count = issue["fields"].get(COUNT_FIELD)
                expected_count = "" if count is None else str(count)
                require(by_key[ref].get(COUNT_COLUMN) == expected_count,
                        f"Exporter lost Times in Confirmation for {ref}: expected {expected_count!r}, "
                        f"got {by_key[ref].get(COUNT_COLUMN)!r}")
            searches = [item for item in state.snapshot() if item["service"] == "jira"]
            batches = [item for item in searches if item.get("maxResults") != "0"]
            require(len(searches) == 2 and len(batches) == 1 and
                    {VERIFIED_FIELD, COUNT_FIELD}.issubset(batches[0]["requestedFields"]),
                    "Compiled Jira exporter did not request both verification and confirmation fields")
            report["jiraExport"] = {
                "exitCode": process.returncode, "issueCount": export_result.get("issueCount"),
                "csvSha256": hashlib.sha256(export_path.read_bytes()).hexdigest(),
                "headers": headers, "rows": rows, "searchRequests": searches,
            }

            before = len(state.snapshot())
            process = import_csv(
                testrail_exe, content, base_url, temporary_dir, "exported-csv", timeout
            )
            report["actualExportImport"] = check_import_success(
                process, state.snapshot()[before:], "actual exported CSV", COUNTED_MEMBERSHIP
            )

            # Any nonblank count keeps low-frequency bugs in confirmation,
            # including numeric zero. Exercise all count values on each platform.
            counted_refs = set(COUNTED_MEMBERSHIP) - {"CB-26414", "CB-22781"}
            report["confirmationCountImports"] = {}
            for count in (0, 1, 2, 3):
                count_rows = [dict(row) for row in rows]
                for row in count_rows:
                    if row["Key"] in counted_refs:
                        row[COUNT_COLUMN] = str(count)
                before = len(state.snapshot())
                process = import_csv(
                    testrail_exe, csv_text(headers, count_rows), base_url, temporary_dir,
                    "confirmation-count-" + str(count), timeout,
                )
                report["confirmationCountImports"][str(count)] = check_import_success(
                    process, state.snapshot()[before:], f"confirmation count {count}",
                    COUNTED_MEMBERSHIP,
                )

            # Empty and whitespace-only counts restore normal Builds Verified
            # exclusions. Fully verified low-frequency fixtures must disappear.
            blank_rows = [dict(row) for row in rows]
            for index, row in enumerate(blank_rows):
                row[COUNT_COLUMN] = "" if index % 2 == 0 else " \t "
            before = len(state.snapshot())
            process = import_csv(
                testrail_exe, csv_text(headers, blank_rows), base_url, temporary_dir,
                "blank-confirmation-counts", timeout,
            )
            report["blankConfirmationCountsImport"] = check_import_success(
                process, state.snapshot()[before:], "blank/whitespace confirmation counts",
                BLANK_COUNT_MEMBERSHIP,
            )

            missing_headers = [header for header in headers if header != VERIFIED_COLUMN]
            missing_content = csv_text(missing_headers, [
                {key: value for key, value in row.items() if key != VERIFIED_COLUMN}
                for row in rows
            ])
            all_verified_rows = [dict(row) for row in rows]
            for row in all_verified_rows:
                row[VERIFIED_COLUMN] = row[PLATFORM_COLUMN]
                row[COUNT_COLUMN] = ""
            all_verified_content = csv_text(headers, all_verified_rows)
            report["rejectedImports"] = {}
            report["rejectedImports"]["missingBuildsVerified"] = check_rejected_import(
                testrail_exe, missing_content, base_url, temporary_dir,
                "missing-builds-verified", timeout, state,
            )
            report["rejectedImports"]["allPlatformsVerified"] = check_rejected_import(
                testrail_exe, all_verified_content, base_url, temporary_dir,
                "all-platforms-verified", timeout, state,
            )
            for row in all_verified_rows:
                row[COUNT_COLUMN] = " \t "
            report["rejectedImports"]["allPlatformsVerifiedWhitespaceCounts"] = check_rejected_import(
                testrail_exe, csv_text(headers, all_verified_rows), base_url, temporary_dir,
                "all-platforms-verified-whitespace-counts", timeout, state,
            )
    report["success"] = True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jira-exe", type=Path, default=APP_ROOT / "Base/exe/jira_export.exe")
    parser.add_argument("--testrail-exe", type=Path, default=APP_ROOT / "Base/exe/testrail_import.exe")
    parser.add_argument("--output", type=Path, default=WORK / "runtime-validation.json")
    parser.add_argument("--timeout", type=int, default=90, help="Per executable invocation, seconds")
    args = parser.parse_args()
    output = args.output.resolve()
    report = {
        "schemaVersion": 1,
        "verifier": "compiled-builds-verified-runtime",
        "checkedAtUtc": datetime.now(timezone.utc).isoformat(),
        "success": False,
    }
    try:
        verify(args.jira_exe.resolve(), args.testrail_exe.resolve(), args.timeout, report)
    except Exception as exc:
        report["error"] = str(exc)
        report["traceback"] = traceback.format_exc()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"success": report["success"], "output": str(output),
                      "error": report.get("error")}, ensure_ascii=False))
    return 0 if report["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
