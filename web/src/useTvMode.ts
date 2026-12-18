import { useCallback, useEffect, useState } from 'react';

const KEY = 'dashboard-tv-layout';

/**
 * TV layout: the whole dashboard fits one screen with no scrolling, for a TV on the wall.
 * `?tv=1` in the address turns it on (the Display app adds it) and `?tv=0` off; otherwise each
 * screen remembers its own choice from the top-bar button.
 */
export function useTvMode() {
  const forced = (() => {
    const v = new URLSearchParams(location.search).get('tv');
    return v === '1' ? true : v === '0' ? false : null;
  })();
  const [saved, setSaved] = useState(() => {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
  });
  const tv = forced ?? saved;
  const toggle = useCallback(() => setSaved((v) => {
    try { localStorage.setItem(KEY, v ? '0' : '1'); } catch { /* ignore */ }
    return !v;
  }), []);

  // No page scrolling on a TV.
  useEffect(() => {
    document.documentElement.classList.toggle('tv', tv);
  }, [tv]);

  return { tv, forced: forced !== null, toggle };
}
