import { haversineMiles, metersBetween, parseLatLng, round1, type LatLng } from './geo';

/**
 * Google Maps Timeline exports. The phone-side export is the only source since
 * Google moved Timeline onto the device; three shapes exist:
 *  - iPhone: a top-level array of segments, coordinates as "geo:lat,lng",
 *    numbers as strings ("distanceMeters": "12345.0", "probability": "0.000000").
 *  - Android: { semanticSegments: [...] }, coordinates as "42.1°, -83.2°".
 *  - Older Takeout "Semantic Location History": { timelineObjects: [...] }.
 * Don't filter on probability: iPhone exports often say "0.000000" for real drives.
 */

export interface TimelineDrive {
  /** Stable identity for de-duplication across overlapping exports. */
  key: string;
  startTime: string;
  endTime: string;
  /** Local date of the start (from the timestamp's own offset). */
  date: string;
  start: LatLng;
  end: LatLng;
  startPlaceId: string | null;
  endPlaceId: string | null;
  startPlaceName: string | null;
  endPlaceName: string | null;
  miles: number;
  /** Why this drive should be looked at, or null. */
  reviewReason: string | null;
}

export interface TimelineVisit {
  startTime: string;
  endTime: string;
  location: LatLng;
  placeId: string | null;
  name: string | null;
  semanticType: string | null;
}

export interface TimelineParseResult {
  format: 'ios' | 'android' | 'takeout';
  drives: TimelineDrive[];
  visits: TimelineVisit[];
  /** Non-driving movement that was skipped (walking, flights…), for the summary. */
  skipped: number;
}

interface RawMove {
  startTime: string;
  endTime: string;
  type: string;
  start: LatLng | null;
  end: LatLng | null;
  meters: number | null;
}

const DRIVING = /passenger.?vehicle|in.?vehicle|in.?car|driving|motorcycl/i;

