import { trpc, asArray } from './client';
import type { NewsItem } from '../types';
export const newsService = {
  list: async (): Promise<NewsItem[]> => asArray(await trpc('news.list', null)),
};
