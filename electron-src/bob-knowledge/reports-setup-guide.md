# MLB Reports Suite Setup Guide

This guide explains how to configure this Electron/Python reporting app for a new project, title, or team without carrying over MLB-specific assumptions or local secrets.

Use it with the existing root [README](../../README.md), [PATCH-GUIDE](../../PATCH-GUIDE.md), and `Base/credentials.example.env`.

## Diagrams

![Setup flow](images/setup-flow.svg)

![Config map](images/config-map.svg)

## What To Collect Before Setup

Collect these values before editing defaults or onboarding a new user.

| Area | Values to collect | Where it is used |
| --- | --- | --- |
| Product and team identity | Product name, window title, header text, organization name, support contact, theme colors | `electron-src/app-defaults.js`, Settings tab |
| Email defaults | Default To/CC recipients for report drafts | `reports.defaultEmailTo`, `reports.defaultEmailCc`, Settings tab |
| Jira | Jira base URL, project keys, issue types, field names, labels, remote-link app IDs, quick-report JQL, QA Task project/issue type | `integrations.jiraBaseUrl`, quick report cards, `Base/create_qa_task.py`, Full Cycle settings |
| Confluence | Base URL, priority page ID, priority space key, priority page title/URL, live issue page ID/title, H2H tracker URL examples | `integrations.*Confluence*`, `Base/fetch_confluence_history.py`, `Base/generate_live_issue_report.py`, `Base/generate_h2h_report.py` |
| TestRail | TestRail project ID, plan/run/suite examples, mode naming conventions, status names, reference report path if needed | `integrations.testrailProjectId`, `Base/testrail_mode_guide.yaml`, TestRail Reporting tab, Full Cycle tab |
| SharePoint and Excel | Attendance workbook URL, workbook access owner, expected date/total-hours columns | `credentials.attendanceWorkbookUrl`, Daily Dashboard |
| AI provider | Provider name, model, endpoint style, API key env var name, cost assumptions if ROI tracking is used | `ai.provider`, `ai.model`, `ai.apiKeyEnvVar`, `Base/google_ai.py`, ROI dashboard |
| ROI and patching | ROI telemetry endpoint, dashboard URL, patch app ID/name, patch server URL, patch aliases, patch admin owner | `telemetry.*`, `electron-src/patch-client.js`, `PATCH-GUIDE.md` |
| Distribution | App ID, product name, icon, target ZIP/installer naming, support instructions | `package.json`, `BUILD-AND-ZIP.bat`, `CLEAN-AND-BUILD.bat`, distribution readmes |
| Local runtime | Windows profile, VPN/internal network access, New Outlook, Excel, Python for development, Node/npm, PyInstaller | README install/build steps |

Do not start by changing credentials. First make the non-secret configuration correct, then have each user enter their own credentials locally.

## Plain-English Setup Checklist

Use this order for a normal user setup. Do not skip ahead to tokens until the links and IDs are correct.

1. Make sure the user is on VPN or the internal network required for Jira, Confluence, TestRail, SharePoint, and the AI gateway.
2. In the same Windows profile that will run the app, open Jira in a browser and confirm the user can see the target project and bugs.
3. Open Confluence in a browser and confirm the user can open the exact priority page, live issue page, and any Head-to-Head tracker page they will report from.
4. Open TestRail in a browser and confirm the user can open the target project, plans, runs, and suites.
5. Open the SharePoint attendance workbook in Excel if the dashboard will pull team hours.
6. Open the app, go to `Settings`, and fill in the non-secret fields first: `Branding`, `Workflow Defaults`, `Integrations`, and `AI Configuration`.
7. Fill in `Credentials` last: Jira API Key, Confluence Token, TestRail Email, TestRail Password, AI API Key, and Attendance Workbook URL.
8. Click `Save Settings`.
9. Close and reopen the app if credentials, integrations, or patches were changed.
10. Run one small validation report for each system before giving the app to the user.

For a one-user fix, use `Settings`. For a new title/team build, change `electron-src/app-defaults.js` so every new install starts with the right defaults. Never put real personal tokens into source files.

## Setup Value Map

This table is the short version of where each value comes from, where it goes, and how to prove it works.

