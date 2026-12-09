import { useCallback, useEffect, useState } from 'react';
import type { PlanOption, PlansResponse, PlanningCenterState } from '../../server/src/types';

/** "Wed, Dec 9 · 7:00 PM" from local wall-clock time. */
function shortDate(s: string | null) {
  if (!s) return 'No date';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const day = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
}

const key = (o: { serviceTypeId: string; planId: string }) => `${o.serviceTypeId}:${o.planId}`;

/**
 * Plan menu at the top of the Service Plan card: "Next service (automatic)" or any upcoming
 * plan from any service type. The choice is saved on the server, so every screen follows it.
 */
export function PlanPicker({ pco }: { pco: PlanningCenterState }) {
  const [data, setData] = useState<PlansResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (fresh = false) => {
    try {
      const res = await fetch(`/api/plans${fresh ? '?fresh=1' : ''}`);
      if (res.ok) setData(await res.json());
    } catch { /* offline: keep the last list */ }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => load(), 5 * 60_000);
    return () => clearInterval(t);
  }, [load]);

  // Another screen changed the plan (or a picked plan has passed): refresh the list's selection.
  useEffect(() => { load(); }, [pco.planId, pco.pinned, load]);

  const options = data?.options ?? [];
  if (!options.length) return null;

  const pick = async (value: string) => {
    const o = options.find((p) => key(p) === value);
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/plans/selection', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(o ? { serviceTypeId: o.serviceTypeId, planId: o.planId } : null),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `${res.status}`);
      await load();
    } catch (err) {
      setError(`Couldn't change the plan: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  // Group by service type, keeping each group soonest first; groups ordered by their next plan.
  const groups = new Map<string, PlanOption[]>();
  for (const o of options) {
    if (!groups.has(o.serviceTypeName)) groups.set(o.serviceTypeName, []);
    groups.get(o.serviceTypeName)!.push(o);
  }
  const value = pco.pinned && data?.selection ? key(data.selection) : 'auto';

  return (
    <div className="plan-picker">
      <select
        value={value}
        disabled={busy}
        onChange={(e) => pick(e.target.value)}
        onFocus={() => load(true)}
        aria-label="Service plan to show"
      >
        <option value="auto">Next service (automatic)</option>
        {[...groups].map(([name, plans]) => (
          <optgroup key={name} label={name}>
            {plans.map((o) => <option key={key(o)} value={key(o)}>{shortDate(o.date)} — {o.title}</option>)}
          </optgroup>
        ))}
      </select>
      {pco.pinned && (
        <button className="link" disabled={busy} onClick={() => pick('auto')} title="Go back to showing the next service">
          Back to automatic
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
