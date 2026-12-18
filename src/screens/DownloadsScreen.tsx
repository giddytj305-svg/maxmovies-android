import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import { View, Text, ScrollView, Pressable, Image, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import { EmptyState, ScreenHeader } from '../components/ui';
import { CachedImage } from '../components/CachedImage';
import { store } from '../storage/store';
import {
  cancelDownload, cleanupWatchedDownloads, deleteCompletedDownloads, deleteDownload,
  downloadKindOf, getDownloadSettings, getDownloadStorageInfo, onDownloadsChanged,
  pauseDownload, resumeDownload, updateDownloadSettings,
  type DownloadStorageInfo,
} from '../storage/downloads';
import {
  QUALITY_OPTIONS, type DownloadKind, type DownloadRecord, type DownloadSettings,
} from '../types';

type Filter = 'all' | DownloadKind;
type SortMode = 'recent' | 'title' | 'size';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'movie', label: 'Movies' },
  { value: 'series', label: 'Series' },
  { value: 'music', label: 'Music' },
  { value: 'drama', label: 'Drama' },
];
const KIND_LABEL: Record<DownloadKind, string> = {
  movie: 'Movies', series: 'Series', music: 'Music', drama: 'Drama',
};
const KIND_ICON: Record<DownloadKind, string> = {
  movie: 'film-outline', series: 'tv-outline', music: 'musical-notes-outline', drama: 'phone-portrait-outline',
};

