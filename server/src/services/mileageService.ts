import {
  estimateMilesFromEnds,
  matchPlace,
  round1,
  suggestDriveClassification,
  type DriveClassification,
  type LatLng,
  type PlaceKind,
  type SavedPlace,
  type TimelineDrive,
} from '@et/core';
import { getSetting, setSetting, type DB } from '../db/database';

export interface PlaceRow {
  id: number;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  google_place_id: string | null;
  address: string | null;
  kind: PlaceKind;
  default_classification: DriveClassification | null;
  default_purpose: string | null;
  client_id: number | null;
}

export interface DriveRow {
  id: number;
  date: string;
  start_time: string | null;
  end_time: string | null;
  from_place_id: number | null;
  to_place_id: number | null;
  from_label: string | null;
  to_label: string | null;
  start_lat: number | null;
  start_lng: number | null;
  end_lat: number | null;
  end_lng: number | null;
  start_google_id: string | null;
  end_google_id: string | null;
  miles: number;
  classification: DriveClassification | null;
  status: 'unreviewed' | 'reviewed';
  review_reason: string | null;
  purpose: string | null;
  trip_id: number | null;
  client_id: number | null;
  notes: string | null;
  source_key: string | null;
  import_id: number | null;
}

export const placeToCore = (p: PlaceRow): SavedPlace => ({
  id: p.id, name: p.name, lat: p.lat, lng: p.lng, radiusM: p.radius_m, googlePlaceId: p.google_place_id, kind: p.kind,
  defaultClassification: p.default_classification, defaultPurpose: p.default_purpose,
});

export function placeToApi(p: PlaceRow) {
  return {
    id: p.id, name: p.name, lat: p.lat, lng: p.lng, radiusM: p.radius_m, googlePlaceId: p.google_place_id, address: p.address,
    kind: p.kind, defaultClassification: p.default_classification, defaultPurpose: p.default_purpose, clientId: p.client_id,
  };
}

export function loadPlaces(db: DB): PlaceRow[] {
  return db.prepare('SELECT * FROM places ORDER BY name').all() as PlaceRow[];
}

export function driveToApi(d: DriveRow, places: Map<number, PlaceRow>) {
  const from = d.from_place_id ? places.get(d.from_place_id) : undefined;
  const to = d.to_place_id ? places.get(d.to_place_id) : undefined;
  return {
    id: d.id,
    date: d.date,
    startTime: d.start_time,
    endTime: d.end_time,
    fromPlaceId: d.from_place_id,
    toPlaceId: d.to_place_id,
    from: from?.name ?? d.from_label,
    to: to?.name ?? d.to_label,
    start: d.start_lat != null && d.start_lng != null ? { lat: d.start_lat, lng: d.start_lng } : null,
    end: d.end_lat != null && d.end_lng != null ? { lat: d.end_lat, lng: d.end_lng } : null,
    miles: d.miles,
    classification: d.classification,
    status: d.status,
    reviewReason: d.review_reason,
    purpose: d.purpose,
    tripId: d.trip_id,
    clientId: d.client_id,
    notes: d.notes,
    importId: d.import_id,
  };
}

export const homeIsPrincipal = (db: DB) => getSetting<boolean>(db, 'home_office_principal', true) !== false;

/** Match both ends to saved places and fill in a suggested classification/purpose. */
export function placeFacts(
  db: DB,
  places: PlaceRow[],
  start: LatLng | null,
  end: LatLng | null,
  startGoogleId: string | null,
  endGoogleId: string | null,
) {
  const core = places.map(placeToCore);
  const from = start ? matchPlace(start, startGoogleId, core) : null;
  const to = end ? matchPlace(end, endGoogleId, core) : null;
  const suggestion = suggestDriveClassification(from, to, homeIsPrincipal(db));
  const client = [to, from].map((p) => (p ? places.find((x) => x.id === p.id)?.client_id : null)).find((c) => c) ?? null;
  return { fromPlaceId: from?.id ?? null, toPlaceId: to?.id ?? null, suggestion, clientId: client };
}

