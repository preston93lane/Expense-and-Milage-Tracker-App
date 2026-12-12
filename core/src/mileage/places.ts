import { haversineMiles, metersBetween, round1, type LatLng } from './geo';

export type DriveClassification = 'business' | 'personal' | 'commute';
export type PlaceKind = 'home' | 'office' | 'client' | 'other';

export interface SavedPlace {
  id: number;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
  googlePlaceId: string | null;
  kind: PlaceKind;
  defaultClassification: DriveClassification | null;
  defaultPurpose: string | null;
}

/** The saved place for a point: same Google place ID, or the closest one within its radius. */
export function matchPlace(point: LatLng, googlePlaceId: string | null, places: SavedPlace[]): SavedPlace | null {
  if (googlePlaceId) {
    const byId = places.find((p) => p.googlePlaceId === googlePlaceId);
    if (byId) return byId;
  }
  let best: SavedPlace | null = null;
  let bestM = Infinity;
  for (const p of places) {
    const m = metersBetween(point, p);
    if (m <= p.radiusM && m < bestM) {
      best = p;
      bestM = m;
    }
  }
  return best;
}

/**
 * Suggest business/personal/commute from the two ends of a drive.
 *  - A place you marked (e.g. "Acme Corp → business, Client visit") decides,
 *    whichever end it's on, so the drive back home counts too.
 *  - Home ↔ your regular office is commuting, unless your home office is your
 *    main place of business (then those drives are business).
 */
export function suggestDriveClassification(
  from: SavedPlace | null,
  to: SavedPlace | null,
  homeIsPrincipalOffice: boolean,
): { classification: DriveClassification; purpose: string | null } | null {
  const marked = (to?.defaultClassification ? to : null) ?? (from?.defaultClassification ? from : null);
  if (marked) return { classification: marked.defaultClassification!, purpose: marked.defaultPurpose };
  const kinds = [from?.kind, to?.kind];
  if (kinds.includes('home') && kinds.includes('office')) {
    return homeIsPrincipalOffice
      ? { classification: 'business', purpose: 'To the office' }
      : { classification: 'commute', purpose: null };
  }
  if (kinds.includes('client')) {
    const client = to?.kind === 'client' ? to : from!;
    return { classification: 'business', purpose: client.defaultPurpose ?? `Visit ${client.name}` };
  }
  return null;
}

/**
 * Phone-logged drives only know where they started and ended. Until a route
 * lookup replaces it, use the straight line × 1.25 (typical road detour)
 * and ask for a check.
 */
export function estimateMilesFromEnds(start: LatLng, end: LatLng): number {
  return round1(haversineMiles(start, end) * 1.25);
}
