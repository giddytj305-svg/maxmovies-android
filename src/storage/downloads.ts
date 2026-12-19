import * as FileSystem from 'expo-file-system';
import * as Network from 'expo-network';
import { playbackService } from '../api/playbackService';
import { directPlayback } from '../api/movieboxDirect';
import { isHakunayUrl, mergedStreamHeaders, parseMediaUrl } from '../api/media';
import { applyCdnWinner, probeCdn } from '../api/cdnProbe';
import { store } from './store';
import { notifyDownloadComplete, notifyDownloadFailed } from '../api/notifications';
import type {
  DownloadKind, DownloadRecord, DownloadSettings, QualityPreference,
  StreamSource, TitleDetail,
} from '../types';

// Direct-file downloads only. HLS/other formats -> "Download unavailable
// for this source." Never rename an HLS playlist as an MP4.
const active = new Map<string, FileSystem.DownloadResumable>();
// Delete tombstones + generations (Max bug 2026-12-17: deleting a
// downloading/failed series kept coming back failing). Cancelling bumps the
// generation and tombstones the key BEFORE any await, so every late callback
// from the old task (progress, finish, auto-retry upsert, Wi-Fi resume) is
// stale and cannot recreate the record. Only an explicit new startDownload /
// startDirectDownload (user tapping Download again) begins a new generation.
const tombstoned = new Set<string>();
const generations = new Map<string, number>();
let generationCounter = 0;
const beginGeneration = (key: string): number => {
  const gen = ++generationCounter;
  generations.set(key, gen);
  tombstoned.delete(key);
  return gen;
};
const invalidateGeneration = (key: string) => {
  generations.set(key, ++generationCounter);
  tombstoned.add(key);
};
const isStale = (key: string, gen?: number): boolean =>
  gen !== undefined ? generations.get(key) !== gen : tombstoned.has(key);
// Serialize every downloads-list mutation: without this, a progress update
// that read the list before a delete could write the deleted record back.
let mutationQueue: Promise<unknown> = Promise.resolve();
const withDownloadLock = <T,>(fn: () => Promise<T>): Promise<T> => {
  const run = mutationQueue.then(fn, fn);
  mutationQueue = run.catch(() => {});
  return run;
};
const listeners = new Set<() => void>();
export const onDownloadsChanged = (fn: () => void) => {
  listeners.add(fn);
  ensureNetworkMonitor();
  return () => { listeners.delete(fn); };
};
const emit = () => listeners.forEach((f) => f());

export const completedDownloadKey = (id: string, season = 0, episode = 0) => `${id}:${season}:${episode}`;
/** Keys of completed downloads, for tick marks on download buttons. */
export async function getCompletedDownloadKeys(): Promise<Set<string>> {
  const list = await store.getDownloads().catch(() => [] as DownloadRecord[]);
  return new Set(list.filter((d) => d.status === 'completed')
    .map((d) => completedDownloadKey(d.id, d.season, d.episode)));
}
export const downloadKindOf = (d: DownloadRecord): DownloadKind =>
  d.kind ?? (d.episode > 0 || d.season > 0 ? 'series' : 'movie');

async function updateLocked(key: string, patch: Partial<DownloadRecord>, gen?: number) {
  if (isStale(key, gen)) return;
  const list = await store.getDownloads();
  const prev = list.find((d) => d.key === key);
  if (isStale(key, gen)) return;
  await store.setDownloads(list.map((d) => (
    d.key === key ? { ...d, ...patch, updatedAt: Date.now() } : d
  )));
  emit();
  // Notification Center + Android notification on final state changes only.
  // Transition guard: progress updates and repeated writes never re-notify.
  if (prev && patch.status && patch.status !== prev.status) {
    const label = prev.label || prev.title;
    if (patch.status === 'completed') {
      notifyDownloadComplete(label, prev.quality ? `${prev.quality}p` : undefined, key).catch(() => {});
    } else if (patch.status === 'failed') {
      notifyDownloadFailed(label, key).catch(() => {});
    }
  }
}

async function upsertLocked(record: DownloadRecord, gen?: number): Promise<boolean> {
  if (isStale(record.key, gen)) return false;
  const list = await store.getDownloads();
  if (isStale(record.key, gen)) return false;
  await store.setDownloads([record, ...list.filter((d) => d.key !== record.key)]);
  emit();
  return true;
}

