import { siteOrigin, FETCH_TIMEOUT_MS, type SiteId } from './config.js';
import type { UserClaims } from './security.js';

export async function siteJson<T>(site: SiteId, path: string, user?: UserClaims): Promise<T> {
  if (!path.startsWith('/api/') || path.includes('://') || path.includes('\\')) throw new Error('unsafe_upstream_path');
  const base = new URL(siteOrigin(site));
  const url = new URL(path, base);
  if (url.origin !== base.origin) throw new Error('upstream_not_allowlisted');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    // The user token is verified by the MCP first; the cookie is sent only over HTTPS server-to-server.
    if (user) headers.Cookie = `retzef_profile_id=${encodeURIComponent(user.username)}`;
    const response = await fetch(url, { method: 'GET', headers, signal: controller.signal, redirect: 'error' });
    const text = await response.text();
    if (text.length > 1_000_000) throw new Error('upstream_response_too_large');
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw new Error('upstream_invalid_json'); }
    if (!response.ok) throw new Error(`upstream_${response.status}`);
    return data as T;
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new Error('upstream_timeout');
    throw error;
  } finally { clearTimeout(timer); }
}
