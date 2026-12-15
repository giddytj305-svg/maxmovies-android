import * as FileSystem from 'expo-file-system';
import { playbackService } from '../api/playbackService';
import { directPlayback } from '../api/movieboxDirect';
import { isHakunayUrl, mergedStreamHeaders, parseMediaUrl } from '../api/media';
import { applyCdnWinner, probeCdn } from '../api/cdnProbe';
import { store } from './store';
import type { DownloadRecord, StreamSource, TitleDetail } from '../types';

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

const pickMp4 = (streams: StreamSource[]): StreamSource | undefined =>
  streams.filter((s) => /mp4/i.test(s.format) || /\.mp4(\?|$)/i.test(s.url))
    // Download-pool URLs (bcdnw) first, as in the reference.
    .sort((a, b) => (a.pool === 'download' ? 0 : 1) - (b.pool === 'download' ? 0 : 1)
      || (b.resolution || 0) - (a.resolution || 0))[0];

export async function startDownload(detail: TitleDetail, season = 0, episode = 0): Promise<string> {
  // Phone-direct first (Cinemax-exact construction).
  const directFirst = await directPlayback(detail.id, detail.detailPath, season, episode).catch(() => null);
  let direct = directFirst ? pickMp4(directFirst.streams) : undefined;
  if (!direct) {
    const playback = await playbackService.playback(detail.id, detail.detailPath, season, episode);
    direct = pickMp4(playback.streams);
  }
  if (!direct) return 'Download unavailable for this source.';
  const key = `${detail.id}-${season}-${episode}`;
  const existing = (await store.getDownloads()).find((d) => d.key === key);
  if (existing?.status === 'completed') return 'Already downloaded. See Downloads.';
  if (existing?.status === 'downloading' && active.has(key)) return 'Download already in progress. See Downloads.';
  const dir = `${FileSystem.documentDirectory}downloads/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const fileUri = `${dir}${key}.mp4`;
  const record: DownloadRecord = {
    key, id: detail.id, title: detail.title, cover: detail.cover, season, episode,
    label: direct.label || direct.format, fileUri, detailPath: detail.detailPath, sizeBytes: direct.size || 0,
    status: 'downloading', progress: 0, createdAt: Date.now(),
  };
  const list = await store.getDownloads();
  await store.setDownloads([record, ...list.filter((d) => d.key !== key)]);
  emit();
  const attempt = async (rawStream: StreamSource, allowDirectRetry: boolean) => {
    // CDN probe: use the header profile the CDN accepts from this phone
    // (cached winner costs one 1 KB confirmation request). Downloads
    // then send exactly the identity playback proved works.
    let stream = rawStream;
    if (isHakunayUrl(stream.url)) {
      const originHost = (() => {
        try { return new URL(stream.headers?.Origin || '').hostname; } catch { return '123movienow.cc'; }
      })();
      const outcome = await probeCdn(stream, detail.detailPath, originHost || '123movienow.cc').catch(() => null);
      if (outcome?.winner) stream = applyCdnWinner(stream, outcome.winner);
    }
    const parsed = parseMediaUrl(stream.url); // same |header suffix headers as playback
    const downloadHeaders = { ...(mergedStreamHeaders(stream) ?? {}), Accept: '*/*' };
    const task = FileSystem.createDownloadResumable(parsed.uri, fileUri, { headers: downloadHeaders }, (p) => {
      const progress = p.totalBytesExpectedToWrite > 0 ? p.totalBytesWritten / p.totalBytesExpectedToWrite : 0;
      update(key, { progress, sizeBytes: p.totalBytesExpectedToWrite || stream.size || 0 });
    });
    active.set(key, task);
    const retryDirect = async (): Promise<boolean> => {
      if (!allowDirectRetry) return false;
      const fallback = await directPlayback(detail.id, detail.detailPath, season, episode).catch(() => null);
      const alt = fallback ? pickMp4(fallback.streams) : undefined;
      if (!alt || alt.url === stream.url) return false;
      await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
      await update(key, { status: 'downloading', progress: 0, label: alt.label || alt.format, sizeBytes: alt.size || 0 });
      attempt(alt, false);
      return true;
    };
    task.downloadAsync()
      .then(async (res) => {
        active.delete(key);
        if (res?.uri) {
          // Provider can answer 429/403 with an HTML error page; never register
          // that as a completed movie. Require success status + plausible size.
          const info = await FileSystem.getInfoAsync(res.uri);
          const size = info.exists ? ((info as any).size ?? 0) : 0;
          const statusOk = !res.status || res.status === 200 || res.status === 206;
          const sizeOk = size > 1024 * 1024 && (!stream.size || size > stream.size * 0.5);
          if (statusOk && sizeOk) {
            await update(key, { status: 'completed', progress: 1, fileUri: res.uri, sizeBytes: size });
          } else if ((res.status === 429 || res.status === 403 || !statusOk) && await retryDirect()) {
            return;
          } else {
            await FileSystem.deleteAsync(res.uri, { idempotent: true }).catch(() => {});
            await update(key, { status: 'failed', progress: 0 });
          }
        } else if (!(await retryDirect())) await update(key, { status: 'failed' });
      })
      .catch(async () => { active.delete(key); if (!(await retryDirect())) await update(key, { status: 'failed' }); });
  };
  attempt(direct, true);
  return 'Download started. See Downloads.';
}
export async function pauseDownload(key: string) { await active.get(key)?.pauseAsync().catch(() => {}); await update(key, { status: 'paused' }); }
export async function resumeDownload(key: string) {
  const task = active.get(key);
  if (!task) {
    // App was restarted: the resumable task is gone and the old signed URL
    // may be stale, so re-resolve fresh playback and restart the download.
    const rec = (await store.getDownloads()).find((d) => d.key === key);
    if (!rec?.detailPath) { await update(key, { status: 'failed' }); return; }
    await startDownload(
      { id: rec.id, title: rec.title, cover: rec.cover, detailPath: rec.detailPath } as TitleDetail,
      rec.season, rec.episode,
    ).catch(() => update(key, { status: 'failed' }));
    return;
  }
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
