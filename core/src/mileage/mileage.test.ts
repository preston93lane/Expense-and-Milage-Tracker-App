import { describe, expect, it } from 'vitest';
import { fixture } from '../test/fixtures';
import { haversineMiles, parseLatLng } from './geo';
import { estimateMilesFromEnds, matchPlace, suggestDriveClassification, type SavedPlace } from './places';
import { distanceProblem, driveKey, localDate, parseTimeline } from './timeline';

describe('coordinates', () => {
  it('reads every Google format', () => {
    expect(parseLatLng('geo:41.9,-87.7')).toEqual({ lat: 41.9, lng: -87.7 });
    expect(parseLatLng('41.9000000°, -87.7000000°')).toEqual({ lat: 41.9, lng: -87.7 });
    expect(parseLatLng({ latLng: '41.9°, -87.7°' })).toEqual({ lat: 41.9, lng: -87.7 });
    expect(parseLatLng({ latitudeE7: 419000000, longitudeE7: -877000000 })).toEqual({ lat: 41.9, lng: -87.7 });
    expect(parseLatLng('nonsense')).toBeNull();
    expect(parseLatLng('geo:200,1')).toBeNull();
  });

  it('measures straight-line miles', () => {
    // Chicago → Detroit is about 238 miles as the crow flies.
    expect(haversineMiles({ lat: 41.8781, lng: -87.6298 }, { lat: 42.3314, lng: -83.0458 })).toBeCloseTo(237.5, 0);
  });
});

describe('parseTimeline (iPhone export)', () => {
  const r = parseTimeline(JSON.parse(fixture('timeline/sample-ios.json')));

  it('keeps drives only, merges a short gas stop, keeps 0-probability drives', () => {
    expect(r.format).toBe('ios');
    expect(r.drives.map((d) => [d.date, d.miles])).toEqual([
      ['2026-03-02', 15],
      ['2026-03-02', 12], // 5 + 7 miles joined across a 3-minute stop
      ['2026-03-03', 1],
      ['2026-03-04', 13],
    ]);
    expect(r.skipped).toBe(2); // walking + flight
  });

  it('links drives to the visits at each end', () => {
    const [first, second] = r.drives;
    expect(first).toMatchObject({ startPlaceId: 'made-up-home', endPlaceId: 'made-up-client', startPlaceName: 'Home' });
    expect(second!.startPlaceId).toBe('made-up-client');
  });

  it('flags distances that look wrong', () => {
    expect(r.drives.map((d) => d.reviewReason)).toEqual([null, null, expect.stringMatching(/Shorter than the straight-line/), null]);
  });

  it('builds the same key for the same drive in overlapping exports', () => {
    const again = parseTimeline(JSON.parse(fixture('timeline/sample-ios.json')));
    expect(again.drives.map((d) => d.key)).toEqual(r.drives.map((d) => d.key));
    expect(driveKey('2026-03-02T08:10:00.000-06:00', '2026-03-02T08:40:00.000-06:00')).toBe(
      driveKey('2026-03-02T14:10:00.000Z', '2026-03-02T14:40:00Z'),
    );
  });
});

describe('parseTimeline (other formats)', () => {
  it('reads the Android export', () => {
    const r = parseTimeline(JSON.parse(fixture('timeline/sample-android.json')));
    expect(r.format).toBe('android');
    expect(r.drives).toHaveLength(1);
    expect(r.drives[0]).toMatchObject({ miles: 13, endPlaceId: 'made-up-client', date: '2026-03-06' });
  });

  it('reads older Takeout files and rejects other JSON', () => {
    const r = parseTimeline({
      timelineObjects: [
        { activitySegment: { startLocation: { latitudeE7: 419000000, longitudeE7: -877000000 }, endLocation: { latitudeE7: 419500000, longitudeE7: -879000000 },
          duration: { startTimestamp: '2024-05-01T13:00:00Z', endTimestamp: '2024-05-01T13:30:00Z' }, distance: 20000, activityType: 'IN_PASSENGER_VEHICLE' } },
      ],
    });
    expect(r).toMatchObject({ format: 'takeout', drives: [{ miles: 12.4, date: '2024-05-01' }] });
    expect(() => parseTimeline({ hello: 1 })).toThrow(/Timeline/);
  });

  it('uses the local date of the start time', () => {
    expect(localDate('2026-03-02T23:30:00.000-06:00')).toBe('2026-03-02');
  });
});

describe('distanceProblem', () => {
  const a = { lat: 41.9, lng: -87.7 };
  const b = { lat: 41.95, lng: -87.9 };
  it('catches flights, zero miles and wild detours', () => {
    expect(distanceProblem(a, b, 0, '2026-01-01T08:00:00Z', '2026-01-01T09:00:00Z')).toMatch(/No distance/);
    expect(distanceProblem(a, b, 300, '2026-01-01T08:00:00Z', '2026-01-01T09:00:00Z')).toMatch(/Faster than driving/);
    expect(distanceProblem(a, b, 60, '2026-01-01T08:00:00Z', '2026-01-01T10:00:00Z')).toMatch(/Much longer/);
    expect(distanceProblem(a, a, 20, '2026-01-01T08:00:00Z', '2026-01-01T09:00:00Z')).toBeNull(); // round trip
  });
});

describe('places', () => {
  const place = (over: Partial<SavedPlace>): SavedPlace => ({
    id: 1, name: 'Home', lat: 41.9, lng: -87.7, radiusM: 150, googlePlaceId: null, kind: 'home',
    defaultClassification: null, defaultPurpose: null, ...over,
  });
  const home = place({});
  const acme = place({ id: 2, name: 'Acme Corp', lat: 41.95, lng: -87.9, kind: 'client', googlePlaceId: 'made-up-client' });
  const office = place({ id: 3, name: 'Office', lat: 41.88, lng: -87.63, kind: 'office' });
  const gym = place({ id: 4, name: 'Gym', lat: 41.91, lng: -87.71, kind: 'other', defaultClassification: 'personal' });

  it('matches by Google place ID or within the radius', () => {
    expect(matchPlace({ lat: 0, lng: 0 }, 'made-up-client', [home, acme])?.name).toBe('Acme Corp');
    expect(matchPlace({ lat: 41.9005, lng: -87.7005 }, null, [home, acme])?.name).toBe('Home');
    expect(matchPlace({ lat: 41.92, lng: -87.7 }, null, [home, acme])).toBeNull();
  });

  it('suggests business for client visits both ways, commute for the office', () => {
    expect(suggestDriveClassification(home, acme, false)).toEqual({ classification: 'business', purpose: 'Visit Acme Corp' });
    expect(suggestDriveClassification(acme, home, false)?.classification).toBe('business');
    expect(suggestDriveClassification(home, office, false)).toEqual({ classification: 'commute', purpose: null });
    expect(suggestDriveClassification(home, office, true)?.classification).toBe('business');
    expect(suggestDriveClassification(home, gym, false)?.classification).toBe('personal');
    expect(suggestDriveClassification(home, null, false)).toBeNull();
  });

  it('estimates phone-logged miles from the two ends', () => {
    expect(estimateMilesFromEnds(home, acme)).toBeCloseTo(haversineMiles(home, acme) * 1.25, 1);
  });
});
