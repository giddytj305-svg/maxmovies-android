import { trpc, asArray } from './client';
import type { LiveChannel } from '../types';
export const liveTvService = {
  channels: async (): Promise<LiveChannel[]> => {
    const d = await trpc<any>('liveTv.channels', null);
    return asArray(d?.channels);
  },
};
