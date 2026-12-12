import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_VERSION } from './config';
import { dailyUpdateCheck, RELEASES_URL } from './services/updateService';
import { makeTestApp, type TestApp } from './test/helpers';

const root = join(__dirname, '..', '..');
const exe = Buffer.from('pretend installer bytes');
const sha = createHash('sha256').update(exe).digest('hex');
const SETUP = 'Expense-Tracker-Setup-9.0.0.exe';
const SETUP_URL = `https://github.com/x/y/releases/download/v9.0.0/${SETUP}`;
const SUMS_URL = 'https://github.com/x/y/releases/download/v9.0.0/SHA256SUMS.txt';

function fakeGithub(opts: { tag?: string; badSum?: boolean; status?: number } = {}) {
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    if (url === RELEASES_URL) {
      if (opts.status) return new Response('{}', { status: opts.status });
      return Response.json({
        tag_name: opts.tag ?? 'v9.0.0',
        body: 'Mileage from your phone',
        published_at: '2026-12-01T00:00:00Z',
        assets: [
          { name: SETUP, browser_download_url: SETUP_URL },
          { name: 'SHA256SUMS.txt', browser_download_url: SUMS_URL },
        ],
      });
    }
    if (url === SUMS_URL) return new Response(`${opts.badSum ? '0'.repeat(64) : sha}  ${SETUP}\n`);
    if (url === SETUP_URL) return new Response(exe);
    return new Response('nope', { status: 404 });
  };
  return { fetchImpl, calls };
}

let t: TestApp;
afterEach(async () => {
  await t.close();
});

describe('updates', () => {
  it('the app version matches package.json (release tags use it)', async () => {
    t = await makeTestApp();
    expect(APP_VERSION).toBe(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version);
  });

  it('finds a newer release, can be switched off, and checks at most daily', async () => {
    const gh = fakeGithub();
    t = await makeTestApp({ updates: { fetchImpl: gh.fetchImpl } });
    expect((await t.call('GET', '/api/update')).body).toMatchObject({ enabled: true, available: false, currentVersion: APP_VERSION });
    const res = await t.call('POST', '/api/update/check');
    expect(res.body).toMatchObject({ available: true, latestVersion: 'v9.0.0', notes: 'Mileage from your phone', setupName: SETUP });
    // Source checkouts can't install by themselves; they get the download page.
    expect(res.body.canInstall).toBe(false);

    const now = new Date();
    expect(await dailyUpdateCheck(t.ctx, gh.fetchImpl, now)).toBeNull(); // just checked
    expect(await dailyUpdateCheck(t.ctx, gh.fetchImpl, new Date(now.getTime() + 21 * 3600_000))).not.toBeNull();
    await t.call('PUT', '/api/update/settings', { enabled: false });
    expect(await dailyUpdateCheck(t.ctx, gh.fetchImpl, new Date(now.getTime() + 48 * 3600_000))).toBeNull();
    expect(gh.calls.filter((c) => c === RELEASES_URL)).toHaveLength(2);
  });

  it('keeps the last answer when offline and reports the error', async () => {
    const gh = fakeGithub();
    t = await makeTestApp({ updates: { fetchImpl: gh.fetchImpl } });
    await t.call('POST', '/api/update/check');
    const offline = await makeTestApp({ updates: { fetchImpl: async () => { throw new Error('offline'); } } });
    try {
      // A copy that has never reached GitHub just reports the error.
      const r = await offline.call('POST', '/api/update/check');
      expect(r.body).toMatchObject({ error: 'offline', available: false });
    } finally {
      await offline.close();
    }
    expect((await t.call('GET', '/api/update')).body.available).toBe(true);
  });

  it('installs: verifies the checksum, backs up, runs the installer and closes', async () => {
    const gh = fakeGithub();
    const ran: string[] = [];
    let quit = 0;
    t = await makeTestApp({ updates: { fetchImpl: gh.fetchImpl, runInstaller: (f) => ran.push(f), quit: () => quit++ } });
    expect((await t.call('POST', '/api/update/install')).status).toBe(400); // nothing known yet
    await t.call('POST', '/api/update/check');
    const res = await t.call('POST', '/api/update/install');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ran).toHaveLength(1);
    expect(readFileSync(ran[0]!)).toEqual(exe);
    expect(readdirSync(t.ctx.paths.backupsDir).some((f) => f.includes('before-update'))).toBe(true);
    await new Promise((r) => setTimeout(r, 1700));
    expect(quit).toBe(1);
  });

  it('refuses a damaged download', async () => {
    const gh = fakeGithub({ badSum: true });
    const ran: string[] = [];
    t = await makeTestApp({ updates: { fetchImpl: gh.fetchImpl, runInstaller: (f) => ran.push(f), quit: () => undefined } });
    await t.call('POST', '/api/update/check');
    const res = await t.call('POST', '/api/update/install');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/checksum/);
    expect(ran).toEqual([]);
    expect(existsSync(join(t.ctx.paths.dataDir, 'updates'))).toBe(false);
  });

  it('treats "no releases yet" as up to date', async () => {
    t = await makeTestApp({ updates: { fetchImpl: fakeGithub({ status: 404 }).fetchImpl } });
    expect((await t.call('POST', '/api/update/check')).body).toMatchObject({ available: false, error: null });
  });
});
