// Music (Day 2, 2026-12-16): genre chips, display helpers and the
// local-only music library (favorites, recently played, player prefs).
// Kept in its own module so the movie store/history stay untouched —
// music plays are NOT written into Continue Watching / watch history.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MusicItem } from './types';

// Kenya-relevant genre chips (reference music screen, reimplemented).
// Each chip is a music.search keyword — there is no genre endpoint.
export const MUSIC_GENRES = [
  'Afrobeats', 'Gospel', 'Amapiano', 'Hip Hop',
  'R&B', 'Bongo Flava', 'Reggae', 'Pop',
] as const;
export const DEFAULT_MUSIC_GENRE = 'Afrobeats';

export type MusicRepeatMode = 'off' | 'all' | 'one';
export type MusicEqPreset = 'flat' | 'bass' | 'vocal' | 'treble' | 'loud';
export interface MusicPrefs { shuffle: boolean; repeat: MusicRepeatMode; eq?: MusicEqPreset }

const KEYS = {
  favorites: 'maxmovies:musicFavorites',
  recent: 'maxmovies:musicRecent',
  prefs: 'maxmovies:musicPrefs',
};

async function read<T>(key: string, fallback: T): Promise<T> {
  try { const raw = await AsyncStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; }
  catch { return fallback; }
}
async function write(key: string, value: unknown) {
  try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/unavailable */ }
}

/** releaseDate arrives as e.g. "2024-05-01" or "2024"; show just the year. */
export function musicYear(item: Pick<MusicItem, 'releaseDate'>): string {
  const m = String(item.releaseDate ?? '').match(/\d{4}/);
  return m ? m[0] : '';
}

/** Artist is often empty (the title carries it) — fall back gracefully. */
export function musicArtistLine(item: MusicItem): string {
  return item.artist?.trim() || item.genre?.trim() || 'Music video';
}

/** genre • country • year, skipping whatever the provider left empty. */
export function musicMetaLine(item: MusicItem): string {
  return [item.genre, item.country, musicYear(item)]
    .map((s) => String(s ?? '').trim()).filter(Boolean).join('  •  ');
}

export const musicStore = {
  getFavorites: () => read<MusicItem[]>(KEYS.favorites, []),
  /** Returns the new favorites list (newest first). */
  async toggleFavorite(item: MusicItem): Promise<MusicItem[]> {
    const list = await musicStore.getFavorites();
    const exists = list.some((x) => x.id === item.id);
    const next = exists
      ? list.filter((x) => x.id !== item.id)
      : [item, ...list].slice(0, 200);
    await write(KEYS.favorites, next);
    return next;
  },
  getRecent: () => read<MusicItem[]>(KEYS.recent, []),
  async addRecent(item: MusicItem): Promise<MusicItem[]> {
    const list = await musicStore.getRecent();
    const next = [item, ...list.filter((x) => x.id !== item.id)].slice(0, 30);
    await write(KEYS.recent, next);
    return next;
  },
  async clearRecent() { await write(KEYS.recent, []); },
  getPrefs: () => read<MusicPrefs>(KEYS.prefs, { shuffle: false, repeat: 'off' }),
  setPrefs: (p: MusicPrefs) => write(KEYS.prefs, p),
};