| Value | Where to get it | Where to paste it for one user | Source default for a shipped build | Fast test |
| --- | --- | --- | --- | --- |
| Product name, header, organization, support email | Team lead, app owner, or project support contact | `Settings` -> `Branding` | `electron-src/app-defaults.js` -> `brand` | Restart app and confirm header/window text |
| Default email To/CC | Report owner or team distribution list owner | `Settings` -> `Workflow Defaults` | `electron-src/app-defaults.js` -> `reports.defaultEmailTo`, `reports.defaultEmailCc` | Generate a report and confirm Outlook draft recipients |
| Jira Base URL | Copy from the Jira browser address before `/browse/` or `/issues/` | `Settings` -> `Integrations` -> `Jira Base URL` | `electron-src/app-defaults.js` -> `integrations.jiraBaseUrl` | Run a small quick report |
| Jira API Key | Jira profile token page, internal tools flow, or Jira admin | `Settings` -> `Credentials` -> `Jira API Key` | Do not store in source; local env fallback is `JIRA_API_KEY` | Run a quick report with a JQL that returns known bugs |
| Quick report JQL | Jira issue search page after filters are correct | `Settings` -> `Quick Report Definitions` -> report `JQL` | `electron-src/app-defaults.js` -> `reports.cards[].query` | Click that report card and compare count to Jira |
| Confluence Base URL | Copy from a Confluence page before `/display/`, `/spaces/`, or `/pages/` | `Settings` -> `Integrations` -> `Confluence Base URL` | `electron-src/app-defaults.js` -> `integrations.confluenceBaseUrl` | Run Live Issue Reporter or Head-to-Head |
| Priority Page ID | Confluence page details, page information, or the numeric ID in a page URL | `Settings` -> `Integrations` -> `Priority Page ID` | `electron-src/app-defaults.js` -> `integrations.priorityConfluencePageId` | Run Priority Board Report |
| Priority Space Key | Confluence URL after `/display/`, or page details | `Settings` -> `Integrations` -> `Priority Space Key` | `electron-src/app-defaults.js` -> `integrations.priorityConfluenceSpaceKey` | Run Priority Board Report |
| Priority Page Title | Exact title shown at the top of the Confluence page | `Settings` -> `Integrations` -> `Priority Page Title` | `electron-src/app-defaults.js` -> `integrations.priorityConfluencePageTitle` | Run Priority Board Report |
| Priority Page URL | Browser URL for the priority page | `Settings` -> `Integrations` -> `Priority Page URL` | `electron-src/app-defaults.js` -> `integrations.priorityConfluencePageUrl` | Open link and run Priority Board Report |
| Priority Remote Link App IDs | From an existing working priority JQL or Jira remote-link setup | `Settings` -> `Integrations` -> `Priority Remote Link App IDs` | `electron-src/app-defaults.js` -> `integrations.priorityRemoteLinkAppIds` | Confirm priority JQL returns the same bugs as the page |
| Live Issue Page ID, Space Key, Title, URL | Same Confluence process as the priority page, but for the live issue page | `Settings` -> `Integrations` -> live issue fields | `electron-src/app-defaults.js` -> `integrations.liveIssue*` | Click `Generate Live Issue Report` |
| Confluence Token | Confluence profile token page, internal tools flow, or Confluence admin | `Settings` -> `Credentials` -> `Confluence Token` | Do not store in source; local env fallbacks are `CONFLUENCE_TOKEN`, `CONFLUENCE_API_TOKEN`, `CONFLUENCE_API_KEY` | Run Head-to-Head with a page the user can open in browser |
| Head-to-Head tracker URL | Browser URL of the exact Confluence tracker page | Head-to-Head tab -> `Confluence Tracker URL` | UI placeholder lives in `frontend/index.html` | Generate Head-to-Head and confirm Outlook draft opens |
| TestRail Project ID | TestRail project URL or TestRail project settings | `Settings` -> `Integrations` -> `TestRail Project ID` | `electron-src/app-defaults.js` -> `integrations.testrailProjectId` | Generate a TestRail report from a known run |
| TestRail plan/run/suite URL | Browser URL for the exact TestRail plan, run, or suite | TestRail Reporting tab -> `TestRail Plan, Run, or Suite URL` | UI placeholder lives in `frontend/index.html` | Report should show expected runs and failures |
| TestRail Email | TestRail login email or service account owner | `Settings` -> `Credentials` -> `TestRail Email` | Do not store in source; local env fallback is `TESTRAIL_EMAIL` | Generate a TestRail report |
| TestRail Password | TestRail account password or approved service account password | `Settings` -> `Credentials` -> `TestRail Password` | Do not store in source; local env fallback is `TESTRAIL_PASSWORD` | Generate a TestRail report |
| AI Provider, Model, API Key Env Var | Approved AI gateway/provider owner | `Settings` -> `AI Configuration` | `electron-src/app-defaults.js` -> `ai` | Run a workflow that creates an AI summary |
| AI API Key | Approved AI gateway/provider key flow | `Settings` -> `Credentials` -> `AI API Key` | Do not store in source; env fallbacks include `PSSAI_API_KEY`, `AI_GATEWAY_API_KEY`, `AI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` | Run an AI summary workflow |
| Attendance Workbook URL | SharePoint workbook owner; use a link that opens in Excel for this user | `Settings` -> `Credentials` -> `Attendance Workbook URL` | Prefer blank or non-sensitive default in `electron-src/app-defaults.js` -> `credentials.attendanceWorkbookUrl` | Open workbook in Excel, then run Daily Dashboard |
| ROI dashboard URL and telemetry endpoint | ROI dashboard/app owner | Usually a source default, not user setup | `electron-src/app-defaults.js` -> `telemetry.dashboardUrl`, `telemetry.endpointUrl` | Click `ROI Summary` and confirm live data loads |
| Patch server URL and app ID | Patch server owner or current `PATCH-GUIDE.md` | Usually a source default, not user setup | `electron-src/app-defaults.js` -> `telemetry.patchServerUrl`, `telemetry.patchAppId`, `telemetry.patchAppName` | Click `Patch` and confirm app ID/server in Logs |
| Patch admin token | Patch maintainer only | Do not paste into normal user Settings | Maintainer shell/env only: `PATCH_SERVER_TOKEN` | Upload/register a patch from maintainer machine |