const update = (key: string, patch: Partial<DownloadRecord>, gen?: number) =>
  withDownloadLock(() => updateLocked(key, patch, gen));
const upsert = (record: DownloadRecord, gen?: number) =>
  withDownloadLock(() => upsertLocked(record, gen));

const isMp4 = (s: StreamSource) => /mp4/i.test(s.format) || /\.mp4(\?|$)/i.test(s.url);

function pickMp4(streams: StreamSource[], quality: QualityPreference): StreamSource | undefined {
  const mp4 = streams.filter(isMp4);
  if (!mp4.length) return undefined;
  return [...mp4].sort((a, b) => {
    if (typeof quality === 'number') {
      const exact = (s: StreamSource) => (s.resolution === quality ? 0 : 1);
      if (exact(a) !== exact(b)) return exact(a) - exact(b);
      const distance = Math.abs((a.resolution || 0) - quality)
        - Math.abs((b.resolution || 0) - quality);
      if (distance) return distance;
    } else if ((b.resolution || 0) !== (a.resolution || 0)) {
      return (b.resolution || 0) - (a.resolution || 0);
    }
    // Download-pool URLs first at the chosen/nearest quality, as in the reference.
    return (a.pool === 'download' ? 0 : 1) - (b.pool === 'download' ? 0 : 1);
  })[0];
}

async function isOnWifi(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return state.type === Network.NetworkStateType.WIFI;
  } catch {
    return false;
  }
}

let monitorStarted = false;
function ensureNetworkMonitor() {
  if (monitorStarted) return;
  monitorStarted = true;
  try {
    Network.addNetworkStateListener(async (event) => {
      const settings = await store.getDownloadSettings().catch(() => null);
      if (!settings?.wifiOnly) return;
      const records = await store.getDownloads().catch(() => [] as DownloadRecord[]);
      if (event.type === Network.NetworkStateType.WIFI) {
        // Only auto-resume downloads we paused for Wi-Fi, never ones Max paused.
        for (const rec of records.filter((d) => d.status === 'paused' && d.pauseReason === 'wifi')) {
          resumeDownload(rec.key, true).catch(() => {});
        }
      } else {
        for (const rec of records.filter((d) => d.status === 'downloading')) {
          await active.get(rec.key)?.pauseAsync().catch(() => {});
          await update(rec.key, { status: 'paused', pauseReason: 'wifi', speedBytesPerSec: 0 }, generations.get(rec.key));
        }
      }
    });
  } catch { /* network listener unavailable; start/resume checks still apply */ }
}

export async function getDownloadSettings(): Promise<DownloadSettings> {
  ensureNetworkMonitor();
  return store.getDownloadSettings();
}

export async function updateDownloadSettings(patch: Partial<DownloadSettings>): Promise<DownloadSettings> {
  const next = { ...(await store.getDownloadSettings()), ...patch };
  await store.setDownloadSettings(next);
  emit();
  if (patch.wifiOnly === true && !(await isOnWifi())) {
    const records = await store.getDownloads();
    for (const rec of records.filter((d) => d.status === 'downloading')) {
      await active.get(rec.key)?.pauseAsync().catch(() => {});
      await update(rec.key, { status: 'paused', pauseReason: 'wifi', speedBytesPerSec: 0 }, generations.get(rec.key));
    }
  }
  if (patch.wifiOnly === false) {
    const records = await store.getDownloads();
    for (const rec of records.filter((d) => d.status === 'paused' && d.pauseReason === 'wifi')) {
      resumeDownload(rec.key, true).catch(() => {});
    }
  }
  if (patch.autoDeleteWatched === true) cleanupWatchedDownloads().catch(() => {});
  return next;
}

export interface DownloadStorageInfo {
  usedBytes: number;
  freeBytes: number | null;
  totalBytes: number | null;
  locationLabel: string;
}

export async function getDownloadStorageInfo(records?: DownloadRecord[]): Promise<DownloadStorageInfo> {
  const list = records ?? await store.getDownloads();
  const usedBytes = list.reduce((sum, d) => sum + (
    d.status === 'completed'
      ? (d.sizeBytes || 0)
      : (d.downloadedBytes ?? Math.round((d.sizeBytes || 0) * (d.progress || 0)))
  ), 0);
  const [freeBytes, totalBytes] = await Promise.all([
    FileSystem.getFreeDiskStorageAsync().catch(() => null),
    FileSystem.getTotalDiskCapacityAsync().catch(() => null),
  ]);
  return {
    usedBytes,
    freeBytes: typeof freeBytes === 'number' ? freeBytes : null,
    totalBytes: typeof totalBytes === 'number' ? totalBytes : null,
    locationLabel: 'App storage / Downloads',
  };
}

