# MLB Reports Patch Guide

This repo ships desktop fixes through the ROI dashboard patch server. For team distribution, patch reads are public: the app must be able to check, download, and report patch status without a patch token. Only patch upload/admin actions should require the patch admin token.

## Current Online Patch

Current live Reports patch:

```text
mlb-reports-lite-1.0.31-h2h-cl-resolution
```

Local Lite bundle:

```text
dist-updated/mlb-reports-lite-1.0.31-h2h-cl-resolution.patch.zip
```

Expected Lite bundle SHA256:

```text
05c8851e009b4ef4f253334e24edaff87181ac82fbacc309b5712482b40e73e1
```

Local Reports App bundle:

```text
dist-updated/report-app-1.0.31-h2h-cl-resolution.patch.zip
```

Expected Reports App bundle SHA256:

```text
4cc111d6a3065f0fa3c9e1d09f8b707b8852126501da149b27051a4343fd5b6d
```

Previous required Reports patch:

```text
mlb-reports-lite-1.0.30-roi-launch-recovery
```

The live patch server is:

```text
https://d2g6ecyqtt65xu.cloudfront.net/
```

Local restore bundle with this patch:

```text
aws/roi-dashboard/.deploy/restore-20260714-priority-count-tokenless/roi-dashboard-restore-20260715-roi-time-calibration-dev-cost.zip
```

Expected restore bundle SHA256:

```text
fbaaab5f7c8a040d51c4180f570bb2a6386ca6705d6b9d794777593e256ee037
```

The patch must be registered for both app identities:

```text
mlb-reports-lite
report-app
```

It should also resolve through aliases such as:

```text
mlb-reports-suite
reports-lite
Report App
MLB Reports Lite
```

Current live dashboard behavior:

```text
Jira Email Report manual time: 20 minutes per action
TestRail Report manual time: 30 minutes per action
Cumulative ROI net values: gross labor/capacity value minus OpenAI development cost plus AI runtime cost
Annual ROI app-level live tally is directly below the summary cards and includes 10%, 25%, and 50% redeployment value columns
Annual ROI live redeployment explanation is in the Business Formula window
Projection app-level table includes 10%, 25%, and 50% redeployment value columns
Capacity scenario labels use Base ROI, 10% Redeployment, 25% Redeployment, 50% Redeployment, and 100% Redeployment
TestRail reports use live TestRail status labels; fallback status id 6 is On Hold, not In Progress
Generate Full Dashboard excludes TestRail runs, suites, plan entries, and displayed plan sources whose titles contain mock or compliance
Generate Full Dashboard uses class = TRC for the TRC created-bugs section, defaults the EOD subject to Detailed EOD Report, and adds a same-day NCP PC bugs section from labels = NCP plus the Jira PC platform field
Generate Full Dashboard merges open TestRail plans with plans created during the report day, so same-day Smoke Check and Confirmation runs remain listed after their plans are completed
Head-to-Head report preflights the saved Confluence token and tells the user to add Confluence Token in Settings before launching the report
Head-to-Head report falls back to the pasted Confluence display URL when REST title/CQL lookups fail and gives clearer permission diagnostics
Head-to-Head resolves renamed tracker pages by their unique CL number within the linked Confluence space when the URL title is stale
Head-to-Head reports dynamically preserve all platform columns for 1v1, 2v2, and 3v3, including both non-captain users on each 3v3 team
Head-to-Head AI subject text is placed in the Outlook subject field and removed from the email body
Head-to-Head reports use a clean built-in summary when the AI key is missing or rejected; API errors are not placed in the email
Bug Reports and Daily Operations share an MLB27 switch that forces Jira queries to year = 2027 while leaving default queries unchanged when off
Priority has a separately saved MLB27 JQL, uses the pageId from that JQL for prior-day Confluence history, and keeps MLB26/MLB27 snapshots separate
Priority report briefs list recently added keys once without duplicating AI text, active bugs are split into A and B tables, and closed/removed bugs are listed with Jira details
Functional distribution list is automatically added to CC for Priority, Blocker, and Head-to-Head tracker reports only
```

## Rules

- `/patches/plan`, `/patches/download`, and `/patches/report` must work without `x-api-key` or `x-patch-token`.
- `/api/patches/plan`, `/api/patches/download`, and `/api/patches/report` must also work without a token.
- `/patches/upload` remains admin-token protected.
- Do not reuse `ROI_TELEMETRY_TOKEN` as the patch token.
- Client patch token source should stay limited to `PATCH_SERVER_TOKEN` or `telemetry.patchToken`, and empty token must be valid for reads.
- Runtime patches that change `resources/app.asar` require an app restart after install.

