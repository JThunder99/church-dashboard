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
import { fetchProPresenter, liveTimers, onProPresenterUpdate, patchFromStream, proPresenterRoutes, proPresenterStreaming } from './integrations/propresenter.js';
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

type Parts = Omit<DashboardState, 'updatedAt' | 'mock' | 'webBuild'>;

/** Latest reading from each source. Each one is polled on its own schedule (see poller()). */
const parts: Partial<Parts> = {};

async function readPlanningCenter(): Promise<Parts['planningCenter']> {
  // Planning Center changes rarely and is rate-limited — re-read the plan once a minute.
  if (!pcoCache || Date.now() - pcoCache.at > 60_000) {
    pcoCache = { at: Date.now(), data: await fetchPlanningCenter(getPlanSelection()) };
  }
  // Services LIVE moves item by item during the service: check it every 10 seconds.
  const pc = pcoCache.data;
  const liveKey = pc.serviceTypeId && pc.planId ? `${pc.serviceTypeId}:${pc.planId}` : '';
  if (liveKey && (!liveCache || liveCache.key !== liveKey || Date.now() - liveCache.at > 10_000)) {
    liveCache = { at: Date.now(), key: liveKey, data: await fetchLive(pc.serviceTypeId!, pc.planId!).catch(() => null) };
  }
  return liveKey && liveCache?.key === liveKey ? { ...pc, live: liveCache.data } : pc;
}

const clients = new Set<{ send: (s: string) => void }>();
let sendTimer: ReturnType<typeof setTimeout> | null = null;

/** The JSON last sent for each part, to send only what changed. */
const sentParts: Partial<Record<keyof Parts, string>> = {};
let lastSentAt = 0;
/** The slide list last sent, and its JSON. It's by far the biggest thing sent, and rarely changes. */
let sentSlides: unknown;
let sentSlidesJson = '';

/**
 * Sends changes to every screen soon (changes arriving together go out as one). Screens that
 * are connected get only the parts that changed ({ kind: 'patch', parts }), so a timer tick
 * doesn't resend the service plan; a screen that connects gets the whole state. A song's slide
 * list is likewise only sent when it changed (sameSlides), not with every slide or timer change.
 */
function scheduleSend() {
  if (sendTimer) return;
  sendTimer = setTimeout(() => {
    sendTimer = null;
    if (!parts.planningCenter || !parts.propresenter || !parts.mixer || !parts.mics) return; // first readings still coming
    const changed: Partial<Parts> = {};
    const { slides, ...ppRest } = parts.propresenter;
    let slidesChanged = false;
    if (slides !== sentSlides) {
      const json = JSON.stringify(slides) ?? '';
      slidesChanged = json !== sentSlidesJson;
      sentSlides = slides;
      sentSlidesJson = json;
    }
    if (slidesChanged) delete sentParts.propresenter;
    for (const key of Object.keys(parts) as (keyof Parts)[]) {
      const json = JSON.stringify(key === 'propresenter' ? ppRest : parts[key]);
      if (json !== sentParts[key]) {
        sentParts[key] = json;
        (changed as Record<string, unknown>)[key] = key === 'propresenter' && !slidesChanged ? ppRest : parts[key];
      }
    }
    const heartbeat = Date.now() - lastSentAt > 5000;
    if (!Object.keys(changed).length && !heartbeat) return;
    lastSentAt = Date.now();
    const updatedAt = new Date().toISOString();
    state = { updatedAt, mock: config.mock, webBuild, ...(parts as Parts) };
    const sameSlides = !!changed.propresenter && !slidesChanged;
    const msg = JSON.stringify({ kind: 'patch', updatedAt, mock: config.mock, webBuild, sameSlides, parts: changed });
    for (const c of clients) c.send(msg);
  }, 30);
}

/**
 * Reads one source every `interval` ms, independently of the others, so a slow or unreachable
 * device never delays the rest. Returns a function that reads it again right away.
 */
function poller<K extends keyof Parts>(key: K, read: () => Promise<Parts[K]>, interval: () => number): () => void {
  let busy = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = async () => {
    if (busy) { again = true; return; }
    busy = true;
    if (timer) { clearTimeout(timer); timer = null; }
    try {
      parts[key] = await read();
      scheduleSend();
    } catch (err) {
      app.log.error(err);
    } finally {
      busy = false;
      if (again) { again = false; void run(); } else timer = setTimeout(run, interval());
    }
  };
  void run();
  return () => void run();
}

let refreshAll: () => void = () => {};

function startPolling() {
  if (config.mock) {
    // Sample data: one reading for everything, once a second.
    const all = poller('planningCenter', async () => {
      const m = mockState();
      parts.propresenter = m.propresenter;
      parts.mixer = m.mixer;
      parts.mics = m.mics;
      return m.planningCenter;
    }, () => 1000);
    refreshAll = all;
    return;
  }
  const pco = poller('planningCenter', readPlanningCenter, () => 2000);
  // ProPresenter's update stream triggers a re-read on every slide or media change; polling is
  // the backstop (every second without the stream).
  const pp = poller('propresenter', fetchProPresenter, () => (proPresenterStreaming() ? 3000 : 1000));
  const mixer = poller('mixer', fetchMixer, () => 2000);
  const mics = poller('mics', fetchMics, () => 2000);
  refreshAll = () => { pco(); pp(); mixer(); mics(); };

  onProPresenterUpdate((kind) => {
    if (kind === 'changed') {
      // Show what ProPresenter just sent right away; the full re-read follows in the background.
      if (parts.propresenter) { parts.propresenter = patchFromStream(parts.propresenter); scheduleSend(); }
      pp();
    }
    else if (parts.propresenter) {
      const timers = liveTimers();
      if (timers) { parts.propresenter = { ...parts.propresenter, timers }; scheduleSend(); }
    }
  });
  // A mute or fader change on the console: read the mixer again now rather than at the next poll.
  onMixerChange(() => mixer());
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
  tvPageChange: config.church.tvPageChange,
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

await app.register(settingsRoutes, { onChange: () => { pcoCache = null; refreshAll(); } });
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
  refreshAll();
  return { selection: sel };
});

app.get('/api/health', async () => ({ ok: true, mock: config.mock }));
app.get('/api/state', async (_req, reply) => state ?? reply.code(503).send({ error: 'Starting up' }));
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

try {
  await app.listen({ port: config.port, host: '0.0.0.0' });
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(`[server] Port ${config.port} is already in use, probably by an older copy of the dashboard server that's still running. Quit Church Dashboard and open it again (it stops leftover copies), or stop that process.`);
  } else {
    console.error('[server] Could not start:', err);
  }
  process.exit(1);
}
startPolling();

// Watchdog: if anything keeps the server busy for over a second (so screens and the browser get
// no answer), say so in the log, with how long it was stuck.
let lastBeat = Date.now();
setInterval(() => {
  const late = Date.now() - lastBeat - 500;
  if (late > 1000) console.warn(`[server] busy for ${(late / 1000).toFixed(1)} s without answering (event loop blocked)`);
  lastBeat = Date.now();
}, 500).unref();
