import { trpc, asArray } from './client';
import type { PlaybackData } from '../types';
export const playbackService = {
  async playback(subjectId: string, detailPath: string, season = 0, episode = 0): Promise<PlaybackData> {
    const d = await trpc<any>('moviebox.playback', { subjectId, detailPath, season, episode });
    return { streams: asArray(d?.streams), subtitles: asArray(d?.subtitles) };
  },
};
