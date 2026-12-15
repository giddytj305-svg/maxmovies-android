import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, PanResponder, Share, ScrollView, Linking, Alert } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { playbackService } from '../api/playbackService';
import { directPlaybackWithDiagnostics } from '../api/movieboxDirect';
import { fetchSubtitleText, isHakunayUrl, mergedStreamHeaders, parseMediaUrl } from '../api/media';
import { applyCdnWinner, clearCachedCdnProfile, formatProbeAttempts, probeCdnPools, type CdnProbeOutcome } from '../api/cdnProbe';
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
function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

// Native streams are fetched directly from the provider CDN (media-proxy is
// web-only for streams, per Cinemax doc). Headers come ONLY from a
// |header suffix on the URL (live probe 2026-12-14: server playback returns
// no suffix/headers, so none are sent — an invented Referer/UA is a 429
// suspect). useCaching off for signed URLs so the cache layer cannot issue
// duplicate CDN requests. See src/api/media.ts.
function sourceFor(stream: StreamSource) {
  const { uri } = parseMediaUrl(stream.url);
  const headers = mergedStreamHeaders(stream);
  const isHls = /hls/i.test(stream.format || '') || /\.m3u8(\?|$)/i.test(uri);
  const isDash = /dash/i.test(stream.format || '') || /\.mpd(\?|$)/i.test(uri);
  // contentType omitted for progressive MP4: 'auto' can send ExoPlayer
  // down extractor-sniffing paths; the doc's source shape is
  // {uri, headers, contentType hls/dash/auto, useCaching} and undefined
  // is expo-video's own default inference from the URL.
  return {
    uri,
    ...(headers ? { headers } : {}),
    ...(isHls ? { contentType: 'hls' as const } : isDash ? { contentType: 'dash' as const } : {}),
    useCaching: false,
  };
}
function hostOf(url: string): string {
  try { return new URL(parseMediaUrl(url).uri).hostname; } catch { return 'unknown host'; }
}
// expo-video/ExoPlayer error text is NOT reliable for status codes: it may
// say "Response code: 429", "HTTP 429", or only ERROR_CODE_IO_BAD_HTTP_STATUS
// with no number at all. Previous code required a literal 429 in the text
// before triggering the direct fallback — a likely reason it never fired.
// Extract from message/code/name, and treat BAD_HTTP_STATUS as an HTTP
// rejection even when the numeric status is unknown.
function errorTextOf(error: any): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  return [error.message, error.code, error.name, error.cause?.message]
    .filter(Boolean).map(String).join(' | ');
}
function httpStatusOf(error: any): string | null {
  const text = errorTextOf(error);
  const explicit = text.match(/(?:response code|http(?: status)?|status code)[:\s]*(4\d\d|5\d\d)/i);
  if (explicit) return explicit[1];
  const bare = text.match(/\b(429|403|404|410|5\d\d)\b/);
  return bare ? bare[1] : null;
}
function isHttpRejection(error: any): boolean {
  return !!httpStatusOf(error) || /BAD_HTTP_STATUS|too many requests|rate.?limit/i.test(errorTextOf(error));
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
        <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <Text style={{ color: '#fff', fontWeight: '700', textAlign: 'center' }}>
            The video player could not start for this source.
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

const MAX_SOURCE_ATTEMPTS = 4; // hard cap per open; manual Retry resets
const ATTEMPT_TIMEOUT_MS = 6000; // watchdog: no readyToPlay -> next/fail
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
type Menu = 'quality' | 'subtitles' | 'speed' | 'browser' | null;

export default function PlayerScreen({ route, navigation }: any) {
  useKeepAwake();
  const { colors } = useTheme();
  const p = route?.params ?? {};
  const season = p.season ?? 0; const episode = p.episode ?? 0;
  const [sourceIdx, setSourceIdx] = useState(0);
  const [subtitle, setSubtitle] = useState<SubtitleTrack | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<string[]>([]);
  const [probe, setProbe] = useState<CdnProbeOutcome | null>(null);
  const [probeDone, setProbeDone] = useState(false);
  const probeKeyRef = useRef<string | null>(null);
  const [boundaryKey, setBoundaryKey] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<Menu>(null);
  const [speed, setSpeed] = useState(1);
  const [locked, setLocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const resumed = useRef(false);
  const loadedUrlRef = useRef<string | null>(null);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const triedRef = useRef<Set<string>>(new Set());
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekWidth = useRef(1);
  const stateRef = useRef({ isPlaying, menu, locked });
  stateRef.current = { isPlaying, menu, locked };

  // Signed stream URLs expire and may be rate-limited on reuse: never cache
  // playback (reference: retry 2, always refetch on mount).
  const needsResolve = !!p.id && !!p.detailPath && !p.directUrl && !p.localUri;
  const playback = useQuery({
    queryKey: ['playback', p.id, season, episode],
    queryFn: () => playbackService.playback(p.id, p.detailPath, season, episode),
    enabled: needsResolve,
    staleTime: 0, gcTime: 0, refetchOnMount: 'always', retry: 0,
  });
  // Phone-direct FIRST (parallel with server): server-issued signed URLs
  // consistently 429 for Max on Wi-Fi and mobile data, so direct streams
  // are the preferred pool and server streams only the fallback pool.
  // Only the chosen pool's first source is loaded into the player, so
  // resolving both costs no extra CDN media requests.
  const directQuery = useQuery({
    queryKey: ['direct-playback', p.id, season, episode],
    queryFn: () => directPlaybackWithDiagnostics(p.id, p.detailPath, season, episode),
    enabled: needsResolve,
    staleTime: 0, gcTime: 0, refetchOnMount: 'always', retry: 0,
  });
  const direct = directQuery.data?.data ?? null;
  // Wait for direct to settle before loading any server source (server
  // sources are the known-429 pool); load direct as soon as it lands.
  const resolutionReady = !needsResolve || directQuery.isFetched;

  const streams: StreamSource[] = useMemo(() => {
    let list: StreamSource[] = [];
    if (p.localUri) list = [{ id: 'local', url: p.localUri, label: 'Offline', format: 'MP4', resolution: 0, size: 0 }];
    else if (p.directUrl) list = [{ id: 'direct', url: p.directUrl, label: 'Stream', format: String(p.directUrl).includes('.m3u8') ? 'HLS' : 'MP4', resolution: 0, size: 0 }];
    else {
      // playConfig.maxResolution (480 probed) caps free playback; trying
      // an over-cap 720p download-pool URL first may poison rate limits.
      // Default to closest <= cap; over-cap sources fail over last.
      const cap = direct?.maxResolution ? Math.min(720, direct.maxResolution) : 720;
      const byQuality = (a: StreamSource, b: StreamSource) => {
        const over = (s: StreamSource) => ((s.resolution || 0) > cap ? 1 : 0);
        return over(a) - over(b)
          || Math.abs((a.resolution || 0) - cap) - Math.abs((b.resolution || 0) - cap);
      };
      const directPool = [...(direct?.streams ?? [])].sort(byQuality)
        .map((st) => ({ ...st, origin: 'direct' as const }));
      const serverPool = [...(playback.data?.streams ?? [])].sort(byQuality)
        .map((st) => ({ ...st, origin: 'server' as const }));
      // Direct pool first, server pool as failover; dedupe identical URLs.
      list = [...new Map([...directPool, ...serverPool].map((st) => [st.url, st])).values()];
    }
    return list.filter((s) => isPlayableUrl(s?.url));
  }, [playback.data, direct, p.directUrl, p.localUri]);

  // CDN probe winner (header profile + URL form the CDN accepted from
  // this phone) applied to every hakunaymatata stream, direct and server.
  const effectiveStreams = useMemo(
    () => streams.map((st) => applyCdnWinner(st, probe?.winner ?? null)),
    [streams, probe]);
  const streamsRef = useRef(effectiveStreams);
  streamsRef.current = effectiveStreams;
  const sourceIdxRef = useRef(sourceIdx);
  sourceIdxRef.current = sourceIdx;
  const current = effectiveStreams[Math.min(sourceIdx, Math.max(0, effectiveStreams.length - 1))];

  // Self-solving CDN probe: before loading any hakunaymatata stream,
  // test which header profile the CDN accepts from this phone (tiny
  // sequential Range requests, winner cached). Runs once per title;
  // local/directUrl playback is not probed.
  const probeTarget = needsResolve ? streams.find((st) => isHakunayUrl(st.url)) : undefined;
  useEffect(() => {
    if (!needsResolve || !resolutionReady) return;
    if (!probeTarget) { setProbeDone(true); return; }
    const key = `${p.id}-${season}-${episode}`;
    if (probeKeyRef.current === key) return;
    probeKeyRef.current = key;
    let live = true;
    setStatusText('Testing stream connection…');
    const originHost = (() => {
      try { return new URL(probeTarget.headers?.Origin || '').hostname; } catch { return 'moviebox.ph'; }
    })();
    probeCdnPools(streams, p.detailPath, originHost || 'moviebox.ph')
      .then((outcome) => { if (live) { setProbe(outcome); setProbeDone(true); setStatusText(null); } })
      .catch(() => { if (live) { setProbeDone(true); setStatusText(null); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsResolve, resolutionReady, probeTarget?.url]);

  // Create the player ONCE with no source. Passing a changing source to
  // useVideoPlayer releases/recreates the native player on every change
  // (null -> stream, quality switch, error fallback), and reading the old
  // player afterwards can crash natively. Source changes go through replace().
  const player = useVideoPlayer(null, (pl) => {
    try { pl.timeUpdateEventInterval = 0.5; } catch { /* player not ready */ }
  });

  const failTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diagnosticsText = useCallback((finalLine?: string) => {
    const hosts = (directQuery.data?.diagnostics ?? [])
      .map((d) => `${d.host}: token ${d.token}, play ${d.play}, download ${d.download}, streams ${d.streams}${d.hasResource === false ? ', hasResource false' : ''}, cookies [${d.cookies ?? '?'}]`)
      .join('\n');
    return [
      `Title: ${p.title ?? ''} S${season}E${episode}`,
      `Direct streams: ${direct?.streams.length ?? 0} (play ${direct?.streams.filter((s) => s.pool !== 'download').length ?? 0} / download ${direct?.streams.filter((s) => s.pool === 'download').length ?? 0}, cap ${direct?.maxResolution ?? '?'}) | Server streams: ${playback.data?.streams.length ?? 0}`,
      hosts ? `Direct hosts:\n${hosts}` : 'Direct hosts: not resolved',
      formatProbeAttempts(probe),
      probe?.winner && attempts.some((a) => a.includes('HTTP 429'))
        ? 'Note: CDN probe succeeded via fetch but ExoPlayer still got HTTP 429 — fetch-vs-ExoPlayer header/transport difference.'
        : '',
      attempts.length ? `Attempts:\n${attempts.join('\n')}` : 'Attempts: none',
      finalLine ?? '',
    ].filter(Boolean).join('\n');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directQuery.data, direct, playback.data, attempts, probe, season, episode]);

  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advanceOrFail = useCallback((error: any) => {
    if (watchdogRef.current) { clearTimeout(watchdogRef.current); watchdogRef.current = null; }
    const list = streamsRef.current;
    const currentStream = list[sourceIdxRef.current];
    const status = httpStatusOf(error);
    const raw = errorTextOf(error).slice(0, 180);
    const hdrNames = currentStream ? Object.keys(mergedStreamHeaders(currentStream) ?? {}) : [];
    const attemptLine = currentStream
      ? `${currentStream.origin ?? '?'} ${currentStream.pool ?? '?'}pool ${currentStream.resolution ? `${currentStream.resolution}p` : currentStream.label || currentStream.format} ${hostOf(currentStream.url)} hdr[${hdrNames.join(',') || 'none'}] cookie:${hdrNames.some((h) => /^cookie$/i.test(h)) ? 'sent' : 'not-sent'} -> ${status ? `HTTP ${status}` : isHttpRejection(error) ? 'HTTP rejection (no code in error)' : 'error'}${raw ? ` (${raw})` : ''}`
      : `error (${raw})`;
    setAttempts((prev) => (prev.includes(attemptLine) ? prev : [...prev, attemptLine]));
    const triedCount = triedRef.current.size;
    const next = triedCount < MAX_SOURCE_ATTEMPTS
      ? list.findIndex((st, i) => i !== sourceIdxRef.current && !triedRef.current.has(st.url))
      : -1;
    if (next >= 0) {
      const ns = list[next];
      setStatusText(`Trying ${ns.origin ?? ''} ${ns.pool ?? ''}pool ${ns.resolution ? `${ns.resolution}p` : ns.label || ''}… ${triedCount + 1}/${MAX_SOURCE_ATTEMPTS}`);
      if (failTimer.current) clearTimeout(failTimer.current);
      failTimer.current = setTimeout(() => setSourceIdx(next), 800);
    } else {
      // Hard stop: NO automatic re-resolve/refresh loop (that loop hid
      // diagnostics from Max, 2026-12-14). Manual Retry only.
      setStatusText(null);
      clearCachedCdnProfile().catch(() => {});
      setFailed(status === '429' || isHttpRejection(error)
        ? `Stream server rejected every source tried (${triedCount}/${MAX_SOURCE_ATTEMPTS} attempts, HTTP ${status ?? 'error'}). Diagnostics below — Share them, wait, then tap Retry manually.`
        : raw || 'This source could not be played. Diagnostics below.');
    }
  }, []);

  // Load / switch source on the single player instance.
  useEffect(() => {
    const url = current?.url;
    if (!resolutionReady || (needsResolve && !probeDone) || !current || !isPlayableUrl(url) || loadedUrlRef.current === url) return;
    loadedUrlRef.current = url;
    triedRef.current.add(url);
    setStatusText(`Trying ${current.origin ?? ''} ${current.pool ?? ''}pool ${current.resolution ? `${current.resolution}p` : current.label || ''}… ${triedRef.current.size}/${MAX_SOURCE_ATTEMPTS}`);
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      if (loadedUrlRef.current === url) advanceOrFail('timeout: no readyToPlay within 6s');
    }, ATTEMPT_TIMEOUT_MS);
    resumed.current = false;
    try {
      player.replace(sourceFor(current));
    } catch {
      advanceOrFail('The video player could not load this source.');
      return;
    }
    try { player.playbackRate = speed; } catch { /* ignore */ }
    try { player.play(); } catch { /* statusChange will surface real errors */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url, resolutionReady, probeDone]);

  useEffect(() => {
    ScreenOrientation.unlockAsync().catch(() => {});
    return () => { ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  useEffect(() => {
    if (!subtitle) { setCues([]); return; }
    let live = true;
    fetchSubtitleText(subtitle.url).then((t) => { if (live) setCues(parseSrt(t)); })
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
          if (watchdogRef.current) { clearTimeout(watchdogRef.current); watchdogRef.current = null; }
          setStatusText(null);
          try {
            durationRef.current = player.duration || 0;
            setDuration(durationRef.current);
          } catch { /* ignore */ }
          if (!resumed.current) {
            resumed.current = true;
            if (p.resumeSec && p.resumeSec > 5) {
              try { player.currentTime = p.resumeSec; } catch { /* ignore */ }
            }
          }
        }
        if (status === 'error') advanceOrFail(error);
      });
    } catch { /* listener unavailable */ }
    try {
      playingSub = player.addListener('playingChange', ({ isPlaying: playing }: any) => setIsPlaying(!!playing));
    } catch { /* ignore */ }
    try {
      timeSub = player.addListener('timeUpdate', ({ currentTime, bufferedPosition }: any) => {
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
    } catch { /* ignore */ }
    const save = setInterval(saveProgress, 5000);
    return () => {
      clearInterval(save);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (failTimer.current) clearTimeout(failTimer.current);
      try { statusSub?.remove(); } catch { /* ignore */ }
      try { playingSub?.remove(); } catch { /* ignore */ }
      try { timeSub?.remove(); } catch { /* ignore */ }
      saveProgress();
      try { player.pause(); } catch { /* already released */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);

  const scheduleHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      const s = stateRef.current;
      if (s.isPlaying && !s.menu && !s.locked) setControlsVisible(false);
    }, 3000);
  }, []);
  const showControls = useCallback(() => { setControlsVisible(true); scheduleHide(); }, [scheduleHide]);
  useEffect(() => { if (isPlaying) scheduleHide(); else setControlsVisible(true); }, [isPlaying, scheduleHide]);
  useEffect(() => { if (!menu) scheduleHide(); }, [menu, scheduleHide]);

  const safeSeekTo = useCallback((target: number) => {
    try {
      const clamped = Math.max(0, durationRef.current ? Math.min(target, durationRef.current) : target);
      player.currentTime = clamped;
      positionRef.current = clamped;
      setNow(clamped);
    } catch { /* ignore */ }
  }, [player]);
  const safeSeek = (delta: number) => { showControls(); safeSeekTo(positionRef.current + delta); };
  const safeTogglePlay = () => {
    showControls();
    try { if (player.playing) player.pause(); else player.play(); } catch { /* ignore */ }
  };
  const setPlaybackSpeed = (rate: number) => {
    setSpeed(rate);
    try { player.playbackRate = rate; } catch { /* ignore */ }
    setMenu(null); showControls();
  };
  const toggleFullscreen = async () => {
    showControls();
    try {
      if (isFullscreen) {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
        setIsFullscreen(false);
      } else {
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        setIsFullscreen(true);
      }
    } catch { /* orientation unavailable */ }
  };

  // Seek bar gestures (PanResponder — no native deps, works on Android 7+).
  const seekFromX = (x: number) => {
    const ratio = Math.max(0, Math.min(1, x / Math.max(1, seekWidth.current)));
    return ratio * (durationRef.current || 0);
  };
  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => { setScrubSec(seekFromX(e.nativeEvent.locationX)); },
    onPanResponderMove: (e) => { setScrubSec(seekFromX(e.nativeEvent.locationX)); },
    onPanResponderRelease: (e) => { safeSeekTo(seekFromX(e.nativeEvent.locationX)); setScrubSec(null); showControls(); },
    onPanResponderTerminate: () => setScrubSec(null),
  })).current;

  const cue = cues.find((c) => now >= c.start && now <= c.end);
  const hasNext = p.isSeries && p.maxEpisode && episode >= 1 && episode < p.maxEpisode;
  const displaySec = scrubSec ?? now;
  const progressRatio = duration ? Math.max(0, Math.min(1, displaySec / duration)) : 0;
  const bufferedRatio = duration ? Math.max(0, Math.min(1, buffered / duration)) : 0;
  const subtitles = direct?.subtitles.length ? direct.subtitles : (playback.data?.subtitles ?? []);
  const retryAll = () => {
    setFailed(null); setAttempts([]); triedRef.current.clear(); loadedUrlRef.current = null;
    probeKeyRef.current = null; setProbe(null); setProbeDone(false);
    setSourceIdx(0); setBoundaryKey((k) => k + 1);
    playback.refetch(); directQuery.refetch();
  };
  // Browser isolation test (Max chose this 2026-12-15 after every CDN
  // header profile k-q 429ed): open the exact signed stream URL in the
  // phone browser. Browser plays -> app/ExoPlayer stack issue. Browser
  // also 429 -> CDN rejecting this IP/device regardless of app.
  const pickTestStream = (pool: 'play' | 'download') => {
    const directPool = streams.filter((st) => st.origin === 'direct'
      && (pool === 'download' ? st.pool === 'download' : st.pool !== 'download'));
    const poolList = directPool.length ? directPool
      : streams.filter((st) => pool === 'download' ? st.pool === 'download' : st.pool !== 'download');
    return [...poolList].sort((a, b) =>
      Math.abs((a.resolution || 0) - 480) - Math.abs((b.resolution || 0) - 480))[0];
  };
  const testPlayStream = pickTestStream('play');
  const testDownloadStream = pickTestStream('download');
  const providerPageUrl = p.detailPath
    ? `https://moviebox.ph/movies/detail/${String(p.detailPath).replace(/^\/+/, '')}` : null;
  const openInBrowser = (url?: string | null) => {
    if (!url) { Alert.alert('Browser test', 'No URL resolved yet for this test.'); return; }
    Linking.openURL(parseMediaUrl(url).uri).catch(() =>
      Alert.alert('Browser test', 'Could not open the browser for this URL.'));
  };
  const copyStreamUrl = () => {
    const url = testPlayStream?.url;
    if (!url) { Alert.alert('Browser test', 'No stream URL resolved yet.'); return; }
    // No clipboard dependency: share sheet includes Copy on Android.
    Share.share({ message: parseMediaUrl(url).uri }).catch(() => {});
  };
  const browserTestButtons = (dark: boolean) => (
    <View style={{ marginTop: 18, paddingHorizontal: dark ? 0 : 24, gap: 10 }}>
      <Text style={{ color: dark ? '#fff' : colors.text, fontWeight: '800', fontSize: 14 }}>
        Browser test (diagnostic only)
      </Text>
      <Text style={{ color: dark ? 'rgba(255,255,255,0.8)' : colors.muted, fontSize: 12, lineHeight: 17 }}>
        If browser plays: app stack issue. If browser 429: CDN rejecting this IP/device.
      </Text>
      {[
        { label: `Test: Open stream in browser${testPlayStream?.resolution ? ` (${testPlayStream.resolution}p play-pool)` : ''}`,
          onPress: () => openInBrowser(testPlayStream?.url), show: !!testPlayStream },
        { label: `Test: Open download link in browser${testDownloadStream?.resolution ? ` (${testDownloadStream.resolution}p download-pool)` : ''}`,
          onPress: () => openInBrowser(testDownloadStream?.url), show: !!testDownloadStream },
        { label: 'Test: Copy stream URL', onPress: copyStreamUrl, show: !!testPlayStream },
        { label: 'Test: Open provider page in browser', onPress: () => openInBrowser(providerPageUrl), show: !!providerPageUrl },
      ].filter((b) => b.show).map((b) => (
        <Pressable key={b.label} onPress={b.onPress}
          style={{ paddingHorizontal: 16, paddingVertical: 11, borderRadius: 20, alignItems: 'center',
            backgroundColor: dark ? 'rgba(255,255,255,0.14)' : colors.surface,
            borderWidth: 1, borderColor: dark ? 'rgba(255,255,255,0.3)' : colors.border }}>
          <Text style={{ color: dark ? '#fff' : colors.text, fontWeight: '700', textAlign: 'center' }}>{b.label}</Text>
        </Pressable>
      ))}
    </View>
  );
  if (needsResolve && !resolutionReady) return <View style={{ flex: 1, backgroundColor: '#000' }}>
    <Loading label="Resolving direct connection…" /></View>;
  if (needsResolve && !probeDone && streams.length) return <View style={{ flex: 1, backgroundColor: '#000' }}>
    <Loading label="Testing stream connection…" /></View>;
  if (needsResolve && playback.isLoading && !direct?.streams.length) return <View style={{ flex: 1, backgroundColor: '#000' }}>
    <Loading label="Resolving stream…" /></View>;
  if (!streams.length) return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingVertical: 32 }}>
        <ErrorState message="No playable source was returned for this title (direct or server)." onRetry={retryAll} />
        <Text selectable style={{ color: colors.muted, fontSize: 12, paddingHorizontal: 24, marginTop: 8 }}>
          {diagnosticsText()}
        </Text>
        <Pressable onPress={() => Share.share({ message: diagnosticsText() }).catch(() => {})}
          style={{ alignSelf: 'center', marginTop: 14, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 20, backgroundColor: colors.accent }}>
          <Text style={{ color: colors.onAccent, fontWeight: '700' }}>Copy / Share diagnostics</Text>
        </Pressable>
        {browserTestButtons(false)}
      </ScrollView>
    </View>);
  if (failed) return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingVertical: 32 }}>
        <ErrorState message={failed} onRetry={retryAll} />
        <Text selectable style={{ color: colors.muted, fontSize: 12, paddingHorizontal: 24, marginTop: 8 }}>
          {diagnosticsText()}
        </Text>
        <Pressable onPress={() => Share.share({ message: diagnosticsText() }).catch(() => {})}
          style={{ alignSelf: 'center', marginTop: 14, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 20, backgroundColor: colors.accent }}>
          <Text style={{ color: colors.onAccent, fontWeight: '700' }}>Copy / Share diagnostics</Text>
        </Pressable>
        {browserTestButtons(false)}
      </ScrollView>
    </View>);

  const menuButton = (icon: string, label: string, target: Exclude<Menu, null>) => (
    <Pressable hitSlop={8} onPress={() => { setMenu(menu === target ? null : target); setControlsVisible(true); }}
      style={styles.iconBtn}>
      <Ionicons name={icon as any} size={22} color="#fff" />
      <Text style={styles.iconLabel}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <PlayerErrorBoundary key={boundaryKey} onError={(message) => advanceOrFail(message)}>
        <VideoView player={player} style={{ flex: 1, backgroundColor: '#000' }}
          nativeControls={false} allowsFullscreen={false} allowsPictureInPicture={false}
          startsPictureInPictureAutomatically={false} contentFit="contain" />
      </PlayerErrorBoundary>

      {/* tap layer toggles controls */}
      <Pressable style={StyleSheet.absoluteFill}
        onPress={() => {
          if (locked) { setControlsVisible((v) => !v); return; }
          if (menu) { setMenu(null); return; }
          if (controlsVisible) setControlsVisible(false); else showControls();
        }} />

      {statusText ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, top: '46%', alignItems: 'center' }}>
          <Text style={{ color: '#fff', backgroundColor: 'rgba(0,0,0,0.72)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, fontWeight: '700', textAlign: 'center' }}>{statusText}</Text>
        </View>
      ) : null}
      {cue ? (
        <View pointerEvents="none" style={[styles.cueWrap, { bottom: controlsVisible && !locked ? 118 : 36 }]}>
          <Text style={styles.cue}>{cue.text}</Text>
        </View>
      ) : null}

      {locked ? (
        controlsVisible ? (
          <Pressable onPress={() => { setLocked(false); showControls(); }} style={styles.lockBtn} hitSlop={12}>
            <Ionicons name="lock-closed" size={24} color="#fff" />
            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700', marginTop: 2 }}>Unlock</Text>
          </Pressable>
        ) : null
      ) : controlsVisible ? (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {/* top bar */}
          <View style={styles.topBar}>
            <Pressable hitSlop={10} onPress={() => navigation.goBack()}>
              <Ionicons name="arrow-back" size={27} color="#fff" />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{p.title}</Text>
              {p.isSeries && episode ? (
                <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12, marginTop: 1 }}>
                  Season {season} • Episode {episode}
                </Text>
              ) : null}
            </View>
            <Pressable hitSlop={10} onPress={() => { setLocked(true); setMenu(null); setControlsVisible(false); }}>
              <Ionicons name="lock-open-outline" size={23} color="#fff" />
            </Pressable>
          </View>

          {/* center transport */}
          <View pointerEvents="box-none" style={styles.centerRow}>
            <Pressable hitSlop={14} onPress={() => safeSeek(-10)} style={styles.centerBtn}>
              <Ionicons name="play-back" size={34} color="#fff" />
              <Text style={styles.centerLabel}>10</Text>
            </Pressable>
            <Pressable hitSlop={14} onPress={safeTogglePlay} style={styles.playBtn}>
              <Ionicons name={isPlaying ? 'pause' : 'play'} size={44} color="#fff" />
            </Pressable>
            <Pressable hitSlop={14} onPress={() => safeSeek(10)} style={styles.centerBtn}>
              <Ionicons name="play-forward" size={34} color="#fff" />
              <Text style={styles.centerLabel}>10</Text>
            </Pressable>
          </View>

          {/* bottom controls */}
          <View style={styles.bottomBar}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={styles.timeText}>{fmtTime(displaySec)}</Text>
              <View style={styles.seekTrack}
                onLayout={(e) => { seekWidth.current = e.nativeEvent.layout.width; }}
                {...panResponder.panHandlers}>
                <View style={styles.seekBase} />
                <View style={[styles.seekBuffered, { width: `${bufferedRatio * 100}%` }]} />
                <View style={[styles.seekProgress, { width: `${progressRatio * 100}%`, backgroundColor: colors.accent }]} />
                <View style={[styles.seekThumb, { left: `${progressRatio * 100}%`, backgroundColor: colors.accent }]} />
              </View>
              <Text style={styles.timeText}>{duration ? fmtTime(duration) : '--:--'}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
              <View style={{ flexDirection: 'row', gap: 18 }}>
                {menuButton('settings-outline', current?.label || 'Quality', 'quality')}
                {menuButton('chatbubble-ellipses-outline', subtitle ? (subtitle.language || subtitle.code) : 'Subtitles', 'subtitles')}
                {menuButton('speedometer-outline', `${speed}x`, 'speed')}
                {menuButton('globe-outline', 'Browser test', 'browser')}
              </View>
              <View style={{ flexDirection: 'row', gap: 18, alignItems: 'center' }}>
                {hasNext ? (
                  <Pressable hitSlop={8} onPress={() => navigation.replace('Player', { ...p, episode: episode + 1, resumeSec: 0 })}
                    style={styles.iconBtn}>
                    <Ionicons name="play-skip-forward" size={22} color="#fff" />
                    <Text style={styles.iconLabel}>Next Ep</Text>
                  </Pressable>
                ) : null}
                <Pressable hitSlop={8} onPress={toggleFullscreen} style={styles.iconBtn}>
                  <Ionicons name={isFullscreen ? 'contract' : 'expand'} size={23} color="#fff" />
                  <Text style={styles.iconLabel}>{isFullscreen ? 'Exit' : 'Full'}</Text>
                </Pressable>
              </View>
            </View>
          </View>

          {/* menus */}
          {menu ? (
            <View style={styles.menuSheet}>
              <Text style={styles.menuTitle}>
                {menu === 'quality' ? 'Quality / Source' : menu === 'subtitles' ? 'Subtitles' : menu === 'browser' ? 'Browser test' : 'Playback speed'}
              </Text>
              {menu === 'browser' ? browserTestButtons(true) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {menu === 'quality' ? effectiveStreams.map((s, i) => (
                  <Pressable key={s.id || i}
                    onPress={() => { triedRef.current.clear(); loadedUrlRef.current = null; setAttempts([]); setSourceIdx(i); setFailed(null); setMenu(null); showControls(); }}
                    style={[styles.chip, { backgroundColor: i === sourceIdx ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>
                      {s.label || s.format}{s.origin ? ` • ${s.origin}` : ''}{s.size ? ` • ${(s.size / 1048576).toFixed(0)} MB` : ''}
                    </Text>
                  </Pressable>
                )) : menu === 'subtitles' ? (
                  subtitles.length ? <>
                    <Pressable onPress={() => { setSubtitle(null); setMenu(null); showControls(); }}
                      style={[styles.chip, { backgroundColor: !subtitle ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                      <Text style={{ color: '#fff', fontWeight: '700' }}>Off</Text>
                    </Pressable>
                    {subtitles.map((s) => (
                      <Pressable key={s.code + s.url}
                        onPress={() => { setSubtitle(s); setMenu(null); showControls(); }}
                        style={[styles.chip, { backgroundColor: subtitle?.code === s.code ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                        <Text style={{ color: '#fff', fontWeight: '700' }}>{s.language || s.code}</Text>
                      </Pressable>
                    ))}
                  </> : <Text style={{ color: 'rgba(255,255,255,0.8)' }}>No subtitles returned for this source.</Text>
                ) : SPEEDS.map((rate) => (
                  <Pressable key={rate} onPress={() => setPlaybackSpeed(rate)}
                    style={[styles.chip, { backgroundColor: speed === rate ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>{rate}x</Text>
                  </Pressable>
                ))}
              </View>
              )}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    position: 'absolute', top: 0, left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center', gap: 14,
    paddingTop: 46, paddingHorizontal: 16, paddingBottom: 26,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  centerRow: {
    position: 'absolute', left: 0, right: 0, top: '42%',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 44,
  },
  centerBtn: { alignItems: 'center', padding: 10 },
  centerLabel: { color: '#fff', fontSize: 11, fontWeight: '800', marginTop: -2 },
  playBtn: {
    width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.65)',
  },
  bottomBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: 16, paddingTop: 22, paddingBottom: 26,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  timeText: { color: '#fff', fontSize: 12, fontWeight: '700', minWidth: 42, textAlign: 'center' },
  seekTrack: { flex: 1, height: 26, justifyContent: 'center' },
  seekBuffered: { position: 'absolute', left: 0, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.45)' },
  seekProgress: { position: 'absolute', left: 0, height: 4, borderRadius: 2 },
  seekThumb: { position: 'absolute', width: 15, height: 15, borderRadius: 8, marginLeft: -7 },
  seekBase: { position: 'absolute', left: 0, right: 0, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' },
  iconBtn: { alignItems: 'center', minWidth: 44 },
  iconLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 10, fontWeight: '700', marginTop: 2 },
  menuSheet: {
    position: 'absolute', left: 14, right: 14, bottom: 118,
    backgroundColor: 'rgba(10,15,26,0.94)', borderRadius: 18, padding: 16,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)',
  },
  menuTitle: { color: '#fff', fontSize: 15, fontWeight: '800', marginBottom: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20 },
  cueWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  cue: { color: '#fff', backgroundColor: 'rgba(0,0,0,0.72)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, fontSize: 15, textAlign: 'center' },
  lockBtn: {
    position: 'absolute', left: 18, top: '46%', alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10,
  },
});
