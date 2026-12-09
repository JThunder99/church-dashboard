import 'dotenv/config';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { defaults, sanitizeConfig, type ChurchConfig } from './configSchema.js';

export { defaults, sanitizeConfig };
export type { ChurchConfig, MixerType } from './configSchema.js';

export interface Secrets {
  pco?: { appId: string; secret: string };
  admin?: { salt: string; hash: string };
}

const env = process.env;
const configPath = path.resolve(env.CHURCH_CONFIG ?? 'church.config.json');
const configDir = path.dirname(configPath);
const secretsPath = path.resolve(env.CHURCH_SECRETS ?? path.join(configDir, 'church.secrets.json'));
const selectionPath = path.join(configDir, 'plan-selection.json');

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

/** The plan picked from the dashboard's plan menu (null: show the next service automatically). */
let planSelection: { serviceTypeId: string; planId: string } | null | undefined;
export function getPlanSelection(): { serviceTypeId: string; planId: string } | null {
  if (planSelection === undefined) planSelection = readPlanSelection();
  return planSelection;
}

function readPlanSelection(): { serviceTypeId: string; planId: string } | null {
  try {
    if (!existsSync(selectionPath)) return null;
    const s = JSON.parse(readFileSync(selectionPath, 'utf8'));
    return s?.serviceTypeId && s?.planId ? { serviceTypeId: String(s.serviceTypeId), planId: String(s.planId) } : null;
  } catch {
    return null;
  }
}

export function savePlanSelection(sel: { serviceTypeId: string; planId: string } | null) {
  writeAtomic(selectionPath, JSON.stringify(sel) + '\n');
  planSelection = sel;
}
