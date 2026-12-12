# Mileage and phone (not built)

## Current behavior
- Nothing is built. Tax and trip pages count mileage as $0; the car comparison uses miles
  typed by hand. taxService reads a `drives` table that doesn't exist yet.
- Mileage rates (with effective dates) are already stored, including the 2026 mid-year change.

## Decisions made
- Drives come from the iPhone Google Maps Timeline export (iOS format: `geo:lat,lng`,
  `distanceMeters` as a string; don't filter on `probability`, it can be "0.000000"),
  plus manual entry.
- Distances: one editable miles number per drive. Don't keep the original value and don't
  show where a distance came from.
- Online route distance via Google Maps (Routes API) with the owner's own key entered in
  settings, never in chat. A "recalculate with Google" button.
- Suspicious Timeline distances go to Needs Review. Undo for edits.
- The owner wants to log mileage from the phone and have it reach the laptop app.

## Open issues
- How the phone reaches the laptop: the original plan is home Wi-Fi access (passcode,
  HTTPS certificate installed on the iPhone) plus an offline Quick Log web app that syncs
  when back home. Needs owner sign-off; it changes the "listens on this computer only" rule.
- The owner's full Timeline file is too large to upload; trimming it is on their to-do list.

## Next steps
1. Agree the phone approach with the owner.
2. Build drives storage, Timeline import, review screen and manual entry.
3. Build phone logging and sync; then link drives to trips and Schedule C line 9.
