# Planning and receipts

## Current behavior
- Subscriptions: detects recurring charges (current price, frequency) with ideas for
  replacing them with an agent workflow or a self-built tool.
- Cash flow: 90-day balance forecast from recurring bills, retainers and estimated tax payments.
- Budgets per category with pace.
- Receipts: upload PDF/image/email/HTML/text; reads merchant, date and total; auto-matches to
  a transaction when confident, otherwise suggests. Emails/HTML are served as downloads,
  never shown inside the app.
- Optional email collection over IMAP from the owner's own mailbox (Gmail, iCloud, Zoho, Yahoo)
  with an app password; off unless turned on.

## Decisions made
- Email sync is the only built feature that goes online, and only when switched on.

## Open issues
- Email sync has never been tested against a real mailbox.
- The owner still has to pick which subscriptions to replace.

## Next steps
- Owner tries email sync with an app password and reports problems.
- Review the subscription list with the owner and plan replacements.
