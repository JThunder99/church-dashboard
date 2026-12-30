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
import { Meter } from './Meter';
import { Battery, SettingsIcon, Signal, StatusIcon, TvIcon } from './Icons';

/** Quiet when all is well; it only draws the eye when something needs it. */
const HEALTH: Record<Health, string> = { ok: 'Connected', warn: 'Check', error: 'Problem', offline: 'Not set up' };

function Card({ title, health, error, wide, tv, focus, scroll = true, pageChange, style, children }: {
  title: string; health: Health; error?: string; wide?: boolean; tv: boolean; focus?: string; pageChange?: PageChange;
  /** false: the card arranges its own content on a TV (ProPresenter keeps its slides fixed). */
  scroll?: boolean; style?: CSSProperties; children: ReactNode;
}) {
  return (
    <section className={`card${wide ? ' wide' : ''}`} style={style}>
      <header>
        <h2>{title}</h2>
        <span className={`status ${health}`}>{HEALTH[health]}</span>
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

/** The Service Plan card's content; redrawn only when the plan itself changes. */
const PlanBody = memo(function PlanBody({ pco, tv }: { pco: PlanningCenterState; tv: boolean }) {
  return (
    <>
        {!tv && <PlanPicker pco={pco} />}
        <h3 className="plan-title">{pco.planTitle}</h3>
        {pco.serviceDate && (
          <p className="plan-when">
            {pco.serviceTypeName ? `${pco.serviceTypeName} · ` : ''}{formatServiceDate(pco.serviceDate)}
            {pco.pinned && <span className="pill warn pinned">Picked</span>}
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
                    <StatusIcon status={t.status} title={t.replaced ? 'Declined (replaced)' : { C: 'Confirmed', U: 'Not confirmed yet', D: 'Declined' }[t.status]} />
                    <span className="member-name">{t.name}</span>
                    <span className="member-role">{t.position}{t.replaced ? ' · declined, replaced' : ''}</span>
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
    <ul className="rows">
      {mics.mics.map((m) => m.monitored ? (
        <li key={m.name} className="row-line mic">
          <span className="name">{m.name}</span>
          <Meter value={m.audio ?? 0} />
          <Signal bars={m.rf} />
          <Battery level={m.battery} />
        </li>
      ) : (
        <li key={m.name} className="row-line mic unmonitored">
          <span className="name">{m.name}</span><span className="note">Not monitored</span>
        </li>
      ))}
    </ul>
  );
});

export function App() {
  const { state, connected } = useDashboard();
  const { branding, reload } = useBranding();
  const [showSettings, setShowSettings] = useState(false);
  const appInfo = useAppInfo();
  const { tv, forced, toggle: toggleTv } = useTvMode();
  const gear = <button className="gear" onClick={() => setShowSettings(true)} aria-label="Settings" title="Settings"><SettingsIcon /></button>;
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
        <h1>{branding.name} <span className="sub">{branding.shortName}</span></h1>
        <span className={`status ${connected ? 'ok' : 'error'}`}>{connected ? 'Live' : 'Reconnecting…'}</span>
        {state.mock && <span className="pill warn">Sample data</span>}
        {appInfo.info?.available && (
          <button className="pill update-pill" onClick={() => setShowSettings(true)} title="Open Settings to install">
            Update {appInfo.info.available.version} available
          </button>
        )}
        {tv && <Clock />}
        {!forced && (
          <button className="tv-toggle" onClick={toggleTv} aria-pressed={tv}
            title={tv ? 'Leave the TV layout' : 'TV layout: fit everything on one screen, no scrolling'}>
            <TvIcon />{tv ? 'Exit TV layout' : 'TV layout'}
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
