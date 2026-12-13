import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Title, ProgressEntry, DownloadRecord, ReadingProgress } from '../types';
import type { ThemeMode } from '../theme';

const KEYS = {
  myList: 'maxmovies:myList', progress: 'maxmovies:progress', history: 'maxmovies:history',
  theme: 'maxmovies:theme', downloads: 'maxmovies:downloads', reading: 'maxmovies:reading',
  readerFont: 'maxmovies:readerFont',
};
async function read<T>(key: string, fallback: T): Promise<T> {
  try { const raw = await AsyncStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; }
  catch { return fallback; }
}
async function write(key: string, value: unknown) {
  try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/unavailable */ }
}

export const store = {
  getTheme: () => read<ThemeMode>(KEYS.theme, 'dark'),
  setTheme: (m: ThemeMode) => write(KEYS.theme, m),
  getMyList: () => read<Title[]>(KEYS.myList, []),
  async toggleMyList(item: Title): Promise<boolean> {
    const list = await store.getMyList();
    const exists = list.some((x) => x.id === item.id);
    await write(KEYS.myList, exists ? list.filter((x) => x.id !== item.id) : [item, ...list]);
    return !exists;
  },
  getProgress: () => read<ProgressEntry[]>(KEYS.progress, []),
  async saveProgress(entry: ProgressEntry) {
    const list = await store.getProgress();
    const rest = list.filter((x) => !(x.id === entry.id && x.season === entry.season && x.episode === entry.episode));
    // finished (>95%) drops out of Continue Watching
    const done = entry.durationSec > 0 && entry.positionSec / entry.durationSec > 0.95;
    await write(KEYS.progress, done ? rest : [entry, ...rest].slice(0, 50));
  },
  getHistory: () => read<ProgressEntry[]>(KEYS.history, []),
  async addHistory(entry: ProgressEntry) {
    const list = await store.getHistory();
    await write(KEYS.history, [entry, ...list.filter((x) => x.id !== entry.id)].slice(0, 100));
  },
  async clearHistory() { await write(KEYS.history, []); await write(KEYS.progress, []); },
  getDownloads: () => read<DownloadRecord[]>(KEYS.downloads, []),
  setDownloads: (d: DownloadRecord[]) => write(KEYS.downloads, d),
  getReading: () => read<ReadingProgress[]>(KEYS.reading, []),
  async saveReading(entry: ReadingProgress) {
    const list = await store.getReading();
    await write(KEYS.reading, [entry, ...list.filter((x) => x.novelId !== entry.novelId)].slice(0, 50));
  },
  getReaderFont: () => read<number>(KEYS.readerFont, 17),
  setReaderFont: (n: number) => write(KEYS.readerFont, n),
};