## Where To Get Tokens

Tokens are permissions. The token has to belong to an account that can already open the data in the browser. If the account cannot see a page, bug, run, or workbook in the browser, the app will not be able to fetch it with that token.

### Jira API Key

Use a Jira bearer token or API key from the approved Jira process for your organization.

1. Sign into Jira in the browser with the account that will run reports.
2. Confirm that account can open the target project and a few target bugs.
3. Use the Jira profile/API-token page if your Jira instance exposes one. If it does not, ask the Jira administrator or tools owner for the approved token process.
4. The token must be able to search issues with JQL and read issue fields used by the reports.
5. Paste the token into `Settings` -> `Credentials` -> `Jira API Key`.
6. Click `Save Settings`, restart the app, and run a small Jira report.

For local Python-only testing, put the same value in `Base/credentials.env` as:

```text
JIRA_API_KEY=replace_with_your_token
```

### Confluence Token

Use a Confluence API token or internal bearer token with page-read access.

1. Sign into Confluence in the browser with the account that will run reports.
2. Open the exact priority page, live issue page, and Head-to-Head tracker page.
3. If any page shows login, permission, or not found, fix access before configuring the app.
4. Use the Confluence profile/API-token page if available. If it is not available, ask the Confluence administrator, space owner, or tools owner for the approved token process.
5. Paste the token into `Settings` -> `Credentials` -> `Confluence Token`.
6. Click `Save Settings`, restart the app, and run Live Issue Reporter or Head-to-Head.

For local Python-only testing, put the same value in `Base/credentials.env` as:

```text
CONFLUENCE_TOKEN=replace_with_your_token
```

If a page works for one user but not another, the usual cause is permissions. The failing user needs access for the exact Confluence space/page and a token generated for the same account that has that access.

### TestRail Credentials

This app uses TestRail email/password credentials for the backend helpers.

1. Sign into TestRail in the browser.
2. Confirm the account can open the target TestRail project, plan, run, or suite.
3. Use the user's TestRail email and password, or an approved service account if your team owns one.
4. Paste the email into `Settings` -> `Credentials` -> `TestRail Email`.
5. Paste the password into `Settings` -> `Credentials` -> `TestRail Password`.
6. Click `Save Settings`, restart the app, and generate a TestRail report from a known URL.

For local Python-only testing:

```text
TESTRAIL_EMAIL=replace_with_email
TESTRAIL_PASSWORD=replace_with_password
```

### AI API Key

Use the approved AI provider for the team. Do not mix provider settings and keys from different systems.

1. Ask the AI gateway owner, platform owner, or team lead which provider and model this app should use.
2. Enter those non-secret values in `Settings` -> `AI Configuration`:
   - `Provider`
   - `Model`
   - `API Key Environment Variable`
3. Get the API key from the approved provider flow.
4. Paste the key into `Settings` -> `Credentials` -> `AI API Key`.
5. Click `Save Settings`, restart the app, and run a report that generates an AI summary.

For local Python-only testing, set the key that matches the provider:

```text
PSSAI_API_KEY=replace_with_gateway_key
GEMINI_API_KEY=replace_with_gemini_key
```

