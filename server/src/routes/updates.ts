import type { FastifyInstance } from 'fastify';
import { badRequest, type AppContext } from '../context';
import { setSetting } from '../db/database';
import { quitApp } from '../services/lifecycle';
import { checkForUpdates, installUpdate, updateStatus, type FetchLike } from '../services/updateService';
import { PACKAGED } from '../config';

export interface UpdateRouteOptions {
  /** Tests pass a fake; the real app uses fetch. */
  fetchImpl?: FetchLike;
  runInstaller?: (file: string) => void;
  quit?: () => void;
}

export function updateRoutes(app: FastifyInstance, ctx: AppContext, opts: UpdateRouteOptions = {}) {
  app.get('/api/update', async () => updateStatus(ctx));

  app.put('/api/update/settings', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.enabled !== 'boolean') badRequest('enabled must be true or false');
    setSetting(ctx.db, 'update_check_enabled', b.enabled);
    return updateStatus(ctx);
  });

  /** "Check now" — runs even when the daily check is switched off, because you asked. */
  app.post('/api/update/check', async () => {
    await checkForUpdates(ctx, opts.fetchImpl);
    return updateStatus(ctx);
  });

  app.post('/api/update/install', async () => {
    try {
      return await installUpdate(ctx, { fetchImpl: opts.fetchImpl, run: opts.runInstaller, quit: opts.quit });
    } catch (e) {
      badRequest((e as Error).message);
    }
  });

  /** "Close the app" for the installed version, which has no console window. */
  app.post('/api/system/quit', async () => {
    if (!PACKAGED && !opts.quit) badRequest('Only the installed app can be closed from here');
    setTimeout(opts.quit ?? quitApp, 300);
    return { ok: true };
  });
}
