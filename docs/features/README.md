# Feature docs

One doc per area. Each has: Current behavior, Decisions made, Open issues, Next steps.
Update the doc for your area at the end of every session.

| Doc | Area |
|---|---|
| [import-and-categorizing.md](import-and-categorizing.md) | Bank import, rules, Needs Review, QuickBooks history |
| [trips.md](trips.md) | Business trips and trip profit |
| [income-and-clients.md](income-and-clients.md) | Clients, invoices, retainers, contractors, 1099s |
| [time-and-profitability.md](time-and-profitability.md) | Time tracking, profitability, car comparison |
| [taxes-retirement-equipment.md](taxes-retirement-equipment.md) | Schedule C, estimates, home office, tax packet, retirement, equipment |
| [planning-and-receipts.md](planning-and-receipts.md) | Subscriptions, cash flow, budgets, receipts |
| [mileage-and-phone.md](mileage-and-phone.md) | Planned: mileage and phone logging |
| [install-and-updates.md](install-and-updates.md) | Launcher, data folder, backups, installer and updates |

## Work order (agreed)
1. Import & rules: bring the QuickBooks rules in.
2. Install & updates: installable app that can update itself.
3. Mileage & phone: phone mileage logging that syncs to the laptop.

## Session ownership
One session per area. A session edits only the files it owns, plus small append-only edits
to the shared files. If two sessions ever run at the same time, only one may add a database
migration; the other waits.

| Session | Owns |
|---|---|
| Import & rules | core/src/import/, core/src/categorize/, core/src/merchant.ts, core/src/categories.ts, server/src/services/importService.ts, categorizeService.ts, transactionService.ts, server/src/routes/imports.ts, rules.ts, transactions.ts, categories.ts, accounts.ts, web pages Import, Review, Rules, Transactions, Categories, Accounts, components TransactionDrawer, CategorySelect, SplitEditor |
| Install & updates | scripts/, *.bat, server/src/main.ts, server/src/config.ts, server/src/services/backupService.ts, server/src/routes/system.ts, web SettingsPage, .github/workflows/, packaging files |
| Mileage & phone | new core/src/mileage*, server/src/routes/mileage.ts, new mileage/phone web pages, Wi-Fi access settings in server/src/app.ts (coordinate with Install & updates) |
| Trips | core/src/trips.ts, tripProfit.ts, server/src/routes/trips.ts, web Trips pages |
| Money in & time | core/src/income.ts, timeTracking.ts, server/src/routes/income.ts, time.ts, web Income, Clients, Invoices, Contractors, Time, Profitability pages, PartySelects |
| Taxes & equipment | core/src/tax/, retirement.ts, assets.ts, server/src/services/taxService.ts, assetService.ts, routes taxes.ts, assets.ts, web Taxes, Retirement, Equipment pages |
| Planning & receipts | core/src/recurring.ts, replacements.ts, cashflow.ts, receipts.ts, server/src/routes/planning.ts, receipts.ts, services receiptService.ts, emailSync.ts, web Subscriptions, Cash flow, Budgets, Receipts pages |

Shared files (append-only, small edits): server/src/db/migrations.ts, server/src/app.ts,
web/src/App.tsx, web/src/api.ts, web/src/hooks.tsx, core/src/index.ts, e2e/run-e2e.mjs, README.md.
