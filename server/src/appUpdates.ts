import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { config } from './config.js';
import { requireAdmin } from './auth.js';
import type { AppInfo } from './types.js';

/**
 * Bridges the dashboard to the Mac app's updater (macos/App/Updater.swift).
 * The app writes updates/status.json; we write updates/request.json for it to act on.
 * When the server runs from source (no Mac app), updates are done with git instead.
 */
const managed = process.env.APP_MANAGED === '1';
const updatesDir = () => path.join(config.configDir, 'updates');

function readStatus(): AppInfo {
  const base: AppInfo = { managed, version: process.env.APP_VERSION || 'source', build: null, channel: 'stable', state: 'idle' };
  if (!managed) return base;
  try {
    const s = JSON.parse(readFileSync(path.join(updatesDir(), 'status.json'), 'utf8'));
    return {
      ...base,
      version: String(s.version ?? base.version),
      build: Number.isInteger(s.build) ? s.build : null,
      channel: s.channel === 'testing' ? 'testing' : 'stable',
      state: ['idle', 'checking', 'downloading', 'installing', 'error'].includes(s.state) ? s.state : 'idle',
      available: s.available?.version ? { version: String(s.available.version), build: Number(s.available.build), notesUrl: s.available.notesUrl || undefined } : undefined,
      lastChecked: s.lastChecked,
      error: s.error,
    };
  } catch {
    return base; // app hasn't written a status yet
  }
}

export async function appUpdateRoutes(app: FastifyInstance) {
  app.get('/api/app', async () => readStatus());

  app.post<{ Body: { action?: string; channel?: string } }>('/api/app/update', { preHandler: requireAdmin }, async (req, reply) => {
    if (!managed) return reply.code(409).send({ error: 'Updates are only available in the Mac app. From source, run git pull and rebuild.' });
    const action = req.body?.action;
    if (action !== 'check' && action !== 'install' && action !== 'channel') return reply.code(400).send({ error: 'Unknown action' });
    if (action === 'install' && !readStatus().available) return reply.code(409).send({ error: 'No update is available' });
    const request: Record<string, string> = { action };
    if (action === 'channel') request.channel = req.body?.channel === 'testing' ? 'testing' : 'stable';

    mkdirSync(updatesDir(), { recursive: true });
    const file = path.join(updatesDir(), 'request.json');
    writeFileSync(`${file}.tmp`, JSON.stringify(request));
    renameSync(`${file}.tmp`, file);
    return reply.code(202).send(readStatus());
  });
}
