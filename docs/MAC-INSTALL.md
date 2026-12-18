# TestRun App for Mac

Download from https://github.sie.sony.com/kedavis/TestRun-App/releases.

1. Choose **mac-arm64** for Apple Silicon (M-series) or **mac-x64** for Intel. This package requires **macOS 12 or later**.
2. Extract the ZIP and keep all files together.
3. Right-click **Install TestRun App.command**, choose **Open**, and allow it to run. It copies the app into your personal Applications folder, signs that copy locally, verifies its bundled Python dependencies, and launches it. An existing copy is kept as a dated backup.
4. Enter your Jira and TestRail credentials in the app, plus AI settings if you use AI-assisted builds. Windows credentials and saved profiles are not bundled.
5. Open **TestRun App** from your personal Applications folder on subsequent launches.

**No Python, pip, Node.js, Java, or build command is required to use the downloaded app.** Use the Sony network/VPN when your integrations require it.

The app retains the current Windows report screens, MLB27 title context, import previews, platform filters, BOB setup, and shared AI relay support. The helpers, analytics server, and guarded setup runner use the bundled Mac interpreter. Settings, logs, temporary inputs, generated files, and analytics data are stored under `~/Library/Application Support/playstation-qa-automation-suite`. Normal Jira/TestRail workflow actions retain the app's existing review and confirmation behavior.

Jira preview and CSV export include **Builds Verified** and **Times in Confirmation**, including when using older saved field mappings. Confirmation imports skip already verified platforms. **Times in Confirmation** deliberately makes low-frequency bugs eligible for repeat confirmation, including on verified platforms.

From **1.0.43**, use **Mac Updates** to install updates from the shared patch server, then quit and reopen TestRun. Mac has its own patch channel, and update history and rollback backups live outside the signed app under the profile's `mac-updates` folder. Older Mac builds need the full 1.0.43 Mac package first to enable server updates; their existing update button opens GitHub Releases.

The **RMI** tab exports Requires More Info bugs or prepares an uploaded RMI CSV with current Jira fields and all visible comments in **Notes**. Review the preview, choose the TestRail destination, and use **Import to TestRail**. Each eligible bug gets one case and one run membership, using eligible PS5 first or one other affected console. Builds Verified and the populated Times in Confirmation exception also apply here.

From **1.0.48**, **Build Smoke Checks** offers **Full Smoke Checks** and **MLB 27 Tech Test Smoke Checks**. Full smoke excludes Automation Viewer cases. Tech Test uses dedicated suite 290299 with 15 active checks: DD Play vs CPU and DD Play with Friends require CLE, LAD, MIL, and TB, while the other seven checks run once per platform. Only those four stadiums are allowed. Archived duplicate cases are excluded. Select platforms, enter the CL, preview the checks, then confirm **Build Smoke Run**. Tech Test case exclusions are disabled to preserve its complete coverage.

From **1.0.49**, every TestRail creation flow displays a **TestRail links** card
in its tab. Select a URL or click **Copy** to paste it elsewhere; **Open** launches
the destination in your browser. The cards remain after progress and dialogs
close for the current app session. Partial RMI, existing-plan, and smoke
creations also show review links. If clipboard access fails, the link is
selected for Command+C. See [the links handoff](../release/TESTRAIL-LINKS-1.0.49-HANDOFF.md).

From **1.0.50**, PlayGo is excluded from smoke runs on every platform. The full
smoke preview shows 57 eligible checks, five Automation Viewer exclusions, and
one PlayGo exclusion. The dedicated Tech Test profile still contains 15 checks.

From **1.0.45**, **TestRail Import → Add to Existing Plan** follows the regular import's class/platform grouping. Select the CSV, paste an active TestRail plan link, set the platform grouping, run filters, and exclusions below, and preview the exact run destinations and suite sections. The app detects the existing suite and reuses cases and matching class/platform runs. It adds only missing memberships; configured runs that cannot safely be extended receive separate follow-up runs. Class A separates Xbox variants, Class B combines eligible Xbox variants, and Class C stays consolidated unless filtered. Builds Verified and the populated Times in Confirmation exception apply. For multiple suites, select the desired existing Suite ID in TestRail settings. Existing tests and results are preserved.

Settings saves now preserve the last saved file if writing fails. A full disk shows a save error; it does not report success or crash the app while writing logs.

These internal packages are **not Apple Developer ID signed or notarized**. The installer and Mac server updater apply a local ad-hoc signature. The local Apple Silicon build was verified on macOS: normal bundle launch, eleven workflow tabs, settings outside the bundle, bundled Python dependencies, an offline MLB27 prompt preview, and the RMI preview/import flow with fixtures. Live Jira/TestRail writes and AI generation were not used for those checks.

SIE sign-in, when enabled in your AI setup, uses the approved native `gimme-ai-creds` helper. The Mac searches the app's `Contents/Resources/Tools` folder, `/usr/local/bin`, and `/opt/homebrew/bin`. Windows helper executables cannot run on Mac.

Developers can rebuild both architectures with `npm ci` followed by `npm run build:mac:all` from Windows or Mac. Building from source requires Node.js and Python 3.9 or later.
