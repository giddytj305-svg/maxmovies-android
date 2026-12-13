import type { Title, Novel, NewsItem, LiveChannel, SportsMatch, SportsClip, CastMember } from './types';
export type RootStackParamList = {
  Tabs: undefined;
  Details: { id: string; title?: string };
  CastProfile: { member: CastMember; fromTitleId?: string; fromTitle?: string };
  Player: {
    id?: string; detailPath?: string; title: string; cover?: string; isSeries?: boolean;
    season?: number; episode?: number; maxEpisode?: number;
    directUrl?: string; localUri?: string; resumeSec?: number;
  };
  SectionList: { sectionTitle: string };
  Catalog: { kind: 'movies' | 'series' | 'trending' };
  Search: undefined;
  LiveTV: undefined;
  Sports: undefined;
  Music: undefined;
  Novels: undefined;
  NovelChapters: { novel: Novel };
  Reader: { novel: Novel; chapterNumber: number };
  News: undefined;
  NewsArticle: { item: NewsItem };
  Downloads: undefined;
  MyList: undefined;
  History: undefined;
  Profile: undefined;
  Settings: undefined;
  LivePlayer: { channel: LiveChannel };
  SportsPlayer: { match?: SportsMatch; clip?: SportsClip };
};
