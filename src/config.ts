export const SITE_IDS = ['root', 'public', 'pwa'] as const;
export type SiteId = (typeof SITE_IDS)[number];

// Fixed allowlist: all outbound site requests must resolve through this map.
export const SITE_ALLOWLIST: Record<SiteId, string> = Object.freeze({
  root: 'https://chi-liart-74.vercel.app',
  public: 'https://retzef-pwa-public.vercel.app',
  pwa: 'https://retzef-pwa.vercel.app',
});

export const MCP_AUTH_SECRET = process.env.RETZEF_MCP_AUTH_SECRET || '';
export const USER_TOKEN_SECRET = process.env.RETZEF_USER_TOKEN_SECRET || '';
export const OAUTH_ISSUER = process.env.RETZEF_OAUTH_ISSUER || '';
export const MCP_AUDIENCE = process.env.RETZEF_MCP_AUDIENCE || '';
export const FETCH_TIMEOUT_MS = clampInt(process.env.RETZEF_FETCH_TIMEOUT_MS, 100, 15_000, 8_000);
export const RATE_LIMIT_MAX = clampInt(process.env.RETZEF_RATE_LIMIT_MAX, 1, 1_000, 60);
export const RATE_LIMIT_WINDOW_MS = clampInt(process.env.RETZEF_RATE_LIMIT_WINDOW_MS, 1_000, 3_600_000, 60_000);
export const MAX_QUERY_LENGTH = 300;
export const MAX_LIMIT = 50;

function clampInt(value: string | undefined, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

export function isSiteId(value: unknown): value is SiteId {
  return typeof value === 'string' && (SITE_IDS as readonly string[]).includes(value);
}

export function siteOrigin(site: SiteId): string {
  return SITE_ALLOWLIST[site];
}