## What A Reports Patch Should Contain

For a runtime fix, the patch usually copies:

```text
resources/app.asar
resources/Base/<changed python file>.py
resources/Base/exe/<rebuilt exe>.exe
```

The current 1.0.31 patch copies:

```text
resources/Base/generate_h2h_report.py
resources/Base/exe/generate_h2h_report.exe
```

## Patch Manifest Requirements

`patch.json` should include:

```json
{
  "schemaVersion": 1,
  "target": {
    "appId": "mlb-reports-lite",
    "aliases": [
      "report-app",
      "Report App",
      "mlb-reports",
      "MLB Reports",
      "mlb-reports-suite",
      "com.mlb.reports-suite",
      "MLB Reports Suite",
      "mlb-reports-suite-updater",
      "reports-lite",
      "Reports Lite",
      "MLB Reports Lite",
      "report-app-lite"
    ]
  },
  "identifiers": {
    "appFolder": "ReportsLite",
    "appId": "mlb-reports-lite",
    "safeForInAppButton": true,
    "requiresRestart": false
  }
}
```

When forcing the same patch to the Reports App identity, the online patch index should also contain a `report-app` entry for the same `patchId`.

## Build And Validate Locally

Compile changed Python files when a patch changes Python. The current 1.0.31 patch changes Head-to-Head Confluence page resolution.

```powershell
python -m py_compile Base\generate_h2h_report.py
pyinstaller --onefile --distpath "Base\exe" --workpath "build\temp" --specpath "build" --name "generate_h2h_report" "Base\generate_h2h_report.py"
```

Check changed JavaScript:

```powershell
node --check frontend\scripts\main.js
node --check frontend\scripts\app-config.js
node --check frontend\scripts\bug-reports.js
node --check frontend\scripts\daily-updates.js
```

For dashboard HTML changes, extract the inline script and check it:

```powershell
node -e "const fs=require('fs'); const html=fs.readFileSync('aws/roi-dashboard/dashboard/index.html','utf8'); const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]); fs.writeFileSync('build/roi-dashboard-index-script-check.js', scripts.join('\n'), 'utf8');"
node --check build\roi-dashboard-index-script-check.js
```

Check the patch ZIP hash:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath "dist-updated\mlb-reports-lite-1.0.31-h2h-cl-resolution.patch.zip"
```

Build patch ZIPs with a ZIP API that explicitly writes POSIX entry names. Do not use PowerShell `Compress-Archive` for runtime patch bundles; on Windows it can store backslashes, while the app client resolves manifest paths with forward slashes.

```powershell
@'
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

source = Path(r"dist-updated\mlb-reports-lite-1.0.31-h2h-cl-resolution")
output = Path(f"{source}.patch.zip")
with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
    for file_path in sorted(path for path in source.rglob("*") if path.is_file()):
        archive.write(file_path, file_path.relative_to(source).as_posix())
'@ | python -
```

Inspect the ZIP entries. They must use forward slashes, not Windows backslashes:

```powershell
tar -tf "dist-updated\mlb-reports-lite-1.0.31-h2h-cl-resolution.patch.zip"
```

Required entries:

```text
patch.json
payload/resources/Base/generate_h2h_report.py
payload/resources/Base/exe/generate_h2h_report.exe
```

## Publish Online

Preferred upload path:

1. Open Universal Patcher.
2. Select the patch folder containing `patch.json`.
3. Use ROI patch server:

```text
https://d2g6ecyqtt65xu.cloudfront.net/
```

4. Enter the patch admin token from:

```text
aws/roi-dashboard/.deploy/roi-dashboard-outputs.json
```

5. Upload.
6. Confirm both `mlb-reports-lite` and `report-app` return the patch in the online plan.

If the upload path is not available, update the live server patch index under:

```text
/opt/roi-dashboard/patches/patch-index.json
```

and place the ZIP under both:

```text
/opt/roi-dashboard/patches/mlb-reports-lite/
/opt/roi-dashboard/patches/report-app/
```

Then restart:

```bash
systemctl restart roi-dashboard.service
```

## Online Verification

Run these from PowerShell. No token should be supplied.

Health:

```powershell
Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/health" -UseBasicParsing
```

Patch plans:

```powershell
Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/patches/plan?appId=mlb-reports-lite&installed=" -UseBasicParsing
Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/patches/plan?appId=report-app&installed=" -UseBasicParsing
Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/api/patches/plan?appId=report-app&installed=" -UseBasicParsing
```

The response should include:

```text
latestPatchId: mlb-reports-lite-1.0.31-h2h-cl-resolution
missingPatchIds: mlb-reports-lite-1.0.31-h2h-cl-resolution
```

Download and hash:

```powershell
$patchId = "mlb-reports-lite-1.0.31-h2h-cl-resolution"
$out = Join-Path $env:TEMP "$patchId.patch.zip"
Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/patches/download/report-app/$patchId" -UseBasicParsing -OutFile $out
Get-FileHash -Algorithm SHA256 -LiteralPath $out
```

The hash must be:

```text
4cc111d6a3065f0fa3c9e1d09f8b707b8852126501da149b27051a4343fd5b6d
```

Report callback:

```powershell
$patchId = "mlb-reports-lite-1.0.31-h2h-cl-resolution"
$body = @{
  eventId = "manual-verify-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
  occurredAt = (Get-Date).ToUniversalTime().ToString("o")
  appId = "report-app"
  appName = "Report App"
  patchId = $patchId
  status = "verification"
} | ConvertTo-Json

Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/patches/report" -Method POST -ContentType "application/json" -Body $body -UseBasicParsing
```

Expected response:

```json
{"ok":true}
```

## Live Client Simulation

Use the actual patch client against a disposable folder:

```powershell
$sim = Join-Path (Get-Location) "build\patch-live-tokenless-sim"
if (Test-Path $sim) { Remove-Item -LiteralPath $sim -Recurse -Force }
New-Item -ItemType Directory -Force -Path $sim | Out-Null
$env:SIM_APP_DIR = $sim

