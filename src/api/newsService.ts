import { trpc } from './client';
import type { NewsItem } from '../types';

// Max (2026-12-16): news is summary-only inside MaxMovies. The external
// publisher referral ("Read Full Article") is disabled completely, so the
// href is stripped here — no screen can accidentally open it.
export const newsService = {
  list: async (): Promise<NewsItem[]> => {
    const raw = await trpc('news.list', null);
    const items = Array.isArray(raw) ? raw : [];
    return items.map((item: NewsItem) => ({ ...item, href: '' }));
  },
};