async function finishDownload(
  key: string,
  stream: StreamSource,
  res: FileSystem.FileSystemDownloadResult | undefined,
  retry: () => Promise<boolean>,
  gen?: number,
) {
  if (isStale(key, gen)) {
    // Deleted while finishing: never recreate, drop any partial file.
    if (res?.uri) await FileSystem.deleteAsync(res.uri, { idempotent: true }).catch(() => {});
    return;
  }
  active.delete(key);
  if (!res?.uri) {
    if (!(await retry())) await update(key, { status: 'failed', speedBytesPerSec: 0 }, gen);
    return;
  }
  const info = await FileSystem.getInfoAsync(res.uri).catch(() => null);
  const size = info?.exists ? ((info as any).size ?? 0) : 0;
  const statusOk = !res.status || res.status === 200 || res.status === 206;
  const contentType = String((res.headers as any)?.['content-type']
    ?? (res.headers as any)?.['Content-Type'] ?? '');
  const expected = stream.size || 0;
  // Short music/drama files can be well under the old 1 MB movie floor.
  // Still reject HTML/error pages and badly truncated files.
  const sizeOk = expected > 0
    ? size > 64 * 1024 && size >= expected * 0.9
    : size > 256 * 1024;
  if (statusOk && sizeOk && !/text\/html/i.test(contentType)) {
    await update(key, {
      status: 'completed', progress: 1, fileUri: res.uri, sizeBytes: size,
      downloadedBytes: size, speedBytesPerSec: 0, completedAt: Date.now(),
      pauseReason: undefined,
    }, gen);
  } else if ((res.status === 429 || res.status === 403 || !statusOk) && await retry()) {
    return;
  } else {
    await FileSystem.deleteAsync(res.uri, { idempotent: true }).catch(() => {});
    await update(key, { status: 'failed', progress: 0, downloadedBytes: 0, speedBytesPerSec: 0 }, gen);
  }
}

async function runDownload(
  record: DownloadRecord,
  rawStream: StreamSource,
  retryResolver?: () => Promise<StreamSource | undefined>,
  allowRetry = true,
  gen?: number,
) {
  const { key, fileUri } = record;
  if (isStale(key, gen)) return;
  let stream = rawStream;
  if (isHakunayUrl(stream.url)) {
    const originHost = (() => {
      try { return new URL(stream.headers?.Origin || '').hostname; } catch { return '123movienow.cc'; }
    })();
    const outcome = await probeCdn(stream, record.detailPath || '', originHost || '123movienow.cc')
      .catch(() => null);
    if (outcome?.winner) stream = applyCdnWinner(stream, outcome.winner);
  }
  if (isStale(key, gen)) return; // deleted during probe
  const parsed = parseMediaUrl(stream.url);
  const downloadHeaders = { ...(mergedStreamHeaders(stream) ?? {}), Accept: '*/*' };
  let lastBytes = record.downloadedBytes ?? 0;
  let lastAt = Date.now();
  let lastPersistAt = 0;
  const task = FileSystem.createDownloadResumable(parsed.uri, fileUri, { headers: downloadHeaders }, (p) => {
    if (isStale(key, gen)) return;
    const now = Date.now();
    const elapsed = Math.max(0.001, (now - lastAt) / 1000);
    const speed = Math.max(0, (p.totalBytesWritten - lastBytes) / elapsed);
    lastBytes = p.totalBytesWritten;
    lastAt = now;
    if (now - lastPersistAt < 750 && p.totalBytesWritten < p.totalBytesExpectedToWrite) return;
    lastPersistAt = now;
    const progress = p.totalBytesExpectedToWrite > 0
      ? p.totalBytesWritten / p.totalBytesExpectedToWrite : 0;
    update(key, {
      status: 'downloading', progress,
      downloadedBytes: p.totalBytesWritten,
      sizeBytes: p.totalBytesExpectedToWrite || stream.size || 0,
      speedBytesPerSec: speed,
    }, gen).catch(() => {});
  });
  active.set(key, task);

  const retry = async (): Promise<boolean> => {
    if (isStale(key, gen)) return false; // deleted: no auto-retry, no recreate
    if (!allowRetry || !retryResolver) return false;
    const alt = await retryResolver().catch(() => undefined);
    if (isStale(key, gen)) return false;
    if (!alt || alt.url === stream.url) return false;
    await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
    const nextRecord = {
      ...record, status: 'downloading' as const, progress: 0, downloadedBytes: 0,
      label: alt.label || alt.format, quality: alt.resolution || undefined,
      sizeBytes: alt.size || 0, speedBytesPerSec: 0,
    };
    if (!(await upsert(nextRecord, gen))) return false;
    runDownload(nextRecord, alt, retryResolver, false, gen).catch(() => {});
    return true;
  };

  task.downloadAsync()
    .then((res) => finishDownload(key, stream, res, retry, gen))
    .catch(async () => {
      if (isStale(key, gen)) return; // cancelled by delete: stay deleted
      active.delete(key);
      if (!(await retry())) await update(key, { status: 'failed', speedBytesPerSec: 0 }, gen);
    });
}

