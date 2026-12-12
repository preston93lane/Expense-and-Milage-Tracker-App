# Income, clients and contractors

## Current behavior
- Clients (with optional hourly rate) and projects; income by client and month; income goal.
- Invoices with lines, payments matched to bank deposits, overdue status; retainers with
  schedules. Invoice numbers come from settings (prefix + next number).
- Contractors with W-9 tracking; 1099-NEC report and CSV. Card/PayPal payments are excluded
  because those are reported on 1099-K.
- "Expected 1099s" from clients you received payments from.

## Decisions made
- 1099-NEC threshold: $600 through 2025, $2,000 from 2026.
- The client, project and contractor on a transaction are filled from past transactions with
  the same merchant.

## Open issues
- None known. Not yet used heavily with real data.

## Next steps
- Collect feedback from real use.
