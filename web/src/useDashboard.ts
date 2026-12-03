import { useEffect, useState } from 'react';
import type { DashboardState } from '../../server/src/types';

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
        const next: DashboardState = JSON.parse(e.data);
        // The server was updated while this page stayed open: load the new page.
        if (build && next.webBuild && next.webBuild !== build) { location.reload(); return; }
        build ??= next.webBuild;
        setState(next);
      };
      ws.onclose = () => { setConnected(false); retry = setTimeout(connect, 2000); };
    };
    connect();
    return () => { clearTimeout(retry); ws.onclose = null; ws.close(); };
  }, []);

  return { state, connected };
}