Only one provider key is needed for a normal setup.

### Attendance Workbook URL

The Attendance Workbook URL is not a password, but it may still be sensitive because it can identify a team file.

1. Ask the workbook owner for the SharePoint Excel link.
2. Open the link in the browser while signed into the same Windows profile.
3. Open it in the desktop Excel app, not just the browser.
4. Confirm the workbook has the date and total-hours data the dashboard expects.
5. Paste the link into `Settings` -> `Credentials` -> `Attendance Workbook URL`.
6. Click `Save Settings`, restart the app, and run the Daily Dashboard.

If the dashboard shows `0` team hours, open the workbook manually in Excel first. The helper reads through Excel COM, so Excel must be installed, signed in, and able to open that workbook.

### Patch And ROI Tokens

Normal users should not need a patch token to press `Patch`. The patch client should be able to check the patch plan, download patches, and report install status without a user-entered patch token.

Maintainers are different:

1. Patch upload/register actions require the patch admin token.
2. Store the patch admin token outside the repo, usually as `PATCH_SERVER_TOKEN` in the maintainer shell or deployment environment.
3. Do not paste patch admin tokens into normal user Settings.
4. Do not reuse the ROI telemetry token as the patch admin token.
5. If a patch must be available to both desktop identities, register it for both `mlb-reports-lite` and `report-app`.

ROI telemetry tokens are app/runtime configuration, not a normal setup step for every user. If a new title needs ROI tracking, the app owner should configure the telemetry endpoint and token policy before distributing the build.

## Where To Change Links And IDs

Use the UI for one user. Use source defaults for a build that will be handed to other people.

### One User: Change In Settings

1. Open the app.
2. Click `Settings`.
3. Go to `Integrations`.
4. Change these fields as needed:
   - `Jira Base URL`
   - `Confluence Base URL`
   - `Priority Page ID`
   - `Priority Space Key`
   - `Priority Page Title`
   - `Priority Page URL`
   - `Priority Remote Link App IDs`
   - `Live Issue Page ID`
   - `Live Issue Space Key`
   - `Live Issue Page Title`
   - `Live Issue Page URL`
   - `TestRail Project ID`
5. Go to `Workflow Defaults` and change:
   - `Default Email To`
   - `Default Email CC`
   - `Default Activity Days`
   - `Default Historical Priority HTML Path`
   - `Default RMI Export Directory`
6. Go to `Quick Report Definitions` and change each report card's title, description, output report name, and JQL.
7. Click `Save Settings`.
8. Restart the app before validating.

### Everyone: Change Source Defaults

Edit `electron-src/app-defaults.js` when the packaged app should ship with new defaults:

```text
brand.productName
brand.windowTitle
brand.headline
brand.subheadline
brand.organizationName
brand.supportEmail
reports.defaultEmailTo
reports.defaultEmailCc
reports.defaultActivityDays
reports.cards[].title
reports.cards[].description
reports.cards[].reportName
reports.cards[].query
integrations.jiraBaseUrl
integrations.confluenceBaseUrl
integrations.priorityConfluencePageId
integrations.priorityConfluenceSpaceKey
integrations.priorityConfluencePageTitle
integrations.priorityConfluencePageUrl
integrations.priorityRemoteLinkAppIds
integrations.liveIssueConfluencePageId
integrations.liveIssueConfluenceSpaceKey
integrations.liveIssueConfluencePageTitle
integrations.liveIssueConfluencePageUrl
integrations.testrailProjectId
ai.provider
ai.model
ai.apiKeyEnvVar
telemetry.appId
telemetry.appName
telemetry.environment
telemetry.endpointUrl
telemetry.dashboardUrl
telemetry.patchAppId
telemetry.patchAppName
telemetry.patchServerUrl
```

Do not put real user tokens in `electron-src/app-defaults.js`, `frontend/scripts/app-config.js`, or `Base/credentials.example.env`.

Also review:

- `frontend/index.html` for visible placeholders, example URLs, tab labels, and user-facing text.
- `frontend/scripts/app-config.js` for Settings defaults, in-app guide text, and local config behavior.
- `Base/testrail_mode_guide.yaml` for TestRail mode names and title-specific suite language.
- `Base/credentials.example.env` for placeholder env var names only.
- `package.json` for app name, product name, build app ID, packaged file exclusions, and distribution metadata.

## How To Find Common IDs

### Jira Values

