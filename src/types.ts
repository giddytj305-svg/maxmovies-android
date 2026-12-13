export type TitleItem = {
  id: string;
  title: string;
  cover?: string;
  poster?: string;
  backdrop?: string;
  year?: string;
  rating?: string;
  isSeries?: boolean;
  hasResource?: boolean;
  description?: string;
  genres?: string[];
  seasons?: Season[];
};
export type Season = { season: number; episodes?: Episode[]; episodeCount?: number };
export type Episode = { episode: number; title?: string };
export type StreamSource = {
  id?: string;
  url: string;
  label?: string;
  quality?: string;
  format?: string;
  resolution?: number | string;
  size?: number;
  downloadable?: boolean;
};
export type SubtitleTrack = { id?: string; url: string; language?: string; label?: string };
export type PlaybackData = {
  id: string;
  title?: string;
  isSeries?: boolean;
  season?: number;
  episode?: number;
  streams: StreamSource[];
  subtitles: SubtitleTrack[];
};
export type HomeData = { hero: TitleItem[]; sections: { title: string; items: TitleItem[] }[] };
export type DownloadRecord = {
  id: string; title: string; url: string; localUri?: string; quality?: string;
  size?: number; status: 'queued' | 'downloading' | 'done' | 'failed'; createdAt: number;
};
