import { useCallback, useEffect, useState } from 'react';
import type { Branding } from '../../server/src/types';

const fallback: Branding = { name: 'Church Dashboard', shortName: 'Production', accentColor: '#0a84ff', logoUrl: null };

/** Black or white text on the accent colour, whichever reads better (churches pick any colour). */
function textOn(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#000' : '#fff';
}

export function useBranding() {
  const [branding, setBranding] = useState<Branding>(fallback);
  const reload = useCallback(() => {
    fetch('/api/branding').then((r) => r.json()).then(setBranding).catch(() => {});
  }, []);
  useEffect(reload, [reload]);
  useEffect(() => {
    document.title = `${branding.name} · ${branding.shortName}`;
    const root = document.documentElement.style;
    const accent = /^#[0-9a-f]{6}$/i.test(branding.accentColor) ? branding.accentColor : fallback.accentColor;
    root.setProperty('--accent', accent);
    root.setProperty('--accent-soft', `${accent}30`); // the same colour, mostly see-through
    root.setProperty('--on-accent', textOn(accent));
  }, [branding]);
  return { branding, reload };
}
