import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import { View, Text, Pressable, StyleSheet, PanResponder, ScrollView, BackHandler, Image, StatusBar, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { Loading, OfflineBanner, PosterCard, Rail, SectionHeader, BrandHeader } from '../components/ui';
import { blackShowsService } from '../api/blackShowsService';
import { CachedImage } from '../components/CachedImage';
import { useOnline, useReconnect } from '../offline';
import { useImmersive } from '../immersive';
import { movieService } from '../api/movieService';
import { markDownloadWatched, startDownload, getCompletedDownloadKeys, completedDownloadKey, onDownloadsChanged, downloadKindOf } from '../storage/downloads';
import { store } from '../storage/store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { shareTitle } from '../shareTitle';
import type { StreamSource, SubtitleTrack, QualityPreference, LiveChannel, DownloadRecord, Title } from '../types';
import { liveTvService } from '../api/liveTvService';
import { sportsService } from '../api/sportsService';
import { clipToSource, isPlayableClip } from '../api/sportsDirect';
import type { SportsClip, SportsMatch } from '../types';
import { liveTvStore } from '../storage/liveTv';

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
// web-only for streams). Cinemax-exact construction (reference source
// recovered 2026-12-15): fixed 123movienow Referer/Origin + Chrome 139
// UA on the stream (media.ts cdnHeaders, |header suffix overrides), and
// useCaching true for non-live playback, exactly as the reference
// player source. Live HLS and local files are not cached.
function sourceFor(stream: StreamSource) {
  const { uri } = parseMediaUrl(stream.url);
  const headers = mergedStreamHeaders(stream);
  const isHls = /hls/i.test(stream.format || '') || /\.m3u8(\?|$)/i.test(uri);
  const isDash = /dash/i.test(stream.format || '') || /\.mpd(\?|$)/i.test(uri);
  const isLocal = /^(file|content):/i.test(uri);
  // contentType omitted for progressive MP4: 'auto' can send ExoPlayer
  // down extractor-sniffing paths; undefined is expo-video's own
  // default inference from the URL.
  return {
    uri,
    ...(headers ? { headers } : {}),
    ...(isHls ? { contentType: 'hls' as const } : isDash ? { contentType: 'dash' as const } : {}),
    useCaching: !isHls && !isLocal,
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
            The video player could not start.
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

const MAX_SOURCE_ATTEMPTS = 4; // hard cap per open; manual Retry resets
const MAX_DIRECT_SOURCE_ATTEMPTS = 10; // pre-resolved lists (sports): failover cap
const ATTEMPT_TIMEOUT_MS = 6000; // watchdog: no readyToPlay -> next/fail
const LIVE_ATTEMPT_TIMEOUT_MS = 14000; // live HLS gets longer to reach readyToPlay
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
type Menu = 'quality' | 'subtitles' | 'speed' | null;


/** Live TV below-player fill (Max, 2026-12-19): other channels in the
 *  same category as the one streaming, plus favourites/recent, so the
 *  page is never empty. Tapping switches channel in place. */
function LiveChannelRails({ currentId, category, navigation }: any) {
  const { colors } = useTheme();
  const [catalogue, setCatalogue] = useState<LiveChannel[]>([]);
  const [favourites, setFavourites] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    liveTvService.catalogue().then((r) => { if (alive) setCatalogue(r.channels); }).catch(() => {});
    liveTvStore.getFavourites().then((f) => { if (alive) setFavourites(f); }).catch(() => {});
    liveTvStore.getRecent().then((r) => { if (alive) setRecentIds(r.map((x) => x.id)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const byId = useMemo(() => new Map(catalogue.map((c) => [c.id, c])), [catalogue]);
  const sameCategory = catalogue.filter((c) => c.id !== currentId && (c.category ?? 'General') === (category ?? 'General'));
  const favChannels = favourites.map((id) => byId.get(id)).filter((c): c is LiveChannel => !!c && c.id !== currentId);
  const recentChannels = recentIds.map((id) => byId.get(id)).filter((c): c is LiveChannel => !!c && c.id !== currentId);
  const switchChannel = (channel: LiveChannel) => {
    liveTvStore.recordRecent(channel.id).catch(() => {});
    navigation.replace('Player', {
      title: channel.name, directUrl: channel.url,
      directSources: [channel.url, ...(channel.alternates ?? [])].map((url, i) => ({
        id: `${channel.id}-${i}`, url, label: 'Live', format: 'HLS', resolution: 0, size: 0,
      })),
      live: true, liveCategory: channel.category, liveChannelId: channel.id, cover: channel.logo,
    });
  };
  const rail = (title: string, list: LiveChannel[]) => list.length ? (
    <View key={title}>
      <SectionHeader title={title} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 12, gap: 10 }}>
        {list.slice(0, 24).map((channel) => (
          <Pressable key={channel.id} onPress={() => switchChannel(channel)}
            accessibilityLabel={`Switch to ${channel.name} live`}
            style={{ width: 132, padding: 12, borderRadius: 16, borderWidth: 1,
              backgroundColor: colors.glass, borderColor: colors.glassBorder }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              {channel.logo ? (
                <CachedImage uri={channel.logo} widthPx={140} contentFit="contain" recyclingKey={channel.id}
                  style={{ width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.glassBorder }} />
              ) : (
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.card,
                  alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="tv-outline" size={22} color={colors.accent} />
                </View>
              )}
              <View style={{ backgroundColor: colors.live, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                <Text style={{ color: '#fff', fontSize: 9, fontWeight: '900' }}>● LIVE</Text>
              </View>
            </View>
            <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '800', fontSize: 13, marginTop: 9, lineHeight: 16, minHeight: 32 }}>
              {channel.name}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
              {channel.category ?? 'General'} · Tap to switch
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  ) : null;
  if (!catalogue.length) return null;
  return (
    <>
      {rail(`More ${category ?? 'Live'} channels`, sameCategory)}
      {rail('Favourite channels', favChannels)}
      {rail('Recently watched', recentChannels)}
    </>
  );
}

/** Sports below-player fill (Max, 2026-12-19): a highlight/replay playing
 *  in the generic player showed nothing underneath, and a live match the
 *  same. Fill both from real sports.home data — more highlights/replays
 *  for clips, more live + upcoming matches for live — never empty. */
function SportsRails({ kind, currentTitle, currentClipId, currentMatchId, navigation }: any) {
  const { colors } = useTheme();
  const homeQ = useQuery({
    queryKey: ['sportsHome'], queryFn: sportsService.home, staleTime: 60_000,
  });
  const dayRange = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return { startTime: start.getTime(), endTime: start.getTime() + 86_400_000 };
  }, []);
  const dayQ = useQuery({
    queryKey: ['sportsDay', dayRange.startTime],
    queryFn: () => sportsService.dayMatches(dayRange.startTime, dayRange.endTime),
    staleTime: 60_000,
  });
  const notCurrentClip = (c: SportsClip) =>
    (c.id || c.url) !== currentClipId && c.title !== currentTitle;
  const highlights = (homeQ.data?.highlights ?? []).filter(isPlayableClip).filter(notCurrentClip);
  const replays = (homeQ.data?.replays ?? []).filter(isPlayableClip).filter(notCurrentClip);
  const allMatches = useMemo(() => {
    const byId = new Map<string, SportsMatch>();
    for (const m of homeQ.data?.matches ?? []) byId.set(m.id, m);
    for (const g of dayQ.data ?? []) for (const m of g.matches) byId.set(m.id, m);
    return [...byId.values()].filter((m) => m.id !== currentMatchId);
  }, [homeQ.data, dayQ.data, currentMatchId]);
  const liveMatches = allMatches.filter((m) => m.live);
  const upcoming = allMatches.filter((m) => !m.live && !m.ended)
    .sort((a, b) => a.startTime - b.startTime);
  const liveEvents = (homeQ.data?.events ?? []).filter((e) => e.live && e.id !== currentMatchId);

  const playClip = (clip: SportsClip) => {
    const source = clipToSource(clip);
    if (!source) { navigation.navigate('SportsClip', { clip }); return; }
    navigation.replace('Player', {
      title: clip.title || 'Sports clip', cover: clip.cover,
      directSources: [source], sportsKind: 'highlight',
      sportsClipId: clip.id || clip.url,
    });
  };
  const clipRail = (title: string, clips: SportsClip[]) => clips.length ? (
    <View key={title}>
      <SectionHeader title={title} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 12, gap: 10 }}>
        {clips.slice(0, 12).map((clip) => (
          <Pressable key={clip.id || clip.url} onPress={() => playClip(clip)}
            accessibilityLabel={clip.title || title} style={{ width: 196 }}>
            <View style={{ width: 196, height: 110, borderRadius: 14, overflow: 'hidden',
              backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
              {clip.cover ? (
                <CachedImage uri={clip.cover} widthPx={460} recyclingKey={clip.id || clip.url}
                  style={{ width: '100%', height: '100%' }} />
              ) : (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="football-outline" size={34} color={colors.muted} />
                </View>
              )}
              <View style={{ position: 'absolute', alignSelf: 'center', top: 34,
                width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(2,8,23,0.62)',
                borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)',
                alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="play" size={19} color="#fff" style={{ marginLeft: 2 }} />
              </View>
              {clip.durationSec ? (
                <View style={{ position: 'absolute', right: 7, bottom: 7, paddingHorizontal: 6,
                  paddingVertical: 2, borderRadius: 6, backgroundColor: 'rgba(2,8,23,0.78)' }}>
                  <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '800' }}>
                    {fmtTime(clip.durationSec)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700',
              fontSize: 12.5, lineHeight: 16, marginTop: 6 }}>{clip.title || title}</Text>
            {clip.source ? (
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11, marginTop: 1 }}>
                {clip.source}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  ) : null;
  const matchList = (title: string, matches: SportsMatch[]) => matches.length ? (
    <View key={title}>
      <SectionHeader title={title} />
      <View style={{ paddingHorizontal: 12, gap: 8 }}>
        {matches.slice(0, 6).map((m) => (
          <Pressable key={m.id} onPress={() => navigation.navigate('SportsMatch', { match: m })}
            accessibilityLabel={`${m.team1?.name || 'Home'} vs ${m.team2?.name || 'Away'}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 11,
              borderRadius: 14, borderWidth: 1, backgroundColor: colors.glass,
              borderColor: m.live ? colors.live : colors.glassBorder }}>
            <Ionicons name="football-outline" size={20} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 13 }}>
                {m.team1?.name || 'Home'} vs {m.team2?.name || 'Away'}
              </Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>
                {[m.league, m.live
                  ? `LIVE ${m.team1?.score ?? 0} : ${m.team2?.score ?? 0}`
                  : m.startTime
                    ? new Date(m.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
                    : ''].filter(Boolean).join('  •  ')}
              </Text>
            </View>
            {m.live ? (
              <View style={{ backgroundColor: colors.live, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7 }}>
                <Text style={{ color: '#fff', fontSize: 9.5, fontWeight: '900' }}>● LIVE</Text>
              </View>
            ) : (
              <Ionicons name="chevron-forward" size={17} color={colors.muted} />
            )}
          </Pressable>
        ))}
      </View>
    </View>
  ) : null;

  if (homeQ.isLoading && !homeQ.data) {
    return (
      <View style={{ alignItems: 'center', paddingVertical: 22, gap: 9 }}>
        <ActivityIndicator color={colors.accent} />
        <Text style={{ color: colors.muted, fontSize: 12.5, fontWeight: '700' }}>
          Loading more sports…
        </Text>
      </View>
    );
  }
  if (kind === 'live') {
    return (
      <>
        {matchList('More Live Sports', liveMatches)}
        {liveEvents.length ? (
          <View>
            <SectionHeader title="Live Streams" />
            <View style={{ paddingHorizontal: 12, gap: 8 }}>
              {liveEvents.slice(0, 6).map((e) => (
                <Pressable key={e.id} onPress={() => navigation.navigate('SportsMatch', { event: e })}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 11,
                    borderRadius: 14, borderWidth: 1, backgroundColor: colors.glass,
                    borderColor: colors.live }}>
                  <Ionicons name="tv-outline" size={20} color={colors.accent} />
                  <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '800', fontSize: 13, flex: 1 }}>
                    {e.teamA && e.teamB ? `${e.teamA} vs ${e.teamB}` : e.name || e.category || 'Live event'}
                  </Text>
                  <View style={{ backgroundColor: colors.live, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7 }}>
                    <Text style={{ color: '#fff', fontSize: 9.5, fontWeight: '900' }}>● LIVE</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        {matchList('Upcoming Matches', upcoming)}
        {clipRail('Latest Highlights', highlights)}
        {!liveMatches.length && !liveEvents.length && !upcoming.length && !highlights.length ? (
          <Text style={{ color: colors.muted, fontSize: 12.5, paddingHorizontal: 12,
            marginTop: 12, lineHeight: 18 }}>
            No other live sports right now — check the Sports tab for fixtures and highlights.
          </Text>
        ) : null}
      </>
    );
  }
  return (
    <>
      {clipRail('More Highlights', highlights)}
      {clipRail('More Full Replays', replays)}
      {matchList('Live & Upcoming Matches', [...liveMatches, ...upcoming])}
      {!highlights.length && !replays.length && !liveMatches.length && !upcoming.length ? (
        <Text style={{ color: colors.muted, fontSize: 12.5, paddingHorizontal: 12,
          marginTop: 12, lineHeight: 18 }}>
          No more highlights returned right now — pull back to the Sports tab for the latest clips.
        </Text>
      ) : null}
    </>
  );
}

export default function PlayerScreen({ route, navigation }: any) {
  useKeepAwake();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const p = route?.params ?? {};
  const season = p.season ?? 0; const episode = p.episode ?? 0;
  const isLive = !!p.live; // live HLS: no seek bar / quality / speed chrome
  const [sourceIdx, setSourceIdx] = useState(0);
  const [subtitle, setSubtitle] = useState<SubtitleTrack | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const online = useOnline();
  const onlineRef = useRef<boolean | null>(null);
  onlineRef.current = online;
  const [offlinePaused, setOfflinePaused] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<string[]>([]);
  const [probe, setProbe] = useState<CdnProbeOutcome | null>(null);
  const [probeDone, setProbeDone] = useState(false);
  const probeKeyRef = useRef<string | null>(null);
  const [boundaryKey, setBoundaryKey] = useState(0);
  // Manual Retry must reload even when the failing source is still the
  // selected one (single-source clips/live): bump to re-run the loader.
  const [reloadTick, setReloadTick] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<Menu>(null);
  const [speed, setSpeed] = useState(1);
  const [locked, setLocked] = useState(false);
  const [fitMode, setFitMode] = useState<'fit'|'fill'>('fill');
  const [seasonMenuOpen, setSeasonMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Immersive: hide Android status + navigation (phone control) bars in
  // fullscreen, restore on exit/unmount (movies, live, sports clips).
  useImmersive(isFullscreen);
  const [inList, setInList] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [downloadedKeys, setDownloadedKeys] = useState<Set<string>>(new Set());
  useEffect(() => { const load = () => getCompletedDownloadKeys().then(setDownloadedKeys).catch(() => {}); load(); return onDownloadsChanged(load); }, []);
  const [selectedSeason, setSelectedSeason] = useState<number | null>(null);
  // Quality chosen on Details (or the saved default). Respected as a
  // preference: exact match first, otherwise nearest available silently.
  const [qualityPref, setQualityPref] = useState<QualityPreference>(p.preferredQuality ?? 'auto');
  const pendingSeekRef = useRef(0);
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
  const needsResolve = !!p.id && !!p.detailPath && !p.directUrl && !p.localUri
    && !p.directSources?.length;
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
  // Content below the portrait player (meta/synopsis/cast/related/episodes).
  // Same cache key as DetailsScreen, so usually instant. UI only — never
  // touches stream resolution.
  const detailQuery = useQuery({
    queryKey: ['detail', p.id],
    queryFn: () => movieService.detail(p.id),
    enabled: !!p.id && !p.localUri,
  });
  const detail = detailQuery.data;
  // Must-watch Black Shows: main ONLINE stream page only, after synopsis
  // (Max correction 2026-12-19). Never on offline/local playback.
  const blackShows = useQuery({
    queryKey: ['must-watch-black-shows-v3'], queryFn: blackShowsService.mustWatch,
    staleTime: 12 * 60 * 60 * 1000,
    enabled: !!p.id && !!p.detailPath && !p.localUri && !p.live && !p.liveChannelId && !p.directUrl && !p.directSources?.length,
  });
  // Offline player: other downloaded content below instead of online rails.
  const [otherDownloads, setOtherDownloads] = useState<DownloadRecord[]>([]);
  useEffect(() => {
    if (!p.localUri) { setOtherDownloads([]); return; }
    const load = () => store.getDownloads().then((list) => setOtherDownloads(
      list.filter((d) => d.status === 'completed' && d.fileUri
        && downloadKindOf(d) !== 'drama' && downloadKindOf(d) !== 'music'
        && d.key !== p.downloadKey
        && !(d.id === p.id && d.season === season && d.episode === episode)),
    )).catch(() => {});
    load();
    return onDownloadsChanged(load);
  }, [p.localUri, p.downloadKey, p.id, season, episode]);
  useEffect(() => {
    if (p.id) store.getMyList().then((l) => setInList(l.some((x) => x.id === p.id))).catch(() => {});
    if (!p.preferredQuality) store.getQuality().then(setQualityPref).catch(() => {});
    AsyncStorage.getItem('maxmovies:fitMode').then((v)=>{ if(v==='fit'||v==='fill') setFitMode(v); }).catch(()=>{});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id]);
  // Wait for direct to settle before loading any server source (server
  // sources are the known-429 pool); load direct as soon as it lands.
  const resolutionReady = !needsResolve || directQuery.isFetched;

  const streams: StreamSource[] = useMemo(() => {
    let list: StreamSource[] = [];
    if (p.localUri) list = [{ id: 'local', url: p.localUri, label: 'Offline', format: 'MP4', resolution: 0, size: 0 }];
    // Pre-resolved ordered sources (sports): first plays, the rest are
    // silent failover. Headers travel on each source (sportsDirect).
    else if (p.directSources?.length) list = p.directSources.slice(0, MAX_DIRECT_SOURCE_ATTEMPTS);
    else if (p.directUrl) list = [{ id: 'direct', url: p.directUrl, label: 'Stream', format: String(p.directUrl).includes('.m3u8') ? 'HLS' : 'MP4', resolution: 0, size: 0 }];
    else {
      // playConfig.maxResolution (480 probed) caps free playback; trying
      // an over-cap 720p download-pool URL first may poison rate limits.
      // Default to closest <= cap; over-cap sources fail over last.
      const cap = direct?.maxResolution ? Math.min(720, direct.maxResolution) : 720;
      // Auto: closest to (not over) the provider cap. Explicit choice:
      // nearest to the chosen quality. Either way the user only ever
      // sees a quality label, never pools/sources (Max, 2026-12-16).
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
      // Direct pool first, server pool as failover; dedupe identical URLs.
      // An explicitly chosen quality that only exists in the server pool
      // still plays first — the choice is respected, silently.
      const merged = [...new Map([...directPool, ...serverPool].map((st) => [st.url, st])).values()];
      list = typeof qualityPref === 'number'
        ? [...merged.filter((st) => st.resolution === qualityPref),
           ...merged.filter((st) => st.resolution !== qualityPref)]
        : merged;
    }
    return list.filter((s) => isPlayableUrl(s?.url));
  }, [playback.data, direct, p.directUrl, p.directSources, p.localUri, qualityPref]);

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
    setStatusText('Loading…');
    const originHost = (() => {
      try { return new URL(probeTarget.headers?.Origin || '').hostname; } catch { return '123movienow.cc'; }
    })();
    probeCdnPools(streams, p.detailPath, originHost || '123movienow.cc')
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
    // Offline mid-stream: pause in place, keep position, small banner.
    // Never burn source attempts or replace the page (v1.1.7).
    if (onlineRef.current === false && !p.localUri) {
      pendingSeekRef.current = positionRef.current;
      setStatusText(null); setOfflinePaused(true);
      try { player.pause(); } catch { /* already paused */ }
      return;
    }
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
    const maxAttempts = p.directSources?.length
      ? Math.min(MAX_DIRECT_SOURCE_ATTEMPTS, p.directSources.length)
      : MAX_SOURCE_ATTEMPTS;
    const next = triedCount < maxAttempts
      ? list.findIndex((st, i) => i !== sourceIdxRef.current && !triedRef.current.has(st.url))
      : -1;
    if (next >= 0) {
      const ns = list[next];
      setStatusText('Loading…'); // failover stays invisible to the user
      if (failTimer.current) clearTimeout(failTimer.current);
      failTimer.current = setTimeout(() => setSourceIdx(next), 800);
    } else {
      // Hard stop: NO automatic re-resolve/refresh loop (that loop hid
      // diagnostics from Max, 2026-12-14). Manual Retry only.
      setStatusText(null);
      clearCachedCdnProfile().catch(() => {});
      // Friendly failure only; the technical detail is saved for
      // Settings > Diagnostics, never shown here.
      void status; void raw;
      setFailed(p.live
        ? "This live stream couldn't play right now. Check your connection and try again."
        : "This title couldn't play right now. Check your connection and try again.");
    }
  }, []);

  // Load / switch source on the single player instance.
  useEffect(() => {
    const url = current?.url;
    if (!resolutionReady || (needsResolve && !probeDone) || !current || !isPlayableUrl(url) || loadedUrlRef.current === url) return;
    loadedUrlRef.current = url;
    triedRef.current.add(url);
    setStatusText('Loading…');
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    const watchdogMs = p.live ? LIVE_ATTEMPT_TIMEOUT_MS : ATTEMPT_TIMEOUT_MS;
    watchdogRef.current = setTimeout(() => {
      if (loadedUrlRef.current === url) advanceOrFail(`timeout: no readyToPlay within ${watchdogMs / 1000}s`);
    }, watchdogMs);
    resumed.current = false;
    try {
      player.replace(sourceFor(current));
    } catch {
      advanceOrFail('player load failed');
      return;
    }
    try { player.playbackRate = speed; } catch { /* ignore */ }
    try { player.play(); } catch { /* statusChange will surface real errors */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url, resolutionReady, probeDone, reloadTick]);

  // Portrait-first player (Max, 2026-12-16): 16:9 video pinned top with
  // scrollable content below; fullscreen toggle rotates to landscape and
  // the video fills the screen. Exit returns to portrait + content.
  useEffect(() => {
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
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
    if (p.localUri && durationRef.current > 0
      && positionRef.current / durationRef.current > 0.95) {
      // Marked now, deleted on next Downloads visit if auto-delete is on —
      // never pull the file from under the playing video.
      markDownloadWatched({
        key: p.downloadKey, id: p.id, kind: p.downloadKind, season, episode,
      }).catch(() => {});
    }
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
            const seekTo = pendingSeekRef.current > 5 ? pendingSeekRef.current : p.resumeSec;
            pendingSeekRef.current = 0;
            if (seekTo && seekTo > 5) {
              try { player.currentTime = seekTo; } catch { /* ignore */ }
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
  const exitFullscreen = useCallback(async () => {
    setIsFullscreen(false);
    try { await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP); } catch { /* ignore */ }
  }, []);
  const toggleFullscreen = async () => {
    showControls();
    if (isFullscreen) { await exitFullscreen(); return; }
    setIsFullscreen(true);
    try { await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE); }
    catch { /* layout still fills screen; rotation unavailable */ }
  };
  const toggleFitMode = () => { const next = fitMode==='fill'?'fit':'fill'; setFitMode(next); AsyncStorage.setItem('maxmovies:fitMode', next).catch(()=>{}); showControls(); };
  // Android back exits fullscreen first, only then leaves the player.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isFullscreen) { exitFullscreen(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [isFullscreen, exitFullscreen]);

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
  const retryAll = async () => {
    if (retrying) return;
    // Keep the banner mounted with a spinner while retrying (Max:
    // Retry must visibly load like YouTube, not silently do nothing).
    setRetrying(true);
    pendingSeekRef.current = positionRef.current; // resume where it stopped
    setOfflinePaused(false);
    setFailed(null); setAttempts([]); triedRef.current.clear(); loadedUrlRef.current = null;
    probeKeyRef.current = null; setProbe(null); setProbeDone(false);
    setSourceIdx(0); setBoundaryKey((k) => k + 1); setReloadTick((k) => k + 1);
    try {
      await Promise.allSettled([playback.refetch(), directQuery.refetch(),
        new Promise((r) => setTimeout(r, 1200))]);
    } finally { setRetrying(false); }
  };
  useReconnect(online, () => {
    if (!p.localUri && (failed || offlinePaused || !streams.length)) retryAll();
  });
  // Browser isolation test URLs are saved into the diagnostics record
  // (Settings > Diagnostics) — never shown in the normal player UI.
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
  // Save diagnostics for Settings > Diagnostics on failure/no-stream.
  // The user only ever sees the friendly message + Retry below.
  const noStreams = needsResolve && resolutionReady && probeDone && !streams.length;
  useEffect(() => {
    if (!failed && !noStreams) return;
    store.setDiagnostics({
      text: diagnosticsText(failed ?? 'No streams resolved.'),
      savedAt: Date.now(),
      streamUrl: testPlayStream ? parseMediaUrl(testPlayStream.url).uri : undefined,
      downloadUrl: testDownloadStream ? parseMediaUrl(testDownloadStream.url).uri : undefined,
      providerUrl: providerPageUrl ?? undefined,
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed, noStreams]);

  if (online !== false && needsResolve && (!resolutionReady || (!probeDone && streams.length)
      || (playback.isLoading && !direct?.streams.length))) return (
    <View style={{ flex: 1, backgroundColor: '#000' }}><Loading /></View>);
  // Failure is isolated to the video area below — page, title and
  // episodes stay visible with a small banner + Retry (v1.1.7).
  const streamFailed = !streams.length || !!failed;

  const menuButton = (icon: string, label: string, target: Exclude<Menu, null>) => (
    <Pressable hitSlop={8} onPress={() => { setMenu(menu === target ? null : target); setControlsVisible(true); }}
      style={styles.iconBtn}>
      <Ionicons name={icon as any} size={19} color="#fff" />
      <Text style={styles.iconLabel}>{label}</Text>
    </Pressable>
  );

  const seasons = (detail?.seasons ?? []).filter((x) => x.maxEpisode > 0);
  const activeSeason = selectedSeason ?? (season || seasons.find((x) => x.season > 0)?.season || seasons[0]?.season || 0);
  const activeMaxEpisode = seasons.find((x) => x.season === activeSeason)?.maxEpisode ?? p.maxEpisode ?? 0;
  const metaLine = detail ? [detail.year, detail.duration, detail.contentRating, detail.country,
    (detail.genres ?? []).slice(0, 3).join(' • ')].filter(Boolean).join('  •  ') : '';
  const doDownload = async () => {
    if (!detail) { showDialog('MaxMovies', 'Title details are still loading — try again in a moment.'); return; }
    setDownloading(true);
    try { showDialog('MaxMovies', await startDownload(detail, season, episode,
      p.downloadKind ?? (detail.isSeries ? 'series' : 'movie'))); }
    catch { showDialog('MaxMovies', 'Download could not be started. Check your connection and retry.'); }
    finally { setDownloading(false); }
  };
  const qualityLabel = current?.resolution ? `${current.resolution}p` : (current?.label || 'Quality');
  const availableQualities = [...new Set(effectiveStreams.map((st) => st.resolution).filter(Boolean))]
    .sort((a, b) => a - b);
  const pickQuality = (q: QualityPreference) => {
    pendingSeekRef.current = positionRef.current;
    setQualityPref(q); store.setQuality(q).catch(() => {});
    triedRef.current.clear(); loadedUrlRef.current = null; setAttempts([]);
    setSourceIdx(0); setFailed(null); setMenu(null); showControls();
  };
  const doShare = () => shareTitle({ id: p.id, title: detail?.title || p.title,
    year: detail?.year, rating: detail?.rating, isSeries: !!p.isSeries, season, episode });
  const actionBtn = (icon: string, label: string, onPress: () => void) => (
    <Pressable onPress={onPress} hitSlop={6} style={{ alignItems: 'center', minWidth: 54, paddingVertical: 2 }}>
      <Ionicons name={icon as any} size={19} color={colors.text} />
      <Text style={{ color: colors.muted, fontSize: 10, fontWeight: '600', marginTop: 2 }}>{label}</Text>
    </Pressable>
  );

  const playerBlock = (
      <View style={isFullscreen
        ? { flex: 1, backgroundColor: '#000', position: 'relative' }
        : { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', position: 'relative' }}>
      <PlayerErrorBoundary key={boundaryKey} onError={(message) => advanceOrFail(message)}>
        <VideoView player={player} style={{ flex: 1, backgroundColor: '#000' }}
          nativeControls={false} allowsFullscreen={false} allowsPictureInPicture={false}
          startsPictureInPictureAutomatically={false} contentFit={isFullscreen && fitMode==='fill' ? 'cover' : 'contain'} />
      </PlayerErrorBoundary>
      {(streamFailed || offlinePaused || retrying || (online === false && !p.localUri)) ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 10 }}>
          <Pressable hitSlop={10} onPress={() => navigation.goBack()}
            style={{ position: 'absolute', left: 12, top: -150, flexDirection: 'row', alignItems: 'center', gap: 6,
              paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.55)' }}>
            <Ionicons name="arrow-back" size={18} color="#fff" />
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12.5 }}>Back</Text>
          </Pressable>
          {(p.cover || detail?.cover) ? null : null}
          <OfflineBanner style={{ marginHorizontal: 0, marginTop: 0 }}
            onRetry={online === false ? undefined : retryAll}
            message={retrying
              ? 'Retrying… reconnecting this title.'
              : online === false
              ? 'No internet connection. Playback is paused here and will retry automatically when you reconnect.'
              : (failed ?? "This title couldn't play right now. Tap Retry to try again.")} />
        </View>
      ) : null}

      {/* tap layer toggles controls */}
      <Pressable style={StyleSheet.absoluteFill}
        onPress={() => {
          if (locked) { setControlsVisible((v) => !v); return; }
          if (menu) { setMenu(null); return; }
          if (controlsVisible) setControlsVisible(false); else showControls();
        }} />

      {statusText ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
          alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={colors.accent} size="large" />
          <Text style={{ color: '#fff', marginTop: 10, fontWeight: '700' }}>Loading…</Text>
        </View>
      ) : null}
      {cue ? (
        <View pointerEvents="none" style={[styles.cueWrap, { bottom: controlsVisible && !locked ? (isFullscreen ? 118 : 92) : 28 }]}>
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
      ) : controlsVisible && !streamFailed ? (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {/* top bar */}
          <View style={[styles.topBar, { paddingTop: isFullscreen ? 20 : 10, paddingBottom: isFullscreen ? 26 : 14 }]}>
            <Pressable hitSlop={10} onPress={() => { if (isFullscreen) exitFullscreen(); else navigation.goBack(); }}>
              <Ionicons name="arrow-back" size={23} color="#fff" />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: '#fff', fontWeight: '800', fontSize: 13, lineHeight: 16, textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 5 }}>{p.title}</Text>
              {p.isSeries && episode ? (
                <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11, marginTop: 1 }}>
                  Season {season} • Episode {episode}
                </Text>
              ) : isLive ? (
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 1, fontWeight: '700' }}>
                  ● LIVE{p.liveCategory ? `  •  ${p.liveCategory}` : ''}
                </Text>
              ) : null}
            </View>
            {p.id ? (
              <Pressable hitSlop={10} onPress={doShare}>
                <Ionicons name="share-social-outline" size={23} color="#fff" />
              </Pressable>) : null}
            <Pressable hitSlop={10} onPress={() => { setLocked(true); setMenu(null); setControlsVisible(false); }}>
              <Ionicons name="lock-open-outline" size={23} color="#fff" />
            </Pressable>
          </View>

          {/* center transport */}
          <View pointerEvents="box-none" style={styles.centerRow}>
            {!isLive ? (
            <Pressable hitSlop={14} onPress={() => safeSeek(-10)} style={styles.centerBtn}>
              <Ionicons name="play-back" size={22} color="#fff" />
              <Text style={styles.centerLabel}>10</Text>
            </Pressable>) : null}
            <Pressable hitSlop={14} onPress={safeTogglePlay} style={styles.playBtn}>
              <Ionicons name={isPlaying ? 'pause' : 'play'} size={26} color="#fff" />
            </Pressable>
            {!isLive ? (
            <Pressable hitSlop={14} onPress={() => safeSeek(10)} style={styles.centerBtn}>
              <Ionicons name="play-forward" size={22} color="#fff" />
              <Text style={styles.centerLabel}>10</Text>
            </Pressable>) : null}
          </View>

          {/* bottom controls */}
          <View style={[styles.bottomBar, { paddingTop: isFullscreen ? 22 : 12, paddingBottom: isFullscreen ? 26 : 8 }]}>
            {!isLive ? (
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
            </View>) : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
              {isLive ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ backgroundColor: colors.live, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 7 }}>
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '900' }}>● LIVE</Text>
                  </View>
                  {p.liveCategory ? (
                    <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 12.5, fontWeight: '700' }}>{p.liveCategory}</Text>
                  ) : null}
                </View>
              ) : (
              <View style={{ flexDirection: 'row', gap: 14 }}>
                {menuButton('settings-outline', qualityLabel, 'quality')}
                {menuButton('chatbubble-ellipses-outline', subtitle ? (subtitle.language || subtitle.code) : 'Subtitles', 'subtitles')}
                {menuButton('speedometer-outline', `${speed}x`, 'speed')}
              </View>)}
              <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
                {hasNext ? (
                  <Pressable hitSlop={8} onPress={() => navigation.replace('Player', { ...p, episode: episode + 1, resumeSec: 0 })}
                    style={styles.iconBtn}>
                    <Ionicons name="play-skip-forward" size={19} color="#fff" />
                    <Text style={styles.iconLabel}>Next Ep</Text>
                  </Pressable>
                ) : null}
                {isFullscreen ? (
                  <Pressable hitSlop={8} onPress={toggleFitMode} style={styles.iconBtn}>
                    <Ionicons name={fitMode==='fill' ? 'scan-outline' : 'expand-outline'} size={20} color="#fff" />
                    <Text style={styles.iconLabel}>{fitMode==='fill' ? 'Fill' : 'Fit'}</Text>
                  </Pressable>
                ) : null}
                <Pressable hitSlop={8} onPress={toggleFullscreen} style={styles.iconBtn}>
                  <Ionicons name={isFullscreen ? 'contract' : 'expand'} size={20} color="#fff" />
                  <Text style={styles.iconLabel}>{isFullscreen ? 'Exit' : 'Full'}</Text>
                </Pressable>
              </View>
            </View>
          </View>

          {/* menus */}
          {menu ? (
            <View style={[styles.menuSheet, { bottom: isFullscreen ? 118 : 6, maxHeight: isFullscreen ? undefined : '94%' }]}>
              <Text style={styles.menuTitle}>
                {menu === 'quality' ? 'Quality' : menu === 'subtitles' ? 'Subtitles' : 'Playback speed'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {menu === 'quality' ? (<>
                  <Pressable onPress={() => pickQuality('auto')}
                    style={[styles.chip, { backgroundColor: qualityPref === 'auto' ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>Auto</Text>
                  </Pressable>
                  {availableQualities.map((res) => (
                    <Pressable key={res} onPress={() => pickQuality(res as QualityPreference)}
                      style={[styles.chip, { backgroundColor: qualityPref === res ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                      <Text style={{ color: '#fff', fontWeight: '700' }}>{res}p</Text>
                    </Pressable>
                  ))}
                </>) : menu === 'subtitles' ? (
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
                  </> : <Text style={{ color: 'rgba(255,255,255,0.8)' }}>No subtitles available.</Text>
                ) : SPEEDS.map((rate) => (
                  <Pressable key={rate} onPress={() => setPlaybackSpeed(rate)}
                    style={[styles.chip, { backgroundColor: speed === rate ? colors.accent : 'rgba(255,255,255,0.14)' }]}>
                    <Text style={{ color: '#fff', fontWeight: '700' }}>{rate}x</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
      </View>
  );
  const belowContent = !isFullscreen ? (
        <>
          <View style={{ paddingHorizontal: 12, paddingTop: 10 }}>
            <View style={{ flexDirection: 'row', gap: 10, padding: 10, borderRadius: 14, borderWidth: 1,
              backgroundColor: colors.glass, borderColor: colors.glassBorder }}>
              {(detail?.cover || p.cover) ? (
                <CachedImage uri={detail?.backdrop || detail?.cover || p.cover} widthPx={420}
                  style={{ width: 64, height: 64, borderRadius: 10, borderWidth: 1, borderColor: colors.glassBorder }} />
              ) : (
                <View style={{ width: 64, height: 64, borderRadius: 10, backgroundColor: colors.card,
                  alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name={isLive ? 'tv-outline' : 'film-outline'} size={24} color={colors.muted} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: 16, fontWeight: '900', lineHeight: 20 }}>{detail?.title || p.title}</Text>
            {p.isSeries && episode ? (
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 12, marginTop: 2 }}>
                Season {season} • Episode {episode}{hasNext ? `  •  Next: E${episode + 1}` : ''}
              </Text>) : null}
            {isLive ? (
              <Text style={{ color: colors.live, fontWeight: '800', marginTop: 5 }}>
                ● Live now{p.liveCategory ? `  •  ${p.liveCategory}` : ''}
              </Text>
            ) : null}
            {metaLine ? <Text style={{ color: colors.muted, fontSize: 11.5, marginTop: 3 }}>{metaLine}</Text> : null}
            {detail?.rating && detail.rating !== '0' ? (
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 12, marginTop: 3 }}>★ {detail.rating}</Text>) : null}
              </View>
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: 4, paddingHorizontal: 12, marginTop: 8 }}>
            {isLive ? actionBtn('arrow-back-outline', 'Channels', () => navigation.goBack()) : null}
            {detail ? actionBtn(downloadedKeys.has(completedDownloadKey(detail.id, season, episode)) ? 'checkmark-circle' : 'download-outline', downloading ? 'Starting…' : downloadedKeys.has(completedDownloadKey(detail.id, season, episode)) ? 'Downloaded' : 'Download', doDownload) : null}
            {detail ? actionBtn(inList ? 'checkmark' : 'add', 'My List', async () => setInList(await store.toggleMyList(detail))) : null}
            {p.id ? actionBtn('share-social-outline', 'Share', doShare) : null}
          </View>

          {isLive && p.liveChannelId ? (
            <LiveChannelRails currentId={p.liveChannelId} category={p.liveCategory} navigation={navigation} />
          ) : null}

          {/* Sports clip/live: more highlights or more live sports below
              the player, never an empty page (Max, 2026-12-19). Inferred
              for older routes: directSources without a Live TV channel
              only come from Sports. */}
          {(p.sportsKind || (p.directSources?.length && !p.liveChannelId)) ? (
            <SportsRails
              kind={p.sportsKind ?? (isLive ? 'live' : 'highlight')}
              currentTitle={p.title} currentClipId={p.sportsClipId}
              currentMatchId={p.sportsMatchId} navigation={navigation} />
          ) : null}

          {seasons.length ? (
            <View>
              <SectionHeader title="Episodes" />
              <View style={{ paddingHorizontal: 12 }}>
                <Pressable onPress={() => setSeasonMenuOpen(!seasonMenuOpen)}
                  style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6,
                    paddingHorizontal: 11, paddingVertical: 6, borderRadius: 14,
                    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>Season {activeSeason}</Text>
                  <Ionicons name={seasonMenuOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
                </Pressable>
                {seasonMenuOpen ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    {seasons.map((x) => (
                      <Pressable key={x.season} onPress={() => { setSelectedSeason(x.season); setSeasonMenuOpen(false); }}
                        style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18,
                          backgroundColor: x.season === activeSeason ? colors.accent : colors.surface,
                          borderWidth: 1, borderColor: colors.border }}>
                        <Text style={{ color: x.season === activeSeason ? colors.onAccent : colors.text, fontWeight: '700' }}>
                          Season {x.season}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingHorizontal: 12, marginTop: 8 }}>
                {Array.from({ length: activeMaxEpisode }, (_, i) => i + 1).map((ep) => {
                  const active = activeSeason === season && ep === episode;
                  return (
                    <Pressable key={ep} disabled={active}
                      onPress={() => navigation.replace('Player',
                        { ...p, season: activeSeason, episode: ep, maxEpisode: activeMaxEpisode, resumeSec: 0 })}
                      style={{ minWidth: 40, paddingVertical: 6, borderRadius: 10, alignItems: 'center',
                        backgroundColor: active ? colors.accent : colors.surface,
                        borderWidth: 1, borderColor: active ? colors.accent : colors.border }}>
                      <Text style={{ color: active ? colors.onAccent : colors.text, fontWeight: '700' }}>
                        {active ? `▶ ${ep}` : downloadedKeys.has(completedDownloadKey(detail?.id ?? p.id, activeSeason, ep)) ? `✓ ${ep}` : ep}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {detail?.description ? (
            <View>
              <SectionHeader title="Synopsis" />
              <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, paddingHorizontal: 12 }}>{detail.description}</Text>
            </View>
          ) : null}

          {!p.localUri && !p.live && !p.liveChannelId && !p.directUrl && !p.directSources?.length && (blackShows.data ?? []).filter((t) => t.id !== p.id).length ? (
            <Rail title="Must-watch Black Shows"
              items={(blackShows.data ?? []).filter((t) => t.id !== p.id)}
              onPressItem={(t) => navigation.navigate('Details', { id: t.id, title: t.title })} />
          ) : null}

          {p.localUri && otherDownloads.length ? (
            <Rail title="More Downloaded"
              items={otherDownloads.map((d) => ({
                id: d.key, title: d.episode ? `${d.title} S${d.season} E${d.episode}` : d.title,
                cover: d.cover, backdrop: d.cover, year: '', rating: '', description: '',
                genre: '', isSeries: downloadKindOf(d) === 'series', hasResource: true,
              } satisfies Title))}
              onPressItem={(t) => {
                const d = otherDownloads.find((x) => x.key === t.id);
                if (d) navigation.replace('Player', {
                  id: d.id, detailPath: d.detailPath, title: d.title, cover: d.cover,
                  isSeries: downloadKindOf(d) === 'series', season: d.season,
                  episode: d.episode, localUri: d.fileUri,
                  downloadKind: downloadKindOf(d), downloadKey: d.key, resumeSec: 0,
                });
              }} />
          ) : null}

          {detail?.related?.length ? (
            <View>
              <SectionHeader title={detail?.isSeries ? 'Related Series' : 'Related Movies'} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 12, gap: 8 }}>
                {detail.related.map((item) => (
                  <PosterCard key={item.id} item={item}
                    onPress={() => navigation.navigate('Details', { id: item.id })} />
                ))}
              </ScrollView>
            </View>
          ) : null}


          {!detail && !p.id && !p.sportsKind && !p.directSources?.length ? (
            <Text style={{ color: colors.muted, fontSize: 12.5, paddingHorizontal: 12, marginTop: 10, lineHeight: 18 }}>
              Tap the expand button for fullscreen. Back returns here first, then leaves the player.
            </Text>
          ) : null}
        </>
      ) : null;
  return (
    <View style={{ flex: 1, backgroundColor: isFullscreen ? '#000' : colors.bg }}>
      <StatusBar hidden={isFullscreen} barStyle="light-content" backgroundColor="#000" />
      {isFullscreen ? playerBlock : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 + insets.bottom }}>
          <BrandHeader navigation={navigation} compact style={{ paddingTop: insets.top + 8, paddingBottom: 8 }} />
          {playerBlock}
          {belowContent}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    position: 'absolute', top: 0, left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingTop: 10, paddingHorizontal: 12, paddingBottom: 10,
  },
  centerRow: {
    position: 'absolute', left: 0, right: 0, top: '42%',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 26,
  },
  centerBtn: { alignItems: 'center', padding: 10 },
  centerLabel: { color: '#fff', fontSize: 11, fontWeight: '800', marginTop: -2 },
  playBtn: {
    width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.65)',
  },
  bottomBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10,
  },
  timeText: { color: '#fff', fontSize: 12, fontWeight: '700', minWidth: 42, textAlign: 'center' },
  seekTrack: { flex: 1, height: 26, justifyContent: 'center' },
  seekBuffered: { position: 'absolute', left: 0, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.45)' },
  seekProgress: { position: 'absolute', left: 0, height: 4, borderRadius: 2 },
  seekThumb: { position: 'absolute', width: 15, height: 15, borderRadius: 8, marginLeft: -7 },
  seekBase: { position: 'absolute', left: 0, right: 0, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' },
  iconBtn: { alignItems: 'center', minWidth: 38 },
  iconLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 9.5, fontWeight: '700', marginTop: 2 },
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
