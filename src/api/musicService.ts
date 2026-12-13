import { trpc, asArray } from './client';
import type { MusicItem } from '../types';
export const musicService = {
  search: async (keyword: string, page = 1): Promise<MusicItem[]> =>
    asArray(await trpc('music.search', { keyword, page })),
};
