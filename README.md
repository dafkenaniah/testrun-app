# TestRun App

TestRun App (PlayStation QA Automation Suite) automates Jira CSV export, TestRail imports, smoke plans, Fix List builds, QA task/test-design CSV drafting, and time-savings tracking.

This clean source starts from the current **1.0.41** Windows runtime, including MLB27 title context, platform/run filtering, import previews, BOB setup, and shared AI relay support. The original underlying Windows package version was 1.0.2; the effective patch version was 1.0.41. Baseline identities are recorded in [docs/windows-baseline.json](docs/windows-baseline.json). Saved profiles, credentials, logs, usage databases, Windows binaries, and old Git history are excluded.

Current release: **1.0.50**. PlayGo is retired from new smoke runs on every platform. Full smoke has 57 eligible checks, with five Automation Viewer and one PlayGo exclusion. See [the PlayGo handoff](release/NO-PLAYGO-1.0.50-HANDOFF.md).

Every TestRail creation flow displays selectable result links with **Copy** and **Open** buttons in its tab. See [the links handoff](release/TESTRAIL-LINKS-1.0.49-HANDOFF.md).

**Build Smoke Checks** offers the regular full suite without Automation Viewer checks and a separate MLB27 Tech Test suite with **15 active checks**. DD Play vs CPU and DD Play with Friends repeat in CLE, LAD, MIL, and TB; the other seven checks run once per platform. Preview verifies the exact checks before creating platform runs. See [the coverage correction handoff](release/TECH-TEST-SMOKE-SCOPE-1.0.48-HANDOFF.md).

Dashboard time values display whole seconds and stay inside responsive cards; stored savings retain their precision. See [the display release handoff](release/DASHBOARD-DISPLAY-1.0.46-HANDOFF.md).

The RMI tab supports comments in Notes and one eligible PS5-first run membership per bug. **TestRail Import → Add to Existing Plan** uses the regular import's class/platform grouping and selected filters, reuses suite cases and matching existing runs, and adds only missing memberships or runs while preserving existing tests and results. Preview shows exact destination runs and suite sections. See [the grouping release handoff](release/PLATFORM-GROUPING-1.0.45-HANDOFF.md) for validation and distribution status.

## Mac download

Download **mac-arm64** for an Apple Silicon Mac or **mac-x64** for an Intel Mac from the [private Releases page](https://github.sie.sony.com/kedavis/TestRun-App/releases).

Extract the ZIP, keep its files together, then right-click **Install TestRun App.command** and choose **Open**. The installer copies the app into your personal Applications folder, signs it locally, checks the bundled report runtime, and launches it. Enter Jira, TestRail, and any optional AI settings in the app. No Python or Node.js install is needed to use the downloaded package.

See [Mac installation](docs/MAC-INSTALL.md) for requirements and validation limits.

## Development

Install Node.js and Python 3.9 or later, then run:

```bash
npm ci
npm start
```

Development Python dependencies: `requests`, `openpyxl`, `PyYAML`, and `urllib3`.

Build both self-contained Mac ZIPs from Windows or Mac:

```bash
npm run build:mac:all
```

For one processor, run `npm run build-mac -- arm64` or `npm run build-mac -- x64`. Build results and SHA-256 files appear in `dist/`.

The Mac package uses the Windows renderer and portable Python helpers. It stores settings, report output, temporary inputs, and its analytics database outside the app bundle. From 1.0.43, **Mac Updates** installs the separate Mac channel from the shared patch server; older builds need the full Mac package first.
