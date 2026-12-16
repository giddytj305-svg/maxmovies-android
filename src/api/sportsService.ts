import { trpc, asArray } from './client';
import type { SportsFeedEvent, SportsHome, SportsMatch, SportsMatchGroup } from '../types';

// Sports endpoints (live-probed shapes in maxmovies-rebuild/API_SHAPES.md,
// procedures in the reference server router):
// - sports.home        matches + highlights + replays + stream-feed events
// - sports.dayMatches  fixtures for a day, already grouped by league
// - sports.matchDetail one match, fresher than the list copy
// - sports.events      stream-feed events on their own
// - sports.channels    channels for a feed event's `links` channel file.
//   It does NOT take a match playPath — passing one returned [] / timed
//   out in probing, which is why the old Sports screen never played a
//   match. Match streams come from match.channels / match.playPath, or
//   from the matching feed event via sports.channels (sportsDirect.ts).
export const sportsService = {
  async home(): Promise<SportsHome> {
    const d = await trpc<any>('sports.home', null);
    return {
      events: asArray(d?.events),
      matches: asArray(d?.matches),
      highlights: asArray(d?.highlights),
      replays: asArray(d?.replays),
    };
  },
  async dayMatches(startTime: number, endTime: number): Promise<SportsMatchGroup[]> {
    const groups = asArray<any>(await trpc('sports.dayMatches', { startTime, endTime }));
    return groups
      .map((g) => ({
        league: String(g?.league ?? ''),
        leagueId: String(g?.leagueId ?? ''),
        matches: asArray<SportsMatch>(g?.matches),
      }))
      .filter((g) => g.matches.length > 0);
  },
  async matchDetail(matchId: string): Promise<SportsMatch | null> {
    if (!matchId) return null;
    const d = await trpc<any>('sports.matchDetail', { matchId });
    return d && typeof d === 'object' && d.id ? (d as SportsMatch) : null;
  },
  events: async (): Promise<SportsFeedEvent[]> =>
    asArray<SportsFeedEvent>(await trpc('sports.events', null)),
  // Raw channel rows; sportsDirect.normalizeChannels validates/orders them.
  // Returns [] when the feed lists no playable channels for the event.
  channels: async (link: string): Promise<unknown[]> =>
    link ? asArray(await trpc('sports.channels', { link })) : [],
};
