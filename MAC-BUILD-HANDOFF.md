# TestRun Mac workspace

User request: pull TestRun-App from Sony GitHub, build its Mac version, keep the source in a separate Desktop workspace, and put the app on the Desktop.

Repository: https://github.sie.sony.com/kedavis/TestRun-App  
Workspace: `/Users/kenneth.davis/Desktop/TestRun-App`  
Fetched branch: `main`, commit `a09f2bf` (TestRun 1.0.41).  
Target Mac: Apple Silicon (`arm64`), macOS 12 or later.

The source has been fetched and GitHub authentication is working. Local Mac corrections are uncommitted for review: complete ASAR verification, native SIE helper discovery, SSD metadata handling, product executable/helper branding, and a Mac Updates button opening GitHub Releases. Windows launcher regressions pass.

The packaged UI and actual bundled Python prompt preview passed with MLB27 context, TestRail project 250, ten tabs, and native BOB/report bridges. External requests were blocked for the passing fixture. An actual bundle launch exposed the original Electron executable naming bug. Executable/helper branding was corrected and the final native Desktop launch passed: ten tabs, Mac Updates, and settings under `~/Library/Application Support/playstation-qa-automation-suite/config`.

Desktop app: `/Users/kenneth.davis/Desktop/TestRun App.app`. The app includes its interpreter and dependencies and will run without the SSD. Source is local; `dist` and `build/mac/downloads` link to `/Volumes/Extreme SSD/Armored Suits/TestRun-App` to conserve Mac disk space. Keep the SSD connected when rebuilding or accessing ZIPs.

Build: `npm ci`, `npm test`, `python3 -m unittest discover -s tests -p 'test_mac_package.py'`, then `npm run build:mac -- arm64`. The matching runtime can run `scripts/verify-mac-app.cjs` against the packaged app for an isolated UI/Python check; see its header. Verification artifacts live under `build/mac`.

Mac updates currently come from the repository's Releases page. Windows executable patches are disabled on Mac. No source or release has been pushed to GitHub by this task. The separate Desktop MLB Reports Suite app was preserved.

## Builds Verified update (local Mac 1.0.42)

Jira preview and CSV export now share required field selection and multi-select formatting for Builds Verified (`customfield_11113`) and Times in Confirmation (`customfield_10608`). Duplicate saved CSV column labels cannot shadow the required field. Both mappings appear on the Jira Export tab with older saved settings.

The original Times in Confirmation behavior is explicitly preserved at the user's direction: when that field is populated, low-frequency bugs remain eligible for repeat confirmation on verified platforms. Otherwise verified platforms are excluded during CSV processing and rechecked when creating runs. Platform matching is shared for combined Xbox labels, XB2, PS5, NS2/NSW, and PC.

Run `python3 -m unittest discover -s tests -p 'test_builds_verified.py'` with requests installed. Set `TESTRUN_BASE_PATH` to a packaged app's `Contents/Resources/Base` to test those exact helpers instead. Nine offline regressions cover export/preview consistency, old mappings, partial/all verification, Xbox variants, platform filters, empty eligibility, and the preserved repeat-confirmation exception. No live TestRail creation is used by these tests.

The signed 1.0.42 app is now installed on the Desktop. Packaged helper regressions and the packaged UI check passed, including the required Jira field rows. The app was restarted to load the new UI. The prior 1.0.41 bundle is preserved at `build/mac/previous-1.0.41.app`; user settings and history are outside the bundles. See `build/mac/builds-verified-1.0.42-receipt.json`.

Mac Python launches now use `-B` (including analytics and BOB setup) and disable bytecode writes in the report environment, protecting the bundle signature. Installer dependency checks also use `-B`. Signature verification passed after the packaged helper tests and real prompt preview. When testing packaged helpers manually, use `python3 -B -s` to avoid modifying signed resources.

## RMI release (1.0.43, November 19, 2026)

Both Windows and Mac RMI patches are published to the shared patch server. Mac now uses the separate `testrun-app-mac` channel from **Mac Updates**. Older Mac builds need the full 1.0.43 package to enable this updater. History and rollback backups are stored in the profile's `mac-updates` directory; BOB reads the same history.

The Desktop app has been replaced with signed 1.0.43, updated through the real server client, verified, and reopened. The previous 1.0.42 app is preserved at `build/mac/previous-1.0.42.app`. Settings and generated data were preserved.