- `Jira Base URL`: open any Jira issue and copy the URL up to the Jira root. Do not include `/browse/ISSUE-123`.
- `Project key`: open a Jira issue; the letters before the issue number are usually the project key.
- `JQL`: build the search in Jira issue search, confirm the results are correct, then copy the JQL into the app.
- `Remote Link App IDs`: only needed for the priority-page report when Jira remote links connect issues to Confluence pages. Start from an existing working JQL if possible. If none exists, ask the Jira admin/tools owner how the remote links are registered.

### Confluence Values

- `Confluence Base URL`: open the page and copy the URL up to the Confluence root. Do not include the page path.
- `Space Key`: often appears after `/display/` in older Confluence URLs. It is also shown in page details or space settings.
- `Page Title`: use the exact visible title at the top of the page.
- `Page ID`: use Confluence page information/details, or copy it from a URL that contains a numeric page ID.
- `Page URL`: copy the full browser URL for the exact page.

For Head-to-Head, paste the full tracker page URL into the Head-to-Head tab. Do not paste only the space key or title into that field.

### TestRail Values

- `TestRail Project ID`: open the project in TestRail and look for the numeric project ID in the URL or project settings.
- `Plan URL`: use when the report should summarize a whole test plan.
- `Run URL`: use when the report should summarize one run.
- `Suite URL`: use when the workflow supports suite-level lookup.
- Mode and suite naming rules live in `Base/testrail_mode_guide.yaml`.

If a report returns nothing, check that the URL and `TestRail Project ID` belong to the same project.

## Project-Specific Files

These files contain the main project/title/team assumptions and should be reviewed for a new title.

| File | Why it is project-specific |
| --- | --- |
| `electron-src/app-defaults.js` | Primary default config: branding, recipients, Jira/Confluence/TestRail IDs, AI provider/model, ROI/patch endpoints, licensing defaults. |
| `frontend/index.html` | UI tabs, labels, placeholders, H2H/TestRail example URLs, visible workflow text. |
| `frontend/scripts/app-config.js` | Settings schema, user guide text, quick-report editor, config merge behavior, Full Cycle documentation. |
| `frontend/scripts/*.js` | UI wiring and report-specific defaults, including TestRail defaults, time-savings models, ROI telemetry actions, and report prompts. |
| `Base/credentials.example.env` | Placeholder env names and non-secret examples. Keep placeholder values only. |
| `Base/testrail_mode_guide.yaml` | MLB-specific TestRail mode mapping guide. Replace for another game, product, or test taxonomy. |
| `test-run-time-templates/*.yaml` | Project/team run-planning templates. |
| `frontend/data/full-cycle-demo.json` | Demo dataset and scoring examples. Replace or remove if the new project should not ship MLB demo data. |
| `Base/*.py` | Backend defaults, fallback base URLs, output naming, report prompts, Jira/TestRail/Confluence logic. |
| `package.json` | Electron app ID, product name, build target, packaged file filters. |
| `BUILD-AND-ZIP.bat`, `CLEAN-AND-BUILD.bat`, `BUILD-COMPLETE.bat` | Windows packaging names and distribution ZIP labels. |
| `PATCH-GUIDE.md` | Current patch IDs, patch server, restore package, hashes, and patch verification workflow. |
| `aws/roi-dashboard/**` | ROI dashboard deployment, app aliases, expected app names, patch server, deploy scripts, dashboard copy, and cost model. |
| `services/licensing-service/**` | Optional licensing service defaults and handoff requirements. |
| `atlassian-forge-app/**` | Separate Jira Marketplace/Forge scaffold. Do not assume desktop config applies directly to Forge. |

Build artifacts under `dist-updated/`, `dist/`, and `build/` are not source-of-truth config. Use them only for verification, patch construction, or distribution review.

## Current Config Structure

The runtime config starts in `electron-src/app-defaults.js` as `defaultAppConfig`:

```text
defaultAppConfig
  brand          product name, window title, headline, support contact
  theme          UI colors
  reports        email defaults, activity range, report cards and JQL
  integrations   Jira, Confluence, TestRail, page IDs, remote-link app IDs
  ai             provider, model, API key env var
  credentials    local-only credential fields
  telemetry      ROI endpoint, dashboard URL, patch server, patch app ID
  licensing      optional license server/product/channel
```

Electron loads and normalizes that config in `electron-src/main.js`.

- Development config path: `config/app-config.json`.
- Packaged app config path: the Electron user-data directory under `config/app-config.json`.
- Credentials are redacted before they reach the renderer.
- Credentials are encrypted with Electron `safeStorage` when available.
- Blank credential fields in Settings keep the previously saved local value.
- Python helpers receive config through environment variables built in `buildScriptEnv()`.