function num(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

function fromSegments(segments: Record<string, any>[]) {
  const moves: RawMove[] = [];
  const visits: TimelineVisit[] = [];
  for (const s of segments) {
    if (s.activity) {
      const a = s.activity;
      moves.push({
        startTime: s.startTime,
        endTime: s.endTime,
        type: String(a.topCandidate?.type ?? ''),
        start: parseLatLng(a.start),
        end: parseLatLng(a.end),
        meters: num(a.distanceMeters),
      });
    } else if (s.visit) {
      const c = s.visit.topCandidate ?? {};
      const loc = parseLatLng(c.placeLocation);
      if (loc) {
        visits.push({
          startTime: s.startTime, endTime: s.endTime, location: loc,
          placeId: str(c.placeID) ?? str(c.placeId), name: null, semanticType: str(c.semanticType),
        });
      }
    }
  }
  return { moves, visits };
}

function fromTakeout(objects: Record<string, any>[]) {
  const moves: RawMove[] = [];
  const visits: TimelineVisit[] = [];
  for (const o of objects) {
    if (o.activitySegment) {
      const a = o.activitySegment;
      moves.push({
        startTime: a.duration?.startTimestamp,
        endTime: a.duration?.endTimestamp,
        type: String(a.activityType ?? ''),
        start: parseLatLng(a.startLocation),
        end: parseLatLng(a.endLocation),
        meters: num(a.distance) ?? num(a.waypointPath?.distanceMeters),
      });
    } else if (o.placeVisit) {
      const p = o.placeVisit;
      const loc = parseLatLng(p.location);
      if (loc) {
        visits.push({
          startTime: p.duration?.startTimestamp, endTime: p.duration?.endTimestamp, location: loc,
          placeId: str(p.location?.placeId), name: str(p.location?.name), semanticType: str(p.location?.semanticType),
        });
      }
    }
  }
  return { moves, visits };
}

/** "2026-03-05T08:10:00.000-05:00" → "2026-03-05" (the local date where the drive started). */
export function localDate(timestamp: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(timestamp) ? timestamp.slice(0, 10) : new Date(timestamp).toISOString().slice(0, 10);
}

const minuteOf = (t: string) => Math.round(Date.parse(t) / 60000);
export const driveKey = (startTime: string, endTime: string) => `${minuteOf(startTime)}-${minuteOf(endTime)}`;

/** Reasons a Timeline distance looks wrong. Null when it looks fine. */
export function distanceProblem(start: LatLng, end: LatLng, miles: number, startTime: string, endTime: string): string | null {
  const straight = haversineMiles(start, end);
  const hours = (Date.parse(endTime) - Date.parse(startTime)) / 3_600_000;
  if (!(miles > 0)) return 'No distance was recorded';
  if (miles + 0.2 < straight * 0.95) return 'Shorter than the straight-line distance between the two ends';
  if (hours > 0 && miles / hours > 95) return 'Faster than driving speed — probably a flight or a GPS jump';
  if (miles > 500) return 'Over 500 miles in one drive';
  if (straight > 0.5 && miles > straight * 3 + 3) return 'Much longer than the direct route — check for a GPS glitch';
  return null;
}

function nearestVisit(visits: TimelineVisit[], at: LatLng, time: string, side: 'before' | 'after'): TimelineVisit | null {
  const t = Date.parse(time);
  let best: TimelineVisit | null = null;
  let bestGap = Infinity;
  for (const v of visits) {
    const gap = side === 'before' ? t - Date.parse(v.endTime) : Date.parse(v.startTime) - t;
    if (gap < -5 * 60_000 || gap > 30 * 60_000) continue;
    if (metersBetween(v.location, at) > 800) continue;
    if (Math.abs(gap) < bestGap) {
      bestGap = Math.abs(gap);
      best = v;
    }
  }
  return best;
}

export interface ParseOptions {
  /** Join drives separated by a stop this short (gas, drive-through). Default 5 minutes. */
  mergeGapMinutes?: number;
}

export function parseTimeline(json: unknown, opts: ParseOptions = {}): TimelineParseResult {
  let format: TimelineParseResult['format'];
  let raw: { moves: RawMove[]; visits: TimelineVisit[] };
  if (Array.isArray(json)) {
    format = 'ios';
    raw = fromSegments(json);
  } else if (json && typeof json === 'object' && Array.isArray((json as any).semanticSegments)) {
    format = 'android';
    raw = fromSegments((json as any).semanticSegments);
  } else if (json && typeof json === 'object' && Array.isArray((json as any).timelineObjects)) {
    format = 'takeout';
    raw = fromTakeout((json as any).timelineObjects);
  } else {
    throw new Error("This doesn't look like a Google Maps Timeline export");
  }

  const valid = raw.moves.filter((m) => m.startTime && m.endTime && !Number.isNaN(Date.parse(m.startTime)));
  const drivesRaw = valid
    .filter((m) => DRIVING.test(m.type) && m.start && m.end)
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const skipped = valid.length - drivesRaw.length;

  // Merge drives split by a short stop.
  const gapMs = (opts.mergeGapMinutes ?? 5) * 60_000;
  const merged: RawMove[] = [];
  for (const m of drivesRaw) {
    const prev = merged[merged.length - 1];
    if (prev && Date.parse(m.startTime) - Date.parse(prev.endTime) <= gapMs && Date.parse(m.startTime) >= Date.parse(prev.endTime) - 60_000) {
      prev.endTime = m.endTime;
      prev.end = m.end;
      prev.meters = prev.meters != null && m.meters != null ? prev.meters + m.meters : null;
    } else {
      merged.push({ ...m });
    }
  }

  const visits = raw.visits.filter((v) => v.startTime && v.endTime);
  const drives = merged.map((m): TimelineDrive => {
    const start = m.start!;
    const end = m.end!;
    const miles = m.meters != null ? round1(m.meters / 1609.344) : 0;
    const before = nearestVisit(visits, start, m.startTime, 'before');
    const after = nearestVisit(visits, end, m.endTime, 'after');
    return {
      key: driveKey(m.startTime, m.endTime),
      startTime: m.startTime,
      endTime: m.endTime,
      date: localDate(m.startTime),
      start,
      end,
      startPlaceId: before?.placeId ?? null,
      endPlaceId: after?.placeId ?? null,
      startPlaceName: before?.name ?? (before?.semanticType && /home|work/i.test(before.semanticType) ? cap(before.semanticType) : null),
      endPlaceName: after?.name ?? (after?.semanticType && /home|work/i.test(after.semanticType) ? cap(after.semanticType) : null),
      miles,
      reviewReason: distanceProblem(start, end, miles, m.startTime, m.endTime),
    };
  });
  return { format, drives, visits, skipped };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
