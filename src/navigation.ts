import type { Title, Novel, NewsItem, LiveChannel, SportsMatch, SportsFeedEvent, SportsClip, StreamSource, CastMember, QualityPreference, DownloadKind, MusicItem } from './types';
import type { DramaSeries } from './api/dramaDirect';
import type { OfflineDramaEpisode } from './screens/OfflineDramaScreen';
export type RootStackParamList = {
  Tabs: { screen?: string } | undefined;
  NotificationCenter: undefined;
  Details: { id: string; title?: string; downloadKind?: DownloadKind };
  CastProfile: { member: CastMember; fromTitleId?: string; fromTitle?: string };
  Player: {
    id?: string; detailPath?: string; title: string; cover?: string; isSeries?: boolean;
    season?: number; episode?: number; maxEpisode?: number;
    directUrl?: string; localUri?: string; resumeSec?: number;
    // Pre-resolved sources (sports live/clips): played in order with
    // invisible failover, capped at 10 attempts.
    directSources?: StreamSource[];
    // Live mode (Live TV / sports): live HLS chrome (no seek bar) and
    // the channel category shown next to the LIVE badge. Playlist
    // failover travels via directSources above.
    live?: boolean; liveCategory?: string; liveChannelId?: string;
    preferredQuality?: QualityPreference; downloadKind?: DownloadKind; downloadKey?: string;
  };
  SectionList: { sectionTitle: string };
  Hollywood: undefined;
  Categories: undefined;
  Catalog: { kind: 'movies' | 'series' | 'trending' };
  Search: undefined;
  LiveTV: undefined;
  Sports: undefined;
  Music: undefined;
  MusicPlayer: { queue: MusicItem[]; index: number; queueTitle?: string };
  // Short Drama vertical feed (stack screen over the tabs, like Music).
  // Deep link maxmovies://drama/<id> supplies id only; Home/search pass
  // the series snapshot too so the first page paints without a lookup.
  Drama: { id?: string; episode?: number; series?: DramaSeries } | undefined;
  // Downloaded drama folder playback: portrait full-screen vertical.
  OfflineDrama: { title: string; cover?: string; episodes: OfflineDramaEpisode[]; index: number };
  Novels: undefined;
  NovelChapters: { novel: Novel };
  Reader: { novel: Novel; chapterNumber: number };
  News: undefined;
  NewsArticle: { item: NewsItem };
  MyList: undefined;
  History: undefined;
  Profile: undefined;
  Settings: undefined;
  LivePlayer: { channel: LiveChannel };
  SportsMatch: { match?: SportsMatch; event?: SportsFeedEvent };
  SportsClips: undefined;
  SportsClip: { clip: SportsClip };
  SportsLeague: { league?: string };
};
