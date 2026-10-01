import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SiteId } from './config.js';

type StaticSite = {
  name: string; kind: string; description: string; title: string;
  tabs: Array<{ id: string; name: string }>;
  entries: Array<{ id: string; text: string }>;
  prices: Array<{ name: string; price: number; label?: string; source_type: 'static_html' }>;
  apps: Array<{ name: string; description: string; url: string | null }>;
  daily_words: Array<[string, string]>;
  daily_word_date_present: boolean;
};

const snapshot = JSON.parse(readFileSync(fileURLToPath(new URL('../data/sites.json', import.meta.url)), 'utf8')) as Record<SiteId, StaticSite>;

export function staticSite(site: SiteId): StaticSite { return snapshot[site]; }
export function allStaticSites(): Record<SiteId, StaticSite> { return snapshot; }

export function searchStatic(site: SiteId, query: string): Array<{ site: SiteId; source: 'content'; id: string; snippet: string }> {
  const needle = query.toLocaleLowerCase('he-IL');
  return staticSite(site).entries.filter(x => x.text.toLocaleLowerCase('he-IL').includes(needle)).map(x => ({ site, source: 'content', id: x.id, snippet: x.text.slice(0, 500) }));
}

export function dailyWord(site: SiteId, date = new Date()): { english: string; hebrew: string; date: string } | null {
  const data = staticSite(site);
  if (!data.daily_word_date_present || !data.daily_words.length) return null;
  const start = new Date(date.getFullYear(), 0, 1);
  const day = Math.floor((date.getTime() - start.getTime()) / 86_400_000);
  const word = data.daily_words[((day % data.daily_words.length) + data.daily_words.length) % data.daily_words.length];
  return { english: word[0], hebrew: word[1], date: date.toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric' }) };
}
