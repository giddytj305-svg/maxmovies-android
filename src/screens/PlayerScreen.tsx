import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { api } from '../api/client';
import { store } from '../storage/store';
import { colors } from '../theme';
import type { PlaybackData, TitleItem } from '../types';

export default function PlayerScreen({ route }: any) {
  const item: TitleItem = route.params.item;
  const season: number | undefined = route.params.season;
  const episode: number | undefined = route.params.episode;
  const localUri: string | undefined = route.params.localUri;
  const [playback, setPlayback] = useState<PlaybackData | null>(null);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        if (localUri) { setPlayback({ id: item.id, streams: [{ url: localUri, label: 'Offline' }], subtitles: [] }); return; }
        const data = season && episode ? await api.episodes(item.id, season, episode) : await api.sources(item.id, season, episode);
        const subs = await api.subtitles(item.id, season, episode).catch(() => []);
        setPlayback({ ...data, subtitles: data.subtitles.length ? data.subtitles : subs });
      } catch (e: any) { setError(e?.message ?? 'Could not load playback sources'); }
    })();
  }, [item.id, season, episode, localUri]);

  const streamUrl = playback?.streams[sourceIndex]?.url ?? '';
  const player = useVideoPlayer(streamUrl ? { uri: streamUrl } : null, (p) => {
    p.loop = false;
    // Resume position is restored below once the player is ready.
    p.play();
  });

  useEffect(() => {
    if (!streamUrl) return;
    let alive = true;
    (async () => {
      const saved = await store.getProgress(`${item.id}-${season ?? 0}-${episode ?? 0}`);
      if (alive && saved > 5) { try { player.currentTime = saved; } catch {} }
    })();
    const timer = setInterval(() => {
      try { if (player.currentTime > 0) store.saveProgress(`${item.id}-${season ?? 0}-${episode ?? 0}`, player.currentTime); } catch {}
    }, 5000);
    return () => { alive = false; clearInterval(timer); };
  }, [streamUrl]);

  if (error) return <View style={styles.center}><Text style={styles.err}>{error}</Text></View>;
  if (!playback) return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /><Text style={styles.muted}>Loading stream…</Text></View>;

  return (
    <ScrollView style={styles.screen}>
      <VideoView player={player} style={styles.video} allowsFullscreen allowsPictureInPicture contentFit="contain" nativeControls />
      <View style={styles.body}>
        <Text style={styles.title}>{item.title}{season ? `  ·  S${season} E${episode}` : ''}</Text>
        <Text style={styles.label}>Quality / Source</Text>
        <View style={styles.chips}>
          {playback.streams.map((s, i) => (
            <Pressable key={`${s.url}-${i}`} onPress={() => setSourceIndex(i)}
              style={[styles.chip, i === sourceIndex && styles.chipActive]}>
              <Text style={styles.chipText}>{s.label ?? s.quality ?? s.resolution ?? `Source ${i + 1}`}{s.format ? ` · ${s.format}` : ''}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.label}>Subtitles</Text>
        {playback.subtitles.length
          ? playback.subtitles.map((t, i) => <Text key={i} style={styles.muted}>• {t.label ?? t.language ?? 'Subtitle track'} — {t.url}</Text>)
          : <Text style={styles.muted}>No subtitle tracks returned by the API for this title. When /api/subtitles returns tracks they will be listed here; expo-video subtitle rendering depends on the stream manifest (HLS/DASH) carrying the tracks.</Text>}
        <Text style={styles.muted}>Tip: tap the fullscreen icon in the player controls. Your position is saved automatically every 5 seconds.</Text>
      </View>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  video: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' },
  body: { padding: 16, gap: 10, backgroundColor: colors.bg },
  title: { color: colors.text, fontSize: 20, fontWeight: '800' },
  label: { color: colors.text, fontWeight: '800', marginTop: 8 },
  muted: { color: colors.muted, lineHeight: 20 },
  err: { color: colors.danger, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: '#fff', fontWeight: '700' },
});
