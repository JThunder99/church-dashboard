import { config, pcoAuth } from '../config.js';
import type { PlanTeam, PlanningCenterState, TeamMember } from '../types.js';

const API = 'https://api.planningcenteronline.com/services/v2';

/** "2026-12-06T09:30:00Z" -> "2026-12-06T09:30:00" so browsers show 9:30 in any time zone. */
export function toWallClock(sortDate: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)/.exec(sortDate ?? '');
  return m ? m[1] : null;
}

/**
 * Groups a plan's team members (PlanPerson records) by their team, ordered like the church's
 * team list in Planning Center (Team.sequence), keeping each team's own member order.
 */
export function groupByTeam(members: any[], teams: any[]): PlanTeam[] {
  const info = new Map<string, { name: string; order: number }>();
  teams.forEach((t: any, i: number) => {
    if (!info.has(String(t.id)) && t.attributes?.name) {
      info.set(String(t.id), { name: t.attributes.name, order: t.attributes.sequence ?? 1000 + i });
    }
  });

  const groups = new Map<string, { name: string; order: number; members: TeamMember[] }>();
  for (const m of members) {
    const id = m.relationships?.team?.data?.id;
    const known = id ? info.get(String(id)) : undefined;
    const key = known ? String(id) : 'other'; // unknown or missing team: one shared "Other" group
    if (!groups.has(key)) {
      groups.set(key, { name: known?.name ?? 'Other', order: known?.order ?? Number.MAX_SAFE_INTEGER, members: [] });
    }
    groups.get(key)!.members.push({
      name: m.attributes?.name ?? '',
      position: m.attributes?.team_position_name ?? '',
      status: m.attributes?.status === 'C' || m.attributes?.status === 'D' ? m.attributes.status : 'U',
    });
  }
  return [...groups.values()]
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map(({ name, members }) => ({ name, members }));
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

    const [items, members, teams] = await Promise.all([
      pco(`/service_types/${typeId}/plans/${plan.id}/items?per_page=100`),
      pco(`/service_types/${typeId}/plans/${plan.id}/team_members?per_page=100&include=team`),
      pco(`/service_types/${typeId}/teams?per_page=100`).catch(() => ({ data: [] })),
    ]);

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
      teams: groupByTeam(members.data, [...teams.data, ...(members.included ?? []).filter((r: any) => r.type === 'Team')]),
    };
  } catch (err) {
    return { health: 'error', planTitle: '', serviceDate: null, items: [], teams: [], error: String(err) };
  }
}
