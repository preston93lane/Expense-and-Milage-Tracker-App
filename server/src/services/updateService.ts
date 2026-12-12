import { checksumFor, isNewerVersion } from '@et/core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_VERSION, PACKAGED } from '../config';
import type { AppContext } from '../context';
import { getSetting, setSetting } from '../db/database';
import { createBackup } from './backupService';
import { quitApp } from './lifecycle';

/**
 * The app's one automatic internet request (approved by the owner): once a day
 * it asks GitHub for the latest release of this app. Nothing about you or your
 * data is sent — it's a plain anonymous GET of a public page. Off switch:
 * Settings → Updates.
 */
export const RELEASES_URL = 'https://api.github.com/repos/preston93lane/Expense-and-Milage-Tracker-App/releases/latest';
export const RELEASES_PAGE = 'https://github.com/preston93lane/Expense-and-Milage-Tracker-App/releases/latest';
const DOWNLOAD_HOSTS = /(^|\.)github\.com$|(^|\.)githubusercontent\.com$/;
const CHECK_EVERY_MS = 20 * 60 * 60 * 1000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface UpdateInfo {
  latestVersion: string | null;
  notes: string | null;
  publishedAt: string | null;
  setupName: string | null;
  setupUrl: string | null;
  sumsUrl: string | null;
  checkedAt: string | null;
  error: string | null;
}

const EMPTY: UpdateInfo = {
  latestVersion: null, notes: null, publishedAt: null, setupName: null, setupUrl: null, sumsUrl: null, checkedAt: null, error: null,
};

export function updatesEnabled(ctx: AppContext): boolean {
  return getSetting<boolean>(ctx.db, 'update_check_enabled', true) !== false;
}

export function lastUpdateInfo(ctx: AppContext): UpdateInfo {
  return { ...EMPTY, ...(getSetting(ctx.db, 'update_last_check', null) as Partial<UpdateInfo> | null) };
}

/** Whether this copy can install an update by itself (the Windows installer version). */
export function canSelfInstall(): boolean {
  return PACKAGED && process.platform === 'win32';
}

export function updateStatus(ctx: AppContext) {
  const info = lastUpdateInfo(ctx);
  return {
    currentVersion: APP_VERSION,
    enabled: updatesEnabled(ctx),
    available: !!info.latestVersion && isNewerVersion(info.latestVersion, APP_VERSION),
    canInstall: canSelfInstall() && !!info.setupUrl && !!info.sumsUrl,
    installed: PACKAGED,
    releasesPage: RELEASES_PAGE,
    ...info,
  };
}

interface GithubRelease {
  tag_name?: string;
  body?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name: string; browser_download_url: string }[];
}

export async function checkForUpdates(ctx: AppContext, fetchImpl: FetchLike = fetch, now = new Date()): Promise<UpdateInfo> {
  let info: UpdateInfo;
  try {
    const res = await fetchImpl(RELEASES_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'expense-tracker-update-check' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) {
      info = { ...EMPTY, checkedAt: now.toISOString() };
    } else if (!res.ok) {
      throw new Error(`GitHub answered ${res.status}`);
    } else {
      const r = (await res.json()) as GithubRelease;
      const setup = r.assets?.find((a) => /setup.*\.exe$/i.test(a.name)) ?? null;
      const sums = r.assets?.find((a) => /^sha256sums(\.txt)?$/i.test(a.name)) ?? null;
      info = {
        latestVersion: r.tag_name ?? null,
        notes: (r.body ?? '').slice(0, 4000) || null,
        publishedAt: r.published_at ?? null,
        setupName: setup?.name ?? null,
        setupUrl: setup?.browser_download_url ?? null,
        sumsUrl: sums?.browser_download_url ?? null,
        checkedAt: now.toISOString(),
        error: null,
      };
    }
  } catch (e) {
    // Keep what we knew; just note the failure (offline is normal).
    info = { ...lastUpdateInfo(ctx), checkedAt: now.toISOString(), error: (e as Error).message || 'Could not reach GitHub' };
  }
  setSetting(ctx.db, 'update_last_check', info);
  return info;
}

/** Check if enabled and the last check is older than ~a day. */
export async function dailyUpdateCheck(ctx: AppContext, fetchImpl: FetchLike = fetch, now = new Date()) {
  if (!updatesEnabled(ctx)) return null;
  const last = lastUpdateInfo(ctx).checkedAt;
  if (last && now.getTime() - Date.parse(last) < CHECK_EVERY_MS) return null;
  return checkForUpdates(ctx, fetchImpl, now);
}

async function download(url: string, fetchImpl: FetchLike): Promise<Buffer> {
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'expense-tracker-update-check' }, signal: AbortSignal.timeout(10 * 60_000) });
  const host = new URL(res.url || url).hostname;
  if (!DOWNLOAD_HOSTS.test(new URL(url).hostname) || !DOWNLOAD_HOSTS.test(host)) throw new Error(`Refusing to download from ${host}`);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Download the new installer, check it against the release's SHA256SUMS,
 * back up your data, start the installer silently and close this copy. The
 * installer reopens the app when it's done. Your data folder isn't touched.
 */
export async function installUpdate(
  ctx: AppContext,
  opts: { fetchImpl?: FetchLike; run?: (file: string) => void; quit?: () => void } = {},
) {
  const status = updateStatus(ctx);
  if (!status.available) throw new Error('You already have the latest version');
  if (!status.canInstall && !opts.run) throw new Error('This copy can’t update itself; download the installer instead');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sums = (await download(status.sumsUrl!, fetchImpl)).toString('utf8');
  const expected = checksumFor(sums, status.setupName!);
  if (!expected) throw new Error('The release has no checksum for the installer');
  const exe = await download(status.setupUrl!, fetchImpl);
  const actual = createHash('sha256').update(exe).digest('hex');
  if (actual !== expected) throw new Error('The downloaded installer is damaged (checksum mismatch); nothing was changed');

  const dir = join(ctx.paths.dataDir, 'updates');
  if (existsSync(dir)) for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true });
  mkdirSync(dir, { recursive: true });
  const file = join(dir, status.setupName!.replace(/[^\w.-]/g, '_'));
  writeFileSync(file, exe);
  await createBackup(ctx, 'before-update');

  const run =
    opts.run ??
    ((f: string) =>
      spawn(f, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS'], { detached: true, stdio: 'ignore' }).unref());
  run(file);
  // Give the response time to reach the window, then close so files can be replaced.
  setTimeout(opts.quit ?? quitApp, 1500).unref?.();
  return { version: status.latestVersion, file };
}
