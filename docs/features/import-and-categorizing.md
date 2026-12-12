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
- Rules → "Bring QuickBooks rules over" (QuickBooks Self-Employed has no rules export):
  - From history: merchants categorized the same way at least twice (90% agreement, no
    splits) that no rule covers yet become "merchant is X" rules, ticked for approval.
  - Type or paste a list, one rule per line: `Delta -> Airfare`, tab- or comma-separated
    columns, or QuickBooks wording (`Description contains "UBER" → Travel`). Becomes
    "description contains" rules. "Personal"/"Transfer" set that instead of a category.
  - Unknown category names are flagged; nothing is saved until Create. Duplicates skipped.
  - Code: core/src/categorize/ruleSuggestions.ts; GET /api/rules/suggestions,
    POST /api/rules/parse-list, POST /api/rules/bulk; web/src/components/BringRulesOver.tsx.

## Decisions made
- No bank linking (no Plaid etc.); monthly file downloads only.
- Rule results are confirmed automatically; history/keyword matches are only suggestions.

## Open issues
- Not yet tried by the owner on real QuickBooks history.

## Next steps
1. Owner: import the QuickBooks transaction export in history mode, then Rules → Bring
   QuickBooks rules over. Copy any rules that don't show up into the list tab.
2. If the suggestions are too many or too few, tune minCount / 90% agreement.
