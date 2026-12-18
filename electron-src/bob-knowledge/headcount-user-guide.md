# Headcount Dashboard User Guide

## Start

The app opens in the default blank view. No MLB headcount CSVs or XLSX files are packaged with the app.

Use **Upload Files** to select one or more headcount CSV/XLSX files. If two files cover the same month, the dashboard treats them as additive budget layers and shows the overlap in **Budget Overlaps** and **Selected Month**.

Use **Default View** to clear the loaded analysis and return to the blank dashboard.

When the Gemini gateway key is available, **AI Data Review** runs automatically after analysis and after headcount or role tracking changes.

## Expected File Shape

The analyzer looks for month columns like:

- `May-26 HC`
- `Jun-26 HC`
- `Aug 2026 HC`
- `2026 Aug HC`

Rows should include enough metadata to identify useful groups, such as:

- `Rate Role` or `Role`
- `Team` or `Discipline`
- `Region`
- `Title`
- `Platform`
- `Primary Test Manager`

Rows named like totals are skipped so total rows do not double count the source detail rows.

## Current Headcount

Use the **Current HC** panel to enter the current staffing baseline.

Options:

- **Current total**: Overrides row-level current inputs.
- **Role / Team / Region rows**: Enter current counts by the selected grouping.

If no Current total is entered, the dashboard sums the current counts from tracked rows in the active grouping. Role current inputs are the primary view for role-level need.

Current HC inputs are saved automatically as you type. When the app opens again, it restores:

- Current total.
- Role, Team, and Region current inputs.
- Track/exclude selections.
- Active grouping.
- Chart mode.
- Selected month.
- Previously loaded file paths, then re-analyzes them when the files are still available.

## Track Or Exclude Rows

Each Role, Team, and Region row has a **Track** checkbox.

- Checked rows are included in tracked planned totals, ramp-ups, needs, hovers, and exports.
- Unchecked rows are excluded from tracked math.
- **Track all** restores all rows in the active grouping.
- **Exclude visible** excludes the rows currently visible after filtering.

Role tracking drives the main dashboard planned totals, ramp-ups, needs, hovers, and exports. Team and Region tracking controls their current-input rollups when those tabs are used.

## Timeline

The chart has three modes:

- **Total HC**: Tracked planned headcount by month.
- **Remaining Need**: Tracked planned headcount minus current headcount.
- **Delta**: Month-to-month tracked change.

Hover a bar or point to see the key metric, active grouping breakdown, tracking scope, budget layers, and driver.

Click a month to update **Selected Month**.

## Role Need Legend

The **Role Need Legend** is always shown above the timeline after data is loaded.

It is based on the selected month and shows role-level deficits first. Needs appear as red negative values, for example:

```text
Tester       Plan 23.4   Current 12.0   Need -11.4
External Low Plan 14.0   Current 10.0   Need -4.0
```

If role-level current inputs are present, role needs are calculated as role plan minus role current input. If only a single Current total is entered, the app preserves the total gap while the role legend shows tracked role demand as the role pressure view.

## AI Data Review

The app can use Gemini through the PlayStation Vertex Gemini gateway as a review helper.

Use **AI Config** in the sidebar to enter the gateway key and choose the Gemini model. The key is saved by the Electron main process, not browser local storage.

Frontend entry is required. AI Data Review will not run from `PSSAI_API_KEY`, `GOOGLE_API_KEY`, or any other environment key.

Model behavior:

- `gemini-3-flash-preview` is selected by default.
- Use the **Model** dropdown in **AI Config** to choose a different Gemini model.
- The status shows **Saved** only after a key has been saved from **AI Config**.

AI Data Review runs after file analysis and refreshes after current headcount or role tracking changes. It sends a compact deterministic dashboard summary to Gemini, including:

- Parser summary.
- Current headcount basis.
- Role needs.
- Overlapping budget months.
- Source contribution summaries.
- Month-by-month budget allocation by source document and role/group, so concurrent files can be reviewed as separate budget layers.

Gemini organizes the data into short sections:

- Budget split by month.
- Need review.
- Overlap review.
- Recommended actions.

When multiple budget files overlap, **Budget Split By Month** shows each contributing document separately. For example, one month can show `MLB27` budget roles on one document and `MLB26` budget roles on another document, with the source totals adding back to the dashboard month total. If the source allocation equals the month total, the unresolved overlap value is `0 HC`.

Gemini does not change dashboard totals or budget splits. The Python analyzer and browser calculations remain the source of truth for math, including MLB26/MLB27 source-role allocation.

## Saved Settings

The app saves planning settings automatically as the user works.

Saved settings include:

- Uploaded file paths.
- Current total.
- Role, Team, and Region current inputs.
- Track/exclude selections.
- Active grouping.
- Chart mode.
- Selected month.

When the app opens again, it restores those values and re-analyzes the saved file paths if the files are still available.

Use **Default View** to clear the saved dashboard state.

## Monday Headcount Reminders

The packaged app registers a closed-app reminder after the first launch:

- Windows uses Windows Task Scheduler.
- macOS uses a LaunchAgent in `~/Library/LaunchAgents`.

