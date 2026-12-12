import { dailyBackup } from './services/backupService';
import { dailyUpdateCheck } from './services/updateService';
import { setQuitHandler } from './services/lifecycle';
import { applyWifiSettings, stopWifi } from './services/wifiServer';
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'node:util';
import { request } from 'node:http';
import { platform } from 'node:os';
import { buildApp } from './app';
import { appPaths, DEFAULT_HOST, DEFAULT_PORT } from './config';
import type { AppContext } from './context';
import { openDatabase } from './db/database';

function openBrowser(url: string) {
  if (process.env.ET_NO_BROWSER === '1') return;
  const p = platform();
  const appWindow = p === 'win32' && process.env.ET_APP_WINDOW === '1';
  const [cmd, args] =
    // On Windows the empty string becomes the (blank) window title that `start` expects.
    // The installed app opens in its own Edge window (no tabs or address bar).
    appWindow
      ? ['cmd', ['/c', 'start', '', 'msedge', `--app=${url}`]]
      : p === 'win32' ? ['cmd', ['/c', 'start', '', url]] : p === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args as string[], { detached: true, stdio: 'ignore' }).unref();
  } catch {
    /* no browser available; the URL is printed below */
  }
}

function alreadyRunning(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(`${url}/api/health`, { timeout: 1500 }, (res) => resolve(res.statusCode === 200));
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

/** The installed app has no console window, so its messages go to a log file. */
function logToFile(dataDir: string) {
  const dir = join(dataDir, 'logs');
  mkdirSync(dir, { recursive: true });
  const out = createWriteStream(join(dir, 'app.log'), { flags: 'w' });
  const write = (level: string) => (...a: unknown[]) => out.write(`${new Date().toISOString()} ${level} ${format(...a)}\n`);
  console.log = write('info');
  console.error = write('error');
  console.warn = write('warn');
}

async function main() {
  const port = DEFAULT_PORT;
  const url = `http://${DEFAULT_HOST}:${port}`;
  if (await alreadyRunning(url)) {
    console.log(`Expense Tracker is already running at ${url} — opening it.`);
    openBrowser(url);
    return;
  }

  const paths = appPaths();
  if (process.env.ET_PACKAGED === '1') logToFile(paths.dataDir);
  const db = await openDatabase(paths.dbPath, paths.backupsDir);
  const ctx: AppContext = { db, paths, port };
  const app = await buildApp(ctx);
  // A fresh copy of your data each day, kept for two weeks (Settings → Backups).
  await dailyBackup(ctx).catch((e) => console.error('Daily backup failed:', (e as Error).message));
  await app.listen({ host: DEFAULT_HOST, port });

  console.log('');
  console.log('  Expense & Mileage Tracker is running.');
  console.log(`  Open:        ${url}`);
  console.log(`  Your data:   ${paths.dataDir}`);
  console.log('  Private:     listening on this computer only; nothing is sent anywhere.');
  console.log('  To stop it:  close this window (or press Ctrl+C).');
  console.log('');
  openBrowser(url);

  // Home Wi-Fi mode for the phone, if you switched it on (Settings → Phone).
  await applyWifiSettings(ctx).catch((e) => console.error('Home Wi-Fi mode could not start:', (e as Error).message));

  // Once a day: is there a newer version on GitHub? (Settings → Updates to switch off.)
  if (process.env.ET_NO_UPDATE_CHECK !== '1') {
    const check = () => dailyUpdateCheck(ctx).catch((e) => console.error('Update check failed:', (e as Error).message));
    setTimeout(check, 20_000).unref();
    setInterval(check, 6 * 60 * 60 * 1000).unref();
  }

  const shutdown = async () => {
    try {
      await stopWifi().catch(() => undefined);
      await app.close();
      ctx.db.close();
    } finally {
      process.exit(0);
    }
  };
  setQuitHandler(() => void shutdown());
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Could not start Expense Tracker:', err?.message ?? err);
  process.exit(1);
});
