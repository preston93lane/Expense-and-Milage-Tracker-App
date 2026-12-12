import forge from 'node-forge';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { AppContext } from '../context';
import { getSetting, setSetting, type DB } from '../db/database';

/**
 * Home Wi-Fi mode (off by default). When on, a second, HTTPS-only copy of the
 * server listens on the home network so the owner's iPhone can log drives and
 * use the app. Every data request needs a phone that was paired with the
 * passcode. iPhones only allow offline web apps and location over HTTPS, so
 * the app makes its own small certificate authority; the phone installs its
 * certificate once (Settings → General → About → Certificate Trust Settings).
 * Nothing here talks to the internet.
 */

export const DEFAULT_WIFI_PORT = 4443;

export interface WifiSettings {
  enabled: boolean;
  port: number;
  hasPasscode: boolean;
}

export function wifiSettings(db: DB): WifiSettings {
  return {
    enabled: getSetting<boolean>(db, 'wifi_enabled', false) === true,
    port: getSetting<number>(db, 'wifi_port', DEFAULT_WIFI_PORT),
    hasPasscode: !!getSetting<string>(db, 'wifi_passcode_hash', ''),
  };
}

// ------------------------------------------------------------------ passcode

export function setPasscode(db: DB, passcode: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(passcode, salt, 32);
  setSetting(db, 'wifi_passcode_hash', `${salt.toString('hex')}:${hash.toString('hex')}`);
  // A new passcode signs out every paired phone.
  db.prepare('DELETE FROM phone_sessions').run();
}

export function checkPasscode(db: DB, passcode: string): boolean {
  const stored = getSetting<string>(db, 'wifi_passcode_hash', '');
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(passcode, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

/** Too many wrong passcodes → wait. Kept in memory; restarting the app resets it. */
const failures = new Map<string, { count: number; until: number }>();
export const MAX_TRIES = 5;
const LOCK_MS = 5 * 60_000;

export function passcodeLocked(ip: string, now = Date.now()): number {
  const f = failures.get(ip);
  return f && f.until > now ? Math.ceil((f.until - now) / 1000) : 0;
}

export function notePasscodeResult(ip: string, ok: boolean, now = Date.now()) {
  if (ok) {
    failures.delete(ip);
    return;
  }
  const f = failures.get(ip) ?? { count: 0, until: 0 };
  f.count++;
  if (f.count >= MAX_TRIES) {
    f.until = now + LOCK_MS;
    f.count = 0;
  }
  failures.set(ip, f);
}

export function resetPasscodeFailures() {
  failures.clear();
}

// ------------------------------------------------------------ phone sessions

const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex');

export function createPhoneSession(db: DB, label: string): string {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO phone_sessions (token_hash, label, last_seen) VALUES (?, ?, datetime(\'now\'))').run(tokenHash(token), label.slice(0, 80));
  return token;
}

export function phoneSessionValid(db: DB, token: string | undefined): boolean {
  if (!token) return false;
  const r = db.prepare('UPDATE phone_sessions SET last_seen = datetime(\'now\') WHERE token_hash = ?').run(tokenHash(token));
  return r.changes > 0;
}

export function listPhoneSessions(db: DB) {
  return db.prepare('SELECT id, label, created_at AS createdAt, last_seen AS lastSeen FROM phone_sessions ORDER BY id').all();
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export const PHONE_COOKIE = 'et_phone';

// ------------------------------------------------------------- addresses

function isPrivateIPv4(ip: string) {
  return /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
}

/** This computer's addresses on the home network, e.g. 192.168.1.23. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && isPrivateIPv4(a.address)) out.push(a.address);
  }
  return [...new Set(out)];
}

export function lanHostnames(): string[] {
  const h = hostname().toLowerCase().replace(/[^a-z0-9-]/g, '');
  return h ? [`${h}.local`] : [];
}

// ---------------------------------------------------------- certificates

export interface CertFiles {
  key: string;
  cert: string;
  caCert: string;
  names: string[];
}

function serial() {
  // Positive serial number.
  return `01${randomBytes(15).toString('hex')}`;
}

function makeCa() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 24 * 3600_000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 24 * 3600_000);
  const attrs = [
    { name: 'commonName', value: `Expense Tracker on ${hostname()} (private)` },
    { name: 'organizationName', value: 'Expense Tracker (this computer only)' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) };
}

function makeServerCert(caKeyPem: string, caCertPem: string, names: string[]) {
  const caKey = forge.pki.privateKeyFromPem(caKeyPem);
  const caCert = forge.pki.certificateFromPem(caCertPem);
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - 24 * 3600_000);
  // Apple accepts at most 825 days for server certificates; renewed automatically well before.
  cert.validity.notAfter = new Date(Date.now() + 397 * 24 * 3600_000);
  cert.setSubject([{ name: 'commonName', value: names[0] ?? 'expense-tracker.local' }]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: names.map((n) => (/^\d+\.\d+\.\d+\.\d+$/.test(n) ? { type: 7, ip: n } : { type: 2, value: n })),
    },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return { key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) };
}

/**
 * The certificate authority is made once and kept, so the phone only installs
 * it once. The server certificate is remade when the laptop's address changes
 * or it's within 30 days of expiring.
 */
export function ensureCertificates(ctx: AppContext, names = [...lanAddresses(), ...lanHostnames(), 'localhost']): CertFiles {
  const dir = join(ctx.paths.dataDir, 'wifi');
  mkdirSync(dir, { recursive: true });
  const f = (n: string) => join(dir, n);
  if (!existsSync(f('ca-key.pem')) || !existsSync(f('ca-cert.pem'))) {
    const ca = makeCa();
    writeFileSync(f('ca-key.pem'), ca.key, { mode: 0o600 });
    writeFileSync(f('ca-cert.pem'), ca.cert);
  }
  const caKey = readFileSync(f('ca-key.pem'), 'utf8');
  const caCert = readFileSync(f('ca-cert.pem'), 'utf8');
  const wanted = [...new Set(names)].sort();
  let fresh = false;
  if (existsSync(f('server-cert.pem')) && existsSync(f('server-names.json'))) {
    const had = JSON.parse(readFileSync(f('server-names.json'), 'utf8')) as string[];
    const cert = forge.pki.certificateFromPem(readFileSync(f('server-cert.pem'), 'utf8'));
    fresh = JSON.stringify(had) === JSON.stringify(wanted) && cert.validity.notAfter.getTime() - Date.now() > 30 * 24 * 3600_000;
  }
  if (!fresh) {
    const s = makeServerCert(caKey, caCert, wanted);
    writeFileSync(f('server-key.pem'), s.key, { mode: 0o600 });
    writeFileSync(f('server-cert.pem'), s.cert);
    writeFileSync(f('server-names.json'), JSON.stringify(wanted));
  }
  return { key: readFileSync(f('server-key.pem'), 'utf8'), cert: readFileSync(f('server-cert.pem'), 'utf8'), caCert, names: wanted };
}

export function caCertificate(ctx: AppContext): string | null {
  const p = join(ctx.paths.dataDir, 'wifi', 'ca-cert.pem');
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
}

/** DER bytes of the CA certificate, which iOS installs as a profile. */
export function caCertificateDer(ctx: AppContext): Buffer | null {
  const pem = caCertificate(ctx);
  if (!pem) return null;
  return Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(forge.pki.certificateFromPem(pem))).getBytes(), 'binary');
}
