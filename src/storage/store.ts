import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Title, ProgressEntry, DownloadRecord, DownloadSettings, ReadingProgress, Novel, NovelBookmark, ReaderPrefs, QualityPreference, DiagnosticsRecord, AppNotification, NotificationSettings } from '../types';
import type { ThemeMode } from '../theme';

const KEYS = {
  myList: 'maxmovies:myList', progress: 'maxmovies:progress', history: 'maxmovies:history',
  theme: 'maxmovies:theme', downloads: 'maxmovies:downloads', reading: 'maxmovies:reading',
  readerFont: 'maxmovies:readerFont', readerPrefs: 'maxmovies:readerPrefs', novelBookmarks: 'maxmovies:novelBookmarks', quality: 'maxmovies:quality',
  downloadSettings: 'maxmovies:downloadSettings',
  diagnostics: 'maxmovies:lastDiagnostics',
  notifications: 'maxmovies:notifications',
  notificationSettings: 'maxmovies:notificationSettings',
  recentSearches: 'maxmovies:recentSearches',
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
  getDownloadSettings: () => read<DownloadSettings>(KEYS.downloadSettings,
    { quality: 480, wifiOnly: false, autoDeleteWatched: false }),
  setDownloadSettings: (s: DownloadSettings) => write(KEYS.downloadSettings, s),
  getReading: () => read<ReadingProgress[]>(KEYS.reading, []),
  async saveReading(entry: ReadingProgress) {
    const list = await store.getReading();
    await write(KEYS.reading, [entry, ...list.filter((x) => x.novelId !== entry.novelId)].slice(0, 50));
  },
  getReaderFont: () => read<number>(KEYS.readerFont, 17),
  setReaderFont: (n: number) => write(KEYS.readerFont, n),
  async getReaderPrefs(): Promise<ReaderPrefs> {
    const prefs = await read<ReaderPrefs | null>(KEYS.readerPrefs, null);
    if (prefs && ['paper', 'sepia', 'dark'].includes(prefs.theme)) {
      return { theme: prefs.theme, fontSize: Math.min(26, Math.max(13, prefs.fontSize || 17)) };
    }
    // Migrate the older standalone font-size preference.
    return { theme: 'dark', fontSize: await store.getReaderFont() };
  },
  async setReaderPrefs(prefs: ReaderPrefs) {
    await write(KEYS.readerPrefs, prefs);
    await write(KEYS.readerFont, prefs.fontSize);
  },
  getNovelBookmarks: () => read<NovelBookmark[]>(KEYS.novelBookmarks, []),
  async toggleNovelBookmark(novel: Novel): Promise<boolean> {
    const list = await store.getNovelBookmarks();
    const exists = list.some((x) => x.novel.id === novel.id);
    await write(KEYS.novelBookmarks,
      exists ? list.filter((x) => x.novel.id !== novel.id)
             : [{ novel, updatedAt: Date.now() }, ...list].slice(0, 100));
    return !exists;
  },
  getQuality: () => read<QualityPreference>(KEYS.quality, 'auto'),
  setQuality: (q: QualityPreference) => write(KEYS.quality, q),
  getDiagnostics: () => read<DiagnosticsRecord | null>(KEYS.diagnostics, null),
  setDiagnostics: (d: DiagnosticsRecord) => write(KEYS.diagnostics, d),
  clearDiagnostics: () => write(KEYS.diagnostics, null),
  getNotifications: () => read<AppNotification[]>(KEYS.notifications, []),
  setNotifications: (n: AppNotification[]) => write(KEYS.notifications, n),
  getNotificationSettings: () => read<NotificationSettings>(KEYS.notificationSettings,
    { updates: true, downloads: true, trending: true, system: true }),
  setNotificationSettings: (s: NotificationSettings) => write(KEYS.notificationSettings, s),
  getRecentSearches: () => read<string[]>(KEYS.recentSearches, []),
  async addRecentSearch(term: string): Promise<string[]> {
    const clean = term.trim();
    if (clean.length < 2) return store.getRecentSearches();
    const list = await store.getRecentSearches();
    const next = [clean, ...list.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
    await write(KEYS.recentSearches, next);
    return next;
  },
  async clearRecentSearches() { await write(KEYS.recentSearches, []); },
};
