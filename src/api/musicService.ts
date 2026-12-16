import { trpc, asArray } from './client';
import type { MusicItem } from '../types';

// Only music procedure that exists: music.search {keyword, page}
// (provider subject search, subjectType=6, 24 per page). No charts /
// albums / artist / queue / lyrics endpoints — genre chips and search
// are both just keywords, and playback resolves via moviebox.detail +
// the Cinemax-exact playback path, same as movies (PRODUCTION_PLAN §7.1).
function normalize(raw: any): MusicItem {
  const s = (v: unknown) => (v == null ? '' : String(v));
  return {
    id: s(raw?.id), title: s(raw?.title), cover: s(raw?.cover),
    detailPath: s(raw?.detailPath), artist: s(raw?.artist),
    genre: s(raw?.genre), country: s(raw?.country),
    rating: s(raw?.rating), releaseDate: s(raw?.releaseDate),
  };
}
export const musicService = {
  search: async (keyword: string, page = 1): Promise<MusicItem[]> =>
    asArray(await trpc('music.search', { keyword, page }))
      .map(normalize)
      .filter((m) => m.id && m.title),
};
