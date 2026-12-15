import { trpc, asArray } from './client';
import { cdnHeaders } from './media';
import type { PlaybackData } from '../types';
export const playbackService = {
  async playback(subjectId: string, detailPath: string, season = 0, episode = 0): Promise<PlaybackData> {
    const d = await trpc<any>('moviebox.playback', { subjectId, detailPath, season, episode });
    // Server streams carry the same Cinemax-exact CDN identity as
    // direct streams (fixed 123movienow Referer/Origin + Chrome 139
    // UA; see media.ts). Download-pool streams from the server get
    // Accept: */* as well.
    const streams = asArray<any>(d?.streams).map((st) => ({
      ...st,
      headers: cdnHeaders({ download: st?.pool === 'download' }),
    }));
    return { streams, subtitles: asArray(d?.subtitles) };
  },
};
