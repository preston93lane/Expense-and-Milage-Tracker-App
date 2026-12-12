import type { FastifyInstance } from 'fastify';
import type { BuildOptions } from '../app';
import type { AppContext } from '../context';
import { ensureCertificates, wifiSettings } from './wifiService';

/** The running home Wi-Fi server, if switched on. */
let server: FastifyInstance | null = null;
let listening: { port: number; names: string[] } | null = null;

export function wifiStatus() {
  return listening;
}

export async function stopWifi() {
  const s = server;
  server = null;
  listening = null;
  if (s) await s.close();
}

/**
 * (Re)start the HTTPS listener on all network interfaces. The address check
 * still only accepts this computer's own names, and every data request needs
 * a paired phone (see app.ts).
 */
export async function startWifi(ctx: AppContext, extra: Pick<BuildOptions, 'mileage' | 'webDist'> = {}, port = wifiSettings(ctx.db).port, names?: string[]) {
  await stopWifi();
  const certs = ensureCertificates(ctx, names);
  // Imported here to avoid a circular import (app.ts → routes → this file).
  const { buildApp } = await import('../app');
  const app = await buildApp(ctx, { ...extra, wifi: { key: certs.key, cert: certs.cert, names: certs.names } });
  await app.listen({ host: '0.0.0.0', port });
  const addr = app.server.address();
  server = app;
  listening = { port: typeof addr === 'object' && addr ? addr.port : port, names: certs.names };
  return listening;
}

/** Called at start-up and after settings change. */
export async function applyWifiSettings(ctx: AppContext, extra: Pick<BuildOptions, 'mileage' | 'webDist'> = {}) {
  const s = wifiSettings(ctx.db);
  if (s.enabled && s.hasPasscode) return startWifi(ctx, extra);
  await stopWifi();
  return null;
}
