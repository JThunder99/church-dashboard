import { config } from '../config.js';
import type { ProPresenterState } from '../types.js';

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
    const [slide, active, timers] = await Promise.all([
      get('/status/slide'),
      get('/presentation/active').catch(() => null),
      get('/timers/current').catch(() => []),
    ]);
    const idx = await get('/presentation/slide_index').catch(() => null);
    return {
      health: 'ok',
      presentation: active?.presentation?.id?.name ?? null,
      slideIndex: idx?.presentation_index?.index ?? null,
      slideCount: active?.presentation?.groups?.reduce((n: number, g: any) => n + g.slides.length, 0) ?? null,
      currentText: slide?.current?.text ?? null,
      nextText: slide?.next?.text ?? null,
      timers: (timers ?? []).map((t: any) => ({ name: t.id?.name ?? 'Timer', time: t.time })),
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
