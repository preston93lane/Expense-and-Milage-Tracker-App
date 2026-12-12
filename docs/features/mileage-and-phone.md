# Mileage and phone

## Current behavior
- Mileage page (web/src/pages/MileagePage.tsx): drives grouped by day with filters (To review,
  Business, Commute, Personal, All), editable miles, Business/Personal/Commute, purpose, delete,
  bulk Approve/Business/Personal/Commute, Undo on every edit (drive_undo table). Tiles: business
  miles, deduction, commute/personal miles, drives to review. Nav badge = unreviewed drives.
- Only reviewed business drives count: taxService.mileageDeductionCents (Schedule C line 9) and
  /api/mileage/summary. Each drive uses the IRS rate for its own date.
- Timeline import (core/src/mileage/timeline.ts): iPhone, Android and older Takeout formats;
  driving activities only; joins drives split by stops of 5 min or less; links visits at each end
  (Google place ID); duplicates skipped by start/end minute; whole import can be undone.
  Odd distances get a review reason (no distance, shorter than straight line, faster than 95 mph,
  over 500 mi, more than 3× the direct route + 3 mi). "Approve as shown" skips those.
- Saved places (places table): named from a drive's pin button, matched by Google place ID or
  radius (150 m). Kind home/office/client/other, optional default type and purpose. Suggestions:
  a marked place decides either direction; client place → business "Visit <name>"; home ↔ office
  is commute unless "home office is my main place of business" (default on → business).
- Add a drive by hand: from/to (saved place name or any text), miles, round trip, purpose.
- Google route lookup (opt-in, owner's key in Mileage → Route lookup & rules, never returned by
  the API): Routes API computeRoutes, TRAFFIC_UNAWARE, distance only. Monthly cap (default 500,
  max 10,000) counted in route_lookups so it stays in Google's free allowance (~10,000/month for
  this SKU as of 2025–26). "Recalculate with Google" replaces the miles (undo-able).
- Phone (web/src/pages/PhonePage.tsx at /phone, PWA with web/public/sw.js + manifest):
  Start drive / End drive with GPS, purpose, type, optional miles. Saved in the phone's
  localStorage, sent to POST /api/phone/drives when reachable (ids made on the phone → no
  duplicates). Miles: typed, else Google (if key and under cap), else straight line × 1.25 with
  review reason "Check the miles for this drive".
- Home Wi-Fi mode (Settings → Phone & home Wi-Fi; off by default): passcode (scrypt), then a second
  HTTPS server on 0.0.0.0:4443 (server/src/services/wifiServer.ts). The app makes its own CA
  (data folder\wifi\, kept forever so the phone trusts it once) and a server certificate for the
  laptop's LAN IPs + <hostname>.local (remade when the address changes or near expiry). Phone
  pairs with the passcode → HttpOnly Secure cookie; 5 wrong tries → 5-minute lock; new passcode
  signs all phones out. Laptop-only even for paired phones: Wi-Fi, updates, quit, backups, email
  settings, Google key. Host check accepts only the certificate's names.

## Decisions made
- One editable miles number per drive; no original kept; no source label shown (source_key exists
  only to prevent duplicates).
- Phone sync over home Wi-Fi with passcode + installed certificate (owner, Dec 2026).
- Google routes with the owner's own key, kept free by the monthly cap (owner wants it free).
- Only reviewed drives count toward taxes.
- New dependency: node-forge 1.4.4 (pinned) — Node can't create certificates by itself.

## Open issues
- Not yet tried on the owner's iPhone or real Timeline export. The iPhone certificate steps are
  written from Apple's documented flow but untested on a device.
- Windows Firewall asks once to allow the app on networks; must choose Private.
- Drives aren't linked to business trips yet; no offline city names for unnamed places; the
  car-cost comparison still uses miles typed by hand.

## Next steps
1. Owner: install 0.3.0, import a (trimmed) Timeline, name Home and main clients, review.
2. Owner: switch on phone access and follow the setup steps; report anything that doesn't match.
3. Link drives to trips (trip window) and use logged miles in the car comparison / Part IV.
