import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync } from 'node:fs';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import type { Branding, DashboardState } from './types.js';
import { fetchPlanningCenter } from './integrations/planningCenter.js';
import { fetchProPresenter } from './integrations/propresenter.js';
import { fetchMixer } from './integrations/mixer.js';
import { fetchMics } from './integrations/shure.js';
import { mockState } from './integrations/mock.js';

const app = Fastify({ logger: true });
await app.register(websocket);

let state: DashboardState | null = null;
let pcoCache: { at: number; data: DashboardState['planningCenter'] } | null = null;

async function refresh(): Promise<DashboardState> {
  if (config.mock) {
    return { updatedAt: new Date().toISOString(), mock: true, ...mockState() };
  }
  // Planning Center changes rarely and is rate-limited — poll it once a minute.
  if (!pcoCache || Date.now() - pcoCache.at > 60_000) {
    pcoCache = { at: Date.now(), data: await fetchPlanningCenter() };
  }
  const [propresenter, mixer, mics] = await Promise.all([fetchProPresenter(), fetchMixer(), fetchMics()]);
  return { updatedAt: new Date().toISOString(), mock: false, planningCenter: pcoCache.data, propresenter, mixer, mics };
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

const logoPath = config.church.logo ? path.resolve(config.configDir, config.church.logo) : null;
const branding: Branding = {
  name: config.church.name,
  shortName: config.church.shortName ?? 'Production',
  accentColor: config.church.accentColor ?? '#4f8cff',
  hasLogo: !!logoPath && existsSync(logoPath),
};
app.get('/api/branding', async () => branding);
app.get('/api/branding/logo', async (_req, reply) => {
  if (!logoPath || !branding.hasLogo) return reply.code(404).send();
  return reply.type(mimeFor(logoPath)).send(createReadStream(logoPath));
});

function mimeFor(p: string) {
  const ext = path.extname(p).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[ext] ?? 'application/octet-stream';
}

app.get('/api/health', async () => ({ ok: true, mock: config.mock }));
app.get('/api/state', async () => state ?? (state = await refresh()));
app.get('/ws', { websocket: true }, (socket) => {
  clients.add(socket);
  if (state) socket.send(JSON.stringify(state));
  socket.on('close', () => clients.delete(socket));
});

// Serve the built web app in production.
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
if (existsSync(webDist)) await app.register(fastifyStatic, { root: webDist });

await app.listen({ port: config.port, host: '0.0.0.0' });
loop();
