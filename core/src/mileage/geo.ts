export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_MILES = 3958.7613;

/** Straight-line ("as the crow flies") distance in miles. */
export function haversineMiles(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function metersBetween(a: LatLng, b: LatLng): number {
  return haversineMiles(a, b) * 1609.344;
}

/**
 * Read a coordinate in any of the forms Google uses:
 *   "geo:42.2411,-83.6129"        (iPhone export)
 *   "42.2411°, -83.6129°"         (Android export)
 *   { latLng: "42.24°, -83.61°" } / { latitudeE7, longitudeE7 } (older Takeout)
 */
export function parseLatLng(v: unknown): LatLng | null {
  if (v == null) return null;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('latLng' in o) return parseLatLng(o.latLng);
    if ('latitudeE7' in o && 'longitudeE7' in o) {
      return valid(Number(o.latitudeE7) / 1e7, Number(o.longitudeE7) / 1e7);
    }
    if ('lat' in o && 'lng' in o) return valid(Number(o.lat), Number(o.lng));
    return null;
  }
  const m = /(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)/.exec(String(v).replace(/^geo:/, ''));
  return m ? valid(Number(m[1]), Number(m[2])) : null;
}

function valid(lat: number, lng: number): LatLng | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export const round1 = (n: number) => Math.round(n * 10) / 10;