/** After places change: re-match drives and fill suggestions on drives you haven't reviewed. */
export function rematchDrives(db: DB): number {
  const places = loadPlaces(db);
  const rows = db.prepare("SELECT * FROM drives WHERE start_lat IS NOT NULL AND (status = 'unreviewed' OR from_place_id IS NULL OR to_place_id IS NULL)").all() as DriveRow[];
  const upd = db.prepare(
    'UPDATE drives SET from_place_id = ?, to_place_id = ?, classification = ?, purpose = ?, client_id = ? WHERE id = ?',
  );
  let changed = 0;
  db.transaction(() => {
    for (const d of rows) {
      const f = placeFacts(db, places, { lat: d.start_lat!, lng: d.start_lng! },
        d.end_lat != null ? { lat: d.end_lat, lng: d.end_lng! } : null, d.start_google_id, d.end_google_id);
      const reviewed = d.status === 'reviewed';
      const next = {
        from: f.fromPlaceId ?? d.from_place_id,
        to: f.toPlaceId ?? d.to_place_id,
        cls: reviewed ? d.classification : (f.suggestion?.classification ?? d.classification),
        purpose: reviewed ? d.purpose : (d.purpose ?? f.suggestion?.purpose ?? null),
        client: d.client_id ?? f.clientId,
      };
      if (next.from !== d.from_place_id || next.to !== d.to_place_id || next.cls !== d.classification || next.purpose !== d.purpose || next.client !== d.client_id) {
        upd.run(next.from, next.to, next.cls, next.purpose, next.client, d.id);
        changed++;
      }
    }
  })();
  return changed;
}

export function importTimelineDrives(db: DB, fileName: string, format: string, drives: TimelineDrive[]) {
  const places = loadPlaces(db);
  const importId = Number(db.prepare('INSERT INTO drive_imports (file_name, format) VALUES (?, ?)').run(fileName, format).lastInsertRowid);
  const ins = db.prepare(`INSERT OR IGNORE INTO drives
    (date, start_time, end_time, from_place_id, to_place_id, from_label, to_label, start_lat, start_lng, end_lat, end_lng,
     start_google_id, end_google_id, miles, classification, status, review_reason, purpose, client_id, source_key, import_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', ?, ?, ?, ?, ?)`);
  let added = 0;
  let flagged = 0;
  db.transaction(() => {
    for (const d of drives) {
      const f = placeFacts(db, places, d.start, d.end, d.startPlaceId, d.endPlaceId);
      const info = ins.run(
        d.date, d.startTime, d.endTime, f.fromPlaceId, f.toPlaceId, d.startPlaceName, d.endPlaceName,
        d.start.lat, d.start.lng, d.end.lat, d.end.lng, d.startPlaceId, d.endPlaceId, d.miles,
        f.suggestion?.classification ?? null, d.reviewReason, f.suggestion?.purpose ?? null, f.clientId, `tl:${d.key}`, importId,
      );
      if (info.changes) {
        added++;
        if (d.reviewReason) flagged++;
      }
    }
    db.prepare('UPDATE drive_imports SET added = ?, duplicates = ? WHERE id = ?').run(added, drives.length - added, importId);
  })();
  if (added === 0) db.prepare('DELETE FROM drive_imports WHERE id = ?').run(importId);
  return { importId: added ? importId : null, added, duplicates: drives.length - added, flagged };
}

