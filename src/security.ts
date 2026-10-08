import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isSiteId, MAX_QUERY_LENGTH, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS, type SiteId } from './config.js';

export type UserClaims = { site: SiteId; username: string; exp: number; iss?: string; aud?: string; sub?: string; scope?: string; iat?: number; jti?: string };

function b64(value: string): string { return Buffer.from(value).toString('base64url'); }
function unb64(value: string): string { return Buffer.from(value, 'base64url').toString('utf8'); }
function mac(value: string, secret: string): string { return createHmac('sha256', secret).update(value).digest('base64url'); }

export function verifyMcpBearer(req: IncomingMessage, secret: string): boolean {
  if (!secret) return false;
  const raw = String(req.headers.authorization || '');
  return raw.startsWith('Bearer ') && safeEqual(raw.slice(7), secret);
}

export function createUserToken(claims: UserClaims, secret: string): string {
  const payload = b64(JSON.stringify(claims));
  return `${payload}.${mac(payload, secret)}`;
}

export function verifyUserToken(token: string | undefined, secret: string): UserClaims | null {
  if (!token || !secret) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature || !safeEqual(mac(payload, secret), signature)) return null;
  try {
    const value = JSON.parse(unb64(payload)) as Partial<UserClaims>;
    const exp = value.exp;
    if (!isSiteId(value.site) || typeof value.username !== 'string' || !/^[a-z0-9._-]{2,128}$/i.test(value.username) || typeof exp !== 'number' || !Number.isInteger(exp) || exp < Math.floor(Date.now() / 1000)) return null;
    return { site: value.site, username: value.username.toLowerCase(), exp, iss: value.iss, aud: value.aud, sub: value.sub, scope: value.scope, iat: value.iat, jti: value.jti };
  } catch { return null; }
}

export function userClaimsFromRequest(req: IncomingMessage, secret: string, expected: { issuer?: string; audience?: string } = {}): UserClaims | null {
  const custom = String(req.headers['x-retzef-user-token'] || '');
  const bearer = String(req.headers.authorization || '').startsWith('Bearer ') ? String(req.headers.authorization).slice(7) : '';
  const claims = verifyUserToken(custom || bearer, secret);
  if (!claims) return null;
  if (expected.issuer && claims.iss !== expected.issuer) return null;
  if (expected.audience && claims.aud !== expected.audience) return null;
  if (claims.sub && claims.sub !== claims.username) return null;
  if (typeof claims.scope !== 'string' || !claims.scope.split(/\s+/).includes('retzef:user:read')) return null;
  return claims;
}

export function validateQuery(query: unknown): string {
  const value = String(query ?? '').trim();
  if (!value || value.length > MAX_QUERY_LENGTH) throw new Error('invalid_query');
  return value;
}

export function clampLimit(value: unknown, max: number): number {
  const n = Number(value ?? 20);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error('invalid_limit');
  return n;
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; reset: number }>();
  allow(key: string): boolean {
    const now = Date.now();
    const current = this.hits.get(key);
    if (!current || current.reset <= now) { this.hits.set(key, { count: 1, reset: now + RATE_LIMIT_WINDOW_MS }); return true; }
    if (current.count >= RATE_LIMIT_MAX) return false;
    current.count += 1;
    return true;
  }
}

function safeEqual(a: string, b: string): boolean {
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

export function publicJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (/secret|token|cookie|password|api[_-]?key|authorization/i.test(_key)) return undefined;
    return item;
  });
}