Python helper scripts also support local development env files through `Base/secret_config.py`:

```text
Base/.env
Base/credentials.env
<current working directory>/.env
<current working directory>/credentials.env
```

Those files are local-only and must not be committed.

## Secrets That Stay Local

Never commit or document real values for these:

- `JIRA_API_KEY`
- `CONFLUENCE_TOKEN`, `CONFLUENCE_API_TOKEN`, `CONFLUENCE_API_KEY`
- `TESTRAIL_EMAIL`
- `TESTRAIL_PASSWORD`
- `PSSAI_API_KEY`, `AI_GATEWAY_API_KEY`, `AI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`
- `ROI_TELEMETRY_TOKEN`
- patch admin token
- dashboard token/password
- AWS credentials or deploy outputs containing tokens
- license service secrets or Stripe keys
- user-specific SharePoint links if your team treats workbook URLs as sensitive

The package config already excludes `.env`, `credentials.env`, `credentials.*.env`, `credentials.bundle`, snapshots, logs, `__pycache__`, and `.pyc` files. Keep that protection in `package.json` when creating a new app.

## Create A New Project Or Title Config

1. Create a branch for the new project/title.
2. Update `electron-src/app-defaults.js`.
3. Replace branding and support metadata in `brand`.
4. Replace default email recipients in `reports`.
5. Replace quick report cards and JQL in `reports.cards`.
6. Replace integration defaults:
   - Jira base URL.
   - Confluence base URL.
   - Priority page ID, space key, title, and optional page URL.
   - Priority remote-link app IDs if the priority report uses Jira remote links.
   - Live issue page ID, space key, title, and optional page URL.
   - TestRail project ID.
7. Replace `ai.provider`, `ai.model`, and `ai.apiKeyEnvVar` if the title uses a different provider.
8. Replace `telemetry` values if the title has a separate ROI dashboard or patch channel.
9. Replace `package.json` `name`, `description`, `build.appId`, `build.productName`, output names, and icon if this is a separate distributed product.
10. Review `frontend/index.html` for placeholders and visible title examples.
11. Review `frontend/scripts/app-config.js` for in-app guide copy and Settings behavior.
12. Replace `Base/testrail_mode_guide.yaml` with project-specific modes, aliases, and naming conventions.
13. Replace or remove `frontend/data/full-cycle-demo.json` if the demo data should not ship.
14. Review each `Base/*.py` helper for fallback constants, prompts, file names, and workflow assumptions.
15. Update `PATCH-GUIDE.md` only after a patch is built, uploaded, and verified.

For a one-off local setup, prefer changing values through the Settings tab instead of editing source defaults. For a new distributed title, update source defaults so new users start from the correct baseline.

## UI Setup Steps

Use these steps when setting up the packaged app on a user's machine.

1. Launch the app from the folder or shortcut the user will actually use.
2. Click `Settings`.
3. In `Branding`, confirm the visible app text:
   - `Product Name`
   - `Window Title`
   - `Header Title`
   - `Header Subtitle`
   - `Organization`
   - `Support Email`
4. In `Workflow Defaults`, enter report defaults:
   - `Default Email To`: normal report recipients.
   - `Default Email CC`: normal copied recipients.
   - `Default Activity Days`: number of days used by activity/insight reports.
   - `Default Historical Priority HTML Path`: optional saved priority report used for comparison.
   - `Default RMI Export Directory`: optional default folder for RMI exports.
5. In `Integrations`, enter non-secret system locations:
   - `Jira Base URL`: Jira root URL.
   - `Confluence Base URL`: Confluence root URL.
   - `Priority Page ID`, `Priority Space Key`, `Priority Page Title`, `Priority Page URL`.
   - `Priority Remote Link App IDs` if the priority report depends on Jira remote links to the Confluence page.
   - `Live Issue Page ID`, `Live Issue Space Key`, `Live Issue Page Title`, `Live Issue Page URL`.
   - `TestRail Project ID`.
6. In `AI Configuration`, enter non-secret AI routing:
   - `Provider`: approved provider name.
   - `Model`: approved model name.
   - `API Key Environment Variable`: env var name used by backend scripts.
7. In `Credentials`, enter local user secrets and user-specific links:
   - `Jira API Key`.
   - `Confluence Token`.
   - `TestRail Email`.
   - `TestRail Password`.
   - `AI API Key`.
   - `Attendance Workbook URL`.
8. In `Quick Report Definitions`, review each card:
   - Card title should match the report button users expect.
   - Description should explain the report source.
   - Output report name should match the email/report title.
   - JQL should return the correct Jira issues when pasted into Jira issue search.
