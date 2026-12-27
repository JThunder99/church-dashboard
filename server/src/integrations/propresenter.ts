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
/** A group's or arrangement entry's id, in whichever shape ProPresenter sends it. */
const idOf = (x: any): string | null => {
  if (typeof x === 'string') return x;
  const v = x?.uuid ?? x?.id?.uuid ?? (typeof x?.id === 'string' ? x.id : null);
  return typeof v === 'string' && v ? v : null;
};

let arrangementWarned = '';

/**
 * The active presentation's slides in the order ProPresenter plays them: the selected
 * arrangement (e.g. "Full Song", which repeats choruses) when there is one, else the groups in
 * order. Slide numbers, pictures and the live slide all follow that order in ProPresenter.
 */
export function presentationSlides(active: any): Presentation {
  // The same reply is looked at on every slide change and timer tick: work it out once.
  const key = active?.presentation;
  const seen = key && typeof key === 'object' ? parsed.get(key) : undefined;
  if (seen) return seen;
  const result = parsePresentation(active);
  if (key && typeof key === 'object') parsed.set(key, result);
  return result;
}

interface Presentation {
  uuid: string | null;
  version: string;
  slides: ProSlide[];
  arrangement: string | null;
  /** The slide number whose picture to use for each slide: a repeated chorus is drawn only once. */
  pictureOf: number[];
}
const parsed = new WeakMap<object, Presentation>();

function parsePresentation(active: any): Presentation {
  const p = active?.presentation;
  const uuid: string | null = p?.id?.uuid ?? null;
  const groups: any[] = Array.isArray(p?.groups) ? p.groups : [];
  const arrangements: any[] = Array.isArray(p?.arrangements) ? p.arrangements : [];
  const currentId = idOf(p?.current_arrangement) ?? (typeof p?.current_arrangement === 'string' ? p.current_arrangement : null);
  const arrangement = currentId ? arrangements.find((a) => idOf(a?.id) === currentId || idOf(a) === currentId) : undefined;
  const arrangementName: string | null = arrangement?.id?.name ?? arrangement?.name ?? null;

  // Groups in play order: the arrangement's list of group ids, mapped to the groups.
  let ordered: any[] = groups;
  let unmatched = false;
  if (arrangement && Array.isArray(arrangement.groups) && arrangement.groups.length) {
    const byId = new Map(groups.map((g) => [idOf(g), g]).filter(([k]) => k) as [string, any][]);
    const mapped = arrangement.groups.map((ref: any) => byId.get(idOf(ref) ?? '')).filter(Boolean);
    if (mapped.length === arrangement.groups.length) ordered = mapped;
    else unmatched = true;
  }

  const version = createHash('sha1').update(JSON.stringify([p?.id?.name, groups, currentId, arrangementName, arrangement?.groups])).digest('hex').slice(0, 8);
  const thumb = (i: number) => (uuid ? `/api/propresenter/thumbnail/${encodeURIComponent(uuid)}/${i}?v=${version}` : null);
  const slides: ProSlide[] = [];
  const pictureOf: number[] = [];
  const firstAt = new Map<any, number>(); // where each group's slides first appear
  for (const g of ordered) {
    const first = firstAt.get(g) ?? slides.length;
    if (!firstAt.has(g)) firstAt.set(g, first);
    for (const [n, sl] of (Array.isArray(g?.slides) ? g.slides : []).entries()) {
      const i = first + n;
      pictureOf.push(i);
      slides.push({
        label: String(sl?.label ?? ''),
        text: String(sl?.text ?? ''),
        group: String(g?.name ?? ''),
        color: cssColor(g?.color) ?? cssColor(sl?.color),
        thumb: thumb(i),
      });
    }
  }

  // The arrangement couldn't be matched to groups (ProPresenter didn't send group ids): still
  // use its slide count, with pictures, which ProPresenter numbers in arrangement order.
  const total = Number(arrangement?.total_cues);
  if (unmatched && Number.isFinite(total) && total > 0) {
    const key = `${uuid}/${currentId}`;
    if (arrangementWarned !== key) {
      arrangementWarned = key;
      console.warn(`[propresenter] couldn't match arrangement "${arrangementName ?? currentId}" to its groups `
        + `(group fields: ${Object.keys(groups[0] ?? {}).join(', ') || 'none'}; arrangement entries look like `
        + `${JSON.stringify(arrangement.groups[0]).slice(0, 120)}); showing ${total} slides by number`);
    }
    slides.length = 0;
    for (let i = 0; i < total; i++) {
      slides.push({ label: '', text: '', group: '', color: null, thumb: thumb(i) });
    }
    pictureOf.splice(0, pictureOf.length, ...slides.keys());
  }
  return { uuid, version, slides, arrangement: arrangementName, pictureOf };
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
  private warned = false;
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
        if (this.connected || !this.warned) console.warn(`[propresenter] instant updates not available (HTTP ${res.statusCode}); checking every second instead`);
        this.warned = true;
        res.resume();
        this.retry(60_000); // not offered by this ProPresenter: polling covers it; check again later
        return;
      }
      if (!this.connected) console.log(`[propresenter] instant updates connected (${this.host}:${this.port})`);
      this.connected = true;
      this.backoff = 2000;
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        // Only look for the end of an update when this chunk could have completed one, so a
        // large update arriving in many pieces isn't re-scanned from the start every time.
        if (!/\n\r?\n/.test(buffer.slice(-chunk.length - 4))) {
          if (buffer.length > 1_000_000) {
            // A megabyte without a complete update: whatever is on this port isn't ProPresenter's
            // update stream. Stop reading it (polling still works) and try again later.
            console.warn(`[propresenter] ${this.host}:${this.port} sent 1 MB without a complete update; instant updates off for 5 minutes`);
            buffer = '';
            req.destroy();
            this.retry(300_000);
          }
          return;
        }
        const { updates, rest } = splitUpdates(buffer);
        buffer = rest;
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