/** Save the current rows so an edit/delete can be undone. Returns the undo id. */
export function snapshotDrives(db: DB, ids: number[], summary: string): number | null {
  if (!ids.length) return null;
  const rows = db.prepare(`SELECT * FROM drives WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  return Number(db.prepare('INSERT INTO drive_undo (summary, snapshot) VALUES (?, ?)').run(summary, JSON.stringify(rows)).lastInsertRowid);
}

export function undoDrives(db: DB, undoId: number): number {
  const row = db.prepare('SELECT * FROM drive_undo WHERE id = ?').get(undoId) as { snapshot: string; undone_at: string | null } | undefined;
  if (!row || row.undone_at) return 0;
  const rows = JSON.parse(row.snapshot) as Record<string, unknown>[];
  db.transaction(() => {
    for (const r of rows) {
      const cols = Object.keys(r);
      db.prepare(`INSERT OR REPLACE INTO drives (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => r[c] as never));
    }
    db.prepare("UPDATE drive_undo SET undone_at = datetime('now') WHERE id = ?").run(undoId);
  })();
  return rows.length;
}

// ---------------------------------------------------------------------------
// Google route distance (opt-in, owner's own key, free monthly allowance).
// ---------------------------------------------------------------------------

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type RouteEnd = LatLng | string;

export const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
export const DEFAULT_ROUTE_CAP = 500;

const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);

export function routeUsage(db: DB) {
  const used = (db.prepare('SELECT count FROM route_lookups WHERE month = ?').get(monthKey()) as { count: number } | undefined)?.count ?? 0;
  return {
    hasKey: !!getSetting<string>(db, 'google_maps_api_key', ''),
    monthlyCap: getSetting<number>(db, 'google_route_monthly_cap', DEFAULT_ROUTE_CAP),
    usedThisMonth: used,
  };
}

export function setRouteSettings(db: DB, apiKey: string | undefined, monthlyCap: number | undefined) {
  if (apiKey !== undefined) setSetting(db, 'google_maps_api_key', apiKey);
  if (monthlyCap !== undefined) setSetting(db, 'google_route_monthly_cap', monthlyCap);
}

const waypoint = (e: RouteEnd) =>
  typeof e === 'string' ? { address: e } : { location: { latLng: { latitude: e.lat, longitude: e.lng } } };

/** Driving miles between two points or addresses using Google's Routes API. */
export async function googleRouteMiles(db: DB, from: RouteEnd, to: RouteEnd, fetchImpl: FetchLike = fetch): Promise<number> {
  const key = getSetting<string>(db, 'google_maps_api_key', '');
  if (!key) throw new Error('Add your Google Maps key in Mileage → Settings first');
  const usage = routeUsage(db);
  if (usage.usedThisMonth >= usage.monthlyCap) {
    throw new Error(`This month's limit of ${usage.monthlyCap} route lookups is used up (it keeps you inside Google's free allowance)`);
  }
  db.prepare('INSERT INTO route_lookups (month, count) VALUES (?, 1) ON CONFLICT(month) DO UPDATE SET count = count + 1').run(monthKey());
  const res = await fetchImpl(ROUTES_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.distanceMeters' },
    body: JSON.stringify({ origin: waypoint(from), destination: waypoint(to), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', units: 'IMPERIAL' }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { routes?: { distanceMeters?: number }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`Google: ${body.error?.message ?? `error ${res.status}`}`);
  const meters = body.routes?.[0]?.distanceMeters;
  if (meters == null) throw new Error('Google found no driving route between those places');
  return round1(meters / 1609.344);
}

/** Miles for a phone-logged drive: what you typed, else Google, else a straight-line estimate to check. */
export async function phoneDriveMiles(db: DB, start: LatLng, end: LatLng, typed: number | null, fetchImpl?: FetchLike) {
  if (typed != null) return { miles: round1(typed), reason: null };
  const usage = routeUsage(db);
  if (usage.hasKey && usage.usedThisMonth < usage.monthlyCap) {
    try {
      return { miles: await googleRouteMiles(db, start, end, fetchImpl), reason: null };
    } catch {
      /* fall through to the estimate */
    }
  }
  return { miles: estimateMilesFromEnds(start, end), reason: 'Check the miles for this drive' };
}
