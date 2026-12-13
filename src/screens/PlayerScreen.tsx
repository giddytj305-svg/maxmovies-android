import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { playbackService } from '../api/playbackService';
import { API_BASE_URL } from '../config';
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

function isPlayableUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(https?|file|content):\/\//i.test(url.trim());
}

// Cinemax stream hosts reject some default player user-agents; a browser-like
// UA + referer is sent only for those hosts so Live TV / sports HLS is untouched.
function sourceFor(url: string) {
  if (/hakunaymatata\.com/i.test(url)) {
    return {
      uri: url,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
        Referer: `${API_BASE_URL}/`,
      },
    };
  }
  return { uri: url };
}

class PlayerErrorBoundary extends React.Component<
  { children: React.ReactNode; onError: (message: string) => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error: Error) { this.props.onError(error?.message || 'The video player failed to start.'); }
  render() {
    if (this.state.hasError) {
      return (
        <View style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <Text style={{ color: '#fff', fontWeight: '700', textAlign: 'center' }}>
            The video player could not start for this source.
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function PlayerScreen({ route, navigation }: any) {
  useKeepAwake();
  const { colors } = useTheme();
  const p = route?.params ?? {};
  const season = p.season ?? 0; const episode = p.episode ?? 0;
  const [sourceIdx, setSourceIdx] = useState(0);
  const [subtitle, setSubtitle] = useState<SubtitleTrack | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [now, setNow] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [boundaryKey, setBoundaryKey] = useState(0);
  const resumed = useRef(false);
  const loadedUrlRef = useRef<string | null>(null);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const triedRef = useRef<Set<string>>(new Set());

  const playback = useQuery({
    queryKey: ['playback', p.id, season, episode],
    queryFn: () => playbackService.playback(p.id, p.detailPath, season, episode),
    enabled: !!p.id && !!p.detailPath && !p.directUrl && !p.localUri,
  });

  const streams: StreamSource[] = useMemo(() => {
    let list: StreamSource[] = [];
    if (p.localUri) list = [{ id: 'local', url: p.localUri, label: 'Offline', format: 'MP4', resolution: 0, size: 0 }];
    else if (p.directUrl) list = [{ id: 'direct', url: p.directUrl, label: 'Stream', format: String(p.directUrl).includes('.m3u8') ? 'HLS' : 'MP4', resolution: 0, size: 0 }];
    else list = [...(playback.data?.streams ?? [])].sort((a, b) => (b.resolution || 0) - (a.resolution || 0));
    return list.filter((s) => isPlayableUrl(s?.url));
  }, [playback.data, p.directUrl, p.localUri]);

  const streamsRef = useRef(streams);
  streamsRef.current = streams;
  const sourceIdxRef = useRef(sourceIdx);
  sourceIdxRef.current = sourceIdx;
  const current = streams[Math.min(sourceIdx, Math.max(0, streams.length - 1))];

  // Create the player ONCE with no source. Passing a changing source to
  // useVideoPlayer releases/recreates the native player on every change
  // (null -> stream, quality switch, error fallback), and reading the old
  // player afterwards can crash natively. Source changes go through replace().
  const player = useVideoPlayer(null, (pl) => {
    try { pl.timeUpdateEventInterval = 1; } catch { /* player not ready */ }
  });

  const advanceOrFail = useCallback((message?: string) => {
    const list = streamsRef.current;
    const next = list.findIndex((s, i) => i > sourceIdxRef.current && !triedRef.current.has(s.url));
    if (next >= 0) {
      setSourceIdx(next);
    } else {
      setFailed(message || 'This source could not be played. It may have expired or the server rejected the request.');
    }
  }, []);

  // Load / switch source on the single player instance.
  useEffect(() => {
    const url = current?.url;
    if (!isPlayableUrl(url) || loadedUrlRef.current === url) return;
    loadedUrlRef.current = url;
    triedRef.current.add(url);
    resumed.current = false;
    try {
      player.replace(sourceFor(url));
    } catch {
      advanceOrFail('The video player could not load this source.');
      return;
    }
    try { player.play(); } catch { /* statusChange will surface real errors */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url]);

  useEffect(() => {
    ScreenOrientation.unlockAsync().catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  useEffect(() => {
    if (!subtitle) { setCues([]); return; }
    let live = true;
    fetch(subtitle.url).then((r) => r.text()).then((t) => { if (live) setCues(parseSrt(t)); })
      .catch(() => { if (live) setCues([]); });
    return () => { live = false; };
  }, [subtitle]);

  // Progress is saved from refs only — never read the native player in cleanup,
  // it may already be released by then.
  const saveProgress = useCallback(() => {
    if (!p.id || positionRef.current <= 0) return;
    const entry = { id: p.id, title: p.title, cover: p.cover ?? '', isSeries: !!p.isSeries,
      season, episode, positionSec: positionRef.current, durationSec: durationRef.current, updatedAt: Date.now() };
    store.saveProgress(entry).catch(() => {});
    store.addHistory(entry).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, season, episode]);

  useEffect(() => {
    let statusSub: { remove: () => void } | undefined;
    let playingSub: { remove: () => void } | undefined;
    let timeSub: { remove: () => void } | undefined;
    try {
      statusSub = player.addListener('statusChange', ({ status, error }: any) => {
        if (status === 'readyToPlay') {
          try { durationRef.current = player.duration || 0; } catch { /* ignore */ }
          if (!resumed.current) {
            resumed.current = true;
            if (p.resumeSec && p.resumeSec > 5) {
              try { player.currentTime = p.resumeSec; } catch { /* ignore */ }
            }
          }
        }
        if (status === 'error') advanceOrFail(error?.message);
      });
    } catch { /* listener unavailable */ }
    try {
      playingSub = player.addListener('playingChange', ({ isPlaying: playing }: any) => setIsPlaying(!!playing));
    } catch { /* ignore */ }
    try {
      timeSub = player.addListener('timeUpdate', ({ currentTime }: any) => {
        if (typeof currentTime === 'number' && isFinite(currentTime)) {
          positionRef.current = currentTime;
          setNow(currentTime);
        }
      });
    } catch { /* ignore */ }
    const save = setInterval(saveProgress, 5000);
    return () => {
      clearInterval(save);
      try { statusSub?.remove(); } catch { /* ignore */ }
      try { playingSub?.remove(); } catch { /* ignore */ }
      try { timeSub?.remove(); } catch { /* ignore */ }
      saveProgress();
      try { player.pause(); } catch { /* already released */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);

  const safeSeek = (delta: number) => {
    try {
      const target = Math.max(0, (player.currentTime || 0) + delta);
      player.currentTime = target;
      positionRef.current = target;
      setNow(target);
    } catch { /* ignore */ }
  };
  const safeTogglePlay = () => {
    try { if (player.playing) player.pause(); else player.play(); } catch { /* ignore */ }
  };

  const cue = cues.find((c) => now >= c.start && now <= c.end);
  const hasNext = p.isSeries && p.maxEpisode && episode >= 1 && episode < p.maxEpisode;

  if (playback.isLoading) return <View style={{ flex: 1, backgroundColor: '#000' }}><Loading label="Resolving stream…" /></View>;
  if (playback.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not resolve playback for this title." onRetry={() => playback.refetch()} /></View>;
  if (!streams.length) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="No playable source was returned for this title." onRetry={() => playback.refetch()} /></View>;
  if (failed) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message={failed} onRetry={() => {
      setFailed(null); triedRef.current.clear(); loadedUrlRef.current = null;
      setSourceIdx(0); setBoundaryKey((k) => k + 1); playback.refetch();
    }} /></View>;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <View style={{ paddingTop: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable onPress={() => navigation.goBack()}><Ionicons name="arrow-back" size={26} color="#fff" /></Pressable>
        <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '800', fontSize: 16, flex: 1 }}>
          {p.title}{p.isSeries && episode ? `  •  S${season} E${episode}` : ''}</Text>
      </View>
      <View>
        <PlayerErrorBoundary key={boundaryKey} onError={(message) => advanceOrFail(message)}>
          <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }}
            nativeControls allowsFullscreen allowsPictureInPicture={false}
            startsPictureInPictureAutomatically={false} contentFit="contain" />
        </PlayerErrorBoundary>
        {cue ? <View style={styles.cueWrap}><Text style={styles.cue}>{cue.text}</Text></View> : null}
      </View>
      <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <Pressable style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => safeSeek(-10)}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>−10s</Text></Pressable>
          <Pressable style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => safeSeek(10)}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>+10s</Text></Pressable>
          <Pressable style={[styles.chip, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={safeTogglePlay}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{isPlaying ? 'Pause' : 'Play'}</Text></Pressable>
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