async function resolveMp4(
  detail: Pick<TitleDetail, 'id' | 'detailPath'>,
  season: number,
  episode: number,
  quality: QualityPreference,
): Promise<StreamSource | undefined> {
  // Phone-direct first (Cinemax-exact construction), server as fallback.
  const directFirst = await directPlayback(detail.id, detail.detailPath, season, episode)
    .catch(() => null);
  const direct = directFirst ? pickMp4(directFirst.streams, quality) : undefined;
  if (direct) return direct;
  const playback = await playbackService.playback(detail.id, detail.detailPath, season, episode)
    .catch(() => null);
  return playback ? pickMp4(playback.streams, quality) : undefined;
}

export async function startDownload(
  detail: TitleDetail,
  season = 0,
  episode = 0,
  kind: DownloadKind = detail.isSeries || episode > 0 ? 'series' : 'movie',
): Promise<string> {
  ensureNetworkMonitor();
  const settings = await store.getDownloadSettings();
  const key = `${kind}-${detail.id}-${season}-${episode}`;
  const legacyKey = `${detail.id}-${season}-${episode}`;
  const records = await store.getDownloads();
  const existing = records.find((d) => d.key === key || d.key === legacyKey);
  if (existing?.status === 'completed') return 'Already downloaded. See Downloads.';
  if (existing?.status === 'downloading' && active.has(existing.key)) {
    return 'Download already in progress. See Downloads.';
  }
  // Explicit user start: new generation (clears any delete tombstone).
  const gen = beginGeneration(key);
  generations.set(legacyKey, gen); tombstoned.delete(legacyKey);

  const dir = `${FileSystem.documentDirectory}downloads/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const fileUri = existing?.fileUri || `${dir}${key.replace(/[^a-zA-Z0-9-_]/g, '_')}.mp4`;
  const baseRecord: DownloadRecord = {
    key, id: detail.id, title: detail.title, cover: detail.cover, season, episode, kind,
    label: typeof settings.quality === 'number' ? `${settings.quality}p` : 'Auto',
    fileUri, detailPath: detail.detailPath, sizeBytes: existing?.sizeBytes || 0,
    status: 'paused', progress: existing?.progress || 0,
    downloadedBytes: existing?.downloadedBytes || 0,
    createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now(),
  };

  if (settings.wifiOnly && !(await isOnWifi())) {
    if (!(await upsert({ ...baseRecord, pauseReason: 'wifi', speedBytesPerSec: 0 }, gen))) {
      return 'Download cancelled.';
    }
    return 'Saved to Downloads. It will start automatically on Wi-Fi.';
  }

  const stream = await resolveMp4(detail, season, episode, settings.quality);
  if (isStale(key, gen)) return 'Download cancelled.'; // deleted while resolving
  if (!stream) return 'Download unavailable for this source.';
  const record: DownloadRecord = {
    ...baseRecord, status: 'downloading', progress: 0, downloadedBytes: 0,
    label: stream.label || (stream.resolution ? `${stream.resolution}p` : stream.format),
    quality: stream.resolution || undefined, sizeBytes: stream.size || 0,
    speedBytesPerSec: 0, pauseReason: undefined,
  };
  if (!(await upsert(record, gen))) return 'Download cancelled.';
  runDownload(record, stream, async () => {
    const fallback = await directPlayback(detail.id, detail.detailPath, season, episode)
      .catch(() => null);
    return fallback ? pickMp4(fallback.streams, settings.quality) : undefined;
  }, true, gen).catch(() => update(key, { status: 'failed', speedBytesPerSec: 0 }, gen));
  return 'Download started. See Downloads.';
}

export interface DirectDownloadInput {
  id: string;
  title: string;
  cover: string;
  kind: DownloadKind;
  season?: number;
  episode?: number;
  detailPath?: string;
  url: string;
  format?: string;
  label?: string;
  size?: number;
  headers?: Record<string, string>;
}

/** For drama/music sources that already expose a genuine direct MP4 URL. */
export async function startDirectDownload(input: DirectDownloadInput): Promise<string> {
  const stream: StreamSource = {
    id: input.id, url: input.url, label: input.label || 'Offline',
    format: input.format || 'MP4', resolution: 0, size: input.size || 0,
    headers: input.headers,
  };
  if (!isMp4(stream)) return 'Download unavailable for this source.';
  ensureNetworkMonitor();
  const settings = await store.getDownloadSettings();
  const season = input.season ?? 0;
  const episode = input.episode ?? 0;
  const key = `${input.kind}-${input.id}-${season}-${episode}`;
  const existing = (await store.getDownloads()).find((d) => d.key === key);
  if (existing?.status === 'completed') return 'Already downloaded. See Downloads.';
  if (existing?.status === 'downloading' && active.has(key)) {
    return 'Download already in progress. See Downloads.';
  }
  const gen = beginGeneration(key);
  const dir = `${FileSystem.documentDirectory}downloads/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  const record: DownloadRecord = {
    key, id: input.id, title: input.title, cover: input.cover, season, episode,
    kind: input.kind, label: stream.label,
    fileUri: existing?.fileUri || `${dir}${key.replace(/[^a-zA-Z0-9-_]/g, '_')}.mp4`,
    detailPath: input.detailPath, sizeBytes: stream.size || 0,
    status: settings.wifiOnly && !(await isOnWifi()) ? 'paused' : 'downloading',
    progress: 0, downloadedBytes: 0, createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(), speedBytesPerSec: 0,
    pauseReason: settings.wifiOnly && !(await isOnWifi()) ? 'wifi' : undefined,
  };
  if (!(await upsert(record, gen))) return 'Download cancelled.';
  if (record.status === 'paused') return 'Saved to Downloads. It will start automatically on Wi-Fi.';
  runDownload(record, stream, undefined, true, gen)
    .catch(() => update(key, { status: 'failed', speedBytesPerSec: 0 }, gen));
  return 'Download started. See Downloads.';
}

