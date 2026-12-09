import { useState, type ReactNode } from 'react';
import { Settings } from './Settings';
import { PlanPicker } from './PlanPicker';
import type { Health } from '../../server/src/types';
import { useDashboard } from './useDashboard';
import { useBranding } from './useBranding';
import { useAppInfo } from './useAppInfo';

function Card({ title, health, error, children }: { title: string; health: Health; error?: string; children: ReactNode }) {
  return (
    <section className="card">
      <header>
        <h2>{title}</h2>
        <span className={`pill ${health}`}>{health}</span>
      </header>
      {error && <p className="error">{error}</p>}
      {children}
    </section>
  );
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

export function App() {
  const { state, connected } = useDashboard();
  const { branding, reload } = useBranding();
  const [showSettings, setShowSettings] = useState(false);
  const appInfo = useAppInfo();
  const gear = <button className="gear" onClick={() => setShowSettings(true)} aria-label="Settings" title="Settings">⚙</button>;
  const settings = showSettings && <Settings onClose={() => setShowSettings(false)} onSaved={reload} appInfo={appInfo} />;
  if (!state) return <main className="loading">{connected ? 'Loading…' : 'Connecting to server…'}{gear}{settings}</main>;
  const { planningCenter: pco, propresenter: pp, mixer, mics } = state;

  return (
    <main>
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
        {gear}
      </div>
      <div className="grid">
        <Card title="Service Plan" health={pco.health} error={pco.error}>
          <PlanPicker pco={pco} />
          <h3>{pco.planTitle}</h3>
          {pco.serviceDate && (
            <p className="muted">
              {pco.serviceTypeName ? `${pco.serviceTypeName} · ` : ''}{formatServiceDate(pco.serviceDate)}
              {pco.pinned && <span className="pill warn pinned">picked</span>}
            </p>
          )}
          <ol className="plan">
            {pco.items.map((i, n) => (i.type === 'header'
              ? <li key={n} className="plan-header">{i.title}</li>
              : <li key={n}>{i.title}</li>))}
          </ol>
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
        </Card>

        <Card title="ProPresenter" health={pp.health} error={pp.error}>
          <p className="muted">{pp.presentation ?? 'No active presentation'}
            {pp.slideIndex !== null && pp.slideCount ? ` · slide ${pp.slideIndex + 1}/${pp.slideCount}` : ''}</p>
          <div className="slide current">{pp.currentText || '—'}</div>
          <div className="slide next">Next: {pp.nextText || '—'}</div>
          {pp.timers.map((t) => <p key={t.name}><strong>{t.name}:</strong> {t.time}</p>)}
        </Card>

        <Card title={`Mixer${mixer.model ? ` · ${mixer.model}` : ''}`} health={mixer.health} error={mixer.error}>
          <table>
            <tbody>
              {mixer.channels.map((c) => (
                <tr key={c.channel} className={c.muted ? 'muted-row' : ''}>
                  <td>{c.channel}</td><td>{c.name}</td><td className="w"><Meter value={c.level ?? c.fader} /></td>
                  <td>{c.muted ? 'MUTE' : `${Math.round(c.fader * 100)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Wireless Mics" health={mics.health} error={mics.error}>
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
        </Card>
      </div>
      {settings}
    </main>
  );
}
