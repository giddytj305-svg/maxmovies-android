import { trpc, asArray } from './client';
import type { Novel, NovelChapter } from '../types';
export const novelsService = {
  search: async (keyword: string): Promise<Novel[]> => asArray(await trpc('novels.search', { keyword })),
  chapters: async (novelId: string): Promise<NovelChapter[]> => asArray(await trpc('novels.chapters', { novelId })),
  chapter: (fileUrl: string): Promise<string> => trpc('novels.chapter', { fileUrl }),
};
