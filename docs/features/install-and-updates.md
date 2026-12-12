# Install and updates

## Current behavior
- Needs Node.js 22+. `Start Expense Tracker.bat` runs scripts/prepare.mjs (installs packages
  and rebuilds the interface only when they changed) and starts the server on
  127.0.0.1:4280. `Create Desktop Shortcut.bat` adds a shortcut.
- `Update Expense Tracker.bat` works only for Git installs; ZIP installs must download the new
  ZIP and unzip it over the folder. The owner hit the "not installed with Git" message.
- Data lives in %LOCALAPPDATA%\ExpenseTracker. Backups: daily on start (keeps 14), manual,
  before every migration and before a restore. Data survives force-closing (tested in e2e).

## Decisions made
- Data folder is outside Documents because Documents often syncs to OneDrive.
- Updates never touch the data folder.

## Open issues
- No real installer: the owner wants it installed as an app on the laptop and able to update.
- The Windows launcher is only tested through CI on windows-latest.

## Next steps
1. Choose an approach with the owner: for example a one-file Windows build with a Start menu
   entry, and an "update available" check that downloads from GitHub releases (that check
   would be a new network request; needs owner approval).
2. Planned later: encrypted scheduled backups and a year lock after filing.
