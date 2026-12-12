import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { WEB_DIST } from './config';
import { HttpError, type AppContext } from './context';
import { accountRoutes } from './routes/accounts';
import { categoryRoutes } from './routes/categories';
import { importRoutes } from './routes/imports';
import { ruleRoutes } from './routes/rules';
import { systemRoutes } from './routes/system';
import { transactionRoutes } from './routes/transactions';
import { tripRoutes } from './routes/trips';
import { incomeRoutes } from './routes/income';
import { planningRoutes } from './routes/planning';
import { taxRoutes } from './routes/taxes';
import { receiptRoutes } from './routes/receipts';
import { assetRoutes } from './routes/assets';
import { timeRoutes } from './routes/time';
import { updateRoutes, type UpdateRouteOptions } from './routes/updates';
import { mileageRoutes, type MileageRouteOptions } from './routes/mileage';
import { phoneRoutes } from './routes/phone';
import { PHONE_COOKIE, phoneSessionValid, readCookie } from './services/wifiService';

/**
 * Content Security Policy: the page may only talk to this local server.
 * No CDNs, no analytics, no external fonts — nothing leaves the machine.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export interface BuildOptions {
  logger?: boolean;
  webDist?: string;
  /** Extra Host header values to accept (Wi-Fi mode, Phase 6). */
  allowedHosts?: string[];
  updates?: UpdateRouteOptions;
  mileage?: MileageRouteOptions;
  /** Home Wi-Fi copy of the server: HTTPS, paired phones only, no admin settings. */
  wifi?: { key: string; cert: string; names: string[] };
}

/** Never reachable from the phone, even when paired: they change the app itself. */
const LAPTOP_ONLY = ['/api/wifi', '/api/update', '/api/system/quit', '/api/backups', '/api/receipts/email-settings', '/api/receipts/email-sync'];
const PHONE_PUBLIC = ['/api/health', '/api/phone/status', '/api/phone/pair'];

export async function buildApp(ctx: AppContext, opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 150 * 1024 * 1024,
    ...(opts.wifi ? { https: { key: opts.wifi.key, cert: opts.wifi.cert } } : {}),
  }) as unknown as FastifyInstance;
  const wifiNames = new Set(opts.wifi?.names ?? []);
  app.removeContentTypeParser('text/plain');

  const allowedHosts = new Set([
    `127.0.0.1:${ctx.port}`,
    `localhost:${ctx.port}`,
    '127.0.0.1',
    'localhost',
    ...(opts.allowedHosts ?? []),
  ]);

  // Block DNS-rebinding and cross-site requests: a web page you visit elsewhere
  // must never be able to read or change your data through this local server.
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').toLowerCase();
    const hostOk = opts.wifi ? wifiNames.has(host.replace(/:\d+$/, '')) : allowedHosts.has(host);
    if (!hostOk) {
      return reply.code(421).send({ error: 'Unrecognised host' });
    }
    // Writes must be JSON: browsers can't send that cross-site without a CORS
    // preflight, which this server never approves.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/')) {
      const ct = String(req.headers['content-type'] ?? '').toLowerCase();
      if (!ct.startsWith('application/json')) {
        return reply.code(415).send({ error: 'Requests that change data must be sent as JSON' });
      }
    }
    const origin = req.headers.origin;
    if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
      let ok = false;
      try {
        const o = new URL(origin);
        ok = opts.wifi ? o.protocol === 'https:' && o.host.toLowerCase() === host : allowedHosts.has(o.host.toLowerCase());
      } catch {
        ok = false;
      }
      if (!ok) return reply.code(403).send({ error: 'Cross-origin request blocked' });
    }
    if (opts.wifi) {
      const path = req.url.split('?')[0]!;
      if (LAPTOP_ONLY.some((p) => path.startsWith(p)) || (path === '/api/mileage/settings' && req.method !== 'GET')) {
        return reply.code(403).send({ error: 'This can only be changed on the laptop' });
      }
      if (path.startsWith('/api/') && !PHONE_PUBLIC.includes(path) && !phoneSessionValid(ctx.db, readCookie(req.headers.cookie, PHONE_COOKIE))) {
        return reply.code(401).send({ error: 'Pair this phone with your passcode first', needsPairing: true });
      }
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    if (opts.wifi) reply.header('Strict-Transport-Security', 'max-age=31536000');
    return payload;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong on the local server. Details are in the console window.' });
  });

  accountRoutes(app, ctx);
  categoryRoutes(app, ctx);
  importRoutes(app, ctx);
  transactionRoutes(app, ctx);
  ruleRoutes(app, ctx);
  systemRoutes(app, ctx);
  tripRoutes(app, ctx);
  incomeRoutes(app, ctx);
  planningRoutes(app, ctx);
  taxRoutes(app, ctx);
  receiptRoutes(app, ctx);
  assetRoutes(app, ctx);
  timeRoutes(app, ctx);
  updateRoutes(app, ctx, opts.updates);
  mileageRoutes(app, ctx, opts.mileage);
  phoneRoutes(app, ctx, { wifi: !!opts.wifi, fetchImpl: opts.mileage?.fetchImpl });

  const webDist = opts.webDist ?? WEB_DIST;
  if (existsSync(join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/', index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  } else {
    app.get('/', async (_req, reply) =>
      reply
        .type('text/html')
        .send('<p>The web interface has not been built yet. Run <code>npm run build:web</code> (the launcher does this for you).</p>'),
    );
  }
  return app;
}
