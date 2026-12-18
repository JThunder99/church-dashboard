import { createHash } from 'node:crypto';
import http from 'node:http';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import type { MediaPlayback, ProPresenterState, ProSlide } from '../types.js';

const LAYERS = ['presentation', 'announcement', 'audio'] as const;

/** Seconds from 15.2, "15.2", "00:01:23.5" or { time: ... }; null if unreadable. */
export function seconds(v: unknown): number | null {
  if (v && typeof v === 'object' && 'time' in v) return seconds((v as { time: unknown }).time);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  if (/^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  const parts = v.trim().split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((t, n) => t * 60 + n, 0);
}

/** ProPresenter colors are { red, green, blue, alpha } from 0 to 1. */
export function cssColor(c: any): string | null {
  if (!c || typeof c !== 'object' || typeof c.red !== 'number') return null;
  const ch = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  return `rgb(${ch(c.red)} ${ch(c.green)} ${ch(c.blue)})`;
}

/** Flattens the active presentation's groups into its slides, with thumbnail URLs. */
export function presentationSlides(active: any): { uuid: string | null; slides: ProSlide[] } {
  const p = active?.presentation;
  const uuid: string | null = p?.id?.uuid ?? null;
  const groups: any[] = Array.isArray(p?.groups) ? p.groups : [];
  const version = createHash('sha1').update(JSON.stringify(groups)).digest('hex').slice(0, 8);
  const slides: ProSlide[] = [];
  for (const g of groups) {
    for (const sl of Array.isArray(g?.slides) ? g.slides : []) {
      const i = slides.length;
      slides.push({
        label: String(sl?.label ?? ''),
        text: String(sl?.text ?? ''),
        group: String(g?.name ?? ''),
        color: cssColor(g?.color) ?? cssColor(sl?.color),
        thumb: uuid ? `/api/propresenter/thumbnail/${encodeURIComponent(uuid)}/${i}?v=${version}` : null,
      });
    }
  }
  return { uuid, slides };
}

/** What ProPresenter has loaded on a transport layer, from /transport/{layer}/current and /time. */
/** "Announcements 8.9.26.mp4" and "announcements 8.9.26" are the same media item. */
const sameMedia = (a: unknown, b: unknown) => {
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\.(mp4|m4v|mov|avi|mkv|webm|mpe?g|wmv|mp3|m4a|wav|aiff?|aac|flac|png|jpe?g|gif|heic|tiff?)$/, '');
  return !!norm(a) && norm(a) === norm(b);
};

/**
 * What ProPresenter has loaded on a transport layer, from /transport/{layer}/current and /time.
 * `activeMedia` is the active media-bin item (/media/playlist/active): its id is the one media
 * pictures need, which playback status doesn't always give.
 */
export function mediaFor(layer: MediaPlayback['layer'], current: any, time: unknown, activeMedia?: any): MediaPlayback | null {
  if (!current || typeof current !== 'object') return null;
  const name = String(current.name ?? '').trim();
  if (!name && !current.uuid) return null;
  const length = seconds(current.length ?? current.duration);
  const elapsed = seconds(time);
  const binItem = activeMedia?.item;
  const uuid = binItem?.uuid && sameMedia(binItem.name, name)
    ? String(binItem.uuid)
    : typeof current.uuid === 'string' && current.uuid ? current.uuid : null;
  return {
    layer,
    name: name || 'Untitled media',
    playing: current.is_playing === true || current.is_playing === 'true',
    elapsed: elapsed === null ? null : Math.max(0, length ? Math.min(elapsed, length) : elapsed),
    length: length && length > 0 ? length : null,
    audioOnly: current.audio_only === true || layer === 'audio',
    thumb: uuid && layer !== 'audio' && current.audio_only !== true ? `/api/propresenter/media-thumbnail/${encodeURIComponent(uuid)}` : null,
  };
}

const empty: Omit<ProPresenterState, 'health'> = {
  presentation: null, slideIndex: null, slideCount: null, currentText: null, nextText: null, timers: [],
};

// ---------- live updates ----------

/** What ProPresenter streams to us. Changes to these trigger an immediate re-read. */
const STREAM_URLS = [
  'status/slide',
  'presentation/slide_index',
  'presentation/current',
  'timers/current',
  'transport/presentation/current',
  'transport/announcement/current',
  'transport/audio/current',
  'media/playlist/active',
];

