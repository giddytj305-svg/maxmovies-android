import AsyncStorage from '@react-native-async-storage/async-storage';

// Live TV favourites + recently watched channels, kept on-device only.
// Channel ids are the stable catalogue/server ids, so a favourite survives
// catalogue reordering and server merges.
const FAVOURITES_KEY = 'maxmovies:liveFavourites';
const RECENT_KEY = 'maxmovies:liveRecent';
const RECENT_CAP = 12;

export interface RecentLiveChannel { id: string; watchedAt: number }

async function readIds(key: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}
async function write(key: string, value: unknown) {
  try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

export const liveTvStore = {
  getFavourites: () => readIds(FAVOURITES_KEY),
  /** Returns the new favourite state for the channel. */
  async toggleFavourite(id: string): Promise<boolean> {
    const list = await liveTvStore.getFavourites();
    const exists = list.includes(id);
    await write(FAVOURITES_KEY, exists ? list.filter((x) => x !== id) : [id, ...list]);
    return !exists;
  },
  async getRecent(): Promise<RecentLiveChannel[]> {
    try {
      const raw = await AsyncStorage.getItem(RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((x) => x && typeof x.id === 'string')
        .map((x) => ({ id: x.id, watchedAt: Number(x.watchedAt) || 0 }))
        .slice(0, RECENT_CAP);
    } catch { return []; }
  },
  async recordRecent(id: string): Promise<RecentLiveChannel[]> {
    const list = await liveTvStore.getRecent();
    const next = [{ id, watchedAt: Date.now() }, ...list.filter((x) => x.id !== id)].slice(0, RECENT_CAP);
    await write(RECENT_KEY, next);
    return next;
  },
};