The RMI tab exports Jira RMI bugs or prepares uploaded CSVs, includes all visible comments in Notes, and previews one eligible platform per unique bug. TestRail import creates one case and one run membership per bug, prioritizing eligible PS5. The existing Builds Verified and populated Times in Confirmation rules apply. Preparation and import track successful counts and actual elapsed time; buttons have hover help.

Final Mac GUI fixtures passed with eleven tabs, safe Notes rendering, duplicate merging, two cases in two runs, duplicate-click protection, and tracking. The real hosted updater passed payload, history, rollback-backup, and repeat-install checks. Deep strict signature verification passed, and the actual packaged BOB status reports zero missing patches.

See [the release handoff](release/RMI-1.0.43-HANDOFF.md) for patch identities, hashes, runtime provenance, evidence, and the pending AWS durable backup. Windows runtime execution was checked under Wine, not on a native Windows machine. Live Jira/TestRail writes were not part of QC. No changes have been pushed to GitHub.

## Existing-plan platform grouping (1.0.45, November 20, 2026)

**TestRail Import → Add to Existing Plan** accepts a CSV and an active plan link, infers a single existing suite, and follows the selected class/platform grouping, filters, exclusions, verified-build and repeat-confirmation rules. Preview shows exact run destinations and suite sections. It creates one suite case per bug, reuses existing cases and compatible class/platform runs, and adds only missing memberships. Existing tests/results are preserved. RMI retains its separate PS5-first rule. Counts distinguish bugs, new/reused cases, actual memberships, and new/updated runs; time savings credit only actual new-run setup and assignments.

The 1.0.45 patches rebase only the reviewed frontend files, package version, and Python helper on the hash-verified published 1.0.44 payloads. See [the release handoff](release/PLATFORM-GROUPING-1.0.45-HANDOFF.md).

## Dashboard display (1.0.46, November 20, 2026)

The dashboard rounds displayed savings to whole seconds while retaining stored precision. Statistics stay inside responsive cards and usage rows wrap readable action names and values. Both channels rebase on their exact published 1.0.45 payloads. See [the display handoff](release/DASHBOARD-DISPLAY-1.0.46-HANDOFF.md) for visual checks, updater receipts and distribution status.

## Tech Test smoke checks (1.0.48, November 22, 2026)

Build Smoke Checks supports full smoke without Automation Viewer and dedicated Tech Test suite 290299 with 15 active checks: DD Play vs CPU and DD Play with Friends in each of CLE, LAD, MIL, and TB, plus seven general checks once per platform. Earlier duplicates are archived and excluded from new runs. Generated source references, repeated-results notes, and the King of the Hill note have been removed. The additional Uniform Checks section is on hold. Shared suite metadata ships as a flat Python module compatible with existing Mac updater validation. See [the coverage correction handoff](release/TECH-TEST-SMOKE-SCOPE-1.0.48-HANDOFF.md).

## TestRail creation links (1.0.49, November 22, 2026)

All six TestRail creation flows show selectable plan, suite, run, and returned
new-case links with Copy/Open controls. Partial creation results provide review
links. The patch changes the frontend and BOB guide, retaining each platform's
launcher, credentials, gateway sign-in, Python helpers, and ROI behavior. See
[the links handoff](release/TESTRAIL-LINKS-1.0.49-HANDOFF.md).

## Retired PlayGo smoke check (1.0.50, November 22, 2026)

The active and legacy smoke helpers exclude C21168135 and PlayGo titles/sections
on every platform. The live MLB27 full-smoke preview has 57 eligible checks,
five Automation Viewer exclusions, and one PlayGo exclusion. Tech Test retains
15 checks. Both patched Python helpers use the existing bundled runtime route;
no launcher or compiled-helper replacement is needed. See
[the PlayGo handoff](release/NO-PLAYGO-1.0.50-HANDOFF.md).

The existing Mac logs showed ENOSPC during settings saving. Settings writes now use a temporary file and rename so a failed write retains the prior file. Logging failure does not crash startup or error handling. Jira/TestRail settings screens now report failed persistence accurately.

The three old Mac build backups were archived with `ditto` to `/Volumes/Extreme SSD/Armored Suits/TestRun-App/Archived Mac build backups`. Every regular file and symlink was compared against its ZIP before removing the local build copies. Local restoration pointers and `build/mac/archived-old-builds-2026-11-20.json` preserve their locations and hashes. User settings, reports, and unrelated Desktop content were retained.