9. Click `Save Settings`.
10. Close and reopen the app.
11. Run `Patch` once so the app checks the online patch server.
12. Run the validation checks below.

### Full Cycle Tab Setup

The `Full Cycle` tab has its own settings panel for the tester-ranking workflow. These settings are saved in the app's local browser storage for that Windows profile. They are separate from the main `Settings` tab.

1. Open `Full Cycle`.
2. In the `Settings` panel, review `Data Sources`.
3. Set `SDS Jira URL` to the Jira instance that contains the bug data. For a different title/team, this label may need to be renamed in `frontend/index.html`.
4. Set `Bug JQL` to the Jira search that returns the bugs included in the score.
5. Enter `Jira API Key` only if the Full Cycle refresh needs to pull Jira directly from this panel.
6. Set `Review Jira URL` if the workflow pulls review/GTEF data from a second Jira instance.
7. Set `Review JQL` to the review search for the target cycle.
8. Enter `GTEF API Key` only if the review pull needs a separate token.
9. Set `TestRail URL` to the TestRail root.
10. Set `TestRail Project ID` to the same project ID used by the target test runs.
11. Set `Reference Report Path` only if the workflow is comparing against an exported TestRail HTML report.
12. Set `LLM Endpoint` and `LLM API Key` only if Full Cycle email intros should use the LLM path. Without those, the app should use deterministic fallback bullets.
13. Confirm the main `Settings` tab still has `TestRail Email` and `TestRail Password`. Full Cycle TestRail pulls reuse those main Settings credentials.

For a new title, also update `Base/testrail_mode_guide.yaml`, any Full Cycle demo data, visible labels in `frontend/index.html`, and the Full Cycle guide copy in `frontend/scripts/app-config.js`.

Each user must enter their own credentials on their Windows profile. The app does not ship shared API keys.

## Local Development Setup

Use this only when running the app from source or testing Python helpers directly. Normal users should use the packaged app and the Settings tab.

Install JavaScript dependencies:

```powershell
npm install
```

Install Python dependencies used by the helper scripts:

```powershell
pip install requests pytz pywin32 urllib3 beautifulsoup4 pyyaml pyinstaller
```

Run the Electron app in development:

```powershell
npm start
```

For local Python-only testing, copy the example credentials file:

```powershell
Copy-Item Base\credentials.example.env Base\credentials.env
```

Open `Base/credentials.env` in a text editor and replace only placeholder values. Keep this file local and do not commit it.

Minimum useful local env values:

```text
JIRA_API_KEY=replace_with_your_jira_token
CONFLUENCE_TOKEN=replace_with_your_confluence_token
TESTRAIL_EMAIL=replace_with_your_testrail_email
TESTRAIL_PASSWORD=replace_with_your_testrail_password
PSSAI_API_KEY=replace_with_your_ai_gateway_key
ATTENDANCE_WORKBOOK_URL=replace_with_your_sharepoint_excel_link
```

If you only test one workflow, you only need that workflow's credentials. For example, a Jira-only test does not need TestRail or Confluence credentials.

## Validation Steps

Use these checks before handing the app to another user.

1. Open Settings and confirm saved credential fields show `Saved - leave blank to keep current value` only for credentials the current user intentionally entered.
2. Run a simple Jira quick report.
3. Run `Show Today's Metrics`.
4. Run the Daily Dashboard.
5. Run Live Issue Reporter if the project uses Confluence live pages.
6. Run Head-to-Head with a tracker page the current user can open in a browser.
7. Run a TestRail report from a known plan/run/suite.
8. Confirm New Outlook opens an unsent draft and the HTML report path is logged.
9. Confirm Logs show useful errors for missing credentials or access failures.
10. If using SharePoint team hours, open the workbook in Excel on the same Windows profile and rerun the dashboard.
11. Confirm `Patch` reports either installed patches or up to date from the expected patch server.

Development checks:

```powershell
node --check frontend\scripts\main.js
node --check frontend\scripts\app-config.js
node --check frontend\scripts\daily-updates.js
python -m py_compile Base\generate_bug_report.py
python -m py_compile Base\generate_full_dashboard.py
python -m py_compile Base\generate_h2h_report.py
```

Add script-specific compile checks for any Python helper you changed.

## Packaging And Distribution

Use the full build script when distributing the app:

```powershell
.\BUILD-AND-ZIP.bat --no-pause
```

That script:

1. Builds Python helper executables with `build-python-exes.bat`.
2. Runs the Electron Windows build.
3. Creates a portable ZIP from `dist/win-unpacked`.

