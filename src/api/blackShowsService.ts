import { searchService } from './searchService';
import { homeService } from './homeService';
import { cacheGet, cacheSet } from '../offline';
import type { Title } from '../types';

// Must-watch Black Shows (Max, 2026-12-19): fetch ALL data the API gives
// for this category, not just a few titles. Primary source is the real
// moviebox.home category section itself (every matching section, every
// item, deduped, API order preserved). It is then supplemented with a
// wide curated list of known Black-led series resolved through the real
// moviebox.search API on the phone — ONLY exact-title series results the
// API returns are added (cover/id/year all from the API, nothing faked).
// Cached 12h; offline falls back to the last verified list.
const CURATED = [
  'Power', 'Power Book II: Ghost', 'Power Book III: Raising Kanan',
  'Power Book IV: Force', 'Snowfall', 'BMF', 'Godfather of Harlem',
  'The Chi', 'Top Boy', 'Bel-Air', 'All American', 'All American: Homecoming',
  'Atlanta', 'Insecure', 'Queen Sugar', 'Empire', 'Abbott Elementary',
  'Black-ish', 'Harlem', 'P-Valley', 'Swagger', 'The Wire', 'Watchmen',
  'Lovecraft Country', 'Dear White People', 'Grown-ish',
  'The Fresh Prince of Bel-Air', 'Martin', 'Black Monday',
  'The Neighborhood', 'Bob Hearts Abishola', 'Them', 'Reasonable Doubt',
  'The Best Man: The Final Chapters', 'Run the World', 'The Ms. Pat Show',
  'The Upshaws', 'Family Reunion', 'Grand Crew', 'South Side',
  'A Black Lady Sketch Show', 'Woke', 'The Last O.G.', 'Twenties',
  'First Wives Club', 'Sistas', 'The Oval', 'All the Queen\'s Men',
  'The Family Business', 'Johnson', 'Kingdom Business', 'Black Lightning',
  'Naomi', 'Batwoman', 'Luke Cage', 'The Falcon and the Winter Soldier',
  'Moon Girl and Devil Dinosaur', 'The Proud Family: Louder and Prouder',
  'Young Love', 'Sanford and Son', 'The Jeffersons', 'Everybody Hates Chris',
  'The Bernie Mac Show', 'My Wife and Kids', 'The Parkers', 'Moesha',
  'Sister, Sister', 'Family Matters', 'A Different World', 'Living Single',
  'Girlfriends', 'The Game', 'Being Mary Jane', 'Greenleaf', 'Star',
  'Our Kind of People', 'Kings of Napa', 'Blood & Water', 'Savage Beauty',
  'The River', 'Generations: The Legacy', 'Skeem Saam', 'Uzalo', 'Isibaya',
  'The Queen', 'Gomora', 'DiepCity', 'I May Destroy You', 'Chewing Gum',
  'Dreaming Whilst Black', 'Boarders', 'Supacell', 'Champion', 'Small Axe',
  'Luther', 'Black Earth Rising', 'Guerrilla', 'Undercover', 'Famalam',
  'Black Ops', 'Queenie', 'The Vince Staples Show', 'Mr. & Mrs. Smith',
  'The Acolyte', 'Ironheart', 'Echo', 'The Equalizer', 'Found', 'The Irrational',
  'Will Trent', 'Cross', 'Alex Cross', 'The Madness', 'Beauty in Black',
  'Divorced Sistas', 'Miss Governor', 'She the People', 'Forever',
  'Government Cheese', 'Number One on the Call Sheet', 'Diarra from Detroit',
  'The Other Black Girl', 'Black Cake', 'Uncorked', 'Harlem', 'Insecure',
];
const CACHE_KEY = 'must-watch-black-shows-v2';
const CACHE_MS = 12 * 60 * 60 * 1000;
interface Cache { at: number; items: Title[] }
const norm = (s: string) => String(s ?? '')
  .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

async function categoryItems(): Promise<Title[]> {
  try {
    const home = await homeService.home();
    const out: Title[] = []; const seen = new Set<string>();
    for (const section of home.sections ?? []) {
      const t = norm(section.title);
      const isBlackShows = t.includes('black')
        && (t.includes('show') || t.includes('must watch') || t.includes('series'));
      if (!isBlackShows) continue;
      for (const item of section.items ?? []) {
        if (item?.id && !seen.has(item.id)) { seen.add(item.id); out.push(item); }
      }
    }
    return out;
  } catch { return []; }
}

async function resolveOne(name: string): Promise<Title | null> {
  try {
    for (let page = 1; page <= 2; page++) {
      const results = await searchService.search(name, page, 20);
      const exact = (results ?? []).filter(
        (r) => r?.id && r.isSeries && norm(r.title) === norm(name));
      const hit = exact.find((r) => r.cover && r.hasResource !== false)
        ?? exact.find((r) => r.cover) ?? exact[0] ?? null;
      if (hit) return hit;
      if (!results?.length) break;
    }
    return null;
  } catch { return null; }
}

export const blackShowsService = {
  async mustWatch(): Promise<Title[]> {
    const cached = await cacheGet<Cache>(CACHE_KEY);
    if (cached?.items?.length && Date.now() - cached.at < CACHE_MS) return cached.items;
    const found = new Map<string, Title>();
    for (const item of await categoryItems()) found.set(item.id, item);
    const categoryIds = new Set(found.keys());
    const haveTitles = new Set([...found.values()].map((i) => norm(i.title)));
    const todo = [...new Set(CURATED)].filter((n) => !haveTitles.has(norm(n)));
    let idx = 0;
    async function worker() {
      while (idx < todo.length) {
        const item = await resolveOne(todo[idx++]);
        if (item && !found.has(item.id)) found.set(item.id, item);
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    const order = new Map(CURATED.map((n, i) => [norm(n), i]));
    const items = [...found.values()].sort((a, b) => {
      const ac = categoryIds.has(a.id) ? 0 : 1;
      const bc = categoryIds.has(b.id) ? 0 : 1;
      if (ac !== bc) return ac - bc;
      if (ac === 0) return 0;
      return (order.get(norm(a.title)) ?? 999) - (order.get(norm(b.title)) ?? 999);
    });
    if (items.length) cacheSet(CACHE_KEY, { at: Date.now(), items } satisfies Cache);
    else if (cached?.items?.length) return cached.items;
    return items;
  },
};
