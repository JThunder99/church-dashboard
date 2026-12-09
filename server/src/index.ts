import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { config, getPlanSelection, savePlanSelection } from './config.js';
import { settingsRoutes } from './settingsRoutes.js';
import { appUpdateRoutes } from './appUpdates.js';
import type { Branding, DashboardState, PlanSelection, PlansResponse } from './types.js';
import { fetchLive, fetchPlanningCenter, listUpcomingPlans } from './integrations/planningCenter.js';
import { mockPlans } from './integrations/mockData.js';
import { fetchProPresenter, proPresenterRoutes } from './integrations/propresenter.js';
import { fetchMixer, onMixerChange } from './integrations/mixer.js';
import { fetchMics } from './integrations/shure.js';
import { mockState } from './integrations/mock.js';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, disableRequestLogging: true });
await app.register(websocket);

let state: DashboardState | null = null;
/** Fingerprint of the web app's index.html; open pages reload when it changes (after an update). */
let webBuild = '';
let pcoCache: { at: number; data: DashboardState['planningCenter'] } | null = null;
let liveCache: { at: number; key: string; data: DashboardState['planningCenter']['live'] } | null = null;

async function refresh(): Promise<DashboardState> {
  if (config.mock) {
    return { updatedAt: new Date().toISOString(), mock: true, webBuild, ...mockState() };
  }
  // Planning Center changes rarely and is rate-limited — poll it once a minute.
  if (!pcoCache || Date.now() - pcoCache.at > 60_000) {
    pcoCache = { at: Date.now(), data: await fetchPlanningCenter(getPlanSelection()) };
  }
  // Services LIVE moves item by item during the service: check it every 10 seconds.
  const pc = pcoCache.data;
  const liveKey = pc.serviceTypeId && pc.planId ? `${pc.serviceTypeId}:${pc.planId}` : '';
  if (liveKey && (!liveCache || liveCache.key !== liveKey || Date.now() - liveCache.at > 10_000)) {
    liveCache = { at: Date.now(), key: liveKey, data: await fetchLive(pc.serviceTypeId!, pc.planId!).catch(() => null) };
  }
  const planningCenter = liveKey && liveCache?.key === liveKey ? { ...pc, live: liveCache.data } : pc;
  const [propresenter, mixer, mics] = await Promise.all([fetchProPresenter(), fetchMixer(), fetchMics()]);
  return { updatedAt: new Date().toISOString(), mock: false, webBuild, planningCenter, propresenter, mixer, mics };
}

const clients = new Set<{ send: (s: string) => void }>();

async function broadcast() {
  state = await refresh();
  const msg = JSON.stringify(state);
  for (const c of clients) c.send(msg);
}

// A mute or fader change on the console: push it to screens now rather than at the next poll.
let pushTimer: ReturnType<typeof setTimeout> | null = null;
onMixerChange(() => {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    broadcast().catch((err) => app.log.error(err));
  }, 100);
});

async function loop() {
  try {
    await broadcast();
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
await app.register(proPresenterRoutes);

// Plan menu: upcoming plans from every service type, and which one (if any) was picked.
// Anyone who can open the dashboard can change it, like switching slides; it applies to every screen.
app.get('/api/plans', async (req): Promise<PlansResponse> => {
  const selection = getPlanSelection();
  if (config.mock) return { selection, options: mockPlans() };
  try {
    return { selection, options: await listUpcomingPlans((req.query as { fresh?: string }).fresh === '1') };
  } catch (err) {
    return { selection, options: [], error: String(err) };
  }
});
app.put('/api/plans/selection', async (req, reply) => {
  const body = (req.body ?? {}) as { serviceTypeId?: unknown; planId?: unknown } | null;
  const id = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && /^\d{1,20}$/.test(String(v)) ? String(v) : null;
  let sel: PlanSelection = null;
  if (body && (body.serviceTypeId !== undefined || body.planId !== undefined)) {
    const serviceTypeId = id(body.serviceTypeId);
    const planId = id(body.planId);
    if (!serviceTypeId || !planId) return reply.code(400).send({ error: 'Pick a plan from the list' });
    sel = { serviceTypeId, planId };
  }
  savePlanSelection(sel);
  pcoCache = null;
  await broadcast().catch((err) => app.log.error(err));
  return { selection: sel };
});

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
