import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { settingsRoutes } from './settingsRoutes.js';
import { appUpdateRoutes } from './appUpdates.js';
import type { Branding, DashboardState } from './types.js';
import { fetchPlanningCenter } from './integrations/planningCenter.js';
import { fetchProPresenter } from './integrations/propresenter.js';
import { fetchMixer } from './integrations/mixer.js';
import { fetchMics } from './integrations/shure.js';
import { mockState } from './integrations/mock.js';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, disableRequestLogging: true });
await app.register(websocket);

let state: DashboardState | null = null;
/** Fingerprint of the web app's index.html; open pages reload when it changes (after an update). */
let webBuild = '';
let pcoCache: { at: number; data: DashboardState['planningCenter'] } | null = null;

async function refresh(): Promise<DashboardState> {
  if (config.mock) {
    return { updatedAt: new Date().toISOString(), mock: true, webBuild, ...mockState() };
  }
  // Planning Center changes rarely and is rate-limited — poll it once a minute.
  if (!pcoCache || Date.now() - pcoCache.at > 60_000) {
    pcoCache = { at: Date.now(), data: await fetchPlanningCenter() };
  }
  const [propresenter, mixer, mics] = await Promise.all([fetchProPresenter(), fetchMixer(), fetchMics()]);
  return { updatedAt: new Date().toISOString(), mock: false, webBuild, planningCenter: pcoCache.data, propresenter, mixer, mics };
}

const clients = new Set<{ send: (s: string) => void }>();

async function loop() {
  try {
    state = await refresh();
    const msg = JSON.stringify(state);
    for (const c of clients) c.send(msg);
  } catch (err) {
    app.log.error(err);
  }
  setTimeout(loop, config.mock ? 1000 : 2000);
}

function logoPath(): string | null {
  if (!config.church.logo) return null;
  const p = path.resolve(config.configDir, config.church.logo);
  return p.startsWith(config.configDir) && existsSync(p) ? p : null;
}

app.get('/api/branding', async (): Promise<Branding> => ({
  name: config.church.name,
  shortName: config.church.shortName,
  accentColor: config.church.accentColor,
  logoUrl: logoPath() ? `/api/branding/logo?v=${encodeURIComponent(config.church.logo)}` : null,
}));
app.get('/api/branding/logo', async (_req, reply) => {
  const p = logoPath();
  if (!p) return reply.code(404).send();
  reply.header('Cache-Control', 'no-cache');
  return reply.type(mimeFor(p)).send(createReadStream(p));
});

function mimeFor(p: string) {
  const ext = path.extname(p).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[ext] ?? 'application/octet-stream';
}

await app.register(settingsRoutes, { onChange: () => { pcoCache = null; } });
await app.register(appUpdateRoutes);

app.get('/api/health', async () => ({ ok: true, mock: config.mock }));
app.get('/api/state', async () => state ?? (state = await refresh()));
app.get('/ws', { websocket: true }, (socket) => {
  clients.add(socket);
  if (state) socket.send(JSON.stringify(state));
  socket.on('close', () => clients.delete(socket));
});

// Serve the built web app in production.
// WEB_DIST is set by the Mac app (web files live in the app bundle); otherwise use the repo's build.
const webDist = process.env.WEB_DIST
  ? path.resolve(process.env.WEB_DIST)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist });
  try {
    webBuild = createHash('sha256').update(readFileSync(path.join(webDist, 'index.html'))).digest('hex').slice(0, 12);
  } catch { /* no index.html (dev server): pages never auto-reload */ }
}

await app.listen({ port: config.port, host: '0.0.0.0' });
loop();
