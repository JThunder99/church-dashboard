import { memo, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Settings } from './Settings';
import { PlanPicker } from './PlanPicker';
import { PlanItems } from './PlanItems';
import { MixerCard } from './MixerCard';
import { ProPresenterCard } from './ProPresenterCard';
import type { Health, MicsState, PlanningCenterState } from '../../server/src/types';
import { useDashboard } from './useDashboard';
import { useBranding } from './useBranding';
import { useAppInfo } from './useAppInfo';
import { useTvMode } from './useTvMode';
import { AutoScroll, type PageChange } from './AutoScroll';

function Card({ title, health, error, wide, tv, focus, scroll = true, pageChange, style, children }: {
  title: string; health: Health; error?: string; wide?: boolean; tv: boolean; focus?: string; pageChange?: PageChange;
  /** false: the card arranges its own content on a TV (ProPresenter keeps its slides fixed). */
  scroll?: boolean; style?: CSSProperties; children: ReactNode;
}) {
  return (
    <section className={`card${wide ? ' wide' : ''}`} style={style}>
      <header>
        <h2>{title}</h2>
        <span className={`pill ${health}`}>{health}</span>
      </header>
      {error && <p className="error">{error}</p>}
      <AutoScroll enabled={tv && scroll} focus={focus} mode={pageChange}>{children}</AutoScroll>
    </section>
  );
}

/** Time of day for the TV top bar. */
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="clock">{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>;
}

type CardKey = 'plan' | 'pp' | 'mixer' | 'mics';

/**
 * TV layout: one screen, no scrolling. Cards that have nothing set up are left out; the rest
 * share the screen in columns (the mixer and mics stack in one column when both show).
 */
function tvGrid(show: Record<CardKey, boolean>): { grid: CSSProperties; area: Record<CardKey, CSSProperties> } {
  const cols: { width: string; top: CardKey; bottom: CardKey }[] = [];
  if (show.plan) cols.push({ width: '1fr', top: 'plan', bottom: 'plan' });
  if (show.pp) cols.push({ width: '1.7fr', top: 'pp', bottom: 'pp' });
  if (show.mixer && show.mics) cols.push({ width: '1fr', top: 'mixer', bottom: 'mics' });
  else if (show.mixer) cols.push({ width: '1fr', top: 'mixer', bottom: 'mixer' });
  else if (show.mics) cols.push({ width: '1fr', top: 'mics', bottom: 'mics' });
  const stacked = show.mixer && show.mics;
  return {
    grid: {
      gridTemplateColumns: cols.map((c) => c.width).join(' '),
      gridTemplateRows: stacked ? 'minmax(0, 3fr) minmax(0, 2fr)' : 'minmax(0, 1fr) minmax(0, 1fr)',
      gridTemplateAreas: `"${cols.map((c) => c.top).join(' ')}" "${cols.map((c) => c.bottom).join(' ')}"`,
    },
    area: { plan: { gridArea: 'plan' }, pp: { gridArea: 'pp' }, mixer: { gridArea: 'mixer' }, mics: { gridArea: 'mics' } },
  };
}