The scheduled reminder:

- Runs every Monday at 12:00 PM.
- Launches the app with the headcount reminder flag.
- Restores saved settings and re-analyzes the saved headcount files.
- Shows an in-app reminder window and sends a system notification when headcount needs remain.

If the user opens the app on Monday before 12:00 PM and needs remain, the app sends the reminder immediately instead of waiting until noon.

The reminder stops once current headcount is updated enough that no upcoming month has remaining need.

For closed-app delivery, the app must have been launched at least once after install so it can register the scheduler entry.

## Custom Notifications

Use the **Notifications** panel to create one-off reminders for staffing or budget changes.

Example:

- Date: `2026-08-01`
- Message: `Globant switches to billing 27 budget on Aug 1.`

Custom notifications are saved locally and stay visible in the Notifications list. When the selected date arrives, the app shows an in-app pop-up and sends a system notification. The notification is then marked sent so it does not repeat every time the app opens.

The packaged app also registers a daily 9:00 AM scheduler check so dated notifications can fire even if the app was closed, as long as the app was launched once after install.

Use the remove button on a notification row to delete old or incorrect reminders.

## Ramp-Ups

Ramp-ups are recalculated in the browser from the current tracking scope.

Each card shows:

- Ramp increase from the prior mapped month.
- Tracked plan for that month.
- Remaining need when current HC is entered.
- Role drivers and role deficits.

## Budget Overlaps

Budget Overlaps shows months where more than one uploaded file contributes headcount.

Each card shows:

- Total headcount across contributing files.
- Number of budget layers.
- Role split for that month.
- Per-file contribution.
- The additive equation when multiple files overlap.

Use this section to verify whether overlapping files are intended additive budget layers or duplicate coverage.

## Selected Month

Selected Month shows:

- Tracked plan.
- Delta from the prior mapped month.
- Remaining need.
- Tracked role plan/current/need rows.
- Budget columns such as `MLB26` and `MLB27` when the selected month has multiple source documents.
- A **Ramp Down** column when the selected month drops from the prior mapped month.
- Role need breakdowns with red negative deficits.
- Contributing document split.

## External Role Normalization

The app merges common external-role aliases before showing rows:

- `High` and `External High` become `External High`.
- `Med`, `Medium`, `External Med`, and `External Medium` become `External Medium`.
- `Low` and `External Low` become `External Low`.

This prevents duplicate external rows caused by inconsistent source naming.

## Export

Use **Export JSON** to save:

- Loaded file paths.
- Current HC inputs.
- Tracking and exclusion state.
- Gemini review output when available.
- Analyzer output.

## ROI Defense

The Headcount Dashboard ROI defense is based on planning efficiency and decision quality, not only raw time savings.

The app puts projected staffing demand, current headcount assumptions, role deficits, ramp changes, budget-overlap checks, source-document contribution, saved planning state, AI review notes, and Monday reminders into one repeatable planning surface.

Use this value statement when defending the app:

```text
The MLB Headcount Dashboard increases staffing-planning efficiency by consolidating projected headcount, current staffing assumptions, role deficits, ramp risks, source-document overlap, and follow-up reminders into one repeatable planning surface. Its value is not limited to minutes saved; it reduces reconciliation churn, makes staffing gaps visible earlier, improves meeting readiness, and lowers the risk of decisions being made from stale or fragmented planning data.
```

The packaged app includes:

- `ROI-DEFENSE.md`: human-readable defense narrative.
- `roi-defense.json`: structured ROI defense data using the same collects/output/estimate/defensibility style as the other ROI tools.

## Updates With Universal Patcher

The patcher app ID is:

```text
mlb-headcount-dashboard
```

Select a patch zip or extracted patch folder that contains `patch.json` at the top level. Do not select broad folders like Documents.

## In-App Patch Button

Use **Patch** in the sidebar to check for missing updates.

Normal flow:

1. The app sends its installed patch IDs from `.app-patcher.json` to the hosted patch backend.
2. The backend decides which patches are missing and returns them in install order.
3. The app downloads each patch, verifies the payload hash and size from `patch.json`, installs file-safe operations, and updates `.app-patcher.json`.

Fallback flow:

- If the hosted patch service is unavailable, the app checks configured local patch folders.
- Packaged builds check a `patches` folder in the app resources folder and a `patches` folder beside the app.
- Test builds can set `HEADCOUNT_LOCAL_PATCH_DIR`, `PATCH_LOCAL_DIR`, or `LOCAL_PATCH_DIR` to a folder containing patch zips or extracted patch folders.
- Local patches still need `patch.json` at the top level and must target `mlb-headcount-dashboard`.

Patch results:

- **App is already up to date.** No patches are missing.
- **Installed N patches. Restart the app to use the update.** Safe file patches were installed.
- **Patch server unavailable.** The hosted CloudFront/origin service returned an outage status such as `503`. Retry after the hosted patch service is healthy or install from a local patch zip/folder.
- **Patch Failed.** The patch was not installed; review the error shown in the status banner.

The in-app patch client installs only file-safe operations: copy, delete, and mkdir. It rejects run/command operations in the user-facing app.

