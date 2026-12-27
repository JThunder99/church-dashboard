import { useEffect, useState } from 'react';
import type { DashboardState } from '../../server/src/types';

/** What the server sends after the first message: only the parts that changed. */
interface PatchMessage {
  kind: 'patch';
  updatedAt: string;
  mock: boolean;
  webBuild?: string;
  /** The slide list didn't change and was left out of parts.propresenter: keep the one we have. */
  sameSlides?: boolean;
  parts: Partial<Pick<DashboardState, 'planningCenter' | 'propresenter' | 'mixer' | 'mics'>>;
}

export function useDashboard() {
  const [state, setState] = useState<DashboardState | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let ws: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let build: string | undefined; // web app version this page loaded with
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onopen = () => setConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data) as DashboardState | PatchMessage;
        // The server was updated while this page stayed open: load the new page.
        if (build && msg.webBuild && msg.webBuild !== build) { location.reload(); return; }
        build ??= msg.webBuild;
        if ('kind' in msg && msg.kind === 'patch') {
          // Only the parts that changed: the others keep their objects, so their cards don't redraw.
          setState((prev) => {
            if (!prev) return prev;
            const parts = msg.sameSlides && msg.parts.propresenter
              ? { ...msg.parts, propresenter: { ...msg.parts.propresenter, slides: prev.propresenter.slides } }
              : msg.parts;
            return { ...prev, updatedAt: msg.updatedAt, mock: msg.mock, webBuild: msg.webBuild, ...parts };
          });
        } else {
          setState(msg as DashboardState);
        }
      };
      ws.onclose = () => { setConnected(false); retry = setTimeout(connect, 2000); };
    };
    connect();
    return () => { clearTimeout(retry); ws.onclose = null; ws.close(); };
  }, []);

  return { state, connected };
}
