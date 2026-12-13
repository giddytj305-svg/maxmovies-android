import { trpc, asArray } from './client';
import type { SportsHome } from '../types';
export const sportsService = {
  async home(): Promise<SportsHome> {
    const d = await trpc<any>('sports.home', null);
    return { events: asArray(d?.events), matches: asArray(d?.matches), highlights: asArray(d?.highlights), replays: asArray(d?.replays) };
  },
  // Returns [] when no source is resolved (observed in probing).
  channels: async (link: string): Promise<any[]> => asArray(await trpc('sports.channels', { link })),
};
