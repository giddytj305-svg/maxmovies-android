import * as FileSystem from 'expo-file-system';
import { playbackService } from '../api/playbackService';
import { store } from './store';
import type { DownloadRecord, TitleDetail } from '../types';

// Direct-file downloads only. HLS/other formats -> "Download unavailable for this source."
const active = new Map<string, FileSystem.DownloadResumable>();
const listeners = new Set<() => void>();
export const onDownloadsChanged = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const emit = () => listeners.forEach((f) => f());

async function update(key: string, patch: Partial<DownloadRecord>) {
  const list = await store.getDownloads();
  await store.setDownloads(list.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  emit();
}

export async function startDownload(detail: TitleDetail, season = 0, episode = 0): Promise<string> {
  const playback = await playbackService.playback(detail.id, detail.detailPath, season, episode);
  const direct = playback.streams
    .filter((s) => /mp4/i.test(s.format) || /\.mp4(\?|$)/i.test(s.url))
    .sort((a, b) => (b.resolution || 0) - (a.resolution || 0))[0];
  if (!direct) return 'Download unavailable for this source.';
  const key = `${detail.id}-${season}-${episode}`;
  const dir = `${FileSystem.documentDirectory}downloads/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const fileUri = `${dir}${key}.mp4`;
  const record: DownloadRecord = {
    key, id: detail.id, title: detail.title, cover: detail.cover, season, episode,
    label: direct.label || direct.format, fileUri, sizeBytes: direct.size || 0,
    status: 'downloading', progress: 0, createdAt: Date.now(),
  };
  const list = await store.getDownloads();
  await store.setDownloads([record, ...list.filter((d) => d.key !== key)]);
  emit();
  const task = FileSystem.createDownloadResumable(direct.url, fileUri, {}, (p) => {
    const progress = p.totalBytesExpectedToWrite > 0 ? p.totalBytesWritten / p.totalBytesExpectedToWrite : 0;
    update(key, { progress, sizeBytes: p.totalBytesExpectedToWrite || direct.size || 0 });
  });
  active.set(key, task);
  task.downloadAsync()
    .then(async (res) => {
      active.delete(key);
      if (res?.uri) {
        const info = await FileSystem.getInfoAsync(res.uri);
        await update(key, { status: 'completed', progress: 1, fileUri: res.uri, sizeBytes: info.exists ? (info as any).size ?? record.sizeBytes : record.sizeBytes });
      } else await update(key, { status: 'failed' });
    })
    .catch(async () => { active.delete(key); await update(key, { status: 'failed' }); });
  return 'Download started. See Downloads.';
}
export async function pauseDownload(key: string) { await active.get(key)?.pauseAsync().catch(() => {}); await update(key, { status: 'paused' }); }
export async function resumeDownload(key: string) {
  const task = active.get(key);
  if (!task) { await update(key, { status: 'failed' }); return; }
  await update(key, { status: 'downloading' });
  task.resumeAsync().then(() => update(key, { status: 'completed', progress: 1 })).catch(() => update(key, { status: 'failed' }));
}
export async function cancelDownload(key: string) {
  const task = active.get(key);
  if (task) { await task.cancelAsync().catch(() => {}); active.delete(key); }
  const list = await store.getDownloads();
  const rec = list.find((d) => d.key === key);
  if (rec) await FileSystem.deleteAsync(rec.fileUri, { idempotent: true }).catch(() => {});
  await store.setDownloads(list.filter((d) => d.key !== key));
  emit();
}
export const deleteDownload = cancelDownload;
