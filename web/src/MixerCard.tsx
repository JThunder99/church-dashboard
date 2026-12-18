import { memo, useState } from 'react';
import type { MixerLevel, MixerState } from '../../server/src/types';

/** -5.25 -> "−5.3 dB", -999 (fader down) -> "−∞", 2 -> "+2.0 dB". */
export function formatDb(db: number | null | undefined, fader: number) {
  if (db === null || db === undefined) return `${Math.round(fader * 100)}%`;
  if (db <= -100) return '−∞';
  const r = Math.abs(db) < 10 ? db.toFixed(1) : db.toFixed(0);
  return `${db > 0 ? '+' : db < 0 ? '−' : ''}${r.replace('-', '')} dB`;
}

const Meter = ({ value }: { value: number }) => (
  <div className="meter"><div style={{ width: `${Math.round(value * 100)}%` }} /></div>
);

function Row({ n, l, label }: { n: number | string; l: MixerLevel | { name: string; fader: number; db?: number | null; muted: boolean; level?: number | null }; label?: string }) {
  return (
    <tr className={l.muted ? 'ch-muted' : ''}>
      <td>{n}</td><td>{label ?? l.name}</td>
      <td className="w"><Meter value={('level' in l && l.level != null) ? l.level : l.fader} /></td>
      <td className="db">{l.muted ? <span className="mute-badge">MUTE</span> : formatDb(l.db, l.fader)}</td>
    </tr>
  );
}

const MIX_TAB = 'dashboard-mixer-tab';

export const MixerCard = memo(function MixerCard({ mixer }: { mixer: MixerState }) {
  const mixes = mixer.mixes ?? [];
  const [tab, setTab] = useState<number>(() => {
    try { return Number(localStorage.getItem(MIX_TAB) ?? 0) || 0; } catch { return 0; }
  });
  const pick = (n: number) => { setTab(n); try { localStorage.setItem(MIX_TAB, String(n)); } catch { /* ignore */ } };
  const mix = mixes.find((m) => m.number === tab);
  const alarms = [
    ...(mixer.mainMuted ? ['MAIN LR MUTED'] : []),
    ...(mixer.mutedDcas ?? []).map((d) => `${d} MUTED`),
    ...(mixer.activeMuteGroups ?? []).map((g) => `${g} ON`),
  ];
  const mutedOutputs = (mixer.outputs ?? []).filter((o) => o.muted);

  return (
    <>
      {(mixer.scene || alarms.length > 0 || mutedOutputs.length > 0) && (
        <div className="mixer-status">
          {mixer.scene ? <span className="scene-tag">Scene {mixer.scene}</span> : null}
          {alarms.map((a) => <span key={a} className="mute-badge flash">{a}</span>)}
          {mutedOutputs.length > 0 && <span className="outputs-muted">Muted outputs: {mutedOutputs.map((o) => o.name).join(', ')}</span>}
        </div>
      )}

      {mixes.length > 0 && (
        <div className="mix-tabs" role="tablist">
          <button role="tab" aria-selected={!mix} className={!mix ? 'on' : ''} onClick={() => pick(0)}>Main</button>
          {mixes.map((m) => (
            <button key={m.number} role="tab" aria-selected={mix?.number === m.number}
              className={`${mix?.number === m.number ? 'on' : ''} ${m.master.muted ? 'muted' : ''}`} onClick={() => pick(m.number)}>
              {m.name}
            </button>
          ))}
        </div>
      )}

      {mix ? (
        <table>
          <tbody>
            <Row n={`A${mix.number}`} l={mix.master} label={`${mix.name} master`} />
            {mix.sends.map((s) => <Row key={s.number} n={s.number} l={s} />)}
          </tbody>
        </table>
      ) : (
        <>
          <table>
            <tbody>
              {mixer.channels.map((c) => <Row key={c.channel} n={c.channel} l={c} />)}
            </tbody>
          </table>
          {!!mixer.dcas?.length && (
            <>
              <h4 className="mixer-sub">DCAs</h4>
              <table>
                <tbody>
                  {mixer.dcas.map((d) => <Row key={d.number} n={`D${d.number}`} l={d} />)}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </>
  );
});