/** Drama entry point: direct episode MP4 when available, otherwise the
 *  same Cinemax-exact resolution used by movies/series/music. */
export async function startDramaDownload(
  detail: TitleDetail,
  episode: number,
  directUrl?: string,
): Promise<string> {
  if (directUrl) {
    return startDirectDownload({
      id: detail.id, title: detail.title, cover: detail.cover, kind: 'drama',
      season: 1, episode, detailPath: detail.detailPath, url: directUrl,
    });
  }
  return startDownload(detail, 1, episode, 'drama');
}

export async function pauseDownload(key: string) {
  if (tombstoned.has(key)) return;
  await active.get(key)?.pauseAsync().catch(() => {});
  await update(key, { status: 'paused', pauseReason: 'user', speedBytesPerSec: 0 },
    generations.get(key));
}

export async function resumeDownload(key: string, automatic = false): Promise<string> {
  if (tombstoned.has(key)) return automatic ? '' : 'Download not found.';
  ensureNetworkMonitor();
  const settings = await store.getDownloadSettings();
  if (settings.wifiOnly && !(await isOnWifi())) {
    await update(key, { status: 'paused', pauseReason: 'wifi', speedBytesPerSec: 0 },
      generations.get(key));
    return automatic ? '' : 'Wi-Fi only is on. Connect to Wi-Fi to resume.';
  }
  const task = active.get(key);
  const rec = (await store.getDownloads()).find((d) => d.key === key);
  if (!rec) return 'Download not found.';
  if (!task) {
    // App was restarted: the resumable task is gone and the old signed URL
    // may be stale, so re-resolve fresh playback and restart the download.
    // (True byte-resume across restarts needs the native download service.)
    if (!rec.detailPath) {
      await update(key, { status: 'failed', speedBytesPerSec: 0 }, generations.get(key));
      return 'This download could not be resumed. Try downloading it again.';
    }
    return startDownload(
      {
        id: rec.id, title: rec.title, cover: rec.cover, detailPath: rec.detailPath,
        isSeries: downloadKindOf(rec) === 'series',
      } as TitleDetail,
      rec.season, rec.episode, downloadKindOf(rec),
    );
  }
  const gen = generations.get(key) ?? beginGeneration(key);
  await update(key, { status: 'downloading', pauseReason: undefined }, gen);
  task.resumeAsync()
    .then((res) => finishDownload(key, {
      id: rec.id, url: '', label: rec.label, format: 'MP4',
      resolution: rec.quality || 0, size: rec.sizeBytes || 0,
    }, res, async () => false, gen))
    .catch(() => update(key, { status: 'failed', speedBytesPerSec: 0 }, gen));
  return 'Download resumed.';
}

