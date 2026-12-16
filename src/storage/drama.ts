import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DramaSeries } from '../api/dramaDirect';

// Short Drama local library (2026-12-16): likes, following (saved
// series) and per-series episode progress, kept on-device only in
// its own module — the movie store / Continue Watching stay
// untouched, exactly like src/music.ts and src/storage/liveTv.ts.
//
// Following stores full series snapshots (capped) so the Following
// feed renders instantly and offline, even when a series is no
// longer in the fresh catalogue. Likes are ids only. Progress is
// one entry per series: the episode to resume and where in it.

export const DRAMA_LIKES_CAP = 500;
export const DRAMA_FOLLOWING_CAP = 200;
export const DRAMA_PROGRESS_CAP = 100;

const KEYS = {
  likes: 'maxmovies:dramaLikes',
  following: 'maxmovies:dramaFollowing',
  progress: 'maxmovies:dramaProgress',
  prefs: 'maxmovies:dramaPrefs',
};

export interface DramaProgress {
  seriesId: string;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface DramaPrefs {
  muted: boolean;
}

async function read<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
async function write(key: string, value: unknown) {
  try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

function cleanSeries(value: unknown): DramaSeries | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<DramaSeries>;
  const id = typeof item.id === 'string' ? item.id : '';
  const title = typeof item.title === 'string' ? item.title : '';
  if (!id || !title) return null;
  return {
    id,
    subjectId: typeof item.subjectId === 'string' && item.subjectId ? item.subjectId : id,
    title,
    cover: typeof item.cover === 'string' ? item.cover : '',
    backdrop: typeof item.backdrop === 'string' ? item.backdrop : '',
    year: typeof item.year === 'string' ? item.year : '',
    rating: typeof item.rating === 'string' ? item.rating : '',
    description: typeof item.description === 'string' ? item.description : '',
    genre: typeof item.genre === 'string' && item.genre ? item.genre : 'Short Drama',
    isSeries: true,
    hasResource: item.hasResource !== false,
    trailer: typeof item.trailer === 'string' ? item.trailer : undefined,
    detailPath: typeof item.detailPath === 'string' && item.detailPath ? item.detailPath : undefined,
    episodesTotal: typeof item.episodesTotal === 'number' && item.episodesTotal > 0
      ? item.episodesTotal : undefined,
    language: typeof item.language === 'string' ? item.language : undefined,
    tags: Array.isArray(item.tags) ? item.tags.filter((t) => typeof t === 'string') : [],
    source: item.source === 'server' || item.source === 'cache' ? item.source : 'phone',
  };
}

function cleanProgress(value: unknown): DramaProgress | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<DramaProgress>;
  if (typeof item.seriesId !== 'string' || !item.seriesId) return null;
  const episode = Math.floor(Number(item.episode));
  if (!Number.isFinite(episode) || episode < 1) return null;
  const season = Math.floor(Number(item.season));
  return {
    seriesId: item.seriesId,
    season: Number.isFinite(season) && season > 0 ? season : 1,
    episode,
    positionSec: Math.max(0, Number(item.positionSec) || 0),
    durationSec: Math.max(0, Number(item.durationSec) || 0),
    updatedAt: Number(item.updatedAt) || 0,
  };
}

export const dramaStore = {
  async getLikedIds(): Promise<string[]> {
    const list = await read<unknown>(KEYS.likes, []);
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((x): x is string => typeof x === 'string' && !!x))]
      .slice(0, DRAMA_LIKES_CAP);
  },
  /** Returns the new liked state plus the full liked-id list. */
  async toggleLike(id: string): Promise<{ liked: boolean; ids: string[] }> {
    const list = await dramaStore.getLikedIds();
    const liked = !list.includes(id);
    const ids = (liked ? [id, ...list] : list.filter((x) => x !== id))
      .slice(0, DRAMA_LIKES_CAP);
    await write(KEYS.likes, ids);
    return { liked, ids };
  },

  async getFollowing(): Promise<DramaSeries[]> {
    const list = await read<unknown>(KEYS.following, []);
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const output: DramaSeries[] = [];
    for (const entry of list) {
      const series = cleanSeries(entry);
      if (series && !seen.has(series.id)) {
        seen.add(series.id);
        output.push(series);
      }
    }
    return output.slice(0, DRAMA_FOLLOWING_CAP);
  },
  /** Returns the new following state plus the full following list. */
  async toggleFollowing(
    series: DramaSeries,
  ): Promise<{ following: boolean; list: DramaSeries[] }> {
    const current = await dramaStore.getFollowing();
    const exists = current.some((x) => x.id === series.id);
    const list = (exists
      ? current.filter((x) => x.id !== series.id)
      : [series, ...current]).slice(0, DRAMA_FOLLOWING_CAP);
    await write(KEYS.following, list);
    return { following: !exists, list };
  },

  async getProgress(): Promise<DramaProgress[]> {
    const list = await read<unknown>(KEYS.progress, []);
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const output: DramaProgress[] = [];
    for (const entry of list) {
      const progress = cleanProgress(entry);
      if (progress && !seen.has(progress.seriesId)) {
        seen.add(progress.seriesId);
        output.push(progress);
      }
    }
    return output.slice(0, DRAMA_PROGRESS_CAP);
  },
  /** One entry per series, newest first, capped. */
  async saveProgress(entry: DramaProgress): Promise<void> {
    const clean = cleanProgress({ ...entry, updatedAt: entry.updatedAt || Date.now() });
    if (!clean) return;
    const list = await dramaStore.getProgress();
    await write(
      KEYS.progress,
      [clean, ...list.filter((x) => x.seriesId !== clean.seriesId)]
        .slice(0, DRAMA_PROGRESS_CAP),
    );
  },
  async clearProgress(seriesId: string): Promise<void> {
    const list = await dramaStore.getProgress();
    await write(KEYS.progress, list.filter((x) => x.seriesId !== seriesId));
  },

  async getPrefs(): Promise<DramaPrefs> {
    const prefs = await read<Partial<DramaPrefs>>(KEYS.prefs, {});
    return { muted: prefs?.muted === true };
  },
  async setMuted(muted: boolean): Promise<void> {
    await write(KEYS.prefs, { muted } satisfies DramaPrefs);
  },
};
