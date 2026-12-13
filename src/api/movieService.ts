import { trpc, asArray } from './client';
import type { Title, TitleDetail } from '../types';
export const movieService = {
  trending: async (page = 1, perPage = 20): Promise<Title[]> =>
    asArray(await trpc('moviebox.trending', { page, perPage })),
  detail: (subjectId: string): Promise<TitleDetail> =>
    trpc('moviebox.detail', { subjectId }),
};
