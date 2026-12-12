# Expense & Mileage Tracker

Private, local-only replacement for QuickBooks Self-Employed: bank import, auto-categorizing,
business trips, income/clients/invoices, contractors & 1099s, budgets/cash flow, taxes
(Schedule C, quarterly estimates), retirement, receipts, equipment depreciation, time
tracking and profitability. Runs on the owner's Windows laptop; data never leaves it.
Installs on Windows with Setup.exe and updates itself from GitHub Releases. Mileage from Google
Timeline, manual entry and an iPhone Start/End drive screen that syncs over home Wi-Fi.

## Run and test
- Node 22+. `npm install` once.
- `npm test` — Vitest unit + API tests (core/, server/)
- `npm run typecheck` — all three workspaces
- `npm run build:web` then `npm run serve` — http://127.0.0.1:4280 (set ET_DATA_DIR to a scratch folder)
- `npm run test:e2e` — Playwright on the pre-installed Chromium; includes the privacy check
  (fails on any non-local request) and a close-and-reopen data check. Run before every commit
  that touches UI or server.
- CI (.github/workflows/ci.yml): Windows + Ubuntu, typecheck, tests, build; e2e on Ubuntu.
- Windows (source): `Start Expense Tracker.bat` runs scripts/prepare.mjs (install/build if changed) then serves.
- `npm run package` → dist/app (bundled server); `E2E_APP_DIR=dist/app npm run test:e2e` tests it.
- Release: bump version in package.json + server/src/config.ts, add CHANGELOG.md section, push;
  .github/workflows/release.yml builds the Inno Setup installer and publishes the GitHub Release.

## Layout
- core/      Pure TypeScript logic, no I/O. Parsers, categorization, trips, tax tables and math,
             depreciation, recurring detection, receipts parsing, time/profit math. Tests beside files.
- server/    Fastify API + better-sqlite3.
  - src/db/migrations.ts   append-only SQL migrations (PRAGMA user_version)
  - src/routes/*.ts        one file per area, registered in src/app.ts
  - src/services/*.ts      shared DB logic (tax, categorize, import, receipts, assets, backups)
  - src/*.test.ts          API tests via src/test/helpers.ts (makeTestApp)
- web/       React 19 + Vite + Mantine 8 + TanStack Query + react-router 7.
  - src/pages/*Page.tsx, src/components/, src/App.tsx (nav + routes), src/api.ts (types/client)
- e2e/run-e2e.mjs  one end-to-end script, steps in order
- fixtures/  MADE-UP sample bank files and receipts only
- scripts/prepare.mjs, *.bat  Windows launcher/update
- docs/features/  one doc per area: current behavior, decisions, open issues, next steps

## How the pieces connect
- Import (CSV/OFX) → transactions → categorize pipeline: rules (with per-transaction
  exceptions) → transfers → trip window → history → keyword hints → Needs Review.
- ledger_lines view = transactions + splits; every report reads it.
- taxService.scheduleCFor() feeds Taxes, the tax packet, estimates, cash flow and
  profitability. Equipment depreciation goes to line 13; purchases linked to an asset are
  removed from expense categories so nothing counts twice.
- Mileage: Timeline/phone/manual → drives table → review → reviewed business drives × the IRS
  rate for each date → Schedule C line 9. Places name drive ends and suggest the type.
- Home Wi-Fi mode = a second HTTPS Fastify instance (services/wifiServer.ts) built with
  buildApp(ctx, { wifi }); app.ts then requires a paired-phone cookie and blocks LAPTOP_ONLY routes.
- Data folder: %LOCALAPPDATA%\ExpenseTracker (data.db, backups\, imports\, receipts\).
  Daily auto-backup on start (keeps 14); backup before every migration.

## Conventions
- Money is integer cents; negative = money out. Dates are ISO YYYY-MM-DD strings.
- New tables/columns = a new migration at the end of migrations.ts. Never edit a shipped one.
- API: JSON only; validate with badRequest/toInt/optInt/optStr from server/src/context.ts.
- UI text is plain language for a non-accountant; explain tax terms in one line.
- Charts follow the dataviz rules: one axis, legend for 2+ series, hover tooltip,
  blue-7/orange-7 pair.
- Every feature ships with core tests, an API test, and an e2e step.
- Tax figures live in core/src/tax/; note the source and year when changing them.

## Do not change without asking the owner
- Privacy: no external requests, CDNs, analytics or telemetry. Strict CSP in server/src/app.ts,
  Host/Origin checks, JSON-only writes. Listens on 127.0.0.1 only, unless the owner switches on
  home Wi-Fi mode (HTTPS + passcode-paired phones, off by default). Allowed network features: the daily update check
  (server-side, anonymous GET of this repo's latest GitHub release; can be switched off), and
  opt-in ones (email receipts over IMAP to the owner's own mailbox; Google route lookup with the
  owner's own key). The page itself never talks to anything but the local server.
- Never commit real financial or location data; tests use fixtures/ only. Keep .gitignore rules.
- Data folder location, the backup behavior, and shipped migrations.
- Mileage decisions already made: one editable miles number per drive, no original kept, no
  "source" label shown.
- Tax tables and the 1099 thresholds, unless updating for a new year with a cited source.
- Don't add dependencies without saying why; pin new ones exactly.

## Working in sessions
Only one session works on this repo at a time. Each session focuses on one area
(see docs/features/README.md for the work order and which files belong to each area).
Read that area's doc first, and update it at the end of the session.
