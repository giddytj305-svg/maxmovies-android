import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DownloadRecord, TitleItem } from '../types';

const MY_LIST = 'maxmovies:myList';
const DOWNLOADS = 'maxmovies:downloads';
const PROGRESS = 'maxmovies:progress';

async function read<T>(key: string, fallback: T): Promise<T> {
  try { const raw = await AsyncStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; }
  catch { return fallback; }
}
async function write(key: string, value: unknown) {
  try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch {}
}
export const store = {
  async getMyList(): Promise<TitleItem[]> { return read(MY_LIST, []); },
  async toggleMyList(item: TitleItem): Promise<TitleItem[]> {
    const list = await this.getMyList();
    const exists = list.some((t) => t.id === item.id);
    const next = exists ? list.filter((t) => t.id !== item.id) : [item, ...list];
    await write(MY_LIST, next); return next;
  },
  async getDownloads(): Promise<DownloadRecord[]> { return read(DOWNLOADS, []); },
  async saveDownloads(list: DownloadRecord[]) { await write(DOWNLOADS, list); },
  async saveProgress(id: string, seconds: number) {
    const all = await read<Record<string, number>>(PROGRESS, {});
    all[id] = seconds; await write(PROGRESS, all);
  },
  async getProgress(id: string): Promise<number> {
    const all = await read<Record<string, number>>(PROGRESS, {});
    return all[id] ?? 0;
  },
};
