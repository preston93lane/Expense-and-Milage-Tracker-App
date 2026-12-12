import { parseLatLng, parseTimeline, round1, type LatLng } from '@et/core';
import type { FastifyInstance } from 'fastify';
import { badRequest, notFound, optInt, optStr, toInt, type AppContext } from '../context';
import { getSetting, setSetting } from '../db/database';
import {
  driveToApi,
  googleRouteMiles,
  importTimelineDrives,
  loadPlaces,
  placeToApi,
  rematchDrives,
  routeUsage,
  setRouteSettings,
  snapshotDrives,
  undoDrives,
  type DriveRow,
  type FetchLike,
  type PlaceRow,
} from '../services/mileageService';

const CLASSES = ['business', 'personal', 'commute'];
const KINDS = ['home', 'office', 'client', 'other'];
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function classOrNull(v: unknown) {
  if (v === null || v === undefined || v === '') return null;
  if (!CLASSES.includes(String(v))) badRequest('classification must be business, personal or commute');
  return String(v) as DriveRow['classification'];
}

function milesOf(v: unknown): number {
  const n = Number(v);
  if (!(n >= 0 && n < 2000)) badRequest('Miles must be between 0 and 2,000');
  return round1(n);
}

export interface MileageRouteOptions {
  fetchImpl?: FetchLike;
}

