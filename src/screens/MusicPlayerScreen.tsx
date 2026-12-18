// Music-mode player (Day 2, 2026-12-16 — PRODUCTION_PLAN §7.2).
// Separate screen on purpose: the proven movie PlayerScreen and its
// Cinemax-exact construction are untouched. This screen reuses the
// exact same resolution pipeline (moviebox.detail -> phone-direct
// first, server fallback, CDN probe winner, 123movienow identity via
// media.ts) and adds music behaviour on top: queue from the current
// result list, next/prev, shuffle, repeat off/all/one, auto-advance,
// favorite + download. Content is music video, so the video shows in
// a 16:9 card with artwork as the poster while it loads.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import {
  View, Text, Pressable, Image, ScrollView, PanResponder,
  ActivityIndicator, StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as IntentLauncher from 'expo-intent-launcher';
import { useImmersive } from '../immersive';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { movieService } from '../api/movieService';
import { playbackService } from '../api/playbackService';
import { directPlaybackWithDiagnostics } from '../api/movieboxDirect';
import { isHakunayUrl, mergedStreamHeaders, parseMediaUrl } from '../api/media';
import {
  applyCdnWinner, clearCachedCdnProfile, formatProbeAttempts,
  probeCdnPools, type CdnProbeOutcome,
} from '../api/cdnProbe';
import { startDownload } from '../storage/downloads';
import { store } from '../storage/store';
import { useTheme } from '../context/ThemeContext';
import { ErrorState, OfflineBanner, SectionHeader, BrandHeader } from '../components/ui';
import { CachedImage } from '../components/CachedImage';
import { useOnline, useReconnect } from '../offline';
import { tokens } from '../theme';
import {
  musicStore, musicArtistLine, musicMetaLine, type MusicRepeatMode, type MusicEqPreset,
} from '../music';
import type { MusicItem, QualityPreference, StreamSource } from '../types';

function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}
function isPlayableUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(https?|file|content):\/\//i.test(url.trim());
}
// Identical source construction to the movie player: |header suffix
// parsing + merged Cinemax-exact identity headers, HLS/DASH content
// type hints, caching for progressive files. Do not diverge.
function sourceFor(stream: StreamSource) {
  const { uri } = parseMediaUrl(stream.url);
  const headers = mergedStreamHeaders(stream);
  const isHls = /hls/i.test(stream.format || '') || /\.m3u8(\?|$)/i.test(uri);
  const isDash = /dash/i.test(stream.format || '') || /\.mpd(\?|$)/i.test(uri);
  const isLocal = /^(file|content):/i.test(uri);
  return {
    uri,
    ...(headers ? { headers } : {}),
    ...(isHls ? { contentType: 'hls' as const } : isDash ? { contentType: 'dash' as const } : {}),
    useCaching: !isHls && !isLocal,
  };
}

const MAX_SOURCE_ATTEMPTS = 4; // hard cap per track; manual Retry resets
const ATTEMPT_TIMEOUT_MS = 6000; // watchdog: no readyToPlay -> next source/fail

const EQ_PRESETS: { id: MusicEqPreset; label: string; gain: number }[] = [
  { id: 'flat', label: 'Flat', gain: 0.9 },
  { id: 'bass', label: 'Bass Boost', gain: 1 },
  { id: 'vocal', label: 'Vocal', gain: 0.95 },
  { id: 'treble', label: 'Treble', gain: 0.92 },
  { id: 'loud', label: 'Loudness', gain: 1 },
];