/** Splits ProPresenter's /v1/status/updates stream (JSON objects separated by blank lines). */
export function splitUpdates(buffer: string): { updates: { url: string; data: unknown }[]; rest: string } {
  const updates: { url: string; data: unknown }[] = [];
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? '';
  for (const part of parts) {
    const text = part.trim();
    if (!text) continue;
    try {
      const m = JSON.parse(text);
      updates.push({ url: String(m?.url ?? m?.event ?? ''), data: m?.data });
    } catch { /* not a complete update */ }
  }
  return { updates, rest };
}

/**
 * One long-lived connection to ProPresenter's update stream (POST /v1/status/updates). It
 * reconnects by itself; when ProPresenter doesn't offer the stream, the dashboard just polls.
 */
class ProStream {
  connected = false;
  private req?: http.ClientRequest;
  private closed = false;
  private backoff = 2000;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(readonly host: string, readonly port: number, private onUpdate: (url: string, data: unknown) => void) {
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    const body = JSON.stringify(STREAM_URLS);
    const req = http.request({
      host: this.host,
      port: this.port,
      path: '/v1/status/updates',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    });
    this.req = req;
    req.on('socket', (sock) => sock.setKeepAlive(true, 10_000));
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        this.retry(60_000); // not offered by this ProPresenter: polling covers it; check again later
        return;
      }
      this.connected = true;
      this.backoff = 2000;
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        const { updates, rest } = splitUpdates(buffer + chunk);
        buffer = rest.length > 2_000_000 ? '' : rest;
        for (const u of updates) this.onUpdate(u.url, u.data);
      });
      res.on('end', () => this.retry());
      res.on('error', () => this.retry());
    });
    req.on('error', () => this.retry());
    req.end(body);
  }

  private retry(delay = this.backoff) {
    this.connected = false;
    if (this.closed || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; this.connect(); }, delay);
    this.backoff = Math.min(this.backoff * 2, 30_000);
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.req?.destroy();
  }
}

let stream: ProStream | null = null;
let streamTimers: { at: number; timers: ProPresenterState['timers'] } | null = null;
const listeners = new Set<(kind: 'changed' | 'timers') => void>();

/**
 * Called when ProPresenter reports a change: 'changed' (slide, presentation, media; re-read now)
 * or 'timers' (timer values, see liveTimers()).
 */
export function onProPresenterUpdate(cb: (kind: 'changed' | 'timers') => void) {
  listeners.add(cb);
}

/** Timer values from the stream, if they arrived in the last few seconds. */
export function liveTimers(): ProPresenterState['timers'] | null {
  return streamTimers && Date.now() - streamTimers.at < 3000 ? streamTimers.timers : null;
}

/** Whether the update stream is connected (then polling can be slower). */
export function proPresenterStreaming(): boolean {
  return !!stream?.connected;
}

const mapTimers = (timers: unknown): ProPresenterState['timers'] =>
  (Array.isArray(timers) ? timers : []).map((t: any) => ({ name: t.id?.name ?? 'Timer', time: String(t.time ?? '') }));

function ensureStream(host: string, port: number) {
  if (stream && stream.host === host && stream.port === port) return;
  stream?.close();
  streamTimers = null;
  stream = new ProStream(host, port, (url, data) => {
    if (url.includes('timers/current')) {
      streamTimers = { at: Date.now(), timers: mapTimers(data) };
      for (const cb of listeners) cb('timers');
    } else {
      for (const cb of listeners) cb('changed');
    }
  });
}

/** Reads ProPresenter 7's local network API (Settings > Network > Enable Network). */
export async function fetchProPresenter(): Promise<ProPresenterState> {
  const { host, port = 50001 } = config.propresenter;
  if (!host) {
    stream?.close();
    stream = null;
    return { health: 'offline', ...empty, error: 'Add ProPresenter’s IP address in ⚙ Settings' };
  }
  ensureStream(host, port);
  const base = `http://${host}:${port}/v1`;
  // ProPresenter answers some requests with an empty body (e.g. nothing on screen): treat that as null.
  const get = async (p: string): Promise<any> => {
    const r = await fetch(base + p, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) throw new Error(`ProPresenter answered ${r.status} for ${p}`);
    const text = await r.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`ProPresenter sent an unreadable reply for ${p}`);
    }
  };
  try {
    const optional = (p: string) => get(p).catch(() => null);
    const [slide, active, timers, idx, countdown, activeMedia, ...transport] = await Promise.all([
      get('/status/slide'),
      optional('/presentation/active'),
      optional('/timers/current'),
      optional('/presentation/slide_index'),
      optional('/timer/video_countdown'),
      optional('/media/playlist/active'),
      ...LAYERS.flatMap((l) => [optional(`/transport/${l}/current`), optional(`/transport/${l}/time`)]),
    ]);
    const { slides } = presentationSlides(active);
    const media = LAYERS
      .map((l, i) => {
        const m = mediaFor(l, transport[i * 2], transport[i * 2 + 1], activeMedia);
        return m && loops.observe(`${l}:${transport[i * 2]?.uuid ?? m.name}`, m);
      })
      .filter((m): m is MediaPlayback => !!m);
    return {
      health: 'ok',
      presentation: active?.presentation?.id?.name ?? null,
      slideIndex: idx?.presentation_index?.index ?? null,
      slideCount: slides.length || null,
      currentText: slide?.current?.text ?? null,
      nextText: slide?.next?.text ?? null,
      timers: liveTimers() ?? mapTimers(timers),
      slides,
      media,
      videoCountdown: typeof countdown === 'string' ? countdown : typeof countdown?.time === 'string' ? countdown.time : null,
    };
  } catch (err) {
    return { health: 'error', ...empty, error: describe(err, host, port) };
  }
}

