/**
 * In-browser stand-in for the dashboard server, used by the demo build only.
 * Answers the same /api routes and /ws stream with mock device data; settings,
 * the admin password and the logo are kept in this browser's localStorage.
 */
import { defaults, sanitizeConfig, type ChurchConfig } from '../../../server/src/configSchema';
import { buildMockState, mockPlans } from '../../../server/src/integrations/mockData';
import type { Branding, DashboardState, PlanSelection } from '../../../server/src/types';

const KEY = 'church-dashboard-demo';
interface Store { config: ChurchConfig; passwordHash?: string; logo?: string; pco?: { appId: string }; selection?: PlanSelection }

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const s = JSON.parse(raw); return { ...s, config: sanitizeConfig(s.config) }; }
  } catch { /* storage blocked: fall back to memory */ }
  return { config: structuredClone(defaults) };
}
const store = load();
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* memory only */ } };

const sessions = new Set<string>();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const authed = (init?: RequestInit) => sessions.has(String(new Headers(init?.headers).get('Authorization') ?? '').replace(/^Bearer /, ''));
async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`church-dashboard-demo:${text}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const newSession = () => { const t = crypto.randomUUID(); sessions.add(t); return t; };
const readBody = async (init?: RequestInit) => { try { return JSON.parse(String(init?.body ?? '{}')); } catch { return {}; } };

const view = () => ({
  config: store.config,
  logoUrl: store.logo ?? null,
  secrets: { pcoConfigured: !!store.pco, pcoSource: store.pco ? 'settings' : 'none' },
  mock: true,
});
const branding = (): Branding => ({
  name: store.config.church.name,
  shortName: store.config.church.shortName,
  accentColor: store.config.church.accentColor,
  tvPageChange: store.config.church.tvPageChange,
  logoUrl: store.logo ?? null,
});

async function handle(path: string, method: string, init?: RequestInit): Promise<Response> {
  if (path === '/api/health') return json(200, { ok: true, mock: true });
  if (path === '/api/app') return json(200, { managed: false, version: 'demo', build: null, channel: 'stable', state: 'idle' });
  if (path === '/api/branding') return json(200, branding());
  if (path === '/api/state') return json(200, snapshot());
  if (path === '/api/plans') return json(200, { selection: store.selection ?? null, options: mockPlans() });
  if (path === '/api/plans/selection' && method === 'PUT') {
    const b = await readBody(init);
    store.selection = b?.serviceTypeId && b?.planId ? { serviceTypeId: String(b.serviceTypeId), planId: String(b.planId) } : null;
    persist();
    return json(200, { selection: store.selection });
  }
  if (path === '/api/admin/status') return json(200, { passwordSet: !!store.passwordHash, authenticated: authed(init) });

  if (path === '/api/admin/setup' && method === 'POST') {
    if (store.passwordHash) return json(409, { error: 'An admin password is already set' });
    const pw = String((await readBody(init)).password ?? '');
    if (pw.length < 8) return json(400, { error: 'Use at least 8 characters' });
    store.passwordHash = await sha256(pw); persist();
    return json(200, { token: newSession() });
  }
  if (path === '/api/admin/login' && method === 'POST') {
    const pw = String((await readBody(init)).password ?? '');
    if (!store.passwordHash || (await sha256(pw)) !== store.passwordHash) {
      await new Promise((r) => setTimeout(r, 1000));
      return json(401, { error: 'Wrong password' });
    }
    return json(200, { token: newSession() });
  }

  if (!authed(init)) return json(401, { error: 'Sign in to change settings' });

  if (path === '/api/config' && method === 'GET') return json(200, view());
  if (path === '/api/config' && method === 'PUT') {
    const body = await readBody(init);
    if (body.config) store.config = sanitizeConfig({ ...body.config, church: { ...body.config.church, logo: store.config.church.logo } });
    if (body.pco === null) delete store.pco;
    else if (body.pco?.appId && body.pco.secret) store.pco = { appId: String(body.pco.appId) }; // demo never stores the secret
    persist();
    return json(200, view());
  }
  if (path === '/api/branding/logo' && method === 'POST') {
    const blob = init?.body as Blob;
    if (!(blob instanceof Blob) || blob.size > 2 * 1024 * 1024) return json(400, { error: 'Upload a PNG, JPEG, SVG or WebP image under 2 MB' });
    store.logo = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(blob); });
    store.config.church.logo = 'branding/logo';
    persist();
    return json(200, view());
  }
  if (path === '/api/branding/logo' && method === 'DELETE') {
    delete store.logo; store.config.church.logo = ''; persist();
    return json(200, view());
  }
  return json(404, { error: 'Not found' });
}

let tick = 0;
const snapshot = (): DashboardState => ({ updatedAt: new Date().toISOString(), mock: true, ...buildMockState(store.config, ++tick, store.selection ?? null) });

/** Fake WebSocket that streams mock state once a second. */
class FakeSocket extends EventTarget {
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  readyState = 0;
  private timer?: ReturnType<typeof setInterval>;
  constructor() {
    super();
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.(new Event('open'));
      const send = () => this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(snapshot()) }));
      send();
      this.timer = setInterval(send, 1000);
    }, 50);
  }
  send() { /* server never reads client messages */ }
  close() { clearInterval(this.timer); this.readyState = 3; this.onclose?.(new CloseEvent('close')); }
}

export function installFakeServer() {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
    if (url.pathname.startsWith('/api/')) return handle(url.pathname, (init?.method ?? 'GET').toUpperCase(), init);
    return realFetch(input, init);
  };
  (window as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
}

/** Clears everything the demo saved in this browser. */
export function resetDemo() {
  try { localStorage.removeItem(KEY); sessionStorage.clear(); } catch { /* ignore */ }
  location.reload();
}