export async function cancelDownload(key: string) {
  // Tombstone FIRST, synchronously, before any await: from this instant every
  // late progress/finish/retry/resume callback for this key is stale.
  invalidateGeneration(key);
  const task = active.get(key);
  active.delete(key);
  if (task) await task.cancelAsync().catch(() => {});
  const list = await store.getDownloads();
  const rec = list.find((d) => d.key === key);
  if (rec) {
    // Also invalidate legacy/kind variants of the same episode so an
    // in-flight start under another key shape cannot recreate it.
    const suffix = `-${rec.id}-${rec.season}-${rec.episode}`;
    for (const k of [...generations.keys()]) {
      if (k.endsWith(suffix)) invalidateGeneration(k);
    }
    for (const [k, task2] of [...active.entries()]) {
      if (k.endsWith(suffix)) { active.delete(k); await task2.cancelAsync().catch(() => {}); }
    }
    await FileSystem.deleteAsync(rec.fileUri, { idempotent: true }).catch(() => {});
  }
  // Re-read under the mutation lock: no concurrent progress write can
  // resurrect the record after this point.
  await withDownloadLock(async () => {
    const latest = await store.getDownloads();
    await store.setDownloads(latest.filter((d) => d.key !== key
      && !(rec && d.id === rec.id && d.season === rec.season && d.episode === rec.episode
        && downloadKindOf(d) === downloadKindOf(rec))));
  });
  emit();
}
export const deleteDownload = cancelDownload;

export async function deleteCompletedDownloads(kind?: DownloadKind): Promise<number> {
  const list = await store.getDownloads();
  const targets = list.filter((d) => d.status === 'completed'
    && (!kind || downloadKindOf(d) === kind));
  targets.forEach((rec) => invalidateGeneration(rec.key));
  for (const rec of targets) {
    await FileSystem.deleteAsync(rec.fileUri, { idempotent: true }).catch(() => {});
  }
  await withDownloadLock(async () => {
    await withDownloadLock(async () => {
      const latest = await store.getDownloads();
      await store.setDownloads(latest.filter((d) => !targets.some((t) => t.key === d.key)));
    });
  });
  emit();
  return targets.length;
}

export async function markDownloadWatched(input: {
  key?: string; id?: string; kind?: DownloadKind; season?: number; episode?: number;
}) {
  const list = await store.getDownloads();
  const rec = list.find((d) => input.key
    ? d.key === input.key
    : d.id === input.id
      && (!input.kind || downloadKindOf(d) === input.kind)
      && d.season === (input.season ?? 0)
      && d.episode === (input.episode ?? 0));
  if (!rec || rec.status !== 'completed') return;
  await update(rec.key, { watchedAt: Date.now() }, generations.get(rec.key));
}

export async function cleanupWatchedDownloads(): Promise<number> {
  const settings = await store.getDownloadSettings();
  if (!settings.autoDeleteWatched) return 0;
  const list = await store.getDownloads();
  const targets = list.filter((d) => d.status === 'completed' && d.watchedAt);
  targets.forEach((rec) => invalidateGeneration(rec.key));
  for (const rec of targets) {
    await FileSystem.deleteAsync(rec.fileUri, { idempotent: true }).catch(() => {});
  }
  if (targets.length) {
    const latest = await store.getDownloads();
    await store.setDownloads(latest.filter((d) => !targets.some((t) => t.key === d.key)));
    emit();
  }
  return targets.length;
}