/**
 * The latest values ProPresenter streamed, with when they arrived. They go to screens straight
 * away (patchFromStream), without waiting for a full re-read of ProPresenter.
 */
const live: {
  slide?: { at: number; data: any };
  index?: { at: number; value: number | null };
  presentation?: { at: number; data: any };
} = {};
let lastReadStarted = 0;

/** Overlays streamed values that arrived after `since` onto a ProPresenter state. */
function withLive(s: ProPresenterState, since: number): ProPresenterState {
  if (s.health !== 'ok') return s;
  const out = { ...s };
  if (live.presentation && live.presentation.at > since) {
    const d = live.presentation.data;
    const pres = presentationSlides(d?.presentation ? d : { presentation: d });
    const { slides, arrangement } = pres;
    out.presentation = (d?.presentation ?? d)?.id?.name ?? null;
    out.arrangement = arrangement;
    out.slides = slides;
    out.slideCount = slides.length || null;
    prefetchSlides(pres, live.index?.value ?? 0);
  }
  if (live.index && live.index.at > since) out.slideIndex = live.index.value;
  if (live.slide && live.slide.at > since) {
    out.currentText = live.slide.data?.current?.text ?? null;
    out.nextText = live.slide.data?.next?.text ?? null;
  }
  return out;
}

/** The last ProPresenter state with anything streamed since the last full read put on top. */
export function patchFromStream(s: ProPresenterState): ProPresenterState {
  return withLive(s, lastReadStarted);
}

