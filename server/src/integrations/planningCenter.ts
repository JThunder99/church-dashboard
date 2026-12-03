import { config, pcoAuth } from '../config.js';
import type { PlanTeam, PlanningCenterState, TeamMember } from '../types.js';

const API = 'https://api.planningcenteronline.com/services/v2';

/** "2026-12-06T09:30:00Z" -> "2026-12-06T09:30:00" so browsers show 9:30 in any time zone. */
export function toWallClock(sortDate: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)/.exec(sortDate ?? '');
  return m ? m[1] : null;
}

export interface ServiceTime { id: string; label: string; startsAt: string }

type Status = TeamMember['status'];

/** 'C' | 'Confirmed' | 'confirmed' -> 'C'; anything unknown counts as not confirmed yet. */
export function normalizeStatus(s: unknown): Status {
  const c = String(s ?? '').charAt(0).toUpperCase();
  return c === 'C' || c === 'D' ? c : 'U';
}

const ids = (rel: any): string[] | null =>
  Array.isArray(rel?.data) ? rel.data.map((r: any) => String(r.id)) : null;

/**
 * Service times (PlanTime, time_type "service") in start order, labelled like "9:30 AM".
 * Planning Center usually sends real UTC times here, but plan sort_date is local time marked 'Z',
 * so the earliest service time is checked against it to pick the reading that matches.
 */
export function serviceTimes(planTimes: any[], planSortDate?: string | null): ServiceTime[] {
  const times = planTimes
    .filter((t: any) => (t.attributes?.time_type ?? 'service') === 'service' && t.attributes?.starts_at)
    .sort((a: any, b: any) => String(a.attributes.starts_at).localeCompare(String(b.attributes.starts_at)));
  const fmt = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const local = (iso: string) => fmt(new Date(iso));
  const wall = (iso: string) => fmt(new Date(toWallClock(iso) ?? iso));
  const want = toWallClock(planSortDate);
  const useWall = !!(want && times.length && local(times[0].attributes.starts_at) !== wall(want)
    && wall(times[0].attributes.starts_at) === wall(want));
  return times.map((t: any) => ({
    id: String(t.id),
    label: t.attributes.name?.trim() || (useWall ? wall : local)(t.attributes.starts_at),
    startsAt: t.attributes.starts_at,
  }));
}

/**
 * Per-time assignment for one PlanPerson: the service times they are on, each with its own status.
 * Uses `perTime` (PlanPersonTime records for this person) when given, otherwise the person's
 * `times` / `service_times` and `declined_plan_times` relationships.
 */
export function memberTimes(member: any, times: ServiceTime[], perTime?: any[]): Map<string, Status> {
  const out = new Map<string, Status>();
  const known = new Set(times.map((t) => t.id));
  const overall = normalizeStatus(member.attributes?.status);
  if (perTime) {
    for (const pt of perTime) {
      const id = pt.relationships?.plan_time?.data?.id;
      if (id && known.has(String(id))) out.set(String(id), normalizeStatus(pt.attributes?.status ?? overall));
    }
  } else {
    const declined = new Set(ids(member.relationships?.declined_plan_times) ?? []);
    const on = ids(member.relationships?.service_times) ?? ids(member.relationships?.times) ?? [];
    for (const id of new Set([...on, ...declined])) {
      if (!known.has(id)) continue;
      // Declined some times but not others: the rest are accepted.
      out.set(id, declined.has(id) ? 'D' : overall === 'D' && declined.size ? 'C' : overall);
    }
  }
  if (!out.size) for (const t of times) out.set(t.id, overall); // no time data: show on every service
  return out;
}

/**
 * Marks declined people as replaced when someone else holds the same position in the group,
 * unless Planning Center still lists that position as needed (an open slot means no replacement yet).
 */
export function markReplaced(members: TeamMember[], stillNeeded: (position: string) => boolean = () => false): TeamMember[] {
  return members.map((m) => (m.status === 'D' && m.position && !stillNeeded(m.position)
    && members.some((o) => o !== m && o.status !== 'D' && o.position === m.position)
    ? { ...m, replaced: true } : m));
}

/**
 * Groups a plan's team members (PlanPerson records) by service time, then team (ordered like the
 * church's team list in Planning Center), keeping each team's own member order. With one or no
 * service times, groups by team only. `perTime` maps a PlanPerson id to its PlanPersonTime records;
 * `needed` is the plan's NeededPosition records (unfilled slots).
 */
