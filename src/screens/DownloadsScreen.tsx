import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, Alert, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import { EmptyState, ScreenHeader } from '../components/ui';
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

  const load = useCallback(async () => {
    const [records, nextSettings] = await Promise.all([
      store.getDownloads(), getDownloadSettings(),
    ]);
    setItems(records);
    setSettings(nextSettings);
    setStorage(await getDownloadStorageInfo(records));
  }, []);
  useFocusEffect(useCallback(() => {
    // Auto-delete is applied here, after playback has ended and Max is
    // back in Downloads — never while the local file is playing.
    cleanupWatchedDownloads().catch(() => 0).then(() => load()).catch(() => {});
  }, [load]));
  useEffect(() => onDownloadsChanged(() => { load().catch(() => {}); }), [load]);

  const patchSettings = async (patch: Partial<DownloadSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setSettings(await updateDownloadSettings(patch));
    load().catch(() => {});
  };

  const sorted = useMemo(() => [...items].sort((a, b) => {
    if (sort === 'title') return a.title.localeCompare(b.title);
    if (sort === 'size') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
    return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt);
  }), [items, sort]);
  const visible = sorted.filter((d) => filter === 'all' || downloadKindOf(d) === filter);
  const active = visible.filter((d) => d.status !== 'completed');
  const completed = visible.filter((d) => d.status === 'completed');
  const completedGroups = (Object.keys(KIND_LABEL) as DownloadKind[])
    .map((kind) => ({ kind, records: completed.filter((d) => downloadKindOf(d) === kind) }))
    .filter((g) => g.records.length);
  const storageRatio = storage?.totalBytes
    ? Math.min(1, storage.usedBytes / storage.totalBytes) : 0;

  const confirmDelete = (d: DownloadRecord) => Alert.alert(
    d.status === 'completed' ? 'Delete download?' : 'Cancel download?',
    `${d.title} will be removed from this phone.`,
    [
      { text: 'Keep', style: 'cancel' },
      {
        text: d.status === 'completed' ? 'Delete' : 'Cancel download',
        style: 'destructive',
        onPress: () => (d.status === 'completed' ? deleteDownload(d.key) : cancelDownload(d.key)),
      },
    ],
  );
  const resume = async (d: DownloadRecord) => {
    const message = await resumeDownload(d.key).catch(() => 'Download could not be resumed.');
    if (message && !/resumed|started/i.test(message)) Alert.alert('MaxMovies', message);
  };
  const playOffline = (d: DownloadRecord) => navigation.navigate('Player', {
    id: d.id, detailPath: d.detailPath, title: d.title, cover: d.cover,
    isSeries: downloadKindOf(d) === 'series' || downloadKindOf(d) === 'drama',
    season: d.season, episode: d.episode, localUri: d.fileUri,
    downloadKind: downloadKindOf(d), downloadKey: d.key,
  });

  const actionButton = (
    label: string, icon: string, onPress: () => void, primary = false, danger = false,
  ) => (
    <Pressable onPress={onPress} style={{
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20,
      backgroundColor: primary ? colors.accent : colors.surface,
      borderWidth: 1, borderColor: primary ? colors.accent : colors.border,
    }}>
      <Ionicons name={icon as any} size={16} color={primary ? '#fff' : danger ? colors.danger : colors.text} />
      <Text style={{ color: primary ? '#fff' : danger ? colors.danger : colors.text, fontWeight: '800', fontSize: 12 }}>
        {label}
      </Text>
    </Pressable>
  );

  const renderCard = (d: DownloadRecord) => {
    const kind = downloadKindOf(d);
    const downloaded = d.downloadedBytes ?? Math.round((d.sizeBytes || 0) * (d.progress || 0));
    const statusLine = d.status === 'completed'
      ? `Offline ready • ${formatBytes(d.sizeBytes)}`
      : d.status === 'downloading'
        ? `${Math.round((d.progress || 0) * 100)}% • ${formatBytes(downloaded)} / ${formatBytes(d.sizeBytes)}`
          + `${d.speedBytesPerSec ? ` • ${formatBytes(d.speedBytesPerSec)}/s` : ''}${formatEta(d)}`
        : d.status === 'paused'
          ? d.pauseReason === 'wifi'
            ? `Waiting for Wi-Fi • ${Math.round((d.progress || 0) * 100)}%`
            : `Paused • ${Math.round((d.progress || 0) * 100)}% • ${formatBytes(downloaded)}`
          : 'Download failed — retry when your connection is stable';
    return (
      <View key={d.key} style={{
        padding: 12, borderRadius: 18, borderWidth: 1, marginBottom: 12,
        backgroundColor: colors.card, borderColor: colors.border,
      }}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {d.cover ? (
            <Image source={{ uri: d.cover }} style={{
              width: kind === 'music' ? 72 : 58, height: kind === 'music' ? 72 : 84,
              borderRadius: 12, backgroundColor: colors.surface,
            }} resizeMode="cover" />
          ) : (
            <View style={{
              width: 58, height: 84, borderRadius: 12, backgroundColor: colors.surface,
              alignItems: 'center', justifyContent: 'center',
            }}>
              <Ionicons name={KIND_ICON[kind] as any} size={28} color={colors.accent} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '800', flex: 1 }}>{d.title}</Text>
              <View style={{ backgroundColor: colors.surface, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 }}>
                <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '900' }}>
                  {KIND_LABEL[kind].replace(/s$/, '').toUpperCase()}
                </Text>
              </View>
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>
              {d.episode ? `S${d.season || 1} E${d.episode} • ` : ''}{d.label || 'MP4'}
              {d.watchedAt ? ' • Watched' : ''}
            </Text>
            <Text style={{
              color: d.status === 'completed' ? '#22C55E' : d.status === 'failed' ? colors.danger : colors.muted,
              fontSize: 12, fontWeight: '700', marginTop: 5,
            }}>{statusLine}</Text>
            {d.status !== 'completed' ? (
              <View style={{ height: 6, backgroundColor: colors.border, borderRadius: 3, marginTop: 10 }}>
                <View style={{
                  height: 6, borderRadius: 3, backgroundColor: colors.accent,
                  width: `${Math.max(0, Math.min(100, Math.round((d.progress || 0) * 100)))}%`,
                }} />
              </View>
            ) : null}
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 9, marginTop: 12, flexWrap: 'wrap' }}>
          {d.status === 'completed'
            ? actionButton(kind === 'music' ? 'Play Offline' : 'Watch Offline', 'play', () => playOffline(d), true)
            : null}
          {d.status === 'downloading'
            ? actionButton('Pause', 'pause', () => pauseDownload(d.key)) : null}
          {d.status === 'paused' || d.status === 'failed'
            ? actionButton(d.status === 'failed' ? 'Retry' : 'Resume', 'play', () => resume(d), true) : null}
          {actionButton(d.status === 'completed' ? 'Delete' : 'Cancel',
            'trash-outline', () => confirmDelete(d), false, true)}
        </View>
      </View>
    );
  };

  const settingRow = (
    title: string, subtitle: string, value: boolean, onChange: (v: boolean) => void,
  ) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: '800' }}>{title}</Text>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3, lineHeight: 17 }}>{subtitle}</Text>
      </View>
      <Switch value={value} onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.accent }} thumbColor="#fff" />
    </View>
  );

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
              width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
              backgroundColor: showSettings ? colors.accent : colors.card,
              borderWidth: 1, borderColor: colors.border,
            }}>
            <Ionicons name="settings-outline" size={21} color={showSettings ? '#fff' : colors.text} />
          </Pressable>
        )}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
        <View style={{
          borderRadius: 22, padding: 18, borderWidth: 1,
          backgroundColor: colors.surface, borderColor: colors.accent,
        }}>
          <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '900', letterSpacing: 1 }}>
            OFFLINE STORAGE
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 8 }}>
            <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900' }}>
              {formatBytes(storage?.usedBytes)} used
            </Text>
            <Text style={{ color: '#22C55E', fontWeight: '800' }}>
              {storage?.freeBytes != null ? `${formatBytes(storage.freeBytes)} free` : 'Free space unavailable'}
            </Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.border, marginTop: 14 }}>
            <View style={{
              height: 8, borderRadius: 4, backgroundColor: colors.accent,
              width: `${Math.max(storage?.usedBytes ? 2 : 0, storageRatio * 100)}%`,
            }} />
          </View>
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>
            {items.length} title(s) • {settings.wifiOnly ? 'Wi-Fi only ON' : 'Mobile data allowed'} • {storage?.locationLabel ?? 'App storage'}
          </Text>
        </View>

        {showSettings ? (
          <View style={{
            borderRadius: 20, paddingHorizontal: 16, paddingVertical: 6, marginTop: 14,
            borderWidth: 1, backgroundColor: colors.card, borderColor: colors.border,
          }}>
            <Text style={{ color: colors.text, fontSize: 18, fontWeight: '900', paddingTop: 14 }}>
              Offline Settings
            </Text>
            <Text style={{ color: colors.text, fontWeight: '800', marginTop: 16, marginBottom: 10 }}>
              Download quality
            </Text>
            <View style={{ flexDirection: 'row', gap: 9, flexWrap: 'wrap' }}>
              {QUALITY_OPTIONS.map((o) => (
                <Pressable key={String(o.value)} onPress={() => patchSettings({ quality: o.value })}
                  style={{
                    paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderWidth: 1,
                    backgroundColor: settings.quality === o.value ? colors.accent : colors.surface,
                    borderColor: colors.border,
                  }}>
                  <Text style={{ color: settings.quality === o.value ? '#fff' : colors.text, fontWeight: '800' }}>
                    {o.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>
              480p is the data-saver default. If a title does not offer the chosen quality,
              the closest downloadable quality is used automatically.
            </Text>
            {settingRow('Wi-Fi only',
              'New downloads wait for Wi-Fi. Active downloads pause on mobile data and resume on Wi-Fi.',
              settings.wifiOnly, (v) => patchSettings({ wifiOnly: v }))}
            {settingRow('Auto-delete watched',
              'Finished offline titles are removed when you next open Downloads, freeing space safely.',
              settings.autoDeleteWatched, (v) => patchSettings({ autoDeleteWatched: v }))}
            <View style={{ paddingVertical: 13, borderTopWidth: 1, borderTopColor: colors.border }}>
              <Text style={{ color: colors.text, fontWeight: '800' }}>Storage location</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3, lineHeight: 17 }}>
                {storage?.locationLabel ?? 'App storage / Downloads'} — private to MaxMovies.
                Android does not offer an SD-card choice for this storage; uninstalling the app deletes downloads.
              </Text>
            </View>
            {completed.length ? (
              <Pressable
                onPress={() => Alert.alert('Delete completed downloads?',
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
                  marginBottom: 16, padding: 13, borderRadius: 22, alignItems: 'center',
                  borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
                }}>
                <Text style={{ color: colors.danger, fontWeight: '900' }}>
                  Delete completed{filter === 'all' ? '' : ` ${KIND_LABEL[filter as DownloadKind]}`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 9, paddingVertical: 16 }}>
          {FILTERS.map((f) => (
            <Pressable key={f.value} onPress={() => setFilter(f.value)}
              style={{
                paddingHorizontal: 17, paddingVertical: 10, borderRadius: 20, borderWidth: 1,
                backgroundColor: filter === f.value ? colors.accent : colors.card,
                borderColor: colors.border,
              }}>
              <Text style={{ color: filter === f.value ? '#fff' : colors.text, fontWeight: '800' }}>
                {f.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: '900', flex: 1 }}>
            {active.length ? 'Downloading & Paused' : 'Offline Library'}
          </Text>
          {(['recent', 'title', 'size'] as SortMode[]).map((mode) => (
            <Pressable key={mode} onPress={() => setSort(mode)} style={{ marginLeft: 12 }}>
              <Text style={{
                color: sort === mode ? colors.accent : colors.muted,
                fontWeight: '800', fontSize: 12, textTransform: 'capitalize',
              }}>{mode}</Text>
            </Pressable>
          ))}
        </View>

        {!visible.length ? (
          <EmptyState message={filter === 'all'
            ? 'No downloads yet. Download a movie, episode, music video or drama episode and it will live here for offline viewing.'
            : `No ${KIND_LABEL[filter as DownloadKind]} downloads yet. Only genuinely downloadable MP4 sources can be saved offline.`} />
        ) : (
          <>
            {active.map(renderCard)}
            {completedGroups.map((group) => (
              <View key={group.kind}>
                <Text style={{ color: colors.text, fontSize: 18, fontWeight: '900', marginTop: 14, marginBottom: 12 }}>
                  {KIND_LABEL[group.kind]}
                </Text>
                {group.records.map(renderCard)}
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}
