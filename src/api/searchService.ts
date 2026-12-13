import { trpc, asArray } from './client';
import type { Title } from '../types';
export const searchService = {
  search: async (keyword: string, page = 1, perPage = 20): Promise<Title[]> =>
    asArray(await trpc('moviebox.search', { keyword, page, perPage })),
};