export function groupByTeam(members: any[], teams: any[], times: ServiceTime[] = [], perTime?: Map<string, any[]>, needed: any[] = []): PlanTeam[] {
  const info = new Map<string, { name: string; order: number }>();
  teams.forEach((t: any, i: number) => {
    if (!info.has(String(t.id)) && t.attributes?.name) {
      info.set(String(t.id), { name: t.attributes.name, order: t.attributes.sequence ?? 1000 + i });
    }
  });
  const split = times.length > 1;
  const timeOrder = new Map(times.map((t, i) => [t.id, i]));
  const timeLabel = new Map(times.map((t) => [t.id, t.label]));

  // Open slots, keyed "timeId|teamId|position" (empty timeId: the slot applies to every time).
  const open = new Set(needed.filter((n: any) => (n.attributes?.quantity ?? 1) > 0).map((n: any) =>
    `${n.relationships?.time?.data?.id ?? ''}|${n.relationships?.team?.data?.id ?? ''}|${n.attributes?.team_position_name ?? ''}`));

  const groups = new Map<string, { timeId: string | null; teamKey: string; name: string; time: string | null; tOrder: number; order: number; members: TeamMember[] }>();
  for (const m of members) {
    const id = m.relationships?.team?.data?.id;
    const known = id ? info.get(String(id)) : undefined;
    const teamKey = known ? String(id) : 'other'; // unknown or missing team: one shared "Other" group
    const base = {
      name: m.attributes?.name ?? '',
      position: m.attributes?.team_position_name ?? '',
    };
    const slots: [string | null, Status][] = split
      ? [...memberTimes(m, times, perTime?.get(String(m.id)))]
      : [[null, normalizeStatus(m.attributes?.status)]];
    for (const [timeId, status] of slots) {
      const key = `${timeId ?? ''}|${teamKey}`;
      if (!groups.has(key)) {
        groups.set(key, {
          timeId,
          teamKey,
          name: known?.name ?? 'Other',
          time: timeId ? timeLabel.get(timeId) ?? null : null,
          tOrder: timeId ? timeOrder.get(timeId) ?? 0 : 0,
          order: known?.order ?? Number.MAX_SAFE_INTEGER,
          members: [],
        });
      }
      groups.get(key)!.members.push({ ...base, status });
    }
  }
  return [...groups.values()]
    .sort((a, b) => a.tOrder - b.tOrder || a.order - b.order || a.name.localeCompare(b.name))
    .map(({ timeId, teamKey, name, time, members }) => ({
      name,
      time,
      members: markReplaced(members, (pos) => [timeId ?? '', ''].some((t) => open.has(`${t}|${teamKey}|${pos}`))),
    }));
}

/** Runs `fn` over `items`, at most `limit` at a time. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

async function pco(path: string): Promise<any> {
  const { appId, secret } = pcoAuth();
  const auth = Buffer.from(`${appId}:${secret}`).toString('base64');
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Basic ${auth}` } });
  if (!res.ok) throw new Error(`Planning Center ${res.status} ${res.statusText}`);
  return res.json();
}

/** Fetches the next upcoming plan (items + team) from Planning Center Services. */
export async function fetchPlanningCenter(): Promise<PlanningCenterState> {
  if (pcoAuth().source === 'none') {
    return { health: 'offline', planTitle: '', serviceDate: null, items: [], teams: [], error: 'Connect Planning Center in ⚙ Settings' };
  }
  try {
    let typeId = config.planningCenter.serviceTypeId;
    if (!typeId) {
      const types = await pco('/service_types?per_page=1');
      typeId = types.data?.[0]?.id;
      if (!typeId) throw new Error('No service types found');
    }
    const plans = await pco(`/service_types/${typeId}/plans?filter=future&order=sort_date&per_page=1`);
    const plan = plans.data?.[0];
    if (!plan) return { health: 'warn', planTitle: 'No upcoming plan', serviceDate: null, items: [], teams: [] };

    const [items, members, teams, planTimes, needed] = await Promise.all([
      pco(`/service_types/${typeId}/plans/${plan.id}/items?per_page=100`),
      pco(`/service_types/${typeId}/plans/${plan.id}/team_members?per_page=100&include=team,declined_plan_times`),
      pco(`/service_types/${typeId}/teams?per_page=100`).catch(() => ({ data: [] })),
      pco(`/service_types/${typeId}/plans/${plan.id}/plan_times?per_page=100`).catch(() => ({ data: [] })),
      pco(`/service_types/${typeId}/plans/${plan.id}/needed_positions?per_page=100`).catch(() => ({ data: [] })),
    ]);
    const times = serviceTimes(planTimes.data, plan.attributes.sort_date);

    // With several service times, find which ones each person serves. The member list may not say,
    // so ask Planning Center per person in that case (PlanPersonTime has a status per time).
    let perTime: Map<string, any[]> | undefined;
    const lacksTimes = (m: any) => !ids(m.relationships?.service_times) && !ids(m.relationships?.times);
    if (times.length > 1 && members.data.some(lacksTimes)) {
      perTime = new Map();
      await mapLimit(members.data as any[], 4, async (m) => {
        const personId = m.relationships?.person?.data?.id;
        if (!personId) return;
        const r = await pco(`/people/${personId}/plan_people/${m.id}/plan_person_times?per_page=100`).catch(() => null);
        if (r?.data) perTime!.set(String(m.id), r.data);
      });
    }

    return {
      health: 'ok',
      planTitle: plan.attributes.title || plan.attributes.series_title || plan.attributes.dates,
      // Planning Center's sort_date is the church's local time with a misleading 'Z'; keep it as wall-clock time.
      serviceDate: toWallClock(plan.attributes.sort_date),
      items: items.data.map((i: any) => ({
        title: i.attributes.title,
        length: i.attributes.length ?? 0,
        type: i.attributes.item_type,
      })),
      // Team order comes from the service type's team list; names are also included with the members.
      teams: groupByTeam(members.data, [...teams.data, ...(members.included ?? []).filter((r: any) => r.type === 'Team')], times, perTime, needed.data),
    };
  } catch (err) {
    return { health: 'error', planTitle: '', serviceDate: null, items: [], teams: [], error: String(err) };
  }
}