/** Turns network errors into something a volunteer can act on. */
export function describe(err: unknown, host: string, port: number): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  const where = `${host}:${port}`;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
    return `ProPresenter at ${where} didn't answer. Check the IP address and that this computer is on the same network.`;
  }
  const code = e?.cause?.code;
  if (code === 'ECONNREFUSED') {
    return `Nothing is listening at ${where}. Open ProPresenter → Settings → Network, turn on Enable Network and check the port.`;
  }
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    return `ProPresenter at ${where} closed the connection. If it just quit or restarted, this clears on its own.`;
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ENOTFOUND') {
    return `Can't reach ${host}. Check ProPresenter's IP address in ⚙ Settings.`;
  }
  return e?.message ?? String(err);
}

/**
 * ProPresenter's API doesn't say whether media is set to loop, so watch for it: media that was
 * playing near its end and is now playing near its start, without stopping, looped.
 */
export class LoopWatcher {
  private last = new Map<string, { elapsed: number; playing: boolean }>();
  private looping = new Set<string>();

  /** Updates what was seen and marks media known to loop. `key` identifies the media item. */
  observe(key: string, m: MediaPlayback): MediaPlayback {
    const prev = this.last.get(key);
    if (prev && m.playing && prev.playing && m.elapsed !== null && m.length) {
      const nearEnd = m.length - prev.elapsed <= Math.min(5, m.length / 2);
      const nearStart = m.elapsed <= Math.min(5, m.length / 2) && m.elapsed < prev.elapsed;
      if (nearEnd && nearStart) this.looping.add(key);
    }
    if (m.elapsed !== null) this.last.set(key, { elapsed: m.elapsed, playing: m.playing });
    if (this.last.size > 200) this.last.delete(this.last.keys().next().value!);
    if (this.looping.size > 200) this.looping.delete(this.looping.values().next().value!);
    return this.looping.has(key) ? { ...m, loops: true } : m;
  }
}

const loops = new LoopWatcher();

/**
 * Slide and media thumbnails, fetched from ProPresenter so screens on other devices don't need
 * to reach it directly.
 */
export async function proPresenterRoutes(app: FastifyInstance) {
  const image = async (path: string, reply: any) => {
    const { host, port = 50001 } = config.propresenter;
    if (!host) return reply.code(404).send();
    try {
      const r = await fetch(`http://${host}:${port}/v1${path}`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return reply.code(404).send();
      reply.header('Cache-Control', 'public, max-age=600');
      return reply.type(r.headers.get('content-type') ?? 'image/jpeg').send(Buffer.from(await r.arrayBuffer()));
    } catch {
      return reply.code(504).send();
    }
  };
  const okId = (s: string) => /^[0-9A-Za-z-]{1,64}$/.test(s);

  app.get('/api/propresenter/thumbnail/:uuid/:index', async (req, reply) => {
    const { uuid, index } = req.params as { uuid: string; index: string };
    if (!okId(uuid) || !/^\d{1,4}$/.test(index)) return reply.code(400).send();
    // PNG keeps transparent slides (lyrics over a background video) transparent instead of a
    // checkerboard. Small pictures for the slide grid, larger for the live slide.
    const size = (req.query as { size?: string }).size === 'small' ? 240 : 640;
    return image(`/presentation/${uuid}/thumbnail/${index}?quality=${size}&thumbnail_type=png`, reply);
  });
  app.get('/api/propresenter/media-thumbnail/:uuid', async (req, reply) => {
    const { uuid } = req.params as { uuid: string };
    if (!okId(uuid)) return reply.code(400).send();
    return image(`/media/${uuid}/thumbnail?quality=480`, reply);
  });
}
