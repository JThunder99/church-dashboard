import { config } from '../config.js';
import type { ProPresenterState } from '../types.js';

const empty: Omit<ProPresenterState, 'health'> = {
  presentation: null, slideIndex: null, slideCount: null, currentText: null, nextText: null, timers: [],
};

/** Reads ProPresenter 7's local network API (Settings > Network > Enable Network). */
export async function fetchProPresenter(): Promise<ProPresenterState> {
  const { host, port = 50001 } = config.propresenter;
  if (!host) return { health: 'offline', ...empty, error: 'propresenter.host not set in church.config.json' };
  const base = `http://${host}:${port}/v1`;
  const get = async (p: string) => {
    const r = await fetch(base + p, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) throw new Error(`ProPresenter ${r.status}`);
    return r.json() as Promise<any>;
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
    return { health: 'error', ...empty, error: String(err) };
  }
}
