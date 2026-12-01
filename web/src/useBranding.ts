import { useEffect, useState } from 'react';
import type { Branding } from '../../server/src/types';

const fallback: Branding = { name: 'Church Dashboard', shortName: 'Production', accentColor: '#4f8cff', hasLogo: false };

export function useBranding() {
  const [branding, setBranding] = useState<Branding>(fallback);
  useEffect(() => {
    fetch('/api/branding').then((r) => r.json()).then(setBranding).catch(() => {});
  }, []);
  useEffect(() => {
    document.title = `${branding.name} · ${branding.shortName}`;
    document.documentElement.style.setProperty('--accent', branding.accentColor);
  }, [branding]);
  return branding;
}
