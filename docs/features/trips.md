# Business trips

## Current behavior
- Create a trip from dates, city/state and purpose; the app gathers charges in that window,
  bookings made beforehand (airlines, hotels, rental cars) and bills that post afterwards.
- Suggests trips from clusters of out-of-state card activity.
- Trip detail shows income, costs, profit, margin and per-day figures; trips can be compared.
- A trip can be linked to a client, project and agreed fee.

## Decisions made
- Dates are the main signal; location is secondary (online charges show HQ cities).
- Airline and travel-agency charges don't count as location evidence.
- Hotels keep their own brand names (Hampton is not shown as Hilton).
- Trip income candidates are deposits with no category or an income category only.

## Open issues
- Drives are not linked to trips yet (mileage isn't built), so trip profit has no mileage cost.

## Next steps
- Once mileage exists, link drives during the trip window and add their cost to trip profit.
