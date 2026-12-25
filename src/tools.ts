import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { allStaticSites, dailyWord, searchStatic, staticSite } from './content.js';
import { MAX_LIMIT, SITE_IDS, type SiteId } from './config.js';
import { clampLimit, userClaimsFromRequest, validateQuery, type UserClaims } from './security.js';
import { siteJson } from './upstream.js';
import type { IncomingMessage } from 'node:http';

const site = z.enum(SITE_IDS);
const scope = z.enum(['content', 'updates', 'all']);
type ToolContext = { request?: IncomingMessage; userSecret: string; oauthIssuer?: string; mcpAudience?: string };
const result = (value: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }], structuredContent: value });
function requireUser(ctx: ToolContext, requestedSite: SiteId): UserClaims {
  const user = userClaimsFromRequest(ctx.request || ({} as IncomingMessage), ctx.userSecret, { issuer: ctx.oauthIssuer, audience: ctx.mcpAudience });
  if (!user) throw new Error('authentication_required');
  if (user.site !== requestedSite) throw new Error('user_site_mismatch');
  return user;
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool('get_live_screen', { description: 'Return the latest consent-based OBS screen snapshot shared by the paired Retzef Live bridge. This is view-only and does not control the computer.', inputSchema: {} }, async () => {
    const redisUrl = process.env.SERVER_KV_REST_API_URL;
    const redisToken = process.env.SERVER_KV_REST_API_TOKEN;
    if (!redisUrl || !redisToken) throw new Error('live_screen_unavailable');
    const response = await fetch((redisUrl.endsWith('/') ? redisUrl.slice(0, -1) : redisUrl), {
      method: 'POST',
      headers: { Authorization: `Bearer ${redisToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['GET', 'retzef:live:latest'])
    });
    if (!response.ok) throw new Error('live_screen_unavailable');
    const payload = await response.json() as { result?: string | null };
    if (!payload.result) throw new Error('live_screen_unavailable');
    const snapshot = JSON.parse(payload.result) as { image: string; capturedAt: string };
    if (!snapshot.image || !snapshot.capturedAt || Date.now() - Date.parse(snapshot.capturedAt) > 20_000) throw new Error('live_screen_unavailable');
    return { content: [{ type: 'image' as const, data: snapshot.image, mimeType: 'image/jpeg' as const }, { type: 'text' as const, text: `Latest shared screen snapshot captured at ${snapshot.capturedAt}. View-only; no desktop controls are available.` }] };
  });
  server.registerTool('get_site_info', { description: 'Get public static information about an allowlisted Retzef site.', inputSchema: { site } }, async ({ site }) => result({ site, ...staticSite(site) }));
  server.registerTool('get_updates', { description: 'Read public announcements or updates from one allowlisted Retzef site.', inputSchema: { site, board: z.enum(['announcements', 'updates']), limit: z.number().int().min(1).max(MAX_LIMIT).default(20) } }, async ({ site, board, limit }) => {
    const data = await siteJson<{ board: string; items: unknown[] }>(site, `/api/boards?board=${board}`);
    return result({ site, board, items: (data.items || []).slice(0, clampLimit(limit, MAX_LIMIT)) });
  });
  server.registerTool('search_site', { description: 'Search only public static content and public boards; never searches users or private data.', inputSchema: { site: z.union([site, z.literal('all')]), query: z.string().min(1).max(300), scope: scope.default('all') } }, async ({ site, query, scope }) => {
    const q = validateQuery(query); const sites: SiteId[] = site === 'all' ? [...SITE_IDS] : [site];
    const contentResults = scope === 'updates' ? [] : sites.flatMap(x => searchStatic(x, q));
    const updateResults: unknown[] = [];
    if (scope !== 'content') for (const x of sites) { try { const d = await siteJson<{ items?: any[] }>(x, '/api/boards?board=announcements'); for (const item of d.items || []) { const text = JSON.stringify(item); if (text.toLocaleLowerCase('he-IL').includes(q.toLocaleLowerCase('he-IL'))) updateResults.push({ site: x, source: 'updates', item }); } } catch (error) { updateResults.push({ site: x, source: 'updates', error: (error as Error).message }); } }
    return result({ query: q, scope, content_results: contentResults, update_results: updateResults });
  });
  server.registerTool('get_user_info', { description: 'Get the authenticated user profile only.', inputSchema: { site } }, async ({ site }) => { const user = requireUser(ctx, site); const data = await siteJson<{ profile?: Record<string, unknown> }>(site, '/api/profile', user); const p = data.profile || {}; return result({ site, profile: { username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl, role: p.role, age: p.age } }); });
  server.registerTool('get_price_info', { description: 'Read prices captured from the site static HTML; does not purchase.', inputSchema: { site } }, async ({ site }) => result({ site, prices: staticSite(site).prices, source_type: 'static_html' }));
  server.registerTool('get_retzef_days', { description: 'Calculate how many calendar days the Retzef group has existed since 2025-09-25.', inputSchema: {} }, async () => { const start = new Date(Date.UTC(2025, 8, 25)); const now = new Date(); const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())); const days = Math.floor((today.getTime() - start.getTime()) / 86_400_000) + 1; return result({ start_date: '2025-09-25', as_of: today.toISOString().slice(0, 10), days }); });
  server.registerTool('check_user_status', { description: 'Read the authenticated user status only.', inputSchema: { site } }, async ({ site }) => { const user = requireUser(ctx, site); const data = await siteJson<{ profile?: Record<string, unknown> }>(site, '/api/profile', user); const p = data.profile || {}; return result({ site, username: p.username, role: p.role || 'member', status: p.status || null, banned: p.banned === true, banReason: p.banned === true ? p.banReason || null : null }); });
  server.registerTool('check_word_day', { description: 'Return the daily word from the static site source, or null if absent.', inputSchema: { site } }, async ({ site }) => result({ site, daily_word: dailyWord(site) }));
  server.registerTool('check_user_inbox', { description: 'Read the authenticated user inbox only; no username parameter is accepted.', inputSchema: { site } }, async ({ site }) => { const user = requireUser(ctx, site); const data = await siteJson<{ messages?: unknown[] }>(site, '/api/chat?inbox=1', user); return result({ site, messages: data.messages || [] }); });
  server.registerTool('check_user_coins', { description: 'Read the authenticated user wallet balance only; never mutates the wallet.', inputSchema: { site } }, async ({ site }) => { const user = requireUser(ctx, site); const data = await siteJson<{ profile?: { wallet?: { balance?: number; transactions?: unknown[] } } }>(site, '/api/profile', user); return result({ site, username: user.username, balance: Number(data.profile?.wallet?.balance || 0), transactions: data.profile?.wallet?.transactions || [] }); });
  server.registerTool('check_buying_options', { description: 'Read public static buying options without creating orders or charging.', inputSchema: { site } }, async ({ site }) => result({ site, buying_options: staticSite(site).prices, source_type: 'static_html', purchase_performed: false }));
  server.registerTool('check_tabs', { description: 'List tabs found in the site DOM; active tab is not server-persisted.', inputSchema: { site } }, async ({ site }) => result({ site, tabs: staticSite(site).tabs, active_tab: null, active_tab_reason: 'not_persisted_server_side' }));
  server.registerTool('check_retzef_apps', { description: 'List only apps actually found in the site Apps section.', inputSchema: { site } }, async ({ site }) => result({ site, apps: staticSite(site).apps }));
}

export const TOOL_NAMES = ['get_live_screen','get_site_info','get_updates','search_site','get_user_info','get_price_info','get_retzef_days','check_user_status','check_word_day','check_user_inbox','check_user_coins','check_buying_options','check_tabs','check_retzef_apps'] as const;
