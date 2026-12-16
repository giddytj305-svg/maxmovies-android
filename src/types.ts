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
// Live TV categories, Kenya first (Day 2). Server channels arrive with no
// category/logo, so liveTvService infers the category from the name and
// the grid falls back to an initials avatar when there is no logo.
export type LiveCategory =
  | 'Kenya' | 'Africa' | 'News' | 'Sports' | 'Movies' | 'Music' | 'Kids'
  | 'Documentary' | 'Gospel' | 'Entertainment' | 'Family' | 'General';
export interface LiveChannel {
  id: string; name: string; url: string; kind: string;
  category?: LiveCategory;
  logo?: string;
  // Extra playlist URLs for the same channel (e.g. a server copy of a
  // bundled channel). The player tries them in order if the first fails.
  // Any URL may carry a "|Header=value" suffix — see api/media.ts.
  alternates?: string[];
}
export interface Team { id: string; name: string; abbreviation: string; avatar: string; score: string }
export interface SportsMatch {
  id: string; status: string; statusLive: string; playType: string; playPath: string;
  league: string; leagueId: string; round: string; season: string; result: string;
  startTime: number; endTime: number; team1: Team; team2: Team;
  channels: SportsChannel[]; highlights: SportsClip[]; replays: SportsClip[];
  live: boolean; ended: boolean; hasLiveVideo: boolean;
}
export interface SportsClip { id: string; title: string; url: string; cover: string; source: string; matchId: string; durationSec: number }
/** One playable (or DRM-locked) live channel, as returned by
 *  sports.channels / embedded in a match. `url` may carry a
 *  "|Header=Value&…" suffix — sportsDirect.ts parses it, the UI never
 *  shows it. `alive` is the server/phone playlist-probe result:
 *  true = answered, false = probe failed (still offered, a probe can
 *  be refused where the phone plays), null = not probed. */
export interface SportsChannel {
  name: string; url: string; tag?: string;
  scheme?: string; api?: string; tokenApi?: string;
  drm?: boolean; alive?: boolean | null;
}
/** Stream-feed event from sports.home / sports.events. `links` is the
 *  channel-file link sports.channels expects (NOT a match playPath). */
export interface SportsFeedEvent {
  id: string; category: string; name: string;
  teamA: string; teamB: string; teamAFlag: string; teamBFlag: string;
  logo: string; date: string; time: string; endDate: string; endTime: string;
  links: string; linkNames: string[]; streamCount: number;
  startMs: number; endMs: number; live: boolean; ended: boolean;
}
export interface SportsMatchGroup { league: string; leagueId: string; matches: SportsMatch[] }
export interface SportsHome { events: SportsFeedEvent[]; matches: SportsMatch[]; highlights: SportsClip[]; replays: SportsClip[] }
export interface MusicItem { id: string; title: string; cover: string; detailPath: string; artist: string; genre: string; country: string; rating: string; releaseDate: string }
export interface Novel { id: string; title: string; cover: string; author: string; description: string; score: string; totalChapters: number; genres: string[]; detailPath: string }
export interface NovelChapter { id: string; number: number; title: string; fileUrl: string }
// href is stripped by newsService (Max: no external read-more referral).
export interface NewsItem { id: string; href: string; title: string; summary: string; image: string; reads: string; age: string }
export interface AppUpdate { version: string; title: string; notes: string[]; url: string; available: boolean; mandatory?: boolean }

export interface ProgressEntry {
  id: string; title: string; cover: string; isSeries: boolean;
  season: number; episode: number; positionSec: number; durationSec: number; updatedAt: number;
}
export type DownloadKind = 'movie' | 'series' | 'music' | 'drama';
export interface DownloadRecord {
  key: string; id: string; title: string; cover: string; season: number; episode: number;
  // Older records have no kind; downloads.ts infers movie/series for them.
  kind?: DownloadKind;
  label: string; fileUri: string; detailPath?: string; sizeBytes: number;
  status: 'downloading'|'paused'|'completed'|'failed';
  progress: number; createdAt: number;
  downloadedBytes?: number; speedBytesPerSec?: number; quality?: number;
  updatedAt?: number; completedAt?: number; watchedAt?: number;
  pauseReason?: 'user' | 'wifi';
}
export interface DownloadSettings {
  quality: QualityPreference;
  wifiOnly: boolean;
  autoDeleteWatched: boolean;
}
// User-facing stream quality choice (Details picker / Settings default).
// 'auto' = best available within the provider cap; a number is a
// preference — if that exact quality is unavailable the nearest
// available quality plays silently.
export type QualityPreference = 'auto' | 360 | 480 | 720;
export const QUALITY_OPTIONS: { value: QualityPreference; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 360, label: '360p' },
  { value: 480, label: '480p' },
  { value: 720, label: '720p' },
];
// Last playback diagnostics, kept for Settings > Diagnostics only.
// Never shown in the normal player UI (Max, 2026-12-16).
export interface DiagnosticsRecord {
  text: string; savedAt: number;
  streamUrl?: string; downloadUrl?: string; providerUrl?: string;
}
export interface ReadingProgress {
  novelId: string; title: string; cover: string; chapterNumber: number; updatedAt: number;
  // Snapshot fields (added Novels polish) let Continue Reading reopen the
  // book directly. Optional so older stored entries still load.
  author?: string; totalChapters?: number; novel?: Novel;
}
export interface NovelBookmark { novel: Novel; updatedAt: number }
export type ReaderTheme = 'paper' | 'sepia' | 'dark';
export interface ReaderPrefs { theme: ReaderTheme; fontSize: number }

// Notification Center (Max, 2026-12-16): local inbox fed by update checks,
// download events, a daily trending digest and system notices. No server
// push yet — entries are created on-device when events happen / app opens.
export type NotificationCategory = 'update' | 'download' | 'trending' | 'system';
export interface AppNotification {
  id: string;
  // Stable key so the same event (same update version, same download,
  // same day's digest) never lands in the inbox twice.
  dedupeKey?: string;
  category: NotificationCategory;
  title: string;
  body: string;
  image?: string;
  createdAt: number;
  read: boolean;
  action?:
    | { type: 'update'; version?: string }
    | { type: 'downloads' }
    | { type: 'details'; titleId: string; title?: string }
    | { type: 'none' };
}
export interface NotificationSettings {
  updates: boolean;
  downloads: boolean;
  trending: boolean;
  system: boolean;
}
