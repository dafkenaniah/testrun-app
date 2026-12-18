# Universal App Patcher

Universal App Patcher lets you ship future changes as small patch zips instead of redistributing full app folders.

## Install a Patch

1. Run `START-UNIVERSAL-PATCHER.bat`.
2. Select the patch folder.
3. Select the app target folder, such as `dist\win-unpacked` or the installed app folder.
4. Click `Analyze`.
5. Click `Patch App`.

The installer creates a backup first under:

```text
<selected app folder>\.patcher\backups\
```

Install history is stored in:

```text
<selected app folder>\.app-patcher.json
```

The Electron patcher detects app identity on its own from common Electron layouts:

- `package.json`
- `resources\app\package.json`
- `resources\app.asar\package.json`
- `resources\app-update.yml`
- the app `.exe` name

## Publish a Patch to the ROI Backend

1. Select a patch folder that contains `patch.json`.
2. Confirm the ROI patch server. The default is the current ROI dashboard:

```text
https://d2g6ecyqtt65xu.cloudfront.net/
```

3. Enter the patch admin token from `roi-dashboard-outputs.json`.
4. Click `Upload`.

The backend stores the patch bundle and adds it to the app's patch index. Desktop apps use their existing ROI telemetry token only to check, download, install, and report patch status.

## In-App Patch Button Flow

Apps with the patch client expose a single `Patch` button. When clicked, the app:

1. Detects its app ID from its ROI telemetry config.
2. Sends installed patch IDs from `.app-patcher.json` to `/patches/plan`.
3. Downloads every missing patch in server sequence order.
4. Installs file-only operations with backups under `.patcher\backups`.
5. Reports success or failure back to the ROI dashboard event stream.

## TestRun App Setup

TestRun patches target this detected ID:

```text
playstation-qa-automation-suite
```

They also accept these aliases:

```text
testrun-app
com.playstation.qa-automation-suite
qa-automation-suite
playstation-qa-suite
```

No manual registration is required for the normal `win-unpacked` or installed app folder.

## Current TestRun Patch

The usage-server analytics fix patch is here:

```text
patches\TestRun-Usage-Server-Analytics-Fix-20260612
```

It updates:

```text
resources\Base\usage_server.py
resources\Base\exe\usage_server.exe
```

## Build a Patch

Create a patch by comparing the current distributed folder to a new updated folder.

### TestRun Example

```powershell
python .\make_patch.py `
  --old "C:\Path\To\TestRun-App-Current" `
  --new "C:\Path\To\TestRun-App-New" `
  --app-id testrun-app `
  --app-name "TestRun App" `
  --version 1.0.1 `
  --name "TestRun 1.0.1 Update" `
  --output ".\patches\testrun-app-1.0.1.patch.zip"
```

### MLB Reports Example

`MLB-Reports-App\package.json` currently identifies the app as `mlb-reports-suite`, so use that as the target ID unless you register a different ID.

```powershell
python .\make_patch.py `
  --old "C:\Path\To\MLB-Reports-App-Current" `
  --new "C:\Path\To\MLB-Reports-App-New" `
  --app-id mlb-reports-suite `
  --app-name "MLB Reports Suite" `
  --version 1.0.1 `
  --name "MLB Reports Suite 1.0.1 Update" `
  --output ".\patches\mlb-reports-suite-1.0.1.patch.zip"
```

## Patch Behavior

- Added and changed files are copied from the patch zip.
- Deleted files are removed from the selected app folder.
- Existing files are backed up before replacement or deletion.
- Patches can include post-patch commands, but the installer requires an explicit checkbox before running them.
- The patch format is binary-safe, so `.exe`, `.png`, `.ico`, `.xlsx`, and other binary files work.

## Build a Standalone EXE

Run:

```powershell
.\BUILD-PATCHER-EXE.bat
```

The output is:

```text
dist\UniversalPatcher.exe
```
