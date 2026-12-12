# Install and updates

## Current behavior
- Windows installer `Expense-Tracker-Setup-<version>.exe` (Inno Setup, installer/ExpenseTracker.iss):
  per-user install to %LOCALAPPDATA%\Programs\Expense Tracker, no admin prompt, Start menu +
  optional desktop shortcut, uninstall keeps the data folder. Not code-signed (SmartScreen
  "More info → Run anyway").
- The installed app = `scripts/package-app.mjs` output: node.exe (the Node used to build it),
  server.mjs (esbuild bundle of server + core), web/, node_modules/better-sqlite3 only, launch.vbs.
  launch.vbs starts it hidden (ET_PACKAGED=1, ET_APP_WINDOW=1); it opens in an Edge `--app`
  window. Logs: %LOCALAPPDATA%\ExpenseTracker\logs\app.log. Closing the window leaves the server
  running; Settings → Updates → "Close the app completely" stops it.
- Releases: .github/workflows/release.yml runs when package.json's version changes on the main
  branch (or by hand). On windows-latest it tests, packages, smoke-starts the packaged app, builds
  the installer, installs it silently and checks the app starts from launch.vbs, then publishes
  GitHub Release `v<version>` with the exe and SHA256SUMS.txt. Notes come from CHANGELOG.md.
- Update check (owner-approved network request): server-side, once a day (20 h minimum gap),
  anonymous GET of api.github.com/repos/<owner>/<repo>/releases/latest. Toggle in Settings.
  Banner "Version X is ready" on every page. "Update now" (installed app only): downloads
  SHA256SUMS + exe from github.com/githubusercontent.com only, verifies the checksum, backs up
  ("before-update"), runs the installer /SILENT, closes; the installer reopens the app. Source
  checkouts get "Download the installer" instead.
- Source/developer mode still works: `Start Expense Tracker.bat`, `Update Expense Tracker.bat` (Git).
- CI also runs the browser test against the packaged build (E2E_APP_DIR=dist/app).
- Data lives in %LOCALAPPDATA%\ExpenseTracker. Backups: daily on start (keeps 14), manual,
  before every migration, before a restore and before an update.

## How to release a new version
1. Bump "version" in package.json and APP_VERSION in server/src/config.ts (a test checks they match).
2. Add a "## <version>" section to CHANGELOG.md (shown as "What's new").
3. Push to the main branch; the Release workflow does the rest.

## Decisions made
- Data folder is outside Documents because Documents often syncs to OneDrive.
- Updates never touch the data folder.
- Per-user install so updates need no admin prompt.
- Daily update check approved by the owner (Dec 2026); it's the only automatic network request.

## Open issues
- Not yet installed on the owner's laptop. The release workflow has only run in CI.
- No code-signing certificate (costs money); SmartScreen warns on first install.

## Next steps
1. Owner: install from the latest release; confirm data from the ZIP version shows up.
2. Planned later: encrypted scheduled backups and a year lock after filing.
