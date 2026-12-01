import 'dotenv/config';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type MixerType = 'sq' | 'x32' | 'none';

export interface ChurchConfig {
  church: { name: string; shortName: string; logo: string; accentColor: string; timezone: string };
  planningCenter: { serviceTypeId: string };
  propresenter: { host: string; port: number };
  mixer: {
    type: MixerType;
    host: string;
    port: number | null; // null = driver default
    midiChannel: number; // SQ only, 1-16
    channels: { channel: number; name: string }[]; // which channels to show, and their labels
  };
  /** Mics with a receiver are polled over the network; mics without one are listed as not monitored. */
  mics: { name: string; receiver: string; channel: number | null }[];
}

export interface Secrets {
  pco?: { appId: string; secret: string };
  admin?: { salt: string; hash: string };
}

export const defaults: ChurchConfig = {
  church: { name: 'Church Dashboard', shortName: 'Production', logo: '', accentColor: '#4f8cff', timezone: '' },
  planningCenter: { serviceTypeId: '' },
  propresenter: { host: '', port: 50001 },
  mixer: { type: 'none', host: '', port: null, midiChannel: 1, channels: [] },
  mics: [],
};

const env = process.env;
const configPath = path.resolve(env.CHURCH_CONFIG ?? 'church.config.json');
const configDir = path.dirname(configPath);
const secretsPath = path.resolve(env.CHURCH_SECRETS ?? path.join(configDir, 'church.secrets.json'));

// ---------- validation ----------

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const host = (v: unknown) => {
  const s = str(v, 253);
  return /^[a-zA-Z0-9.\-:]*$/.test(s) ? s : '';
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Coerces untrusted input (a file, or the settings page) into a valid ChurchConfig. */
export function sanitizeConfig(input: unknown): ChurchConfig {
  const raw = obj(input);
  const c = obj(raw.church), pc = obj(raw.planningCenter), pp = obj(raw.propresenter), mx = obj(raw.mixer);
  const color = str(c.accentColor, 7);
  const type = str(mx.type);
  return {
    church: {
      name: str(c.name, 80) || defaults.church.name,
      shortName: str(c.shortName, 40) || defaults.church.shortName,
      logo: str(c.logo, 200).replace(/\.\.+/g, ''),
      accentColor: /^#[0-9a-fA-F]{6}$/.test(color) ? color : defaults.church.accentColor,
      timezone: str(c.timezone, 64),
    },
    planningCenter: { serviceTypeId: str(pc.serviceTypeId, 20).replace(/\D/g, '') },
    propresenter: { host: host(pp.host), port: int(pp.port, 1, 65535) ?? defaults.propresenter.port },
    mixer: {
      type: type === 'sq' || type === 'x32' ? type : 'none',
      host: host(mx.host),
      port: int(mx.port, 1, 65535),
      midiChannel: int(mx.midiChannel, 1, 16) ?? 1,
      channels: arr(mx.channels)
        .map((ch) => ({ channel: int(obj(ch).channel, 1, 128), name: str(obj(ch).name, 40) }))
        .filter((ch): ch is { channel: number; name: string } => ch.channel !== null)
        .slice(0, 128),
    },
    mics: arr(raw.mics)
      .map((m) => {
        const receiver = host(obj(m).receiver);
        return { name: str(obj(m).name, 40), receiver, channel: receiver ? int(obj(m).channel, 1, 8) ?? 1 : null };
      })
      .filter((m) => m.name)
      .slice(0, 64),
  };
}

// ---------- files ----------

function writeAtomic(file: string, data: string, mode?: number) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, data, mode ? { mode } : undefined);
  renameSync(tmp, file);
  if (mode) chmodSync(file, mode);
}

function loadChurchConfig(): ChurchConfig {
  if (!existsSync(configPath)) {
    console.warn(`[config] ${configPath} not found — using defaults. Configure from the dashboard's settings (gear icon).`);
    return structuredClone(defaults);
  }
  return sanitizeConfig(JSON.parse(readFileSync(configPath, 'utf8')));
}

function loadSecrets(): Secrets {
  try {
    return existsSync(secretsPath) ? (JSON.parse(readFileSync(secretsPath, 'utf8')) as Secrets) : {};
  } catch (err) {
    console.error(`[config] could not read ${secretsPath}:`, err);
    return {};
  }
}

const secrets: Secrets = loadSecrets();

export const config = {
  ...loadChurchConfig(),
  configDir,
  port: Number(env.PORT ?? 3000),
  mock: env.MOCK_DEVICES === '1',
};

/** Planning Center credentials: environment variables win over the settings page. */
export function pcoAuth() {
  if (env.PCO_APP_ID && env.PCO_SECRET) return { appId: env.PCO_APP_ID, secret: env.PCO_SECRET, source: 'env' as const };
  if (secrets.pco?.appId && secrets.pco.secret) return { ...secrets.pco, source: 'settings' as const };
  return { appId: '', secret: '', source: 'none' as const };
}

export function churchConfig(): ChurchConfig {
  const { church, planningCenter, propresenter, mixer, mics } = config;
  return structuredClone({ church, planningCenter, propresenter, mixer, mics });
}

/** Validates, writes church.config.json and applies it to the running server. */
export function saveChurchConfig(input: unknown): ChurchConfig {
  const clean = sanitizeConfig(input);
  writeAtomic(configPath, JSON.stringify(clean, null, 2) + '\n');
  Object.assign(config, clean);
  return clean;
}

export function getSecrets(): Readonly<Secrets> {
  return secrets;
}

export function saveSecrets(patch: Partial<Secrets>) {
  Object.assign(secrets, patch);
  for (const k of Object.keys(secrets) as (keyof Secrets)[]) if (secrets[k] === undefined) delete secrets[k];
  writeAtomic(secretsPath, JSON.stringify(secrets, null, 2) + '\n', 0o600);
}