function ensureStream(host: string, port: number) {
  if (stream && stream.host === host && stream.port === port) return;
  stream?.close();
  streamTimers = null;
  delete live.slide; delete live.index; delete live.presentation;
  stream = new ProStream(host, port, (url, data) => {
    const at = Date.now();
    if (url.includes('timers/current')) {
      streamTimers = { at, timers: mapTimers(data) };
      for (const cb of listeners) cb('timers');
      return;
    }
    if (url.includes('status/slide')) live.slide = { at, data };
    else if (url.includes('presentation/slide_index')) live.index = { at, value: (data as any)?.presentation_index?.index ?? null };
    else if (url.includes('presentation/current')) {
      live.presentation = { at, data };
      // Keep it as the presentation we have, so the next read doesn't go back to the old song.
      const d = data as any;
      const active = d?.presentation ? d : { presentation: d };
      if (active.presentation?.groups) {
        const key = `${host}:${port}`;
        const { version } = presentationSlides(active);
        const same = presentationCache?.key === key && presentationCache.version === version;
        presentationCache = { key, data: same ? presentationCache!.data : active, version, at };
      }
    }
    // Changes arriving together (a slide change sends several) become one refresh.
    if (!changeTimer) changeTimer = setTimeout(() => { changeTimer = null; for (const cb of listeners) cb('changed'); }, 40);
  });
}
let changeTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * The active presentation (every slide's text and labels) can take ProPresenter a second or more
 * to send. It's kept here and re-read in the background, so slide changes never wait for it.
 */
let presentationCache: { key: string; data: any; version: string; at: number } | null = null;
let presentationReading = false;
/** With the update stream (which sends the presentation when it changes), how often to double-check it. */
const PRESENTATION_RECHECK_MS = 10_000;

function readPresentation(get: (p: string, timeout?: number) => Promise<any>, key: string): Promise<void> {
  if (presentationReading) return Promise.resolve();
  presentationReading = true;
  const started = Date.now();
  return get('/presentation/active', 8000)
    .then((data) => {
      // The stream sent a newer one while this was on its way: keep that.
      if (presentationCache?.key === key && presentationCache.at > started) return;
      const version = presentationSlides(data).version;
      const changed = !presentationCache || presentationCache.key !== key || presentationCache.version !== version;
      // Unchanged: keep the copy we have, so nothing downstream has to look at it again.
      presentationCache = { key, data: changed ? data : presentationCache!.data, version, at: Date.now() };
      if (changed) for (const cb of listeners) cb('changed');
    })
    .catch(() => {})
    .finally(() => { presentationReading = false; });
}

/** Requests to ProPresenter slower than this are logged (at most every 10 minutes each). */
const SLOW_MS = 800;
const slowLogged = new Map<string, number>();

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
  const started = Date.now();
  const get = async (p: string, timeout = 2000): Promise<any> => {
    const t0 = Date.now();
    const r = await fetch(base + p, { signal: AbortSignal.timeout(timeout) }).finally(() => {
      const ms = Date.now() - t0;
      if (ms > SLOW_MS && Date.now() - (slowLogged.get(p) ?? 0) > 600_000) {
        slowLogged.set(p, Date.now());
        console.warn(`[propresenter] ${p} took ${ms} ms`);
      }
    });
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
    // Extras that don't change the slide shown: a short timeout, so a slow one can't hold up the rest.
    const optional = (p: string) => get(p, 1200).catch(() => null);
    // The presentation: from the last read (re-read in the background), or waited for only the first time.
    const presKey = `${host}:${port}`;
    if (!presentationCache || presentationCache.key !== presKey) await readPresentation(get, presKey);
    else if (!stream?.connected || Date.now() - presentationCache.at > PRESENTATION_RECHECK_MS) void readPresentation(get, presKey);
    const active = presentationCache?.key === presKey ? presentationCache.data : null;
    const [slide, timers, idx, countdown, activeMedia, ...transport] = await Promise.all([
      get('/status/slide'),
      optional('/timers/current'),
      optional('/presentation/slide_index'),
      optional('/timer/video_countdown'),
      optional('/media/playlist/active'),
      ...LAYERS.flatMap((l) => [optional(`/transport/${l}/current`), optional(`/transport/${l}/time`)]),
    ]);
    const pres = presentationSlides(active);
    const { slides, arrangement } = pres;
    const index = idx?.presentation_index?.index ?? null;
    // The live slide is in another presentation than the one we have: read the new one now.
    const liveIn = idOf(idx?.presentation_index?.presentation_id);
    if (liveIn && pres.uuid && liveIn !== pres.uuid) void readPresentation(get, presKey);
    prefetchSlides(pres, index ?? 0);
    const media = LAYERS
      .map((l, i) => {
        const m = mediaFor(l, transport[i * 2], transport[i * 2 + 1], activeMedia);
        return m && loops.observe(`${l}:${transport[i * 2]?.uuid ?? m.name}`, m);
      })
      .filter((m): m is MediaPlayback => !!m);
    const result: ProPresenterState = {
      health: 'ok',
      presentation: active?.presentation?.id?.name ?? null,
      arrangement,
      slideIndex: idx?.presentation_index?.index ?? null,
      slideCount: slides.length || null,
      currentText: slide?.current?.text ?? null,
      nextText: slide?.next?.text ?? null,
      timers: liveTimers() ?? mapTimers(timers),
      slides,
      media,
      streaming: !!stream?.connected,
      videoCountdown: typeof countdown === 'string' ? countdown : typeof countdown?.time === 'string' ? countdown.time : null,
    };
    // Anything streamed while this read was under way is newer than what the read returned.
    const fresh = withLive(result, started);
    lastReadStarted = started;
    return fresh;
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

// ---------- slide pictures ----------

/**
 * ProPresenter draws a slide picture when asked, which can take a second or more. Pictures are
 * kept here (by presentation, slide and size; the URL's ?v= changes when the slides change), and
 * when a presentation opens every slide is fetched ahead, so a slide change only has to show a
 * picture that's already here.
 */
type Picture = { type: string; data: Buffer };
const pictures = new Map<string, Picture>(); // oldest first
const pending = new Map<string, Promise<Picture | null>>();
const MAX_PICTURE_BYTES = 200_000_000; // sharp TV-size pictures: a few long presentations' worth
let pictureBytes = 0;

function remember(key: string, pic: Picture) {
  const old = pictures.get(key);
  if (old) { pictureBytes -= old.data.length; pictures.delete(key); }
  pictures.set(key, pic);
  pictureBytes += pic.data.length;
  for (const [k, p] of pictures) {
    if (pictureBytes <= MAX_PICTURE_BYTES) break;
    pictures.delete(k);
    pictureBytes -= p.data.length;
  }
}

/** A picture from ProPresenter (path under /v1), from the store when we have it. */
async function picture(path: string, key = path): Promise<Picture | null> {
  const have = pictures.get(key);
  if (have) { pictures.delete(key); pictures.set(key, have); return have; } // most recently used last
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const { host, port = 50001 } = config.propresenter;
  if (!host) return null;
  const p = (async () => {
    try {
      const r = await fetch(`http://${host}:${port}/v1${path}`, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return null;
      const pic = { type: r.headers.get('content-type') ?? 'image/png', data: Buffer.from(await r.arrayBuffer()) };
      remember(key, pic);
      return pic;
    } catch {
      return null;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, p);
  return p;
}

const slidePath = (uuid: string, index: number, size: 'small' | 'large') =>
  `/presentation/${uuid}/thumbnail/${index}?quality=${size === 'small' ? 240 : 1280}&thumbnail_type=jpeg`; // large: sharp on a TV
const slideKey = (uuid: string, index: number, size: 'small' | 'large', version: string) =>
  `${uuid}/${index}/${size}/${version}`;

/** The presentation whose pictures are being fetched ahead, and the live slide to fetch around. */
let ahead: { id: string; pres: Presentation; from: number } | null = null;
/** Sharp pictures fetched first: the live slide and the next few. */
const SHARP_AHEAD = 4;

/**
 * Fetches a presentation's pictures in the background, in the order they'll be needed: sharp ones
 * for the live slide and the next few, then small ones for the whole slide list, then the rest of
 * the sharp ones, unhurried, so ProPresenter isn't busy drawing them while a song starts.
 */
export function prefetchSlides(pres: Presentation, from: number) {
  const { uuid, version, pictureOf } = pres;
  if (!uuid || !pictureOf.length) return;
  const id = `${uuid}/${version}/${pictureOf.length}`;
  if (ahead?.id === id) { ahead.from = from; return; } // under way: carry on around the live slide
  const run = ahead = { id, pres, from };
  const tried = new Set<string>();
  const next = (): { i: number; size: 'small' | 'large'; rest: boolean } | null => {
    const n = pictureOf.length;
    const find = (size: 'small' | 'large', count: number) => {
      for (let k = 0; k < Math.min(count, n); k++) {
        const i = pictureOf[(run.from + k) % n];
        if (i !== undefined && !tried.has(`${size}${i}`)) return i;
      }
      return null;
    };
    const soon = find('large', SHARP_AHEAD);
    if (soon !== null) return { i: soon, size: 'large', rest: false };
    const small = find('small', n);
    if (small !== null) return { i: small, size: 'small', rest: false };
    const rest = find('large', n);
    return rest === null ? null : { i: rest, size: 'large', rest: true };
  };
  const worker = async (second: boolean) => {
    for (let job = next(); job && ahead === run; job = next()) {
      if (job.rest) {
        if (second) return; // the rest one at a time, with a pause between
        await new Promise((r) => setTimeout(r, 200));
        job = next(); // the live slide may have moved meanwhile
        if (!job || ahead !== run) return;
      }
      tried.add(`${job.size}${job.i}`);
      await picture(slidePath(uuid, job.i, job.size), slideKey(uuid, job.i, job.size, version));
    }
  };
  void Promise.all([worker(false), worker(true)]); // two at a time, to keep ProPresenter responsive
}

/**
 * Slide and media pictures, fetched from ProPresenter by the server, so screens on other devices
 * don't need to reach it.
 */
export async function proPresenterRoutes(app: FastifyInstance) {
  const send = (pic: Picture | null, reply: any) => {
    if (!pic) return reply.code(404).send();
    reply.header('Cache-Control', 'public, max-age=600');
    return reply.type(pic.type).send(pic.data);
  };
  const okId = (s: string) => /^[0-9A-Za-z-]{1,64}$/.test(s);

  app.get('/api/propresenter/thumbnail/:uuid/:index', async (req, reply) => {
    const { uuid, index } = req.params as { uuid: string; index: string };
    if (!okId(uuid) || !/^\d{1,4}$/.test(index)) return reply.code(400).send();
    // Small pictures for the slide grid, larger for the live slide. JPEG: ProPresenter draws its
    // checkerboard into the picture either way, and PNGs of photos and videos are many times bigger.
    const q = req.query as { size?: string; v?: string };
    const size = q.size === 'small' ? 'small' : 'large';
    const version = typeof q.v === 'string' ? q.v.slice(0, 16) : '';
    return send(await picture(slidePath(uuid, Number(index), size), slideKey(uuid, Number(index), size, version)), reply);
  });
  app.get('/api/propresenter/media-thumbnail/:uuid', async (req, reply) => {
    const { uuid } = req.params as { uuid: string };
    if (!okId(uuid)) return reply.code(400).send();
    return send(await picture(`/media/${uuid}/thumbnail?quality=1280`), reply);
  });
}
