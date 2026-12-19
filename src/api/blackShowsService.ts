import { searchService } from './searchService';
import { cacheGet, cacheSet } from '../offline';
import type { Title } from '../types';

// Must-watch Black Shows (Max, 2026-12-19): a curated rail like For You.
// The Cinemax API has no Black-shows category/field, so each known
// Black-led series is looked up through the real moviebox.search API on
// the phone and ONLY an exact-title series result returned by the API is
// shown (cover/id/year all come from the API — nothing is hand-made).
// A title the catalogue does not carry simply does not appear.
// Verified approach 2026-12-19: search endpoint is 403 from datacenter
// IPs, so resolution happens on-device at runtime; results cached 12h.
const CURATED = [
  'Power', 'Power Book II: Ghost', 'Power Book III: Raising Kanan',
  'Power Book IV: Force', 'Snowfall', 'BMF', 'Godfather of Harlem',
  'The Chi', 'Top Boy', 'Bel-Air', 'All American', 'Atlanta',
  'Insecure', 'Queen Sugar', 'Empire', 'Abbott Elementary', 'Black-ish',
  'Harlem', 'P-Valley', 'Swagger', 'The Wire', 'Watchmen',
  'Lovecraft Country', 'Dear White People', 'Grown-ish',
  'The Fresh Prince of Bel-Air', 'Martin', 'Black Monday',
  'The Neighborhood', 'Bob Hearts Abishola', 'Them',
];
const CACHE_KEY = 'must-watch-black-shows-v1';
const CACHE_MS = 12 * 60 * 60 * 1000;

interface Cache { at: number; items: Title[] }

const norm = (s: string) => String(s ?? '')
  .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

async function resolveOne(name: string): Promise<Title | null> {
  try {
    const results = await searchService.search(name, 1, 12);
    const exact = (results ?? []).filter(
      (r) => r?.id && r.isSeries && norm(r.title) === norm(name),
    );
    // Prefer a playable entry with artwork; never invent a poster.
    return exact.find((r) => r.cover && r.hasResource !== false)
      ?? exact.find((r) => r.cover) ?? exact[0] ?? null;
  } catch { return null; }
}

export const blackShowsService = {
  async mustWatch(): Promise<Title[]> {
    const cached = await cacheGet<Cache>(CACHE_KEY);
    if (cached?.items?.length && Date.now() - cached.at < CACHE_MS) return cached.items;
    const found = new Map<string, Title>();
    let idx = 0;
    async function worker() {
      while (idx < CURATED.length) {
        const name = CURATED[idx++];
        const item = await resolveOne(name);
        if (item && !found.has(item.id)) found.set(item.id, item);
      }
    }
    // Gentle concurrency so the provider is not hammered.
    await Promise.all(Array.from({ length: 4 }, worker));
    const order = new Map(CURATED.map((n, i) => [norm(n), i]));
    const items = [...found.values()]
      .sort((a, b) => (order.get(norm(a.title)) ?? 99) - (order.get(norm(b.title)) ?? 99));
    if (items.length) cacheSet(CACHE_KEY, { at: Date.now(), items } satisfies Cache);
    else if (cached?.items?.length) return cached.items; // offline: last verified list
    return items;
  },
};
