import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type MixerType = 'sq' | 'x32' | 'none';

export interface ChurchConfig {
  church: { name: string; shortName?: string; logo?: string; accentColor?: string; timezone?: string };
  planningCenter: { serviceTypeId?: string };
  propresenter: { host?: string; port?: number };
  mixer: {
    type: MixerType;
    host?: string;
    port?: number;
    midiChannel?: number; // SQ only, 1-16
    channels: { channel: number; name: string }[]; // which channels to show, and their labels
  };
  /** Mics with a receiver are polled over the network; mics without one are listed as not monitored. */
  mics: { name: string; receiver?: string; channel?: number }[];
}

const defaults: ChurchConfig = {
  church: { name: 'Church Dashboard', accentColor: '#4f8cff' },
  planningCenter: {},
  propresenter: { port: 50001 },
  mixer: { type: 'none', channels: [] },
  mics: [],
};

const env = process.env;
const configPath = path.resolve(env.CHURCH_CONFIG ?? 'church.config.json');

function loadChurchConfig(): ChurchConfig {
  if (!existsSync(configPath)) {
    console.warn(`[config] ${configPath} not found — using defaults. Copy church.config.example.json to get started.`);
    return defaults;
  }
  const raw = JSON.parse(readFileSync(configPath, 'utf8'));
  return {
    church: { ...defaults.church, ...raw.church },
    planningCenter: { ...defaults.planningCenter, ...raw.planningCenter },
    propresenter: { ...defaults.propresenter, ...raw.propresenter },
    mixer: { ...defaults.mixer, ...raw.mixer },
    mics: raw.mics ?? [],
  };
}

const church = loadChurchConfig();

export const config = {
  ...church,
  configDir: path.dirname(configPath),
  port: Number(env.PORT ?? 3000),
  mock: env.MOCK_DEVICES === '1',
  pcoAuth: { appId: env.PCO_APP_ID ?? '', secret: env.PCO_SECRET ?? '' },
};
