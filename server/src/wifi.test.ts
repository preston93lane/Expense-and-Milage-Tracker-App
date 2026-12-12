import { request } from 'node:https';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureCertificates, resetPasscodeFailures } from './services/wifiService';
import { startWifi, stopWifi } from './services/wifiServer';
import { makeTestApp, type TestApp } from './test/helpers';

let t: TestApp;
afterEach(async () => {
  await stopWifi();
  resetPasscodeFailures();
  await t.close();
});

interface Res {
  status: number;
  body: any;
  setCookie?: string;
}

/** A real HTTPS request that trusts only the app's own certificate authority (like the iPhone after setup). */
function phone(port: number, ca: string, method: string, path: string, body?: unknown, cookie?: string, host = `localhost:${port}`): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1', port, method, path, ca, servername: 'localhost',
        headers: { host, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      },
      (res) => {
        let data = '';
        res.on('data', (d) => (data += d));
        res.on('end', () => {
          let parsed: unknown = data;
          try {
            parsed = JSON.parse(data);
          } catch {
            /* not JSON */
          }
          const sc = res.headers['set-cookie']?.[0];
          resolve({ status: res.statusCode ?? 0, body: parsed, setCookie: sc });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

describe('home Wi-Fi mode', () => {
  it('needs a passcode before it can be switched on', async () => {
    t = await makeTestApp();
    expect((await t.call('PUT', '/api/wifi', { enabled: true })).body.error).toMatch(/passcode/);
    expect((await t.call('PUT', '/api/wifi', { passcode: '123' })).status).toBe(400);
    expect((await t.call('GET', '/api/wifi')).body).toMatchObject({ enabled: false, hasPasscode: false, running: false });
  });

  it('serves HTTPS with its own certificate, and only paired phones get data', async () => {
    t = await makeTestApp();
    await t.call('PUT', '/api/wifi', { passcode: 'correct-horse' });
    const certs = ensureCertificates(t.ctx, ['localhost', '127.0.0.1']);
    expect(certs.caCert).toContain('BEGIN CERTIFICATE');
    const { port } = await startWifi(t.ctx, { webDist: '/nonexistent' }, 0, ['localhost', '127.0.0.1']);

    // Not paired yet.
    expect((await phone(port, certs.caCert, 'GET', '/api/phone/status')).body).toEqual({ wifi: true, paired: false });
    const blocked = await phone(port, certs.caCert, 'GET', '/api/drives');
    expect(blocked.status).toBe(401);
    expect(blocked.body.needsPairing).toBe(true);
    // Other names for the computer are refused (DNS rebinding).
    expect((await phone(port, certs.caCert, 'GET', '/api/health', undefined, undefined, 'evil.example.com')).status).toBe(421);

    // Wrong passcode, then right.
    expect((await phone(port, certs.caCert, 'POST', '/api/phone/pair', { passcode: 'nope' })).status).toBe(400);
    const ok = await phone(port, certs.caCert, 'POST', '/api/phone/pair', { passcode: 'correct-horse', label: 'iPhone' });
    expect(ok.status).toBe(200);
    expect(ok.setCookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    const cookie = ok.setCookie!.split(';')[0]!;

    expect((await phone(port, certs.caCert, 'GET', '/api/phone/status', undefined, cookie)).body.paired).toBe(true);
    expect((await phone(port, certs.caCert, 'GET', '/api/drives', undefined, cookie)).status).toBe(200);
    // Laptop-only settings stay laptop-only, even for a paired phone.
    expect((await phone(port, certs.caCert, 'GET', '/api/wifi', undefined, cookie)).status).toBe(403);
    expect((await phone(port, certs.caCert, 'POST', '/api/backups/restore', { name: 'x' }, cookie)).status).toBe(403);
    expect((await phone(port, certs.caCert, 'PUT', '/api/mileage/settings', { googleApiKey: '' }, cookie)).status).toBe(403);

    // A new passcode signs every phone out.
    await t.call('PUT', '/api/wifi', { passcode: 'battery-staple' });
    const again = await startWifi(t.ctx, { webDist: '/nonexistent' }, 0, ['localhost', '127.0.0.1']);
    expect((await phone(again.port, certs.caCert, 'GET', '/api/drives', undefined, cookie)).status).toBe(401);
  });

  it('locks pairing after 5 wrong passcodes', async () => {
    t = await makeTestApp();
    await t.call('PUT', '/api/wifi', { passcode: 'correct-horse' });
    const certs = ensureCertificates(t.ctx, ['localhost', '127.0.0.1']);
    const { port } = await startWifi(t.ctx, { webDist: '/nonexistent' }, 0, ['localhost', '127.0.0.1']);
    for (let i = 0; i < 5; i++) await phone(port, certs.caCert, 'POST', '/api/phone/pair', { passcode: `wrong${i}` });
    const locked = await phone(port, certs.caCert, 'POST', '/api/phone/pair', { passcode: 'correct-horse' });
    expect(locked.status).toBe(429);
  });

  it('keeps the same certificate authority when the address changes', async () => {
    t = await makeTestApp();
    const a = ensureCertificates(t.ctx, ['192.168.1.20']);
    const b = ensureCertificates(t.ctx, ['192.168.1.20']);
    const c = ensureCertificates(t.ctx, ['192.168.1.31']);
    expect(b.cert).toBe(a.cert);
    expect(c.cert).not.toBe(a.cert);
    expect(c.caCert).toBe(a.caCert);
    const crt = await t.app.inject({ method: 'GET', url: '/phone-setup/expense-tracker.crt', headers: { host: '127.0.0.1:4280' } });
    expect(crt.headers['content-type']).toContain('x509');
    expect(crt.rawPayload[0]).toBe(0x30); // DER sequence
  });
});

describe('drives from the phone', () => {
  it('saves Start/End drives once, with miles to check when only the ends are known', async () => {
    t = await makeTestApp();
    const entry = {
      id: 'phone-0001-abcd', startedAt: '2026-04-02T08:00:00-05:00', endedAt: '2026-04-02T08:30:00-05:00',
      start: { lat: 41.9, lng: -87.7 }, end: { lat: 41.95, lng: -87.9 }, purpose: 'Site visit',
    };
    const typed = { id: 'phone-0002-abcd', startedAt: '2026-04-03T08:00:00-05:00', endedAt: '2026-04-03T08:20:00-05:00', miles: 8.25, purpose: 'Bank deposit' };
    const r = await t.call('POST', '/api/phone/drives', { entries: [entry, typed] });
    expect(r.body).toEqual({ accepted: ['phone-0001-abcd', 'phone-0002-abcd'], added: 2 });
    expect((await t.call('POST', '/api/phone/drives', { entries: [entry] })).body).toEqual({ accepted: ['phone-0001-abcd'], added: 0 });
    const drives = (await t.call('GET', '/api/drives')).body as any[];
    const gps = drives.find((d) => d.date === '2026-04-02');
    expect(gps).toMatchObject({ classification: 'business', purpose: 'Site visit', status: 'unreviewed', reviewReason: 'Check the miles for this drive' });
    expect(gps.miles).toBeGreaterThan(10);
    expect(drives.find((d) => d.date === '2026-04-03')).toMatchObject({ miles: 8.3, status: 'reviewed', reviewReason: null });
    expect((await t.call('POST', '/api/phone/drives', { entries: [{ id: 'x' }] })).status).toBe(400);
  });
});
