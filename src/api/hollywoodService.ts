import { homeService } from './homeService';
import { movieService } from './movieService';
import { cacheGet, cacheSet } from '../offline';
import type { Title } from '../types';

// Hollywood category, built ONLY from real Cinemax API data (probed
// 2026-12-18): the API has no Hollywood section and no language field,
// and search "Hollywood" returns the literal series plus fallback
// titles — not a category. What the API does have is a reliable
// `country` field on moviebox.detail (e.g. "United States", "Nigeria",
// "Korea"). So candidates come from home sections + trending
// (Nollywood / K-Drama / C-Drama / Anime / BL / Short Drama sections
// excluded up front), then each candidate is verified against its
// detail country and only United States titles are kept. Nothing is
// mocked or hand-listed; if the API data changes, this follows it.
const EXCLUDE_SECTION = /nollywood|k-?drama|c-?drama|anime|bl story|short\s*drama/i;
const CACHE_KEY = 'hollywood-v1';
const CACHE_MS = 12 * 60 * 60 * 1000;
const MAX_CANDIDATES = 80;

interface HollywoodCache { at: number; items: Title[] }

async function verifyUs(candidates: Title[]): Promise<Title[]> {
  const kept: Title[] = [];
  let idx = 0;
  async function worker() {
    while (idx < candidates.length) {
      const item = candidates[idx++];
      try {
        const d = await movieService.detail(item.id);
        const country = String(d?.country ?? '');
        if (/united states|\busa\b/i.test(country)) kept.push(item);
      } catch { /* unverifiable title is left out, never guessed in */ }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  // Preserve candidate order (home/trending prominence), not finish order.
  const order = new Map(candidates.map((c, i) => [c.id, i]));
  return kept.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export const hollywoodService = {
  async hollywood(): Promise<Title[]> {
    const cached = await cacheGet<HollywoodCache>(CACHE_KEY);
    if (cached?.items?.length && Date.now() - cached.at < CACHE_MS) return cached.items;
    const [home, trending1, trending2] = await Promise.all([
      homeService.home(),
      movieService.trending(1, 20).catch(() => [] as Title[]),
      movieService.trending(2, 20).catch(() => [] as Title[]),
    ]);
    const seen = new Set<string>();
    const candidates: Title[] = [];
    const add = (items: Title[]) => {
      for (const i of items ?? []) {
        if (i?.id && !seen.has(i.id)) { seen.add(i.id); candidates.push(i); }
      }
    };
    add(home.hero ?? []);
    for (const s of home.sections ?? []) {
      if (!EXCLUDE_SECTION.test(s.title ?? '')) add(s.items ?? []);
    }
    add(trending1); add(trending2);
    const items = await verifyUs(candidates.slice(0, MAX_CANDIDATES));
    if (items.length) cacheSet(CACHE_KEY, { at: Date.now(), items } satisfies HollywoodCache);
    else if (cached?.items?.length) return cached.items; // offline: last verified list
    return items;
  },
};