// One folder per series/drama title: episodes live inside it, never as
// separate top-level cards (Max, 2026-12-17). Grouping is UI-only by
// kind + title id (fallback normalized title for legacy records) — the
// download engine/storage records are untouched.
interface Folder {
  key: string;
  kind: 'series' | 'drama';
  title: string;
  cover: string;
  records: DownloadRecord[];
  totalBytes: number;
  completed: number;
  updatedAt: number;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / (1024 ** i);
  return `${value >= 100 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}
function formatEta(d: DownloadRecord): string {
  const speed = d.speedBytesPerSec || 0;
  const remaining = Math.max(0, (d.sizeBytes || 0) - (d.downloadedBytes || 0));
  if (!speed || !remaining) return '';
  const sec = Math.ceil(remaining / speed);
  if (sec < 60) return ` • ${sec}s left`;
  if (sec < 3600) return ` • ${Math.ceil(sec / 60)}m left`;
  return ` • ${(sec / 3600).toFixed(1)}h left`;
}
function statusLine(d: DownloadRecord): string {
  const downloaded = d.downloadedBytes ?? Math.round((d.sizeBytes || 0) * (d.progress || 0));
  if (d.status === 'completed') return `Offline ready • ${formatBytes(d.sizeBytes)}`;
  if (d.status === 'downloading') {
    return `${Math.round((d.progress || 0) * 100)}% • ${formatBytes(downloaded)} / ${formatBytes(d.sizeBytes)}`
      + `${d.speedBytesPerSec ? ` • ${formatBytes(d.speedBytesPerSec)}/s` : ''}${formatEta(d)}`;
  }
  if (d.status === 'paused') {
    return d.pauseReason === 'wifi'
      ? `Waiting for Wi-Fi • ${Math.round((d.progress || 0) * 100)}%`
      : `Paused • ${Math.round((d.progress || 0) * 100)}% • ${formatBytes(downloaded)}`;
  }
  return 'Failed — retry on a stable connection';
}

export function DownloadsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [items, setItems] = useState<DownloadRecord[]>([]);
  const [settings, setSettings] = useState<DownloadSettings>({
    quality: 480, wifiOnly: false, autoDeleteWatched: false,
  });
  const [storage, setStorage] = useState<DownloadStorageInfo | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortMode>('recent');
  const [showSettings, setShowSettings] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    const [records, nextSettings] = await Promise.all([
      store.getDownloads(), getDownloadSettings(),
    ]);
    setItems(records);
    setSettings(nextSettings);
    setStorage(await getDownloadStorageInfo(records));
  }, []);
  useFocusEffect(useCallback(() => {
    cleanupWatchedDownloads().catch(() => 0).then(() => load()).catch(() => {});
  }, [load]));
  useEffect(() => onDownloadsChanged(() => { load().catch(() => {}); }), [load]);

  const patchSettings = async (patch: Partial<DownloadSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setSettings(await updateDownloadSettings(patch));
    load().catch(() => {});
  };

  const visible = useMemo(
    () => items.filter((d) => filter === 'all' || downloadKindOf(d) === filter),
    [items, filter],
  );

  // Split visible records into series/drama folders + compact single rows.
  const { folders, singles } = useMemo(() => {
    const map = new Map<string, Folder>();
    const single: DownloadRecord[] = [];
    for (const d of visible) {
      const kind = downloadKindOf(d);
      if (kind !== 'series' && kind !== 'drama') { single.push(d); continue; }
      const key = `${kind}:${d.id || d.title.trim().toLowerCase()}`;
      const folder = map.get(key) ?? {
        key, kind, title: d.title, cover: d.cover, records: [],
        totalBytes: 0, completed: 0, updatedAt: 0,
      };
      folder.records.push(d);
      folder.totalBytes += d.sizeBytes || 0;
      if (d.status === 'completed') folder.completed += 1;
      folder.updatedAt = Math.max(folder.updatedAt, d.updatedAt || d.createdAt || 0);
      if (!folder.cover && d.cover) folder.cover = d.cover;
      map.set(key, folder);
    }
    const folderList = [...map.values()];
    for (const f of folderList) {
      f.records.sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
    }
    const bySort = (a: { title: string; totalBytes?: number; sizeBytes?: number; updatedAt?: number; createdAt?: number },
      b: typeof a) => {
      if (sort === 'title') return a.title.localeCompare(b.title);
      if (sort === 'size') return (b.totalBytes ?? b.sizeBytes ?? 0) - (a.totalBytes ?? a.sizeBytes ?? 0);
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    };
    folderList.sort(bySort);
    single.sort(bySort);
    return { folders: folderList, singles: single };
  }, [visible, sort]);

  const storageRatio = storage?.totalBytes
    ? Math.min(1, storage.usedBytes / storage.totalBytes) : 0;
  const completedCount = visible.filter((d) => d.status === 'completed').length;

  const confirmDelete = (d: DownloadRecord) => showDialog(
    d.status === 'completed' ? 'Delete download?' : 'Cancel download?',
    `${d.title}${d.episode ? ` S${d.season || 1} E${d.episode}` : ''} will be removed from this phone.`,
    [
      { text: 'Keep', style: 'cancel' },
      {
        text: d.status === 'completed' ? 'Delete' : 'Cancel download',
        style: 'destructive',
        onPress: () => (d.status === 'completed' ? deleteDownload(d.key) : cancelDownload(d.key)),
      },
    ],
  );
  const confirmDeleteFolder = (f: Folder) => showDialog(
    `Delete ${f.title}?`,
    `All ${f.records.length} downloaded episode(s) (${formatBytes(f.totalBytes)}) will be removed from this phone.`,
    [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete folder', style: 'destructive',
        onPress: async () => {
          for (const d of f.records) {
            await (d.status === 'completed' ? deleteDownload(d.key) : cancelDownload(d.key)).catch(() => {});
          }
        },
      },
    ],
  );
  const resume = async (d: DownloadRecord) => {
    const message = await resumeDownload(d.key).catch(() => 'Download could not be resumed.');
    if (message && !/resumed|started/i.test(message)) showDialog('MaxMovies', message);
  };
  const playOffline = (d: DownloadRecord, folder?: Folder) => {
    if (downloadKindOf(d) === 'drama') {
      const episodes = (folder?.records ?? [d])
        .filter((r) => r.status === 'completed' && r.fileUri)
        .map((r) => ({
          key: r.key, title: r.title, season: r.season, episode: r.episode,
          fileUri: r.fileUri, label: r.label, cover: r.cover,
        }));
      const index = Math.max(0, episodes.findIndex((e) => e.key === d.key));
      navigation.navigate('OfflineDrama', { title: d.title, cover: d.cover, episodes, index });
      return;
    }
    navigation.navigate('Player', {
      id: d.id, detailPath: d.detailPath, title: d.title, cover: d.cover,
      isSeries: downloadKindOf(d) === 'series',
      season: d.season, episode: d.episode, localUri: d.fileUri,
      downloadKind: downloadKindOf(d), downloadKey: d.key,
    });
  };

  // Small round icon button — necessary actions only, compact rows.
  const iconBtn = (icon: string, label: string, onPress: () => void, primary = false, danger = false) => (
    <Pressable onPress={onPress} hitSlop={6} accessibilityLabel={label} style={{
      width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
      backgroundColor: primary ? colors.accent : colors.surface,
      borderWidth: 1, borderColor: primary ? colors.accent : colors.border,
    }}>
      <Ionicons name={icon as any} size={16}
        color={primary ? '#fff' : danger ? colors.danger : colors.text} />
    </Pressable>
  );
  const recordActions = (d: DownloadRecord, folder?: Folder) => (
    <View style={{ flexDirection: 'row', gap: 7 }}>
      {d.status === 'completed' ? iconBtn('play', 'Watch offline', () => playOffline(d, folder), true) : null}
      {d.status === 'downloading' ? iconBtn('pause', 'Pause', () => pauseDownload(d.key)) : null}
      {d.status === 'paused' || d.status === 'failed'
        ? iconBtn('play', d.status === 'failed' ? 'Retry' : 'Resume', () => resume(d), true) : null}
      {iconBtn('trash-outline', 'Delete', () => confirmDelete(d), false, true)}
    </View>
  );
  const progressBar = (d: DownloadRecord) => (d.status !== 'completed' ? (
    <View style={{ height: 4, backgroundColor: colors.border, borderRadius: 2, marginTop: 6 }}>
      <View style={{
        height: 4, borderRadius: 2, backgroundColor: colors.accent,
        width: `${Math.max(0, Math.min(100, Math.round((d.progress || 0) * 100)))}%`,
      }} />
    </View>
  ) : null);
  const thumb = (cover: string, kind: DownloadKind, w = 42, h = 60) => (cover ? (
    <CachedImage uri={cover} widthPx={180} style={{ width: w, height: h, borderRadius: 8 }} />
  ) : (
    <View style={{
      width: w, height: h, borderRadius: 8, backgroundColor: colors.surface,
      alignItems: 'center', justifyContent: 'center',
    }}>
      <Ionicons name={KIND_ICON[kind] as any} size={20} color={colors.accent} />
    </View>
  ));

  // Compact movie/music row.
  const renderSingle = (d: DownloadRecord) => {
    const kind = downloadKindOf(d);
    return (
      <View key={d.key} style={{
        flexDirection: 'row', alignItems: 'center', gap: 10, padding: 9,
        borderRadius: 14, borderWidth: 1, marginBottom: 8,
        backgroundColor: colors.card, borderColor: colors.border,
      }}>
        {thumb(d.cover, kind, kind === 'music' ? 48 : 42, kind === 'music' ? 48 : 60)}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 13.5 }}>{d.title}</Text>
          <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
            {KIND_LABEL[kind].replace(/s$/, '')} • {d.label || 'MP4'}{d.watchedAt ? ' • Watched' : ''}
          </Text>
          <Text style={{
            color: d.status === 'completed' ? '#22C55E' : d.status === 'failed' ? colors.danger : colors.muted,
            fontSize: 11, fontWeight: '700', marginTop: 2,
          }}>{statusLine(d)}</Text>
          {progressBar(d)}
        </View>
        {recordActions(d)}
      </View>
    );
  };

  // Series/drama folder: tap header to expand/collapse its episodes.
  const renderFolder = (f: Folder) => {
    const open = !!expanded[f.key];
    const active = f.records.length - f.completed;
    const meta = `${f.records.length} episode${f.records.length === 1 ? '' : 's'} • ${formatBytes(f.totalBytes)}`
      + (active ? ` • ${active} downloading/paused` : ' • Offline ready');
    return (
      <View key={f.key} style={{
        borderRadius: 14, borderWidth: 1, marginBottom: 8, overflow: 'hidden',
        backgroundColor: colors.card, borderColor: colors.border,
      }}>
        <Pressable onPress={() => setExpanded((p) => ({ ...p, [f.key]: !p[f.key] }))}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 9 }}>
          {thumb(f.cover, f.kind)}
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="folder-open-outline" size={14} color={colors.accent} />
              <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 13.5, flex: 1 }}>
                {f.title}
              </Text>
            </View>
            <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
              {f.kind === 'drama' ? 'Drama' : 'Series'} • {meta}
            </Text>
          </View>
          {iconBtn('trash-outline', 'Delete folder', () => confirmDeleteFolder(f), false, true)}
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Pressable>
        {open ? (
          <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 9, paddingVertical: 4 }}>
            {f.records.map((d) => (
              <View key={d.key} style={{
                flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 7,
              }}>
                <View style={{
                  minWidth: 38, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 7,
                  backgroundColor: colors.surface, alignItems: 'center',
                }}>
                  <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '900' }}>
                    {`S${d.season || 1} E${d.episode}`}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{
                    color: d.status === 'completed' ? '#22C55E' : d.status === 'failed' ? colors.danger : colors.muted,
                    fontSize: 11, fontWeight: '700',
                  }}>
                    {d.label || 'MP4'} • {statusLine(d)}{d.watchedAt ? ' • Watched' : ''}
                  </Text>
                  {progressBar(d)}
                </View>
                {recordActions(d, f)}
              </View>
            ))}
          </View>
        ) : null}
      </View>
    );
  };

  const settingRow = (
    title: string, subtitle: string, value: boolean, onChange: (v: boolean) => void,
  ) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: '800', fontSize: 13.5 }}>{title}</Text>
        <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2, lineHeight: 15 }}>{subtitle}</Text>
      </View>
      <Switch value={value} onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.accent }} thumbColor="#fff" />
    </View>
  );

  // Sections in a stable order; folders/singles already sorted within.
  const sections: { kind: DownloadKind; folders: Folder[]; singles: DownloadRecord[] }[] =
    (Object.keys(KIND_LABEL) as DownloadKind[])
      .map((kind) => ({
        kind,
        folders: folders.filter((f) => f.kind === kind),
        singles: singles.filter((d) => downloadKindOf(d) === kind),
      }))
      .filter((s) => s.folders.length || s.singles.length);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title="Downloads"
        subtitle="Your offline library"
        navigation={navigation}
        right={(
          <Pressable hitSlop={8} accessibilityLabel="Offline settings"
            onPress={() => setShowSettings((v) => !v)}
            style={{
              width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
              backgroundColor: showSettings ? colors.accent : colors.card,
              borderWidth: 1, borderColor: colors.border,
            }}>
            <Ionicons name="settings-outline" size={19} color={showSettings ? '#fff' : colors.text} />
          </Pressable>
        )}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 28 }}>
        <View style={{
          borderRadius: 16, padding: 12, borderWidth: 1,
          backgroundColor: colors.surface, borderColor: colors.accent,
        }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontSize: 16, fontWeight: '900' }}>
              {formatBytes(storage?.usedBytes)} used
            </Text>
            <Text style={{ color: '#22C55E', fontWeight: '800', fontSize: 12 }}>
              {storage?.freeBytes != null ? `${formatBytes(storage.freeBytes)} free` : 'Free space unavailable'}
            </Text>
          </View>
          <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.border, marginTop: 9 }}>
            <View style={{
              height: 5, borderRadius: 3, backgroundColor: colors.accent,
              width: `${Math.max(storage?.usedBytes ? 2 : 0, storageRatio * 100)}%`,
            }} />
          </View>
          <Text style={{ color: colors.muted, fontSize: 11, marginTop: 7 }}>
            {items.length} download(s) • {settings.wifiOnly ? 'Wi-Fi only ON' : 'Mobile data allowed'} • {storage?.locationLabel ?? 'App storage'}
          </Text>
        </View>

        {showSettings ? (
          <View style={{
            borderRadius: 16, paddingHorizontal: 13, paddingVertical: 4, marginTop: 10,
            borderWidth: 1, backgroundColor: colors.card, borderColor: colors.border,
          }}>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: '900', paddingTop: 10 }}>
              Offline Settings
            </Text>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 13, marginTop: 11, marginBottom: 8 }}>
              Download quality
            </Text>
            <View style={{ flexDirection: 'row', gap: 7, flexWrap: 'wrap' }}>
              {QUALITY_OPTIONS.map((o) => (
                <Pressable key={String(o.value)} onPress={() => patchSettings({ quality: o.value })}
                  style={{
                    paddingHorizontal: 13, paddingVertical: 7, borderRadius: 16, borderWidth: 1,
                    backgroundColor: settings.quality === o.value ? colors.accent : colors.surface,
                    borderColor: colors.border,
                  }}>
                  <Text style={{ color: settings.quality === o.value ? '#fff' : colors.text, fontWeight: '800', fontSize: 12.5 }}>
                    {o.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: colors.muted, fontSize: 11, marginTop: 6 }}>
              480p is the data-saver default; closest downloadable quality is used automatically.
            </Text>
            {settingRow('Wi-Fi only',
              'Downloads wait/pause on mobile data and resume on Wi-Fi.',
              settings.wifiOnly, (v) => patchSettings({ wifiOnly: v }))}
            {settingRow('Auto-delete watched',
              'Finished offline titles are removed when you next open Downloads.',
              settings.autoDeleteWatched, (v) => patchSettings({ autoDeleteWatched: v }))}
            <View style={{ paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 13.5 }}>Storage location</Text>
              <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2, lineHeight: 15 }}>
                {storage?.locationLabel ?? 'App storage / Downloads'} — private to MaxMovies.
                Uninstalling the app deletes downloads.
              </Text>
            </View>
            {completedCount ? (
              <Pressable
                onPress={() => showDialog('Delete completed downloads?',
                  filter === 'all'
                    ? 'All completed offline titles will be removed.'
                    : `All completed ${KIND_LABEL[filter as DownloadKind]} downloads will be removed.`,
                  [
                    { text: 'Keep', style: 'cancel' },
                    {
                      text: 'Delete', style: 'destructive',
                      onPress: () => deleteCompletedDownloads(filter === 'all' ? undefined : filter),
                    },
                  ])}
                style={{
                  marginBottom: 12, padding: 10, borderRadius: 18, alignItems: 'center',
                  borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
                }}>
                <Text style={{ color: colors.danger, fontWeight: '900', fontSize: 13 }}>
                  Delete completed{filter === 'all' ? '' : ` ${KIND_LABEL[filter as DownloadKind]}`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 7, paddingVertical: 12 }}>
          {FILTERS.map((f) => (
            <Pressable key={f.value} onPress={() => setFilter(f.value)}
              style={{
                paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, borderWidth: 1,
                backgroundColor: filter === f.value ? colors.accent : colors.card,
                borderColor: colors.border,
              }}>
              <Text style={{ color: filter === f.value ? '#fff' : colors.text, fontWeight: '800', fontSize: 12.5 }}>
                {f.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 9 }}>
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '900', flex: 1 }}>
            Offline Library
          </Text>
          {(['recent', 'title', 'size'] as SortMode[]).map((mode) => (
            <Pressable key={mode} onPress={() => setSort(mode)} style={{ marginLeft: 11 }}>
              <Text style={{
                color: sort === mode ? colors.accent : colors.muted,
                fontWeight: '800', fontSize: 11.5, textTransform: 'capitalize',
              }}>{mode}</Text>
            </Pressable>
          ))}
        </View>

        {!visible.length ? (
          <EmptyState message={filter === 'all'
            ? 'No downloads yet. Download a movie, episode, music video or drama episode and it will live here for offline viewing.'
            : `No ${KIND_LABEL[filter as DownloadKind]} downloads yet. Only genuinely downloadable MP4 sources can be saved offline.`} />
        ) : sections.map((section) => (
          <View key={section.kind}>
            <Text style={{ color: colors.text, fontSize: 14, fontWeight: '900', marginTop: 8, marginBottom: 8 }}>
              {KIND_LABEL[section.kind]}
            </Text>
            {section.folders.map(renderFolder)}
            {section.singles.map(renderSingle)}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
