import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { playbackService } from '../api/playbackService';
import { useTheme } from '../context/ThemeContext';
import { ErrorState, Loading } from '../components/ui';
import { store } from '../storage/store';
import type { StreamSource, SubtitleTrack } from '../types';

interface Cue { start: number; end: number; text: string }
function parseSrt(raw: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of raw.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n').filter(Boolean);
    const timeLine = lines.find((l) => l.includes('-->'));
    if (!timeLine) continue;
    const parse = (s: string) => { const [h, m, rest] = s.trim().split(':'); const [sec, ms] = (rest || '0').split(/[,.]/);
      return (+h) * 3600 + (+m) * 60 + (+sec) + (+(ms || 0)) / 1000; };
    const [a, b] = timeLine.split('-->');
    const text = lines.slice(lines.indexOf(timeLine) + 1).join('\n').replace(/<[^>]+>/g, '');
    if (text) cues.push({ start: parse(a), end: parse(b), text });
  }
  return cues;
}

export default function PlayerScreen({ route, navigation }: any) {
  useKeepAwake();
  const { colors } = useTheme();
  const p = route.params;
  const season = p.season ?? 0; const episode = p.episode ?? 0;
  const [sourceIdx, setSourceIdx] = useState(0);
  const [subtitle, setSubtitle] = useState<SubtitleTrack | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [now, setNow] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const resumed = useRef(false);

  const playback = useQuery({
    queryKey: ['playback', p.id, season, episode],
    queryFn: () => playbackService.playback(p.id, p.detailPath, season, episode),
    enabled: !!p.id && !!p.detailPath && !p.directUrl && !p.localUri,
  });

  const streams: StreamSource[] = useMemo(() => {
    if (p.localUri) return [{ id: 'local', url: p.localUri, label: 'Offline', format: 'MP4', resolution: 0, size: 0 }];
    if (p.directUrl) return [{ id: 'direct', url: p.directUrl, label: 'Stream', format: p.directUrl.includes('.m3u8') ? 'HLS' : 'MP4', resolution: 0, size: 0 }];
    return [...(playback.data?.streams ?? [])].sort((a, b) => (b.resolution || 0) - (a.resolution || 0));
  }, [playback.data, p.directUrl, p.localUri]);

  const current = streams[Math.min(sourceIdx, Math.max(0, streams.length - 1))];
  const player = useVideoPlayer(current?.url ?? null, (pl) => { pl.timeUpdateEventInterval = 1; pl.play(); });

  useEffect(() => { ScreenOrientation.unlockAsync().catch(() => {}); }, []);
  useEffect(() => {
    if (!subtitle) { setCues([]); return; }
    let live = true;
    fetch(subtitle.url).then((r) => r.text()).then((t) => { if (live) setCues(parseSrt(t)); })
      .catch(() => { if (live) setCues([]); });
    return () => { live = false; };
  }, [subtitle]);

  const saveProgress = useCallback(() => {
    if (!p.id) return;
    const entry = { id: p.id, title: p.title, cover: p.cover ?? '', isSeries: !!p.isSeries,
      season, episode, positionSec: player.currentTime || 0, durationSec: player.duration || 0, updatedAt: Date.now() };
    store.saveProgress(entry); store.addHistory(entry);
  }, [p.id, season, episode]);

  useEffect(() => {
    const t = setInterval(() => { setNow(player.currentTime || 0); }, 500);
    const save = setInterval(saveProgress, 5000);
    const sub = player.addListener('statusChange', ({ status, error }: any) => {
      if (status === 'readyToPlay' && !resumed.current) {
        resumed.current = true;
        if (p.resumeSec && p.resumeSec > 5) player.currentTime = p.resumeSec;
      }
      if (status === 'error') {
        if (sourceIdx + 1 < streams.length) { setSourceIdx(sourceIdx + 1); }
        else setFailed(error?.message || 'This source could not be played. It may have expired.');
      }
    });
    return () => { clearInterval(t); clearInterval(save); sub.remove(); saveProgress(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, sourceIdx, streams.length]);

  const cue = cues.find((c) => now >= c.start && now <= c.end);
  const hasNext = p.isSeries && p.maxEpisode && episode >= 1 && episode < p.maxEpisode;

  if (playback.isLoading) return <View style={{ flex: 1, backgroundColor: '#000' }}><Loading label="Resolving stream…" /></View>;
  if (playback.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not resolve playback for this title." onRetry={() => playback.refetch()} /></View>;
  if (!streams.length) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="No playable source was returned for this title." onRetry={() => playback.refetch()} /></View>;
  if (failed) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message={failed} onRetry={() => { setFailed(null); setSourceIdx(0); playback.refetch(); }} /></View>;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <View style={{ paddingTop: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable onPress={() => navigation.goBack()}><Ionicons name="arrow-back" size={26} color="#fff" /></Pressable>
        <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '800', fontSize: 16, flex: 1 }}>
          {p.title}{p.isSeries && episode ? `  •  S${season} E${episode}` : ''}</Text>
      </View>
      <View>
        <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }}
          nativeControls allowsFullscreen allowsPictureInPicture contentFit="contain" />
        {cue ? <View style={styles.cueWrap}><Text style={styles.cue}>{cue.text}</Text></View> : null}
      </View>
      <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <Pressable style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => { player.currentTime = Math.max(0, player.currentTime - 10); }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>−10s</Text></Pressable>
          <Pressable style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => { player.currentTime = player.currentTime + 10; }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>+10s</Text></Pressable>
          <Pressable style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => (player.playing ? player.pause() : player.play())}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{player.playing ? 'Pause' : 'Play'}</Text></Pressable>
          {hasNext ? <Pressable style={[styles.chip, { backgroundColor: colors.accent }]}
            onPress={() => navigation.replace('Player', { ...p, episode: episode + 1, resumeSec: 0 })}>
            <Text style={{ color: '#fff', fontWeight: '800' }}>Next Episode →</Text></Pressable> : null}
        </View>

        <Text style={[styles.heading, { color: colors.text }]}>Quality / Source</Text>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          {streams.map((s, i) => (
            <Pressable key={s.id || i} onPress={() => { setSourceIdx(i); setFailed(null); }}
              style={[styles.chip, { backgroundColor: i === sourceIdx ? colors.accent : colors.card, borderColor: colors.border }]}>
              <Text style={{ color: i === sourceIdx ? '#fff' : colors.text, fontWeight: '700' }}>
                {s.label || s.format}{s.size ? ` • ${(s.size / 1048576).toFixed(0)} MB` : ''}</Text>
            </Pressable>))}
        </View>

        <Text style={[styles.heading, { color: colors.text }]}>Subtitles</Text>
        {playback.data?.subtitles?.length ? (
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Pressable onPress={() => setSubtitle(null)}
              style={[styles.chip, { backgroundColor: !subtitle ? colors.accent : colors.card, borderColor: colors.border }]}>
              <Text style={{ color: !subtitle ? '#fff' : colors.text, fontWeight: '700' }}>Off</Text></Pressable>
            {playback.data.subtitles.map((s) => (
              <Pressable key={s.code + s.url} onPress={() => setSubtitle(s)}
                style={[styles.chip, { backgroundColor: subtitle?.code === s.code ? colors.accent : colors.card, borderColor: colors.border }]}>
                <Text style={{ color: subtitle?.code === s.code ? '#fff' : colors.text, fontWeight: '700' }}>{s.language || s.code}</Text>
              </Pressable>))}
          </View>
        ) : <Text style={{ color: colors.muted }}>No subtitles returned for this source.</Text>}
        <Text style={{ color: colors.muted, marginTop: 20, fontSize: 12 }}>
          Tip: use the fullscreen button on the player for landscape. Progress is saved automatically for Continue Watching.
        </Text>
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, borderWidth: 1 },
  heading: { fontSize: 16, fontWeight: '800', marginTop: 22, marginBottom: 10 },
  cueWrap: { position: 'absolute', bottom: 14, left: 16, right: 16, alignItems: 'center' },
  cue: { color: '#fff', backgroundColor: 'rgba(0,0,0,0.72)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, fontSize: 15, textAlign: 'center' },
});
