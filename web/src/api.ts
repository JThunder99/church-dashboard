import type { ChurchConfig } from '../../server/src/configSchema';

export type { ChurchConfig };
export interface ConfigView {
  config: ChurchConfig;
  logoUrl: string | null;
  secrets: { pcoConfigured: boolean; pcoSource: 'env' | 'settings' | 'none' };
  mock: boolean;
}

const TOKEN_KEY = 'dashboard-admin-token';
export const token = {
  get: () => { try { return sessionStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; } },
  set: (t: string) => { try { sessionStorage.setItem(TOKEN_KEY, t); } catch { /* private mode */ } },
  clear: () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } },
};

export async function api<T>(method: string, url: string, body?: unknown, contentType = 'application/json'): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token.get()}` };
  if (body !== undefined) headers['Content-Type'] = contentType;
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : (body as BodyInit),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `${res.status} ${res.statusText}`), { status: res.status });
  return data as T;
}
