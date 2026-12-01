import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { churchConfig, config, pcoAuth, saveChurchConfig, saveSecrets } from './config.js';
import { checkPassword, createSession, isAuthenticated, passwordIsSet, requireAdmin, setPassword } from './auth.js';

const LOGO_TYPES: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/svg+xml': '.svg', 'image/webp': '.webp' };
const MIN_PASSWORD = 8;

export async function settingsRoutes(app: FastifyInstance, opts: { onChange: () => void }) {
  app.addContentTypeParser(Object.keys(LOGO_TYPES), { parseAs: 'buffer', bodyLimit: 2 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  // ----- admin password -----
  app.get('/api/admin/status', async (req) => ({ passwordSet: passwordIsSet(), authenticated: isAuthenticated(req) }));

  app.post<{ Body: { password?: string } }>('/api/admin/setup', async (req, reply) => {
    if (passwordIsSet()) return reply.code(409).send({ error: 'An admin password is already set' });
    const pw = String(req.body?.password ?? '');
    if (pw.length < MIN_PASSWORD) return reply.code(400).send({ error: `Use at least ${MIN_PASSWORD} characters` });
    setPassword(pw);
    return { token: createSession() };
  });

  app.post<{ Body: { password?: string } }>('/api/admin/login', async (req, reply) => {
    if (!checkPassword(String(req.body?.password ?? ''))) {
      await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
      return reply.code(401).send({ error: 'Wrong password' });
    }
    return { token: createSession() };
  });

  app.post<{ Body: { password?: string } }>('/api/admin/password', { preHandler: requireAdmin }, async (req, reply) => {
    const pw = String(req.body?.password ?? '');
    if (pw.length < MIN_PASSWORD) return reply.code(400).send({ error: `Use at least ${MIN_PASSWORD} characters` });
    setPassword(pw);
    return { token: createSession() };
  });

  // ----- config -----
  const view = () => {
    const pco = pcoAuth();
    const logo = config.church.logo;
    return { config: churchConfig(), logoUrl: logo ? `/api/branding/logo?v=${encodeURIComponent(logo)}` : null, secrets: { pcoConfigured: pco.source !== 'none', pcoSource: pco.source }, mock: config.mock };
  };

  app.get('/api/config', { preHandler: requireAdmin }, async () => view());

  app.put<{ Body: { config?: unknown; pco?: { appId?: string; secret?: string } | null } }>(
    '/api/config',
    { preHandler: requireAdmin },
    async (req) => {
      if (req.body?.config) saveChurchConfig({ ...(req.body.config as object), church: { ...((req.body.config as any).church ?? {}), logo: config.church.logo } });
      const pco = req.body?.pco;
      if (pco === null) saveSecrets({ pco: undefined });
      else if (pco?.appId && pco.secret) saveSecrets({ pco: { appId: pco.appId.trim(), secret: pco.secret.trim() } });
      opts.onChange();
      return view();
    },
  );

  // ----- logo -----
  app.post('/api/branding/logo', { preHandler: requireAdmin }, async (req, reply) => {
    const ext = LOGO_TYPES[String(req.headers['content-type']).split(';')[0]];
    if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ error: 'Upload a PNG, JPEG, SVG or WebP image under 2 MB' });
    const dir = path.join(config.configDir, 'branding');
    mkdirSync(dir, { recursive: true });
    for (const e of Object.values(LOGO_TYPES)) rmSync(path.join(dir, `logo${e}`), { force: true });
    writeFileSync(path.join(dir, `logo${ext}`), req.body);
    saveChurchConfig({ ...churchConfig(), church: { ...config.church, logo: `branding/logo${ext}` } });
    return view();
  });

  app.delete('/api/branding/logo', { preHandler: requireAdmin }, async () => {
    const p = config.church.logo && path.resolve(config.configDir, config.church.logo);
    if (p && p.startsWith(config.configDir) && existsSync(p)) rmSync(p);
    saveChurchConfig({ ...churchConfig(), church: { ...config.church, logo: '' } });
    return view();
  });
}
