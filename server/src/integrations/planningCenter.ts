import { config, pcoAuth } from '../config.js';
import type { PlanningCenterState } from '../types.js';

const API = 'https://api.planningcenteronline.com/services/v2';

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
    return { health: 'offline', planTitle: '', serviceDate: null, items: [], team: [], error: 'Planning Center not connected — add a token in Settings' };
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
    if (!plan) return { health: 'warn', planTitle: 'No upcoming plan', serviceDate: null, items: [], team: [] };

    const [items, members] = await Promise.all([
      pco(`/service_types/${typeId}/plans/${plan.id}/items?per_page=100`),
      pco(`/service_types/${typeId}/plans/${plan.id}/team_members?per_page=100`),
    ]);

    return {
      health: 'ok',
      planTitle: plan.attributes.title || plan.attributes.series_title || plan.attributes.dates,
      serviceDate: plan.attributes.sort_date,
      items: items.data.map((i: any) => ({
        title: i.attributes.title,
        length: i.attributes.length ?? 0,
        type: i.attributes.item_type,
      })),
      team: members.data.map((m: any) => ({
        name: m.attributes.name,
        position: m.attributes.team_position_name,
        status: m.attributes.status,
      })),
    };
  } catch (err) {
    return { health: 'error', planTitle: '', serviceDate: null, items: [], team: [], error: String(err) };
  }
}