/** Service dates arrive as local wall-clock time (no zone), e.g. 2026-12-06T09:30:00. */
function formatServiceDate(s: string) {
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleString(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const Meter = ({ value }: { value: number }) => (
  <div className="meter"><div style={{ width: `${Math.round(value * 100)}%` }} /></div>
);

/** The Service Plan card's content; redrawn only when the plan itself changes. */
const PlanBody = memo(function PlanBody({ pco, tv }: { pco: PlanningCenterState; tv: boolean }) {
  return (
    <>
        {!tv && <PlanPicker pco={pco} />}
        <h3>{pco.planTitle}</h3>
        {pco.serviceDate && (
          <p className="muted">
            {pco.serviceTypeName ? `${pco.serviceTypeName} · ` : ''}{formatServiceDate(pco.serviceDate)}
            {pco.pinned && <span className="pill warn pinned">picked</span>}
          </p>
        )}
        <PlanItems pco={pco} tv={tv} />
        {pco.teams.map((team, g) => {
          const counted = team.members.filter((m) => !m.replaced);
          const confirmed = counted.filter((m) => m.status === 'C').length;
          const members = [...counted, ...team.members.filter((m) => m.replaced)];
          const newTime = team.time && team.time !== pco.teams[g - 1]?.time;
          return (
            <div className="team-group" key={`${team.time ?? ''}-${team.name}`}>
              {newTime && <h4 className="service-time">{team.time} service</h4>}
              <h4>
                {team.name}
                <span className={`team-count ${confirmed === counted.length ? 'all' : ''}`}>
                  {confirmed}/{counted.length} confirmed
                </span>
              </h4>
              <ul className="team">
                {members.map((t, i) => (
                  <li key={`${t.name}-${i}`} className={t.replaced ? 'replaced' : undefined}>
                    <span className={`dot s${t.status}`} title={t.replaced ? 'Declined (replaced)' : { C: 'Confirmed', U: 'Not confirmed yet', D: 'Declined' }[t.status]} />
                    {t.name} <span className="muted">— {t.position}{t.replaced ? ' · declined, replaced' : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
    </>
  );
});

/** The Wireless Mics card's content. */
const MicsBody = memo(function MicsBody({ mics }: { mics: MicsState }) {
  return (
        <table>
          <tbody>
            {mics.mics.map((m) => m.monitored ? (
              <tr key={m.name}>
                <td>{m.name}</td>
                <td className={m.battery !== null && m.battery <= 1 ? 'low' : ''}>🔋 {m.battery ?? '?'}/5</td>
                <td>RF {m.rf ?? '?'}/5</td>
                <td className="w"><Meter value={m.audio ?? 0} /></td>
              </tr>
            ) : (
              <tr key={m.name} className="muted-row">
                <td>{m.name}</td><td colSpan={3} className="muted">not monitored</td>
              </tr>
            ))}
          </tbody>
        </table>
  );
});

export function App() {
  const { state, connected } = useDashboard();
  const { branding, reload } = useBranding();
  const [showSettings, setShowSettings] = useState(false);
  const appInfo = useAppInfo();
  const { tv, forced, toggle: toggleTv } = useTvMode();
  const gear = <button className="gear" onClick={() => setShowSettings(true)} aria-label="Settings" title="Settings">⚙</button>;
  const settings = showSettings && <Settings onClose={() => setShowSettings(false)} onSaved={reload} appInfo={appInfo} />;
  if (!state) return <main className="loading">{connected ? 'Loading…' : 'Connecting to server…'}{gear}{settings}</main>;
  const { planningCenter: pco, propresenter: pp, mixer, mics } = state;
  // On a TV, leave out cards with nothing set up ("offline": e.g. no mics added in Settings).
  const show: Record<CardKey, boolean> = tv
    ? { plan: pco.health !== 'offline', pp: pp.health !== 'offline', mixer: mixer.health !== 'offline', mics: mics.health !== 'offline' }
    : { plan: true, pp: true, mixer: true, mics: true };
  if (!Object.values(show).some(Boolean)) Object.assign(show, { plan: true, pp: true, mixer: true, mics: true });
  const layout = tv ? tvGrid(show) : null;
  const pageChange = branding.tvPageChange ?? 'roll';

  return (
    <main className={tv ? 'tv' : undefined}>
      <div className="topbar">
        {branding.logoUrl && <img className="logo" src={branding.logoUrl} alt="" />}
        <h1>{branding.name} <span className="muted">· {branding.shortName}</span></h1>
        <span className={`pill ${connected ? 'ok' : 'error'}`}>{connected ? 'live' : 'reconnecting'}</span>
        {state.mock && <span className="pill warn">mock data</span>}
        {appInfo.info?.available && (
          <button className="pill update-pill" onClick={() => setShowSettings(true)} title="Open Settings to install">
            Update {appInfo.info.available.version} available
          </button>
        )}
        {tv && <Clock />}
        {!forced && (
          <button className="tv-toggle" onClick={toggleTv} aria-pressed={tv}
            title={tv ? 'Leave the TV layout' : 'TV layout: fit everything on one screen, no scrolling'}>
            {tv ? 'Exit TV layout' : 'TV layout'}
          </button>
        )}
        {gear}
      </div>
      {mixer.health === 'ok' && mixer.mainMuted && (
        <div className="alarm" role="alert">MAIN LR IS MUTED</div>
      )}
      <div className="grid" style={layout?.grid}>
        {show.plan && <Card title="Service Plan" health={pco.health} error={pco.error} tv={tv} pageChange={pageChange} focus=".plan > li.live" style={layout?.area.plan}>
          <PlanBody pco={pco} tv={tv} />
        </Card>}

        {show.pp && <Card title="ProPresenter" health={pp.health} error={pp.error} wide tv={tv} pageChange={pageChange} scroll={false} style={layout?.area.pp}>
          <ProPresenterCard pp={pp} tv={tv} pageChange={pageChange} />
        </Card>}

        {show.mixer && <Card title={`Mixer${mixer.model ? ` · ${mixer.model}` : ''}`} health={mixer.health} error={mixer.error} tv={tv} pageChange={pageChange} style={layout?.area.mixer}>
          <MixerCard mixer={mixer} />
        </Card>}

        {show.mics && <Card title="Wireless Mics" health={mics.health} error={mics.error} tv={tv} pageChange={pageChange} style={layout?.area.mics}>
          <MicsBody mics={mics} />
        </Card>}
      </div>
      {settings}
    </main>
  );
}
