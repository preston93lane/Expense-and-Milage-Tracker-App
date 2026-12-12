# Time tracking and profitability

## Current behavior
- Timer (one running at a time) or manual entries, linked to client, project or trip, with
  activity, billable flag and rate (entry → client rate → default rate).
- Stopping a timer in under a minute discards the entry.
- Weekly hours chart and where-time-goes breakdown; unbilled time becomes a draft invoice.
- Profitability: per client and project, (income − direct costs) ÷ hours, compared with a
  target rate. Time on a client's trip counts for that client.
- Car comparison: standard mileage rate vs actual costs × business %. Gas/repairs come from
  the "Vehicle: gas, repairs, insurance" category; the rest is entered per year.

## Decisions made
- Max 24 hours per entry.
- Business miles in the car comparison are typed in by hand until mileage tracking exists.

## Open issues
- None known.

## Next steps
- When mileage exists, fill business miles from logged drives (code already prefers drives).