export function mileageRoutes(app: FastifyInstance, ctx: AppContext, opts: MileageRouteOptions = {}) {
  const placeMap = () => new Map(loadPlaces(ctx.db).map((p) => [p.id, p]));
  const getDrive = (id: number) => {
    const d = ctx.db.prepare('SELECT * FROM drives WHERE id = ?').get(id) as DriveRow | undefined;
    if (!d) notFound('Drive not found');
    return d;
  };
  const one = (id: number) => driveToApi(getDrive(id), placeMap());

  // ---------------------------------------------------------------- drives
  app.get('/api/drives', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const where: string[] = [];
    const args: unknown[] = [];
    if (isDate(q.from)) where.push('date >= ?') && args.push(q.from);
    if (isDate(q.to)) where.push('date <= ?') && args.push(q.to);
    if (q.status === 'unreviewed' || q.status === 'reviewed') where.push('status = ?') && args.push(q.status);
    if (q.classification && CLASSES.includes(q.classification)) where.push('classification = ?') && args.push(q.classification);
    if (q.q) {
      where.push('(purpose LIKE ? OR from_label LIKE ? OR to_label LIKE ? OR from_place_id IN (SELECT id FROM places WHERE name LIKE ?) OR to_place_id IN (SELECT id FROM places WHERE name LIKE ?))');
      const like = `%${q.q}%`;
      args.push(like, like, like, like, like);
    }
    const sql = `SELECT * FROM drives ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY date DESC, start_time DESC, id DESC LIMIT ?`;
    const rows = ctx.db.prepare(sql).all(...args, Math.min(optInt(q.limit) ?? 2000, 5000)) as DriveRow[];
    const places = placeMap();
    return rows.map((d) => driveToApi(d, places));
  });

  /** A drive you type in yourself (from the laptop or the phone). */
  app.post('/api/drives', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!isDate(b.date)) badRequest('Pick a date');
    let miles = milesOf(b.miles);
    if (b.roundTrip === true) miles = round1(miles * 2);
    const fromPlaceId = optInt(b.fromPlaceId) ?? null;
    const toPlaceId = optInt(b.toPlaceId) ?? null;
    const from = optStr(b.from) ?? null;
    const to = optStr(b.to) ?? null;
    if (!fromPlaceId && !from) badRequest('Where did the drive start?');
    if (!toPlaceId && !to) badRequest('Where did it go?');
    const classification = classOrNull(b.classification) ?? 'business';
    const purpose = optStr(b.purpose) ?? null;
    if (classification === 'business' && !purpose) badRequest('Add the business purpose (the IRS asks for it)');
    const info = ctx.db
      .prepare(`INSERT INTO drives (date, from_place_id, to_place_id, from_label, to_label, miles, classification, status, purpose, trip_id, client_id, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'reviewed', ?, ?, ?, ?)`)
      .run(b.date, fromPlaceId, toPlaceId, from, to, miles, classification, purpose, optInt(b.tripId) ?? null, optInt(b.clientId) ?? null,
        optStr(b.notes) ?? (b.roundTrip === true ? 'Round trip' : null));
    return one(Number(info.lastInsertRowid));
  });

  app.patch('/api/drives/:id', async (req) => {
    const id = toInt((req.params as { id: string }).id, 'id');
    const d = getDrive(id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const next = { ...d };
    if ('miles' in b) next.miles = milesOf(b.miles);
    if ('date' in b) {
      if (!isDate(b.date)) badRequest('Invalid date');
      next.date = b.date as string;
    }
    if ('classification' in b) next.classification = classOrNull(b.classification);
    if ('purpose' in b) next.purpose = optStr(b.purpose) ?? null;
    if ('from' in b) next.from_label = optStr(b.from) ?? null;
    if ('to' in b) next.to_label = optStr(b.to) ?? null;
    if ('tripId' in b) next.trip_id = optInt(b.tripId) ?? null;
    if ('clientId' in b) next.client_id = optInt(b.clientId) ?? null;
    if ('notes' in b) next.notes = optStr(b.notes) ?? null;
    // Deciding business/personal (or fixing miles) counts as reviewing it, unless told otherwise.
    if ('status' in b) {
      if (b.status !== 'reviewed' && b.status !== 'unreviewed') badRequest('Unknown status');
      next.status = b.status;
    } else if ('classification' in b || 'miles' in b) {
      next.status = next.classification ? 'reviewed' : 'unreviewed';
    }
    if (next.status === 'reviewed' && !next.classification) badRequest('Choose business, personal or commute first');
    if ('miles' in b || next.status === 'reviewed') next.review_reason = null;
    const undoId = snapshotDrives(ctx.db, [id], 'Edit drive');
    ctx.db
      .prepare(`UPDATE drives SET miles = ?, date = ?, classification = ?, purpose = ?, from_label = ?, to_label = ?, trip_id = ?,
        client_id = ?, notes = ?, status = ?, review_reason = ? WHERE id = ?`)
      .run(next.miles, next.date, next.classification, next.purpose, next.from_label, next.to_label, next.trip_id,
        next.client_id, next.notes, next.status, next.review_reason, id);
    return { drive: one(id), undoId };
  });

  app.post('/api/drives/bulk', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(b.ids) || b.ids.length === 0) badRequest('Choose some drives');
    const ids = (b.ids as unknown[]).map((v) => toInt(v, 'id'));
    const rows = ids.map(getDrive);
    const classification = 'classification' in b ? classOrNull(b.classification) : undefined;
    const purpose = optStr(b.purpose);
    const approve = b.approve === true;
    if (classification === undefined && !purpose && !approve) badRequest('Nothing to change');
    const undoId = snapshotDrives(ctx.db, ids, `Change ${ids.length} drives`);
    let updated = 0;
    let skipped = 0;
    ctx.db.transaction(() => {
      for (const d of rows) {
        const cls = classification !== undefined ? classification : d.classification;
        // "Approve" never waves through a drive whose distance looked wrong; open it and check the miles.
        if (approve && (!cls || (d.review_reason && classification === undefined))) {
          skipped++;
          continue;
        }
        ctx.db
          .prepare("UPDATE drives SET classification = ?, purpose = COALESCE(?, purpose), status = CASE WHEN ? IS NULL THEN 'unreviewed' ELSE 'reviewed' END, review_reason = CASE WHEN ? IS NULL THEN review_reason ELSE NULL END WHERE id = ?")
          .run(cls, purpose ?? null, cls, cls, d.id);
        updated++;
      }
    })();
    return { updated, skipped, undoId };
  });

  app.delete('/api/drives/:id', async (req) => {
    const id = toInt((req.params as { id: string }).id, 'id');
    getDrive(id);
    const undoId = snapshotDrives(ctx.db, [id], 'Delete drive');
    ctx.db.prepare('DELETE FROM drives WHERE id = ?').run(id);
    return { ok: true, undoId };
  });

  app.post('/api/drives/undo/:undoId', async (req) => {
    const restored = undoDrives(ctx.db, toInt((req.params as { undoId: string }).undoId, 'undoId'));
    if (!restored) badRequest('Nothing to undo');
    return { restored };
  });

  // ------------------------------------------------------- Timeline import
  app.post('/api/drives/import-timeline', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.content !== 'string' || !b.content) badRequest('Choose your Timeline.json file');
    let json: unknown;
    try {
      json = JSON.parse(b.content as string);
    } catch {
      badRequest("That file isn't valid JSON — export it again from Google Maps");
    }
    let parsed;
    try {
      parsed = parseTimeline(json);
    } catch (e) {
      badRequest((e as Error).message);
    }
    const from = isDate(b.from) ? b.from : null;
    const to = isDate(b.to) ? b.to : null;
    const drives = parsed.drives.filter((d) => (!from || d.date >= from) && (!to || d.date <= to));
    const res = importTimelineDrives(ctx.db, optStr(b.fileName) ?? 'Timeline.json', parsed.format, drives);
    return { ...res, found: drives.length, skippedOtherTravel: parsed.skipped, format: parsed.format };
  });

  app.get('/api/drive-imports', async () => ctx.db.prepare('SELECT * FROM drive_imports ORDER BY id DESC').all());

  /** Undo a whole import (drives you already edited are removed too). */
  app.delete('/api/drive-imports/:id', async (req) => {
    const id = toInt((req.params as { id: string }).id, 'id');
    const removed = ctx.db.prepare('DELETE FROM drives WHERE import_id = ?').run(id).changes;
    ctx.db.prepare('DELETE FROM drive_imports WHERE id = ?').run(id);
    return { removed };
  });

  // ---------------------------------------------------------------- places
  app.get('/api/places', async () => {
    const counts = new Map(
      (ctx.db.prepare('SELECT p, COUNT(*) n FROM (SELECT from_place_id p FROM drives UNION ALL SELECT to_place_id FROM drives) WHERE p IS NOT NULL GROUP BY p').all() as { p: number; n: number }[])
        .map((r) => [r.p, r.n]),
    );
    return loadPlaces(ctx.db).map((p) => ({ ...placeToApi(p), driveCount: counts.get(p.id) ?? 0 }));
  });

  function placeBody(b: Record<string, unknown>, cur?: PlaceRow) {
    const name = optStr(b.name) ?? cur?.name;
    if (!name) badRequest('Give the place a name');
    const kind = (optStr(b.kind) ?? cur?.kind ?? 'other') as PlaceRow['kind'];
    if (!KINDS.includes(kind)) badRequest('Unknown kind of place');
    const radius = b.radiusM !== undefined ? toInt(b.radiusM, 'radiusM') : (cur?.radius_m ?? 150);
    if (radius < 30 || radius > 5000) badRequest('Radius must be 30–5,000 meters');
    return {
      name: name!,
      kind,
      radius,
      address: 'address' in b ? (optStr(b.address) ?? null) : (cur?.address ?? null),
      cls: 'defaultClassification' in b ? classOrNull(b.defaultClassification) : (cur?.default_classification ?? null),
      purpose: 'defaultPurpose' in b ? (optStr(b.defaultPurpose) ?? null) : (cur?.default_purpose ?? null),
      clientId: 'clientId' in b ? (optInt(b.clientId) ?? null) : (cur?.client_id ?? null),
    };
  }

  /** Create a place from coordinates, or from one end of a drive ("Name this place"). */
  app.post('/api/places', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    let at: LatLng | null = null;
    let googleId: string | null = optStr(b.googlePlaceId) ?? null;
    if (b.driveId !== undefined) {
      const d = getDrive(toInt(b.driveId, 'driveId'));
      const startEnd = b.end === 'start';
      at = startEnd ? (d.start_lat != null ? { lat: d.start_lat, lng: d.start_lng! } : null) : (d.end_lat != null ? { lat: d.end_lat, lng: d.end_lng! } : null);
      googleId = startEnd ? d.start_google_id : d.end_google_id;
      if (!at) badRequest('That drive has no location for this end');
    } else {
      at = parseLatLng({ lat: b.lat, lng: b.lng });
      if (!at) badRequest('Give the place a location');
    }
    const p = placeBody(b);
    const id = Number(
      ctx.db
        .prepare(`INSERT INTO places (name, lat, lng, radius_m, google_place_id, address, kind, default_classification, default_purpose, client_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.name, at!.lat, at!.lng, p.radius, googleId, p.address, p.kind, p.cls, p.purpose, p.clientId).lastInsertRowid,
    );
    const rematched = rematchDrives(ctx.db);
    return { place: placeToApi(ctx.db.prepare('SELECT * FROM places WHERE id = ?').get(id) as PlaceRow), rematched };
  });

  app.patch('/api/places/:id', async (req) => {
    const id = toInt((req.params as { id: string }).id, 'id');
    const cur = ctx.db.prepare('SELECT * FROM places WHERE id = ?').get(id) as PlaceRow | undefined;
    if (!cur) notFound('Place not found');
    const p = placeBody((req.body ?? {}) as Record<string, unknown>, cur);
    ctx.db
      .prepare('UPDATE places SET name = ?, kind = ?, radius_m = ?, address = ?, default_classification = ?, default_purpose = ?, client_id = ? WHERE id = ?')
      .run(p.name, p.kind, p.radius, p.address, p.cls, p.purpose, p.clientId, id);
    const rematched = rematchDrives(ctx.db);
    return { place: placeToApi(ctx.db.prepare('SELECT * FROM places WHERE id = ?').get(id) as PlaceRow), rematched };
  });

  app.delete('/api/places/:id', async (req) => {
    const id = toInt((req.params as { id: string }).id, 'id');
    // Keep the name on drives that used it.
    ctx.db.prepare('UPDATE drives SET from_label = COALESCE(from_label, (SELECT name FROM places WHERE id = ?)) WHERE from_place_id = ?').run(id, id);
    ctx.db.prepare('UPDATE drives SET to_label = COALESCE(to_label, (SELECT name FROM places WHERE id = ?)) WHERE to_place_id = ?').run(id, id);
    ctx.db.prepare('DELETE FROM places WHERE id = ?').run(id);
    return { ok: true };
  });

  // --------------------------------------------------- settings & summary
  app.get('/api/mileage/settings', async () => ({
    ...routeUsage(ctx.db),
    homeOfficePrincipal: getSetting<boolean>(ctx.db, 'home_office_principal', true) !== false,
  }));

  app.put('/api/mileage/settings', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    let key: string | undefined;
    if ('googleApiKey' in b) {
      key = optStr(b.googleApiKey) ?? '';
      if (key && !/^[\w-]{20,100}$/.test(key)) badRequest("That doesn't look like a Google API key");
    }
    let cap: number | undefined;
    if ('monthlyCap' in b) {
      cap = toInt(b.monthlyCap, 'monthlyCap');
      if (cap < 0 || cap > 10_000) badRequest('Keep the monthly limit between 0 and 10,000 (Google’s free allowance)');
    }
    setRouteSettings(ctx.db, key, cap);
    if ('homeOfficePrincipal' in b) {
      setSetting(ctx.db, 'home_office_principal', b.homeOfficePrincipal === true);
      rematchDrives(ctx.db);
    }
    return { ...routeUsage(ctx.db), homeOfficePrincipal: getSetting<boolean>(ctx.db, 'home_office_principal', true) !== false };
  });

  /** Driving miles between two addresses or saved places (for typing a drive in). */
  app.post('/api/mileage/route', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const end = (placeId: unknown, text: unknown) => {
      const pid = optInt(placeId);
      if (pid) {
        const p = ctx.db.prepare('SELECT * FROM places WHERE id = ?').get(pid) as PlaceRow | undefined;
        if (!p) badRequest('Unknown place');
        return { lat: p!.lat, lng: p!.lng };
      }
      const s = optStr(text);
      if (!s) badRequest('Enter both ends of the drive');
      return s!;
    };
    try {
      return { miles: await googleRouteMiles(ctx.db, end(b.fromPlaceId, b.from), end(b.toPlaceId, b.to), opts.fetchImpl), ...routeUsage(ctx.db) };
    } catch (e) {
      badRequest((e as Error).message);
    }
  });

  /** "Recalculate with Google" on a drive that has coordinates. Replaces the miles (undo-able). */
  app.post('/api/drives/:id/recalculate', async (req) => {
    const id = toInt((req.params as { id: string }).id, 'id');
    const d = getDrive(id);
    const places = placeMap();
    const pt = (lat: number | null, lng: number | null, placeId: number | null, label: string | null) => {
      if (lat != null && lng != null) return { lat, lng };
      const p = placeId ? places.get(placeId) : undefined;
      if (p) return { lat: p.lat, lng: p.lng };
      if (label) return label;
      return badRequest('This drive has no start or end location to look up');
    };
    const from = pt(d.start_lat, d.start_lng, d.from_place_id, d.from_label);
    const to = pt(d.end_lat, d.end_lng, d.to_place_id, d.to_label);
    let miles: number;
    try {
      miles = await googleRouteMiles(ctx.db, from, to, opts.fetchImpl);
    } catch (e) {
      badRequest((e as Error).message);
    }
    if (d.notes === 'Round trip') miles = round1(miles * 2);
    const undoId = snapshotDrives(ctx.db, [id], 'Recalculate miles');
    ctx.db.prepare('UPDATE drives SET miles = ?, review_reason = NULL WHERE id = ?').run(miles, id);
    return { drive: one(id), undoId, previousMiles: d.miles };
  });

  app.get('/api/mileage/summary', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const year = optInt(q.year) ?? new Date().getFullYear();
    const rows = ctx.db
      .prepare(`SELECT d.date, d.miles, d.classification, d.status,
          (SELECT cents_per_mile FROM mileage_rates r WHERE r.kind = 'business' AND d.date BETWEEN r.effective_from AND r.effective_to LIMIT 1) AS rate
        FROM drives d WHERE d.date BETWEEN ? AND ?`)
      .all(`${year}-01-01`, `${year}-12-31`) as { date: string; miles: number; classification: string | null; status: string; rate: number | null }[];
    const months = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, businessMiles: 0, deductionCents: 0 }));
    const totals = { business: 0, personal: 0, commute: 0, deductionCents: 0, unreviewed: 0, needsCheck: 0 };
    for (const r of rows) {
      if (r.status !== 'reviewed') {
        totals.unreviewed++;
        continue;
      }
      const k = r.classification as 'business' | 'personal' | 'commute';
      totals[k] += r.miles;
      if (k === 'business') {
        const cents = Math.round(r.miles * (r.rate ?? 0));
        totals.deductionCents += cents;
        const m = months[Number(r.date.slice(5, 7)) - 1]!;
        m.businessMiles += r.miles;
        m.deductionCents += cents;
      }
    }
    totals.needsCheck = (ctx.db.prepare("SELECT COUNT(*) n FROM drives WHERE status = 'unreviewed' AND review_reason IS NOT NULL").get() as { n: number }).n;
    const vehicle = ctx.db.prepare('SELECT total_miles FROM vehicle_years WHERE year = ?').get(year) as { total_miles: number } | undefined;
    return {
      year,
      businessMiles: round1(totals.business),
      personalMiles: round1(totals.personal),
      commuteMiles: round1(totals.commute),
      deductionCents: totals.deductionCents,
      unreviewed: totals.unreviewed,
      needsCheck: totals.needsCheck,
      odometerTotalMiles: vehicle?.total_miles ?? null,
      months: months.map((m) => ({ ...m, businessMiles: round1(m.businessMiles) })),
    };
  });

  /** Count for the navigation badge. */
  app.get('/api/drives/review-count', async () => ({
    count: (ctx.db.prepare("SELECT COUNT(*) n FROM drives WHERE status = 'unreviewed'").get() as { n: number }).n,
  }));

}