Use `CLEAN-AND-BUILD.bat` when previous build artifacts or file locks are causing stale packaged behavior.

The packaged app should not require a local Python install. It should run the compiled helper executables under `resources/Base/exe`.

## Patching

The app supports online runtime patches through `electron-src/patch-client.js` and the ROI dashboard patch server.

Key rules:

- Read operations for plan, download, and report callbacks should work without a patch token.
- Upload/admin operations require the patch admin token.
- Do not use the ROI telemetry token as the patch token.
- `resources/app.asar` patches require app restart.
- Python helper patches usually copy both `resources/Base/<script>.py` and `resources/Base/exe/<script>.exe`.
- Register patches for both app identities used by this repo: `mlb-reports-lite` and `report-app`.

Follow `PATCH-GUIDE.md` for the current patch ID, upload path, expected hashes, restore package, and verification commands.

## Handoff Checklist

Before another title/team receives the app:

- [ ] Source defaults are updated for the target title/team.
- [ ] No local `.env`, `credentials.env`, logs, snapshots, or deploy output tokens are included.
- [ ] Quick report JQL is reviewed by the target team.
- [ ] Confluence page IDs/space keys/titles are reviewed.
- [ ] TestRail project ID and mode guide are reviewed.
- [ ] Email recipients are correct or intentionally blank.
- [ ] AI provider/model is approved for the team.
- [ ] Attendance workbook URL is correct or blank.
- [ ] Full Cycle demo data is replaced, removed, or approved for that handoff.
- [ ] Python executables are rebuilt after Python changes.
- [ ] Packaged app launches on a clean Windows profile.
- [ ] Patch button checks the expected patch server/app ID.
- [ ] A non-owner user can run at least one Jira, Confluence, TestRail, and email-draft workflow with their own credentials.
- [ ] Troubleshooting contact and support email are correct.

## Troubleshooting

| Symptom | Likely cause | Check |
| --- | --- | --- |
| App says a credential env var is missing | User has not saved credentials in Settings, or local `credentials.env` is absent for Python-only runs | Open Settings, enter the credential, save, restart; for local Python runs use `Base/credentials.env` |
| Confluence page works for one user but not another | The failing user's token/account lacks page or space access, or VPN/session is missing | Open the exact page in browser on that Windows profile; replace Confluence Token with one from an account that can read the page |
| H2H report stops before email creation | Confluence fetch failed before report generation | Read the H2H progress log for `pageId`, `title`, `cql-title`, or `direct-url` errors |
| TestRail report is empty | Wrong project/plan/run/suite ID, no matching runs, or bad TestRail credentials | Paste a known TestRail URL, confirm project ID, save TestRail email/password |
| Daily Dashboard shows 0 team hours | Excel cannot access the SharePoint workbook or the report date lacks a total | Open workbook manually in Excel and confirm the date row |
| Email draft does not open | New Outlook not installed/signed in or Windows app alias unavailable | Use saved HTML report path; confirm `olk.exe` is available |
| Packaged app uses old Python behavior | Executable was not rebuilt after source change | Run `build-python-exes.bat`, then rebuild or patch the executable |
| Patch button says up to date but behavior is old | App may be running a different install folder, patch state, or app identity | Check Logs for patch app ID, server URL, and app directory; compare `.app-patcher.json` |
| Patch download hash mismatch | Online ZIP does not match patch index hash | Re-upload bundle and verify with `Get-FileHash` |
| New title still shows MLB copy | Defaults or UI guide text were not fully replaced | Search source for old title/team strings outside build artifacts |

## Quick Search Commands

Use these before handoff:

```powershell
rg -n "old-title|old-team|old-project-key|old-user-name|old-email-domain" --glob "!dist-updated/**" --glob "!dist/**" --glob "!Base/credentials.env"
rg -n "TOKEN=|PASSWORD=|API_KEY=|secret|admin token|dashboard token" --glob "!dist-updated/**" --glob "!dist/**" --glob "!Base/credentials.example.env"
```

Replace the placeholder search terms with the previous title, team, project key, user names, and email domains before running the command. Review every match. Some strings may be intentional for this repo, but a new project/title should not inherit old values accidentally.
# Confluence Page Builder

The shared Reports/Reports Lite Confluence tab requires the Confluence Base URL and API token in Settings. Users provide an objective and notes, generate and edit Markdown, select the destination space/home and parent, preview it, and create an unpublished draft. The app always wraps content in the Confluence Markdown macro and returns a review link; it never publishes automatically.
