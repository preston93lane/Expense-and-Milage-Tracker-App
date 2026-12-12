import { parseLatLng, round1 } from '@et/core';
import type { FastifyInstance } from 'fastify';
import { badRequest, optStr, toInt, type AppContext } from '../context';
import { setSetting } from '../db/database';
import { loadPlaces, phoneDriveMiles, placeFacts, type FetchLike } from '../services/mileageService';
import { applyWifiSettings, wifiStatus } from '../services/wifiServer';
import {
  caCertificateDer,
  checkPasscode,
  createPhoneSession,
  lanAddresses,
  listPhoneSessions,
  notePasscodeResult,
  passcodeLocked,
  PHONE_COOKIE,
  phoneSessionValid,
  readCookie,
  setPasscode,
  wifiSettings,
} from '../services/wifiService';

export function phoneRoutes(app: FastifyInstance, ctx: AppContext, opts: { wifi: boolean; fetchImpl?: FetchLike }) {
  /** The phone asks: am I paired? (On the laptop itself, always yes.) */
  app.get('/api/phone/status', async (req) => ({
    wifi: opts.wifi,
    // The auth hook already rejected unpaired phones for other /api routes; here we check by hand.
    paired: !opts.wifi || phoneSessionValid(ctx.db, readCookie(req.headers.cookie, PHONE_COOKIE)),
  }));

  app.post('/api/phone/pair', async (req, reply) => {
    if (!opts.wifi) badRequest('Pairing is only needed on the phone');
    const ip = req.ip;
    const wait = passcodeLocked(ip);
    if (wait) return reply.code(429).send({ error: `Too many wrong passcodes. Try again in ${Math.ceil(wait / 60)} minute(s).` });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ok = typeof b.passcode === 'string' && checkPasscode(ctx.db, b.passcode);
    notePasscodeResult(ip, ok);
    if (!ok) badRequest("That passcode isn't right");
    const token = createPhoneSession(ctx.db, optStr(b.label) ?? 'Phone');
    reply.header('Set-Cookie', `${PHONE_COOKIE}=${token}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict`);
    return { ok: true };
  });

  /** The certificate the phone installs once (served on both the laptop and Wi-Fi addresses). */
  app.get('/phone-setup/expense-tracker.crt', async (_req, reply) => {
    const der = caCertificateDer(ctx);
    if (!der) return reply.code(404).send({ error: 'Switch on home Wi-Fi mode first' });
    return reply.type('application/x-x509-ca-cert').header('Content-Disposition', 'attachment; filename="expense-tracker.crt"').send(der);
  });

  /**
   * Drives logged on the phone (Start/End drive). Each entry has an id made on
   * the phone, so sending the same one twice never makes a duplicate.
   */
  app.post('/api/phone/drives', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(b.entries)) badRequest('entries must be a list');
    const entries = (b.entries as Record<string, unknown>[]).slice(0, 500);
    const places = loadPlaces(ctx.db);
    const accepted: string[] = [];
    let added = 0;
    for (const e of entries) {
      const id = optStr(e.id);
      if (!id || !/^[\w-]{8,64}$/.test(id)) badRequest('Every entry needs an id');
      const startedAt = optStr(e.startedAt);
      const endedAt = optStr(e.endedAt);
      if (!startedAt || Number.isNaN(Date.parse(startedAt)) || !endedAt || Number.isNaN(Date.parse(endedAt))) badRequest('Start and end times are required');
      const exists = ctx.db.prepare('SELECT id FROM drives WHERE source_key = ?').get(`ph:${id}`);
      if (exists) {
        accepted.push(id!);
        continue;
      }
      const start = parseLatLng(e.start);
      const end = parseLatLng(e.end);
      const typed = e.miles === undefined || e.miles === null || e.miles === '' ? null : Number(e.miles);
      if (typed !== null && !(typed >= 0 && typed < 2000)) badRequest('Miles must be between 0 and 2,000');
      if ((!start || !end) && typed === null) badRequest('Without location, type the miles');
      const m = start && end ? await phoneDriveMiles(ctx.db, start, end, typed, opts.fetchImpl) : { miles: round1(typed!), reason: null };
      const f = placeFacts(ctx.db, places, start, end, null, null);
      const cls = ['business', 'personal', 'commute'].includes(String(e.classification)) ? String(e.classification) : f.suggestion?.classification ?? 'business';
      const purpose = optStr(e.purpose) ?? f.suggestion?.purpose ?? null;
      // A business drive with a purpose and checked miles is ready; anything else waits for review.
      const status = cls === 'business' && purpose && !m.reason ? 'reviewed' : cls !== 'business' && !m.reason ? 'reviewed' : 'unreviewed';
      ctx.db
        .prepare(`INSERT OR IGNORE INTO drives (date, start_time, end_time, from_place_id, to_place_id, from_label, to_label,
            start_lat, start_lng, end_lat, end_lng, miles, classification, status, review_reason, purpose, client_id, notes, source_key)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          optStr(e.date) && /^\d{4}-\d{2}-\d{2}$/.test(String(e.date)) ? e.date : startedAt!.slice(0, 10),
          startedAt, endedAt, f.fromPlaceId, f.toPlaceId, optStr(e.from) ?? null, optStr(e.to) ?? null,
          start?.lat ?? null, start?.lng ?? null, end?.lat ?? null, end?.lng ?? null,
          m.miles, cls, status, m.reason, purpose, f.clientId, optStr(e.notes) ?? null, `ph:${id}`,
        );
      accepted.push(id!);
      added++;
    }
    return { accepted, added };
  });

  // ------------------------------------------------ laptop-only settings
  app.get('/api/wifi', async () => {
    const s = wifiSettings(ctx.db);
    const running = wifiStatus();
    const port = running?.port ?? s.port;
    return {
      ...s,
      running: !!running,
      addresses: [...lanAddresses(), ...(running?.names.filter((n) => n.endsWith('.local')) ?? [])].map((h) => `https://${h}:${port}/phone`),
      phones: listPhoneSessions(ctx.db),
      certificateReady: !!caCertificateDer(ctx),
    };
  });

  app.put('/api/wifi', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if ('passcode' in b) {
      const p = String(b.passcode ?? '');
      if (p.length < 6 || p.length > 64) badRequest('Use a passcode of at least 6 characters');
      setPasscode(ctx.db, p);
    }
    if ('port' in b) {
      const port = toInt(b.port, 'port');
      if (port < 1024 || port > 65535) badRequest('Port must be 1024–65535');
      setSetting(ctx.db, 'wifi_port', port);
    }
    if ('enabled' in b) {
      if (b.enabled === true && !wifiSettings(ctx.db).hasPasscode) badRequest('Set a passcode first');
      setSetting(ctx.db, 'wifi_enabled', b.enabled === true);
    }
    try {
      await applyWifiSettings(ctx, { mileage: { fetchImpl: opts.fetchImpl } });
    } catch (e) {
      setSetting(ctx.db, 'wifi_enabled', false);
      badRequest(`Couldn't start home Wi-Fi mode: ${(e as Error).message}`);
    }
    return { ok: true, running: !!wifiStatus() };
  });

  app.delete('/api/wifi/phones/:id', async (req) => {
    ctx.db.prepare('DELETE FROM phone_sessions WHERE id = ?').run(toInt((req.params as { id: string }).id, 'id'));
    return { ok: true };
  });
}
