import { memo, useEffect, useRef, useState } from 'react';
import type { PlanningCenterState, ServicePlanItem } from '../../server/src/types';
import { clock } from './ProPresenterCard';

/** Re-renders once a second. */
function useSecond() {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
}

/** "Starts in 12:34" before the next service time today (local wall-clock times). */
function StartCountdown({ starts }: { starts: { label: string; start: string }[] }) {
  useSecond();
  const now = Date.now();
  const next = starts
    .map((s) => ({ ...s, at: new Date(s.start).getTime() }))
    .find((s) => !Number.isNaN(s.at) && s.at > now);
  if (!next || next.at - now > 24 * 3600_000) return null;
  return (
    <div className="start-countdown">
      <span>{next.label} service starts in</span>
      <strong>{clock((next.at - now) / 1000)}</strong>
    </div>
  );
}

/** "LIVE 2:13 / 4:30": the only part of the plan that changes every second. */
function LiveTag({ length, startedAt, sampledAt }: { length: number; startedAt: string | null; sampledAt: number }) {
  useSecond();
  // Elapsed from Planning Center's start time; if the clocks disagree, fall back to time since we saw it go live.
  const startMs = startedAt ? new Date(startedAt).getTime() : NaN;
  const elapsed = Math.max(0, (Date.now() - (Number.isNaN(startMs) || startMs > Date.now() ? sampledAt : startMs)) / 1000);
  const over = length > 0 && elapsed > length;
  return <span className={`item-live ${over ? 'over' : ''}`}>LIVE {clock(elapsed)}{length ? ` / ${clock(length)}` : ''}</span>;
}

const Item = memo(function Item({ i, live, next, startedAt, sampledAt, showNotes }: {
  i: ServicePlanItem; live: boolean; next: boolean; startedAt: string | null; sampledAt: number; showNotes: boolean;
}) {
  const sub = [i.arrangement && i.arrangement !== 'Default' ? i.arrangement : null, i.meter, i.description].filter(Boolean).join(' · ');
  return (
    <li className={`${live ? 'live' : ''} ${next ? 'upnext' : ''}`}>
      <div className="item-row">
        <span className="item-title">{i.title}</span>
        {live && <LiveTag length={i.length} startedAt={startedAt} sampledAt={sampledAt} />}
        {next && <span className="item-next">NEXT</span>}
        <span className="item-meta">
          {i.key && <span className="item-key" title="Key">{i.key}</span>}
          {i.bpm && <span title="Tempo">{i.bpm} bpm</span>}
          {i.length > 0 && !live && <span title="Length">{clock(i.length)}</span>}
        </span>
      </div>
      {sub && <div className="item-sub">{sub}</div>}
      {showNotes && !!i.notes?.length && (
        <ul className="item-notes">
          {i.notes.map((n, k) => <li key={k}><b>{n.category}</b> {n.content}</li>)}
        </ul>
      )}
    </li>
  );
});

const SHOW_NOTES = 'dashboard-show-notes';

export function PlanItems({ pco, tv = false }: { pco: PlanningCenterState; tv?: boolean }) {
  const live = pco.live ?? null;
  // When the live item changed (for timing when Planning Center's clock isn't usable).
  const seen = useRef<{ id: string | null; at: number }>({ id: null, at: Date.now() });
  if (seen.current.id !== (live?.currentItemId ?? null)) seen.current = { id: live?.currentItemId ?? null, at: Date.now() };

  const [showNotes, setShowNotes] = useState(() => {
    try { return localStorage.getItem(SHOW_NOTES) !== '0'; } catch { return true; }
  });
  const hasNotes = pco.items.some((i) => i.notes?.length);
  const toggle = () => setShowNotes((v) => {
    try { localStorage.setItem(SHOW_NOTES, v ? '0' : '1'); } catch { /* ignore */ }
    return !v;
  });

  return (
    <>
      {!live && pco.serviceStarts && <StartCountdown starts={pco.serviceStarts} />}
      {hasNotes && !tv && <button className="link notes-toggle" onClick={toggle}>{showNotes ? 'Hide' : 'Show'} item notes</button>}
      <ol className="plan">
        {pco.items.map((i, n) => (i.type === 'header'
          ? <li key={i.id ?? n} className="plan-header">{i.title}</li>
          : <Item
              key={i.id ?? n}
              i={i}
              live={!!live && !!i.id && i.id === live.currentItemId}
              next={!!live && !!i.id && i.id === live.nextItemId}
              startedAt={live?.startedAt ?? null}
              sampledAt={seen.current.at}
              showNotes={showNotes}
            />))}
      </ol>
    </>
  );
}
