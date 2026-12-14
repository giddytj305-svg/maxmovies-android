import { trpc, asArray } from './client';
import { cdnHeaders } from './media';
import type { PlaybackData } from '../types';
export const playbackService = {
  async playback(subjectId: string, detailPath: string, season = 0, episode = 0): Promise<PlaybackData> {
    const d = await trpc<any>('moviebox.playback', { subjectId, detailPath, season, episode });
    // Server streams probed 2026-12-14: {id,label,format,resolution,size,url},
    // no signCookie/signHeaderKey. Still attach the web-player identity
    // (detail-page Referer on moviebox.ph + Chrome UA) and any sign fields
    // if a future response populates them — same CDN headers as direct.
    const streams = asArray<any>(d?.streams).map((st) => ({
      ...st,
      headers: cdnHeaders('moviebox.ph', detailPath, st, st?.url ?? ''),
    }));
    return { streams, subtitles: asArray(d?.subtitles) };
  },
};
