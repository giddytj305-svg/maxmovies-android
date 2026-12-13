import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import { api } from '../api/client';
import { store } from '../storage/store';
import { colors } from '../theme';
import type { TitleItem } from '../types';

export default function DetailsScreen({ route, navigation }: any) {
  const passed: TitleItem = route.params.item;
  const [item, setItem] = useState<TitleItem>(passed);
  const [loading, setLoading] = useState(true);
  const [inList, setInList] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    (async () => {
      const [detail, list] = await Promise.all([api.detail(passed.id), store.getMyList()]);
      setItem({ ...passed, ...detail });
      setInList(list.some((t) => t.id === passed.id));
      setLoading(false);
    })();
  }, [passed.id]);

  const play = (season?: number, episode?: number) =>
    navigation.navigate('Player', { item, season, episode });

  const download = async (season?: number, episode?: number) => {
    setDownloading(true);
    try {
      const options = await api.downloads(item.id, season, episode);
      const best = options[options.length - 1] ?? options[0];
      if (!best?.url) throw new Error('No download source returned by API');
      const safe = item.title.replace(/[^a-z0-9]+/gi, '_');
      const localUri = `${FileSystem.documentDirectory}${safe}${season ? `_S${season}E${episode}` : ''}.mp4`;
      const record = { id: `${item.id}-${season ?? 0}-${episode ?? 0}-${Date.now()}`, title: item.title, url: best.url, quality: best.label ?? best.quality, size: best.size, status: 'downloading' as const, createdAt: Date.now() };
      const existing = await store.getDownloads();
      await store.saveDownloads([record, ...existing]);
      const result = await FileSystem.downloadAsync(best.url, localUri);
      const updated = (await store.getDownloads()).map((d) => d.id === record.id ? { ...d, status: 'done' as const, localUri: result.uri } : d);
      await store.saveDownloads(updated);
      Alert.alert('Download complete', `${item.title} saved for offline viewing. Find it in Downloads.`);
    } catch (e: any) {
      Alert.alert('Download failed', e?.message ?? 'Could not download this title.');
    } finally { setDownloading(false); }
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /></View>;
  const seasons = item.seasons?.length ? item.seasons : item.isSeries ? [{ season: 1, episodes: [{ episode: 1 }, { episode: 2 }, { episode: 3 }] }] : [];
  return (
    <ScrollView style={styles.screen}>
      {item.backdrop || item.cover
        ? <Image source={{ uri: item.backdrop || item.cover }} style={styles.backdrop} resizeMode="cover" />
        : <View style={[styles.backdrop, styles.placeholder]}><Text style={styles.big}>M</Text></View>}
      <View style={styles.body}>
        <Text style={styles.title}>{item.title}</Text>
        <Text style={styles.meta}>{[item.year, item.rating ? `★ ${item.rating}` : '', item.isSeries ? 'Series' : 'Movie', ...(item.genres ?? [])].filter(Boolean).join('  ·  ')}</Text>
        {!!item.description && <Text style={styles.desc}>{item.description}</Text>}
        <View style={styles.actions}>
          <Pressable style={[styles.btn, styles.primary]} onPress={() => play(item.isSeries ? 1 : undefined, item.isSeries ? 1 : undefined)}>
            <Text style={styles.btnText}>▶  Play</Text>
          </Pressable>
          <Pressable style={styles.btn} onPress={async () => { const list = await store.toggleMyList(item); setInList(list.some((t) => t.id === item.id)); }}>
            <Text style={styles.btnText}>{inList ? '✓ My List' : '+ My List'}</Text>
          </Pressable>
          <Pressable style={styles.btn} disabled={downloading} onPress={() => download(item.isSeries ? 1 : undefined, item.isSeries ? 1 : undefined)}>
            <Text style={styles.btnText}>{downloading ? 'Downloading…' : '⬇ Download'}</Text>
          </Pressable>
        </View>
        {seasons.map((s) => (
          <View key={s.season} style={styles.season}>
            <Text style={styles.seasonTitle}>Season {s.season}</Text>
            {(s.episodes?.length ? s.episodes : Array.from({ length: s.episodeCount ?? 1 }, (_, i) => ({ episode: i + 1, title: undefined as string | undefined }))).map((ep) => (
              <Pressable key={ep.episode} style={styles.episode} onPress={() => play(s.season, ep.episode)}>
                <Text style={styles.epText}>▶  Episode {ep.episode}{ep.title ? ` — ${ep.title}` : ''}</Text>
                <Text style={styles.dl} onPress={() => download(s.season, ep.episode)}>⬇</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  backdrop: { width: '100%', height: 240, backgroundColor: colors.card },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  big: { color: colors.accent, fontSize: 72, fontWeight: '900' },
  body: { padding: 16, gap: 10 },
  title: { color: colors.text, fontSize: 26, fontWeight: '900' },
  meta: { color: colors.muted },
  desc: { color: '#D6DEEC', lineHeight: 21 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  btn: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10 },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  btnText: { color: '#fff', fontWeight: '800' },
  season: { marginTop: 18, gap: 8 },
  seasonTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
  episode: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: colors.surface, padding: 14, borderRadius: 10 },
  epText: { color: colors.text, fontWeight: '600' },
  dl: { color: colors.accent, fontWeight: '900' },
});
