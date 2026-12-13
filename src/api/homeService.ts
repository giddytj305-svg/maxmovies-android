import { trpc, asArray } from './client';
import type { HomeData } from '../types';
export const homeService = {
  async home(): Promise<HomeData> {
    const d = await trpc<any>('moviebox.home', null);
    return { hero: asArray(d?.hero), sections: asArray(d?.sections) };
  },
};
