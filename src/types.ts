// Types based on ACTUAL probed Cinemax responses (see maxmovies-rebuild/API_SHAPES.md)
export interface Title {
  id: string; title: string; cover: string; backdrop: string;
  year: string; rating: string; description: string; genre: string;
  isSeries: boolean; hasResource: boolean; trailer?: string;
}
export interface HomeSection { title: string; comingSoon: boolean; items: Title[] }
export interface HomeData { hero: Title[]; sections: HomeSection[] }
export interface CastMember { staffId: string; name: string; character: string; avatar: string; detailPath: string; staffType: number }
export interface Season { season: number; maxEpisode: number }
export interface TitleDetail extends Title {
  detailPath: string; duration: string; contentRating: string; country: string;
  trailerUrl: string; genres: string[]; cast: CastMember[];
  seasons: Season[]; episodes: Record<string, unknown>; related: Title[];
}
export interface StreamSource { id: string; url: string; label: string; format: string; resolution: number; size: number; origin?: 'direct' | 'server' | 'local'; pool?: 'play' | 'download' | 'server'; headers?: Record<string, string>; authToken?: string }
export interface SubtitleTrack { url: string; code: string; language: string }
export interface PlaybackData { streams: StreamSource[]; subtitles: SubtitleTrack[]; maxResolution?: number; cookieNames?: string[] }
export interface LiveChannel { id: string; name: string; url: string; kind: string }
export interface Team { id: string; name: string; abbreviation: string; avatar: string; score: string }
export interface SportsMatch {
  id: string; status: string; statusLive: string; playType: string; playPath: string;
  league: string; leagueId: string; round: string; season: string; result: string;
  startTime: number; endTime: number; team1: Team; team2: Team;
  channels: unknown[]; highlights: unknown[]; replays: unknown[];
  live: boolean; ended: boolean; hasLiveVideo: boolean;
}
export interface SportsClip { id: string; title: string; url: string; cover: string; source: string; matchId: string; durationSec: number }
export interface SportsHome { events: unknown[]; matches: SportsMatch[]; highlights: SportsClip[]; replays: SportsClip[] }
export interface MusicItem { id: string; title: string; cover: string; detailPath: string; artist: string; genre: string; country: string; rating: string; releaseDate: string }
export interface Novel { id: string; title: string; cover: string; author: string; description: string; score: string; totalChapters: number; genres: string[]; detailPath: string }
export interface NovelChapter { id: string; number: number; title: string; fileUrl: string }
export interface NewsItem { id: string; href: string; title: string; summary: string; image: string; reads: string; age: string }
export interface AppUpdate { version: string; title: string; notes: string[]; url: string; available: boolean }

export interface ProgressEntry {
  id: string; title: string; cover: string; isSeries: boolean;
  season: number; episode: number; positionSec: number; durationSec: number; updatedAt: number;
}
export interface DownloadRecord {
  key: string; id: string; title: string; cover: string; season: number; episode: number;
  label: string; fileUri: string; detailPath?: string; sizeBytes: number; status: 'downloading'|'paused'|'completed'|'failed';
  progress: number; createdAt: number;
}
export interface ReadingProgress { novelId: string; title: string; cover: string; chapterNumber: number; updatedAt: number }
