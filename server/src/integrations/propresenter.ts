import { createHash } from 'node:crypto';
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

/** Reads ProPresenter 7's local network API (Settings > Network > Enable Network). */
export async function fetchProPresenter(): Promise<ProPresenterState> {
  const { host, port = 50001 } = config.propresenter;
  if (!host) return { health: 'offline', ...empty, error: 'Add ProPresenter’s IP address in ⚙ Settings' };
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
      timers: (Array.isArray(timers) ? timers : []).map((t: any) => ({ name: t.id?.name ?? 'Timer', time: String(t.time ?? '') })),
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
