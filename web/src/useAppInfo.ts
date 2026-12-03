import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppInfo } from '../../server/src/types';

/** Polls the Mac app's update status: every minute normally, every 2 s while an update is in progress. */
export function useAppInfo() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const load = useCallback(async () => {
    clearTimeout(timer.current);
    let next: AppInfo | null = null;
    try {
      next = (await (await fetch('/api/app')).json()) as AppInfo;
      setInfo(next);
    } catch { /* server restarting during an update */ }
    const busy = !next || next.state === 'checking' || next.state === 'downloading' || next.state === 'installing';
    timer.current = setTimeout(load, busy ? 2000 : 60_000);
  }, []);

  useEffect(() => { load(); return () => clearTimeout(timer.current); }, [load]);
  return { info, reload: load };
}
