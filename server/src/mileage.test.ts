import { afterEach, describe, expect, it } from 'vitest';
import { fixture } from '../../core/src/test/fixtures';
import { ROUTES_URL } from './services/mileageService';
import { makeTestApp, type TestApp } from './test/helpers';

let t: TestApp;
afterEach(async () => {
  await t.close();
});

const importSample = () =>
  t.call('POST', '/api/drives/import-timeline', { fileName: 'Timeline.json', content: fixture('timeline/sample-ios.json') });

describe('mileage', () => {
  it('imports a Timeline once, flags odd distances, and undoes the whole import', async () => {
    t = await makeTestApp();
    const first = await importSample();
    expect(first.body).toMatchObject({ added: 4, duplicates: 0, flagged: 1, format: 'ios', skippedOtherTravel: 2 });
    expect((await importSample()).body).toMatchObject({ added: 0, duplicates: 4 });
    const drives = (await t.call('GET', '/api/drives')).body as any[];
    expect(drives).toHaveLength(4);
    expect(drives.every((d) => d.status === 'unreviewed')).toBe(true);
    expect(drives.find((d) => d.miles === 1).reviewReason).toMatch(/Shorter/);
    expect((await t.call('GET', '/api/drives/review-count')).body.count).toBe(4);

    const only = await t.call('POST', '/api/drives/import-timeline', { content: '{"nope":1}' });
    expect(only.status).toBe(400);

    await t.call('DELETE', `/api/drive-imports/${first.body.importId}`);
    expect((await t.call('GET', '/api/drives')).body).toEqual([]);
  });

  it('naming a place labels its drives and suggests business both ways', async () => {
    t = await makeTestApp();
    await importSample();
    const drives = (await t.call('GET', '/api/drives')).body as any[];
    const toClient = drives.find((d) => d.miles === 15);
    expect(toClient.from).toBe('Home'); // from the Timeline's "Home" label
    const home = await t.call('POST', '/api/places', { driveId: toClient.id, end: 'start', name: 'Home', kind: 'home' });
    expect(home.status, JSON.stringify(home.body)).toBe(200);
    const acme = await t.call('POST', '/api/places', { driveId: toClient.id, end: 'end', name: 'Acme Corp', kind: 'client' });
    expect(acme.body.rematched).toBeGreaterThan(0);
    const after = (await t.call('GET', '/api/drives')).body as any[];
    const out = after.find((d) => d.miles === 15);
    const back = after.find((d) => d.miles === 12);
    expect(out).toMatchObject({ from: 'Home', to: 'Acme Corp', classification: 'business', purpose: 'Visit Acme Corp', status: 'unreviewed' });
    expect(back).toMatchObject({ from: 'Acme Corp', to: 'Home', classification: 'business' });

    // Not counted for taxes until approved.
    expect((await t.call('GET', '/api/mileage/summary?year=2026')).body.businessMiles).toBe(0);
    const ok = await t.call('POST', '/api/drives/bulk', { ids: after.map((d) => d.id), approve: true });
    expect(ok.body).toMatchObject({ updated: 3, skipped: 1 }); // the odd 1-mile drive needs its miles checked first
    const sum = (await t.call('GET', '/api/mileage/summary?year=2026')).body;
    expect(sum.businessMiles).toBe(40); // 15 + 12 + 13
    expect(sum.deductionCents).toBe(1088 + 870 + 943); // each drive rounded to the cent, like the tax page
    expect(sum.months[2].businessMiles).toBe(40);
    const tax = (await t.call('GET', '/api/taxes/2026')).body;
    expect(JSON.stringify(tax)).toContain('"businessMiles":40');
  });

  it('edits miles with undo, deletes with undo, and adds drives by hand', async () => {
    t = await makeTestApp();
    await importSample();
    const odd = ((await t.call('GET', '/api/drives')).body as any[]).find((d) => d.miles === 1);
    const edit = await t.call('PATCH', `/api/drives/${odd.id}`, { miles: 11.4, classification: 'personal' });
    expect(edit.body.drive).toMatchObject({ miles: 11.4, classification: 'personal', status: 'reviewed', reviewReason: null });
    await t.call('POST', `/api/drives/undo/${edit.body.undoId}`);
    const restored = ((await t.call('GET', '/api/drives')).body as any[]).find((d) => d.id === odd.id);
    expect(restored).toMatchObject({ miles: 1, status: 'unreviewed', classification: null });
    expect((await t.call('POST', `/api/drives/undo/${edit.body.undoId}`)).status).toBe(400);

    const del = await t.call('DELETE', `/api/drives/${odd.id}`);
    expect((await t.call('GET', '/api/drives')).body).toHaveLength(3);
    await t.call('POST', `/api/drives/undo/${del.body.undoId}`);
    expect((await t.call('GET', '/api/drives')).body).toHaveLength(4);

    const noPurpose = await t.call('POST', '/api/drives', { date: '2026-04-01', from: 'Home', to: 'Bank', miles: 4 });
    expect(noPurpose.status).toBe(400);
    const manual = await t.call('POST', '/api/drives', {
      date: '2026-04-01', from: 'Home', to: 'Post office', miles: 3.2, roundTrip: true, purpose: 'Mail client contracts',
    });
    expect(manual.body).toMatchObject({ miles: 6.4, status: 'reviewed', classification: 'business', from: 'Home', to: 'Post office' });
  });

  it('looks up Google route miles with your key and stops at the monthly limit', async () => {
    const sent: any[] = [];
    t = await makeTestApp({
      mileage: {
        fetchImpl: async (url, init) => {
          sent.push({ url, headers: init?.headers, body: JSON.parse(String(init?.body)) });
          return Response.json({ routes: [{ distanceMeters: 19312 }] });
        },
      },
    });
    expect((await t.call('POST', '/api/mileage/route', { from: 'A', to: 'B' })).body.error).toMatch(/Add your Google Maps key/);
    const s = await t.call('PUT', '/api/mileage/settings', { googleApiKey: 'AIzaFAKEFAKEFAKEFAKEFAKE123', monthlyCap: 2 });
    expect(s.body).toMatchObject({ hasKey: true, monthlyCap: 2, usedThisMonth: 0 });
    expect(JSON.stringify(s.body)).not.toContain('AIza'); // the key is never sent back

    const r = await t.call('POST', '/api/mileage/route', { from: '1 Main St, Springfield', to: '200 Oak Ave, Springfield' });
    expect(r.body).toMatchObject({ miles: 12, usedThisMonth: 1 });
    expect(sent[0]).toMatchObject({ url: ROUTES_URL, body: { origin: { address: '1 Main St, Springfield' }, travelMode: 'DRIVE' } });
    expect(sent[0].headers['X-Goog-Api-Key']).toBe('AIzaFAKEFAKEFAKEFAKEFAKE123');

    await importSample();
    const odd = ((await t.call('GET', '/api/drives')).body as any[]).find((d) => d.miles === 1);
    const rec = await t.call('POST', `/api/drives/${odd.id}/recalculate`);
    expect(rec.body).toMatchObject({ previousMiles: 1, drive: { miles: 12, reviewReason: null } });
    expect(sent[1].body.origin.location.latLng).toEqual({ latitude: 41.9, longitude: -87.7 });

    const over = await t.call('POST', '/api/mileage/route', { from: 'A', to: 'B' });
    expect(over.status).toBe(400);
    expect(over.body.error).toMatch(/limit of 2/);
    expect(sent).toHaveLength(2);
  });
});
