import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getSecrets, saveSecrets } from './config.js';

const SESSION_MS = 12 * 60 * 60 * 1000;
const sessions = new Map<string, number>(); // token -> expiry

function hash(password: string, salt: string) {
  return scryptSync(password, salt, 64).toString('hex');
}

export const passwordIsSet = () => !!getSecrets().admin;

export function setPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  saveSecrets({ admin: { salt, hash: hash(password, salt) } });
  sessions.clear(); // sign everyone else out
}

export function checkPassword(password: string): boolean {
  const admin = getSecrets().admin;
  if (!admin) return false;
  const a = Buffer.from(hash(password, admin.salt), 'hex');
  const b = Buffer.from(admin.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createSession(): string {
  const token = randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_MS);
  return token;
}

export function isAuthenticated(req: FastifyRequest): boolean {
  const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
  const exp = sessions.get(token);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}

/** Fastify preHandler for admin-only routes. */
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!isAuthenticated(req)) return reply.code(401).send({ error: 'Sign in to change settings' });
}
