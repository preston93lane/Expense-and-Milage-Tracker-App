import { describe, expect, it } from 'vitest';
import { checksumFor, isNewerVersion, parseVersion } from './version';

describe('versions', () => {
  it('compares release tags with the running version', () => {
    expect(parseVersion('v0.3.1')).toEqual([0, 3, 1]);
    expect(parseVersion('latest')).toBeNull();
    expect(isNewerVersion('v0.3.0', '0.2.0')).toBe(true);
    expect(isNewerVersion('v0.10.0', '0.9.9')).toBe(true);
    expect(isNewerVersion('v1.0.0', '0.99.99')).toBe(true);
    expect(isNewerVersion('v0.2.0', '0.2.0')).toBe(false);
    expect(isNewerVersion('v0.1.9', '0.2.0')).toBe(false);
    expect(isNewerVersion('nightly', '0.2.0')).toBe(false);
  });

  it('reads a checksum list', () => {
    const sums = `${'a'.repeat(64)}  Expense-Tracker-Setup-0.3.0.exe\n${'b'.repeat(64)} *other.zip\n`;
    expect(checksumFor(sums, 'Expense-Tracker-Setup-0.3.0.exe')).toBe('a'.repeat(64));
    expect(checksumFor(sums, 'other.zip')).toBe('b'.repeat(64));
    expect(checksumFor(sums, 'missing.exe')).toBeNull();
  });
});