export default function MusicPlayerScreen({ route, navigation }: any) {
  // No useKeepAwake: screen may turn off, audio keeps playing (background).
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const queue: MusicItem[] = route?.params?.queue ?? [];
  const queueTitle: string = route?.params?.queueTitle ?? 'Queue';
  const [index, setIndex] = useState(() =>
    Math.max(0, Math.min(route?.params?.index ?? 0, Math.max(0, queue.length - 1))));
  const item: MusicItem | undefined = queue[index];

  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<MusicRepeatMode>('off');
  const [isFavorite, setIsFavorite] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sourceIdx, setSourceIdx] = useState(0);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const online = useOnline();
  const onlineRef = useRef<boolean | null>(null);
  onlineRef.current = online;
  const [ended, setEnded] = useState(false);
  const [probe, setProbe] = useState<CdnProbeOutcome | null>(null);
  const [probeDone, setProbeDone] = useState(false);
  const [qualityPref, setQualityPref] = useState<QualityPreference>('auto');
  const [retryNonce, setRetryNonce] = useState(0);
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [artworkMode, setArtworkMode] = useState(false);
  const [eq, setEq] = useState<MusicEqPreset>('loud');
  useImmersive(isFullscreen);

  const triedRef = useRef<Set<string>>(new Set());
  const loadedUrlRef = useRef<string | null>(null);
  const probeKeyRef = useRef<string | null>(null);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const seekWidth = useRef(1);
  const historyRef = useRef<number[]>([]); // for shuffle-aware Previous
  const endedForRef = useRef<string | null>(null); // stale playToEnd guard
  const resumeOnFocusRef = useRef(false);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---- Resolution: detail first, then Cinemax-exact playback ----
  const detailQuery = useQuery({
    queryKey: ['detail', item?.id],
    queryFn: () => movieService.detail(item!.id),
    enabled: !!item,
  });
  const detail = detailQuery.data;
  const detailPath = detail?.detailPath || item?.detailPath || '';
  const canResolve = !!item && detailQuery.isFetched && !!detailPath;
  const directQuery = useQuery({
    queryKey: ['direct-playback', item?.id, 0, 0],
    queryFn: () => directPlaybackWithDiagnostics(item!.id, detailPath, 0, 0),
    enabled: canResolve, staleTime: 0, gcTime: 0, refetchOnMount: 'always', retry: 0,
  });
  const playback = useQuery({
    queryKey: ['playback', item?.id, 0, 0],
    queryFn: () => playbackService.playback(item!.id, detailPath, 0, 0),
    enabled: canResolve, staleTime: 0, gcTime: 0, refetchOnMount: 'always', retry: 0,
  });
  const direct = directQuery.data?.data ?? null;
  // Wait for direct to settle before loading any server source (the
  // server pool is the known-429 fallback), same as the movie player.
  const resolutionReady = canResolve && directQuery.isFetched;

  const streams: StreamSource[] = useMemo(() => {
    const cap = direct?.maxResolution ? Math.min(720, direct.maxResolution) : 720;
    const target = typeof qualityPref === 'number' ? qualityPref : cap;
    const byQuality = (a: StreamSource, b: StreamSource) => {
      if (typeof qualityPref !== 'number') {
        const over = (st: StreamSource) => ((st.resolution || 0) > cap ? 1 : 0);
        if (over(a) !== over(b)) return over(a) - over(b);
      }
      return Math.abs((a.resolution || 0) - target) - Math.abs((b.resolution || 0) - target)
        || (a.resolution || 0) - (b.resolution || 0);
    };
    const directPool = [...(direct?.streams ?? [])].sort(byQuality)
      .map((st) => ({ ...st, origin: 'direct' as const }));
    const serverPool = [...(playback.data?.streams ?? [])].sort(byQuality)
      .map((st) => ({ ...st, origin: 'server' as const }));
    const merged = [...new Map([...directPool, ...serverPool].map((st) => [st.url, st])).values()];
    const list = typeof qualityPref === 'number'
      ? [...merged.filter((st) => st.resolution === qualityPref),
         ...merged.filter((st) => st.resolution !== qualityPref)]
      : merged;
    return list.filter((s) => isPlayableUrl(s?.url));
  }, [direct, playback.data, qualityPref]);

  const effectiveStreams = useMemo(
    () => streams.map((st) => applyCdnWinner(st, probe?.winner ?? null)),
    [streams, probe]);
  const streamsRef = useRef(effectiveStreams);
  streamsRef.current = effectiveStreams;
  const sourceIdxRef = useRef(sourceIdx);
  sourceIdxRef.current = sourceIdx;
  const current = effectiveStreams[Math.min(sourceIdx, Math.max(0, effectiveStreams.length - 1))];

  // Create the player ONCE with no source; source changes via replace()
  // (recreating the native player per source can crash — movie player rule).
  const player = useVideoPlayer(null, (pl) => {
    try { pl.timeUpdateEventInterval = 0.5; } catch { /* not ready */ }
    // Screen-off / background audio (Max v1.2.4): stays active in
    // background + now-playing notification controls. Requires
    // supportsBackgroundPlayback in app.json (foreground service).
    try { (pl as any).staysActiveInBackground = true; } catch { /* unsupported */ }
    try { (pl as any).showNowPlayingNotification = true; } catch { /* unsupported */ }
  });

  // ---- Queue navigation ----
  const changeTrack = useCallback((next: number, pushHistory = true) => {
    if (next === index || next < 0 || next >= queue.length) return;
    if (pushHistory) historyRef.current.push(index);
    setIndex(next);
  }, [index, queue.length]);

  const nextIndex = useCallback((auto: boolean): number => {
    if (queue.length < 2) return -1;
    if (shuffle) {
      let n = index;
      while (n === index) n = Math.floor(Math.random() * queue.length);
      return n;
    }
    if (index + 1 < queue.length) return index + 1;
    // End of queue: auto-advance only wraps on repeat-all; a manual
    // Next tap wraps so the button never feels dead.
    return (!auto || repeat === 'all') ? 0 : -1;
  }, [queue.length, shuffle, index, repeat]);

  const goNext = useCallback((auto = false) => {
    const n = nextIndex(auto);
    if (n >= 0) changeTrack(n);
    return n;
  }, [nextIndex, changeTrack]);

  const restartTrack = useCallback(() => {
    endedForRef.current = null;
    setEnded(false);
    try { player.currentTime = 0; player.play(); } catch { /* ignore */ }
    positionRef.current = 0;
    setNow(0);
  }, [player]);

  const goPrev = useCallback(() => {
    // Standard music behaviour: >3s in, Previous restarts the track.
    if (positionRef.current > 3 || queue.length < 2) { restartTrack(); return; }
    const fromHistory = historyRef.current.pop();
    if (fromHistory != null && fromHistory !== index) { setIndex(fromHistory); return; }
    changeTrack(index - 1 >= 0 ? index - 1 : queue.length - 1, false);
  }, [queue.length, restartTrack, index, changeTrack]);

  const handleEnded = useCallback(() => {
    const key = `${item?.id ?? ''}:${loadedUrlRef.current ?? ''}`;
    if (endedForRef.current === key) return; // duplicate/stale end event
    endedForRef.current = key;
    if (repeat === 'one') { restartTrack(); return; }
    if (goNext(true) < 0) {
      setEnded(true);
      setIsPlaying(false);
    }
  }, [item?.id, repeat, restartTrack, goNext]);
  const handleEndedRef = useRef(handleEnded);
  handleEndedRef.current = handleEnded;

  // ---- Per-track reset + recently played + favorite state ----
  useEffect(() => {
    setSourceIdx(0);
    setNow(0); setDuration(0); setBuffered(0);
    setFailed(null); setEnded(false); setLoading(true); setIsPlaying(false);
    try { player.pause(); } catch { /* previous track may not be loaded */ }
    setProbe(null); setProbeDone(false);
    triedRef.current.clear();
    loadedUrlRef.current = null;
    probeKeyRef.current = null;
    endedForRef.current = null;
    positionRef.current = 0;
    durationRef.current = 0;
    if (item) {
      musicStore.addRecent(item).catch(() => {});
      musicStore.getFavorites()
        .then((l) => setIsFavorite(l.some((x) => x.id === item.id))).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  useEffect(() => {
    musicStore.getPrefs().then((p) => { setShuffle(!!p.shuffle); setRepeat(p.repeat ?? 'off'); if (p.eq) setEq(p.eq); }).catch(() => {});
    store.getQuality().then(setQualityPref).catch(() => {});
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  const persistPrefs = (next: { shuffle: boolean; repeat: MusicRepeatMode; eq: MusicEqPreset }) =>
    musicStore.setPrefs(next).catch(() => {});
  const toggleShuffle = () => {
    const next = !shuffle;
    setShuffle(next);
    persistPrefs({ shuffle: next, repeat, eq });
  };
  const cycleRepeat = () => {
    const next: MusicRepeatMode = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
    setRepeat(next);
    persistPrefs({ shuffle, repeat: next, eq });
  };
  // Equalizer: expo-video exposes no native EQ bands, so presets set
  // the output level and the deep bands open the phone's own audio
  // effects panel (honest limit, no fake sliders).
  const applyEq = useCallback((preset: MusicEqPreset) => {
    const gain = EQ_PRESETS.find((x) => x.id === preset)?.gain ?? 1;
    try { (player as any).volume = gain; } catch { /* ignore */ }
  }, [player]);
  useEffect(() => { applyEq(eq); }, [eq, applyEq, item?.id]);
  const pickEq = (preset: MusicEqPreset) => {
    setEq(preset);
    persistPrefs({ shuffle, repeat, eq: preset });
  };
  const openPhoneEq = async () => {
    try {
      await IntentLauncher.startActivityAsync(
        'android.media.action.DISPLAY_AUDIO_EFFECT_CONTROL_PANEL',
        { extra: { 'android.media.extra.PACKAGE_NAME': 'com.max.maxmovies' } });
    } catch {
      showDialog('Equalizer', 'Your phone has no system equalizer panel. The presets above still apply.');
    }
  };
  const toggleFullscreen = async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    try {
      await ScreenOrientation.lockAsync(next
        ? ScreenOrientation.OrientationLock.LANDSCAPE
        : ScreenOrientation.OrientationLock.PORTRAIT_UP);
    } catch { /* layout still fills screen */ }
  };

  // Background audio: leaving this screen (browse/Details/screen off)
  // must NOT pause the track. It only stops on explicit pause, queue
  // end, or leaving via Back handled by unmount cleanup below.

  // ---- CDN probe (once per track, before loading hakunay streams) ----
  const probeTarget = canResolve ? streams.find((st) => isHakunayUrl(st.url)) : undefined;
  useEffect(() => {
    if (!canResolve || !resolutionReady) return;
    if (!probeTarget) { setProbeDone(true); return; }
    const key = `${item?.id}-music-${retryNonce}`;
    if (probeKeyRef.current === key) return;
    probeKeyRef.current = key;
    let live = true;
    const originHost = (() => {
      try { return new URL(probeTarget.headers?.Origin || '').hostname; } catch { return '123movienow.cc'; }
    })();
    probeCdnPools(streams, detailPath, originHost || '123movienow.cc')
      .then((outcome) => { if (live) { setProbe(outcome); setProbeDone(true); } })
      .catch(() => { if (live) setProbeDone(true); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canResolve, resolutionReady, probeTarget?.url, retryNonce]);

  // ---- Source failover (capped, manual retry only — no loops) ----
  const advanceOrFail = useCallback((_error: any) => {
    if (watchdogRef.current) { clearTimeout(watchdogRef.current); watchdogRef.current = null; }
    if (onlineRef.current === false) { // stay on this track, banner shows, auto-retry on reconnect
      setLoading(false);
      setFailed('No internet connection. This track will retry automatically when you reconnect.');
      return;
    }
    const list = streamsRef.current;
    const next = triedRef.current.size < MAX_SOURCE_ATTEMPTS
      ? list.findIndex((st, i) => i !== sourceIdxRef.current && !triedRef.current.has(st.url))
      : -1;
    if (next >= 0) {
      setLoading(true); // failover stays invisible to the user
      if (failTimerRef.current) clearTimeout(failTimerRef.current);
      failTimerRef.current = setTimeout(() => setSourceIdx(next), 800);
    } else {
      setLoading(false);
      clearCachedCdnProfile().catch(() => {});
      setFailed("This track couldn't play right now. Check your connection and try again.");
    }
  }, []);
  const advanceOrFailRef = useRef(advanceOrFail);
  advanceOrFailRef.current = advanceOrFail;

  // Load / switch source on the single player instance.
  useEffect(() => {
    const url = current?.url;
    if (!resolutionReady || !probeDone || !current || !isPlayableUrl(url)
      || loadedUrlRef.current === url) return;
    loadedUrlRef.current = url;
    triedRef.current.add(url);
    setLoading(true);
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      if (loadedUrlRef.current === url) advanceOrFailRef.current('timeout');
    }, ATTEMPT_TIMEOUT_MS);
    try {
      player.replace({ ...sourceFor(current), metadata: {
        title: detail?.title || item?.title || 'MaxMovies Music',
        artist: item ? musicArtistLine(item) : 'MaxMovies',
        ...(item?.cover ? { artwork: item.cover } : {}),
      } } as any);
    } catch {
      advanceOrFailRef.current('player load failed');
      return;
    }
    try { player.play(); } catch { /* statusChange surfaces real errors */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url, resolutionReady, probeDone, retryNonce]);

  // Player listeners (registered once; handlers read refs).
  useEffect(() => {
    const subs: { remove: () => void }[] = [];
    const add = (event: string, fn: (e: any) => void) => {
      try { subs.push((player as any).addListener(event, fn)); } catch { /* unavailable */ }
    };
    add('statusChange', ({ status, error }: any) => {
      if (status === 'readyToPlay') {
        if (watchdogRef.current) { clearTimeout(watchdogRef.current); watchdogRef.current = null; }
        setLoading(false);
        try {
          durationRef.current = player.duration || 0;
          setDuration(durationRef.current);
        } catch { /* ignore */ }
      }
      if (status === 'error') advanceOrFailRef.current(error);
    });
    add('playingChange', ({ isPlaying: playing }: any) => setIsPlaying(!!playing));
    add('timeUpdate', ({ currentTime, bufferedPosition }: any) => {
      if (typeof currentTime === 'number' && isFinite(currentTime)) {
        positionRef.current = currentTime;
        setNow(currentTime);
      }
      if (typeof bufferedPosition === 'number' && isFinite(bufferedPosition)) setBuffered(bufferedPosition);
      try {
        const d = player.duration || 0;
        if (d && d !== durationRef.current) { durationRef.current = d; setDuration(d); }
      } catch { /* ignore */ }
    });
    add('playToEnd', () => handleEndedRef.current());
    return () => {
      subs.forEach((s) => { try { s.remove(); } catch { /* ignore */ } });
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
      if (failTimerRef.current) clearTimeout(failTimerRef.current);
      try { player.pause(); } catch { /* already released */ }
    };
  }, [player]);

  const noStreams = canResolve && resolutionReady && probeDone
    && !playback.isLoading && !streams.length;
  const detailFailed = !!item && detailQuery.isFetched && !detailPath;
  // Diagnostics for Settings > Diagnostics only; friendly UI here.
  useEffect(() => {
    if (!failed && !noStreams) return;
    store.setDiagnostics({
      text: [
        `Music: ${item?.title ?? ''} (${item?.id ?? ''})`,
        `Direct streams: ${direct?.streams.length ?? 0} | Server streams: ${playback.data?.streams.length ?? 0}`,
        formatProbeAttempts(probe),
        failed ?? 'No streams resolved.',
      ].filter(Boolean).join('\n'),
      savedAt: Date.now(),
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed, noStreams]);

  const retryAll = () => {
    setFailed(null);
    triedRef.current.clear();
    loadedUrlRef.current = null;
    probeKeyRef.current = null;
    setProbe(null); setProbeDone(false);
    setSourceIdx(0);
    setRetryNonce((n) => n + 1);
    detailQuery.refetch();
    directQuery.refetch();
    playback.refetch();
  };

  useReconnect(online, () => { if (failed) retryAll(); });
  const seekTo = useCallback((target: number) => {
    try {
      const clamped = Math.max(0, durationRef.current ? Math.min(target, durationRef.current) : target);
      player.currentTime = clamped;
      positionRef.current = clamped;
      setNow(clamped);
      if (clamped < (durationRef.current || Infinity) - 1) {
        endedForRef.current = null;
        setEnded(false);
      }
    } catch { /* ignore */ }
  }, [player]);
  const seekFromX = (x: number) => {
    const ratio = Math.max(0, Math.min(1, x / Math.max(1, seekWidth.current)));
    return ratio * (durationRef.current || 0);
  };
  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => setScrubSec(seekFromX(e.nativeEvent.locationX)),
    onPanResponderMove: (e) => setScrubSec(seekFromX(e.nativeEvent.locationX)),
    onPanResponderRelease: (e) => { seekTo(seekFromX(e.nativeEvent.locationX)); setScrubSec(null); },
    onPanResponderTerminate: () => setScrubSec(null),
  })).current;

  if (!item) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <ErrorState message="No track selected." onRetry={() => navigation.goBack()} />
      </View>
    );
  }

  const resolving = !detailQuery.isFetched
    || (canResolve && !directQuery.isFetched)
    || (playback.isLoading && !direct?.streams.length)
    || (!probeDone && streams.length > 0);
  const showError = failed || noStreams || detailFailed;
  const errorMessage = failed
    ?? "This track couldn't play right now. Check your connection and try again.";
  const audioOnly = !!current && (!current.resolution || /mp3|m4a|aac|audio/i.test(current.format || current.url));
  const showArtwork = artworkMode || audioOnly;
  const displaySec = scrubSec ?? now;
  const progressRatio = duration ? Math.max(0, Math.min(1, displaySec / duration)) : 0;
  const bufferedRatio = duration ? Math.max(0, Math.min(1, buffered / duration)) : 0;
  const upNextIdx = shuffle ? -1 : (index + 1 < queue.length ? index + 1 : repeat === 'all' && queue.length > 1 ? 0 : -1);
  const meta = [
    musicMetaLine(item),
    detail?.duration,
    item.rating && item.rating !== '0' && item.rating !== '0.0' ? `★ ${item.rating}` : '',
    current?.resolution ? `${current.resolution}p` : '',
  ].filter(Boolean).join('  •  ');

  const togglePlay = () => {
    if (showError) { retryAll(); return; }
    if (ended) { restartTrack(); return; }
    try { if (player.playing) player.pause(); else player.play(); } catch { /* ignore */ }
  };
  const toggleFavorite = async () => {
    const list = await musicStore.toggleFavorite(item).catch(() => null);
    if (list) setIsFavorite(list.some((x) => x.id === item.id));
  };
  const doDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const d = detail ?? await movieService.detail(item.id);
      showDialog('MaxMovies', await startDownload(
        { ...d, title: d.title || item.title, cover: item.cover || d.cover }, 0, 0, 'music'));
    } catch {
      showDialog('MaxMovies', 'Download could not be started. Check your connection and retry.');
    } finally { setDownloading(false); }
  };
  const openDetails = () =>
    navigation.navigate('Details', { id: item.id, title: item.title, downloadKind: 'music' });

  const roundBtn = (icon: string, label: string, onPress: () => void, active = false, size = 46, iconColor?: string) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ selected: active }} hitSlop={6}
      style={{
        width: size, height: size, borderRadius: size / 2, alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? colors.accentSoft : colors.glass,
        borderWidth: 1, borderColor: active ? colors.accent : colors.glassBorder,
      }}>
      <Ionicons name={icon as any} size={size * 0.46} color={iconColor ?? (active ? colors.accent : colors.text)} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: isFullscreen ? '#000' : colors.bg }}>
      {!isFullscreen ? <BrandHeader navigation={navigation} /> : null}
      <ScrollView scrollEnabled={!isFullscreen}
        contentContainerStyle={{ paddingBottom: isFullscreen ? 0 : 36, flexGrow: 1 }}>
        {/* Now-playing row (brand bar above is retained, once) */}
        {!isFullscreen ? (
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 10,
          paddingHorizontal: tokens.screenPad, paddingTop: 8, paddingBottom: 8,
        }}>
          <Pressable hitSlop={10} onPress={() => navigation.goBack()} accessibilityLabel="Back">
            <Ionicons name="chevron-down" size={26} color={colors.text} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '900', letterSpacing: 1.2 }}>
              NOW PLAYING</Text>
            <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12.5, fontWeight: '700', marginTop: 1 }}>
              {queueTitle} • {index + 1} of {queue.length}</Text>
          </View>
          <Pressable hitSlop={8} onPress={() => setArtworkMode(!artworkMode)}
            accessibilityLabel={showArtwork ? 'Show video' : 'Show artwork (audio mode)'}>
            <Ionicons name={showArtwork ? 'videocam-outline' : 'image-outline'} size={24} color={colors.text} />
          </Pressable>
          <Pressable hitSlop={8} onPress={toggleFullscreen} accessibilityLabel="Fullscreen">
            <Ionicons name="expand-outline" size={23} color={colors.text} />
          </Pressable>
          <Pressable hitSlop={8} onPress={openDetails} accessibilityLabel="Track details">
            <Ionicons name="information-circle-outline" size={24} color={colors.text} />
          </Pressable>
        </View>
        ) : null}

        {/* Video / artwork card */}
        <View style={isFullscreen ? {
          flex: 1, overflow: 'hidden', backgroundColor: '#000',
        } : {
          marginHorizontal: tokens.screenPad, aspectRatio: 16 / 9, borderRadius: 18,
          overflow: 'hidden', backgroundColor: '#000',
          borderWidth: 1, borderColor: colors.glassBorder,
        }}>
          <VideoView player={player} style={{ flex: 1, backgroundColor: '#000' }}
            nativeControls={false} allowsFullscreen allowsPictureInPicture={false}
            startsPictureInPictureAutomatically={false} contentFit="contain" />
          {showArtwork && item.cover ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }]}>
              <CachedImage uri={item.cover} widthPx={720}
                style={[StyleSheet.absoluteFill, { opacity: 0.92 }]} />
              <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 12,
                flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '900', fontSize: 15,
                    textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 6 }}>{detail?.title || item.title}</Text>
                  <Text numberOfLines={1} style={{ color: '#DCE9FF', fontSize: 12, marginTop: 2,
                    textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 6 }}>{musicArtistLine(item)}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 22 }}>
                  {[0.45, 0.9, 0.6, 1, 0.55].map((h, i) => (
                    <View key={i} style={{ width: 4, borderRadius: 2, backgroundColor: colors.accent,
                      height: isPlaying ? 22 * h : 5 }} />
                  ))}
                </View>
              </View>
            </View>
          ) : null}
          {isFullscreen ? (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, padding: 14,
              flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Pressable hitSlop={10} onPress={toggleFullscreen} accessibilityLabel="Exit fullscreen"
                style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: 'rgba(0,0,0,0.45)' }}>
                <Ionicons name="contract-outline" size={21} color="#fff" />
              </Pressable>
              <Text numberOfLines={1} style={{ flex: 1, color: '#fff', fontWeight: '800', fontSize: 14,
                textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 6 }}>{detail?.title || item.title}</Text>
              <Pressable hitSlop={10} onPress={togglePlay} accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: 'rgba(0,0,0,0.45)' }}>
                <Ionicons name={isPlaying ? 'pause' : 'play'} size={21} color="#fff" />
              </Pressable>
            </View>
          ) : null}
          {(loading || resolving) && !showError ? (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
              {item.cover ? (
                <CachedImage uri={item.cover} widthPx={720} style={[StyleSheet.absoluteFill, { opacity: 0.55 }]} />
              ) : null}
              <ActivityIndicator color={colors.accent} size="large" />
              <Text style={{ color: '#fff', marginTop: 10, fontWeight: '700' }}>Loading…</Text>
            </View>
          ) : null}
          {showError ? (
            <View style={[StyleSheet.absoluteFill, {
              alignItems: 'center', justifyContent: 'center', padding: 20,
              backgroundColor: 'rgba(0,0,0,0.72)',
            }]}>
              <Ionicons name="cloud-offline-outline" size={36} color="#fff" />
              <Text style={{ color: '#fff', textAlign: 'center', marginTop: 10, lineHeight: 20 }}>
                {errorMessage}</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                <Pressable onPress={retryAll} style={{
                  backgroundColor: colors.accent, paddingHorizontal: 22, paddingVertical: 11, borderRadius: 999,
                }}>
                  <Text style={{ color: colors.onAccent, fontWeight: '800' }}>Retry</Text>
                </Pressable>
                {queue.length > 1 ? (
                  <Pressable onPress={() => goNext(false)} style={{
                    backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 22,
                    paddingVertical: 11, borderRadius: 999, borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.3)',
                  }}>
                    <Text style={{ color: '#fff', fontWeight: '800' }}>Next track</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>

        {/* Title / artist / actions */}
        {!isFullscreen ? (<>
        <View style={{
          flexDirection: 'row', alignItems: 'flex-start', gap: 12,
          paddingHorizontal: tokens.screenPad, marginTop: 18,
        }}>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={2} style={{ color: colors.text, fontSize: 21, fontWeight: '900', lineHeight: 26 }}>
              {detail?.title || item.title}</Text>
            <Text numberOfLines={1} style={{ color: colors.accent, fontSize: 14, fontWeight: '700', marginTop: 4 }}>
              {musicArtistLine(item)}</Text>
            {meta ? (
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12.5, marginTop: 4 }}>{meta}</Text>
            ) : null}
          </View>
          {roundBtn(isFavorite ? 'heart' : 'heart-outline',
            isFavorite ? 'Remove from favorites' : 'Add to favorites', toggleFavorite, isFavorite,
            46, isFavorite ? colors.danger : undefined)}
          {roundBtn(downloading ? 'hourglass-outline' : 'download-outline',
            'Download for offline', doDownload)}
        </View>

        {/* Seek bar */}
        <View style={{ paddingHorizontal: tokens.screenPad, marginTop: 20 }}>
          <View style={{ height: 28, justifyContent: 'center' }}
            onLayout={(e) => { seekWidth.current = e.nativeEvent.layout.width; }}
            {...panResponder.panHandlers}>
            <View style={{ position: 'absolute', left: 0, right: 0, height: 5, borderRadius: 3, backgroundColor: colors.border }} />
            <View style={{ position: 'absolute', left: 0, height: 5, borderRadius: 3, width: `${bufferedRatio * 100}%`, backgroundColor: colors.muted }} />
            <View style={{ position: 'absolute', left: 0, height: 5, borderRadius: 3, width: `${progressRatio * 100}%`, backgroundColor: colors.accent }} />
            <View style={{
              position: 'absolute', left: `${progressRatio * 100}%`, marginLeft: -8,
              width: 16, height: 16, borderRadius: 8, backgroundColor: colors.accent,
              borderWidth: 2, borderColor: colors.bg,
            }} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
            <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>{fmtTime(displaySec)}</Text>
            <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>
              {duration ? fmtTime(duration) : '--:--'}</Text>
          </View>
        </View>

        {/* Transport */}
        <View style={{
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          paddingHorizontal: tokens.screenPad + 6, marginTop: 10,
        }}>
          {roundBtn('shuffle', shuffle ? 'Shuffle on' : 'Shuffle off', toggleShuffle, shuffle)}
          <Pressable onPress={goPrev} hitSlop={10} accessibilityLabel="Previous track">
            <Ionicons name="play-skip-back" size={36} color={colors.text} />
          </Pressable>
          <Pressable onPress={togglePlay} hitSlop={8}
            accessibilityLabel={ended ? 'Replay' : isPlaying ? 'Pause' : 'Play'}
            style={{
              width: 74, height: 74, borderRadius: 37, backgroundColor: colors.accent,
              alignItems: 'center', justifyContent: 'center',
            }}>
            <Ionicons name={ended ? 'refresh' : isPlaying ? 'pause' : 'play'}
              size={36} color={colors.onAccent} style={!isPlaying && !ended ? { marginLeft: 3 } : undefined} />
          </Pressable>
          <Pressable onPress={() => goNext(false)} hitSlop={10} accessibilityLabel="Next track">
            <Ionicons name="play-skip-forward" size={36} color={colors.text} />
          </Pressable>
          <View>
            {roundBtn('repeat',
              repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one',
              cycleRepeat, repeat !== 'off')}
            {repeat === 'one' ? (
              <View style={{
                position: 'absolute', top: -4, right: -4, width: 18, height: 18, borderRadius: 9,
                backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
              }}>
                <Text style={{ color: colors.onAccent, fontSize: 10, fontWeight: '900' }}>1</Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text style={{
          color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 14,
          paddingHorizontal: tokens.screenPad,
        }}>
          {ended
            ? 'Queue finished — tap replay or pick a track below.'
            : shuffle
              ? 'Shuffle on — next track is random.'
              : upNextIdx >= 0
                ? `Up next: ${queue[upNextIdx].title}`
                : 'Last track in queue.'}
        </Text>

        {/* Equalizer presets + phone EQ panel */}
        <SectionHeader title="Equalizer" badge={EQ_PRESETS.find((x) => x.id === eq)?.label} />
        <View style={{ paddingHorizontal: tokens.screenPad }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {EQ_PRESETS.map((preset) => (
              <Pressable key={preset.id} onPress={() => pickEq(preset.id)}
                accessibilityRole="button" accessibilityLabel={`Equalizer ${preset.label}`}
                accessibilityState={{ selected: eq === preset.id }}
                style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1,
                  backgroundColor: eq === preset.id ? colors.accent : colors.glass,
                  borderColor: eq === preset.id ? colors.accent : colors.glassBorder }}>
                <Text style={{ color: eq === preset.id ? colors.onAccent : colors.text,
                  fontWeight: '800', fontSize: 12.5 }}>{preset.label}</Text>
              </Pressable>
            ))}
            <Pressable onPress={openPhoneEq} accessibilityRole="button" accessibilityLabel="Open phone equalizer"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14,
                paddingVertical: 9, borderRadius: 999, borderWidth: 1,
                backgroundColor: colors.glass, borderColor: colors.accent }}>
              <Ionicons name="options-outline" size={15} color={colors.accent} />
              <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 12.5 }}>Phone EQ</Text>
            </Pressable>
          </View>
          <Text style={{ color: colors.muted, fontSize: 11.5, lineHeight: 16, marginTop: 9 }}>
            Presets tune output level for best sound; Phone EQ opens your device equalizer for deep bass/treble bands.
            Audio keeps playing with screen off — control it from the notification.
          </Text>
        </View>

        {/* Queue */}
        <SectionHeader title="Queue" badge={`${queue.length}`} />
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 8 }}>
          {queue.slice(Math.max(0, index - 5), index + 31).map((m, vi) => {
            const i = Math.max(0, index - 5) + vi;
            const active = i === index;
            return (
              <Pressable key={`${m.id}-${i}`} onPress={() => changeTrack(i)}
                onLongPress={() => navigation.navigate('Details',
                  { id: m.id, title: m.title, downloadKind: 'music' })}
                accessibilityLabel={`${active ? 'Now playing' : 'Play'} ${m.title}`}
                style={{
                  flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10,
                  borderRadius: 14, borderWidth: 1,
                  backgroundColor: active ? colors.accentSoft : colors.glass,
                  borderColor: active ? colors.accent : colors.glassBorder,
                }}>
                <CachedImage uri={m.cover} widthPx={180}
                  style={{ width: 52, height: 52, borderRadius: 10, backgroundColor: colors.card }} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={{
                    color: colors.text, fontWeight: active ? '900' : '700', fontSize: 13.5, lineHeight: 17,
                  }}>{m.title}</Text>
                  <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11.5, marginTop: 2 }}>
                    {[musicArtistLine(m), musicMetaLine(m)].filter(Boolean).join('  •  ')}</Text>
                </View>
                <Ionicons name={active ? (isPlaying ? 'pause-circle' : 'play-circle') : 'play-outline'}
                  size={26} color={active ? colors.accent : colors.muted} />
              </Pressable>
            );
          })}
        </View>

        {detail?.description ? (
          <View>
            <SectionHeader title="About" />
            <Text style={{ color: colors.muted, lineHeight: 21, paddingHorizontal: tokens.screenPad }}>
              {detail.description}</Text>
          </View>
        ) : null}
        </>) : null}
      </ScrollView>
    </View>
  );
}