node -e "const path=require('path'); const fs=require('fs'); const client=require('./electron-src/patch-client'); const appDir=process.env.SIM_APP_DIR; client.checkAndInstallPatches({serverUrl:'https://d2g6ecyqtt65xu.cloudfront.net/', token:'', appId:'report-app', appName:'Report App', appVersion:'sim', environment:'live-tokenless-sim', appDir, onProgress:e=>console.log(e.status + ':' + e.patch.patchId)}).then(r=>{console.log(JSON.stringify(r)); const state=JSON.parse(fs.readFileSync(path.join(appDir,'.app-patcher.json'),'utf8')); console.log(JSON.stringify({statePatchIds:state.installedPatches.map(p=>p.patchId), hasAsar:fs.existsSync(path.join(appDir,'resources/app.asar')), hasBugReportPy:fs.existsSync(path.join(appDir,'resources/Base/generate_bug_report.py')), hasConfluencePy:fs.existsSync(path.join(appDir,'resources/Base/fetch_confluence_history.py')), hasBugReportExe:fs.existsSync(path.join(appDir,'resources/Base/exe/generate_bug_report.exe')), hasTestrailPy:fs.existsSync(path.join(appDir,'resources/Base/generate_testrail_suite_report.py')), hasTestrailExe:fs.existsSync(path.join(appDir,'resources/Base/exe/generate_testrail_suite_report.exe')), hasFullDashboardPy:fs.existsSync(path.join(appDir,'resources/Base/generate_full_dashboard.py')), hasFullDashboardExe:fs.existsSync(path.join(appDir,'resources/Base/exe/generate_full_dashboard.exe'))}));}).catch(err=>{console.error(err && err.stack || err); process.exit(1);});"
```

Expected:

```text
downloading:mlb-reports-lite-1.0.13-priority-count-tokenless-auto-patch
installing:mlb-reports-lite-1.0.13-priority-count-tokenless-auto-patch
installed:mlb-reports-lite-1.0.13-priority-count-tokenless-auto-patch
downloading:mlb-reports-lite-1.0.14-priority-closed-count-sync
installing:mlb-reports-lite-1.0.14-priority-closed-count-sync
installed:mlb-reports-lite-1.0.14-priority-closed-count-sync
downloading:mlb-reports-lite-1.0.15-priority-prior-day-baseline
installing:mlb-reports-lite-1.0.15-priority-prior-day-baseline
installed:mlb-reports-lite-1.0.15-priority-prior-day-baseline
downloading:mlb-reports-lite-1.0.16-roi-action-coverage
installing:mlb-reports-lite-1.0.16-roi-action-coverage
installed:mlb-reports-lite-1.0.16-roi-action-coverage
downloading:mlb-reports-lite-1.0.17-roi-time-calibration
installing:mlb-reports-lite-1.0.17-roi-time-calibration
installed:mlb-reports-lite-1.0.17-roi-time-calibration
downloading:mlb-reports-lite-1.0.18-testrail-status-name-sync
installing:mlb-reports-lite-1.0.18-testrail-status-name-sync
installed:mlb-reports-lite-1.0.18-testrail-status-name-sync
downloading:mlb-reports-lite-1.0.19-dashboard-testrail-source-filter
installing:mlb-reports-lite-1.0.19-dashboard-testrail-source-filter
installed:mlb-reports-lite-1.0.19-dashboard-testrail-source-filter
downloading:mlb-reports-lite-1.0.20-h2h-confluence-token-preflight
installing:mlb-reports-lite-1.0.20-h2h-confluence-token-preflight
installed:mlb-reports-lite-1.0.20-h2h-confluence-token-preflight
downloading:mlb-reports-lite-1.0.21-h2h-confluence-direct-url-fallback
installing:mlb-reports-lite-1.0.21-h2h-confluence-direct-url-fallback
installed:mlb-reports-lite-1.0.21-h2h-confluence-direct-url-fallback
downloading:mlb-reports-lite-1.0.22-detailed-eod-ncp-pc
installing:mlb-reports-lite-1.0.22-detailed-eod-ncp-pc
installed:mlb-reports-lite-1.0.22-detailed-eod-ncp-pc
downloading:mlb-reports-lite-1.0.23-mlb27-priority-report
installing:mlb-reports-lite-1.0.23-mlb27-priority-report
installed:mlb-reports-lite-1.0.23-mlb27-priority-report
downloading:mlb-reports-lite-1.0.24-dashboard-closed-plan-runs
installing:mlb-reports-lite-1.0.24-dashboard-closed-plan-runs
installed:mlb-reports-lite-1.0.24-dashboard-closed-plan-runs
downloading:mlb-reports-lite-1.0.25-functional-report-cc
installing:mlb-reports-lite-1.0.25-functional-report-cc
installed:mlb-reports-lite-1.0.25-functional-report-cc
downloading:mlb-reports-lite-1.0.26-h2h-captain-platforms
installing:mlb-reports-lite-1.0.26-h2h-captain-platforms
installed:mlb-reports-lite-1.0.26-h2h-captain-platforms
downloading:mlb-reports-lite-1.0.27-h2h-email-subject
installing:mlb-reports-lite-1.0.27-h2h-email-subject
installed:mlb-reports-lite-1.0.27-h2h-email-subject
downloading:mlb-reports-lite-1.0.28-h2h-3v3-ai-fallback
installing:mlb-reports-lite-1.0.28-h2h-3v3-ai-fallback
installed:mlb-reports-lite-1.0.28-h2h-3v3-ai-fallback
downloading:mlb-reports-lite-1.0.29-priority-brief-dedup
installing:mlb-reports-lite-1.0.29-priority-brief-dedup
installed:mlb-reports-lite-1.0.29-priority-brief-dedup
downloading:mlb-reports-lite-1.0.30-roi-launch-recovery
installing:mlb-reports-lite-1.0.30-roi-launch-recovery
installed:mlb-reports-lite-1.0.30-roi-launch-recovery
downloading:mlb-reports-lite-1.0.31-h2h-cl-resolution
installing:mlb-reports-lite-1.0.31-h2h-cl-resolution
installed:mlb-reports-lite-1.0.31-h2h-cl-resolution
```

## If CloudFront Returns 502 Or 503

Check the ALB target group:

```powershell
aws elbv2 describe-target-health --region us-west-2 --target-group-arn arn:aws:elasticloadbalancing:us-west-2:563535445231:targetgroup/mlb-roi-dashboard-tg/675b5dc467db8f86
```

The target must be healthy. If the target group is empty or unhealthy, restore or register an ROI dashboard instance, then verify:

```powershell
Invoke-WebRequest -Uri "https://d2g6ecyqtt65xu.cloudfront.net/health" -UseBasicParsing
```

Current restored ROI dashboard instance metadata is tracked in:

```text
aws/roi-dashboard/.deploy/roi-dashboard-outputs.json
```

## Common Failure Causes

- Patch plan works locally but not online: the ZIP was built but not uploaded or not registered in `/opt/roi-dashboard/patches/patch-index.json`.
- App says invalid patch token: online server still requires read auth. `requirePatchReadAuth` must return `{ ok: true }`.
- App sees no patch: the app ID or aliases are missing from the online index.
- Download hash mismatch: the online ZIP does not match the `sha256` stored in the patch index.
- `EBUSY ... unlink resources/app.asar` immediately after install starts: first inspect ZIP entry names with `AdmZip` or another ZIP API. A missing manifest path can trigger rollback, and rollback against the loaded archive can mask the real payload-path error as `EBUSY`. Patch entries must use `/`, never `\`.
- Linux restore package fails: ZIP entries used backslashes or `patch-index.json` has a UTF-8 BOM. Rebuild package entries with forward slashes and write JSON without BOM.
- Patch installs but app still shows old behavior: restart the desktop app so the patched `resources/app.asar` is loaded.
