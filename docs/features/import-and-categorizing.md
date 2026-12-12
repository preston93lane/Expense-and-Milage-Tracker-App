# Import and categorizing

## Current behavior
- Imports CSV (column auto-detect, saved per account) and OFX/QFX/QBO. Duplicates are skipped;
  a whole import can be undone. Statement balances are read when present.
- "History mode" imports a file with your own past categories (e.g. a QuickBooks
  Self-Employed export) and maps its category names to the app's categories.
- Categorizing order: rules (with per-transaction "ignore this rule") → transfers → trip
  window → past choices for the same merchant → built-in keyword hints → Needs Review.
- Needs Review has keyboard shortcuts, bulk actions and undo. The transaction panel shows
  which rule set a transaction, with ignore/delete for that rule, and a Save button.
- Used by the owner with real bank files; import works.

## Decisions made
- No bank linking (no Plaid etc.); monthly file downloads only.
- Rule results are confirmed automatically; history/keyword matches are only suggestions.

## Open issues
- The owner wants their QuickBooks rules in the app. There is no rules import, and QuickBooks
  Self-Employed does not appear to export rules (unconfirmed).

## Next steps
1. Confirm whether the owner can export rules from QuickBooks. If not, either import their
   transaction history in history mode or build rules from a list or screenshot they provide.
2. If useful, add a "create rules from history" step that turns consistent merchant →
   category history into rules for the owner to approve.
