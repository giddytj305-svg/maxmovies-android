// Short Drama vertical feed (2026-12-16).
//
// TikTok-style portrait feed over the phone-direct data layer
// (src/api/dramaDirect.ts): one full-screen page per series showing
// its current episode, swipe up for the next drama, episodes
// auto-advance in place. Stack screen over the tabs (like Music) so
// the feed covers the tab bar without cramping a sixth tab; entry
// points are the Home chip/rail and maxmovies://drama/<id>.
//
// Player rules (same as PlayerScreen): ONE expo-video player created
// once with no source, every episode/stream change goes through
// replace() — recreating the player per page crashes on low-end
// Android. Only the active page mounts a VideoView; neighbours show
// their poster while their detail + first stream pre-resolve into
// cache, so a swipe starts playing immediately. Streams are ordered
// by the data layer under a 480p cap (data saver). No gesture /
// reanimated / gradient libraries: paging FlatList, layered scrim
// views, RN Animated only where the shared UI already uses it.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, Pressable, StyleSheet, FlatList, Image, Modal, TextInput,
  ActivityIndicator, AppState, StatusBar, useWindowDimensions,
  type ViewToken,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import {
  fetchDramaCatalogue, fetchDramaCatalogueBatch, fetchDramaDetail,
  resolveDramaEpisodePlayback, searchDramaCatalogue,
  dramaDetailToTitleDetail, DRAMA_FEED_MAX_RESOLUTION,
  type DramaDetail, type DramaEpisode, type DramaPlayback,
  type DramaSeries, type DramaSourceState,
} from '../api/dramaDirect';
import { mergedStreamHeaders, parseMediaUrl } from '../api/media';
import { dramaStore, type DramaProgress } from '../storage/drama';
import { startDirectDownload, startDownload, startDramaDownload } from '../storage/downloads';
import { store } from '../storage/store';
import { shareDrama } from '../shareTitle';
import { useTheme } from '../context/ThemeContext';
import { useOnline, useReconnect, cacheGet, cacheSet } from '../offline';
import { useImmersive } from '../immersive';
import type { StreamSource } from '../types';

type FeedTab = 'forYou' | 'following';
interface EpisodeSel { season: number; number: number }

const MAX_STREAM_ATTEMPTS = 4; // per episode, then error + auto-skip
const MAX_AUTO_SKIPS = 3; // consecutive failures before staying put
const STREAM_WATCHDOG_MS = 10000; // no readyToPlay -> next stream
const PLAYBACK_CACHE_TTL_MS = 20 * 60 * 1000; // signed URLs expire
const KEEP_AWAKE_TAG = 'maxmovies-drama';

// Same source construction as PlayerScreen: CDN identity headers from
// the stream (123movienow Referer/Origin + desktop UA via the data
// layer), HLS/DASH contentType only when the format says so, caching
// for progressive files. Do not change the identity.
function sourceFor(stream: StreamSource) {
  const { uri } = parseMediaUrl(stream.url);
  const headers = mergedStreamHeaders(stream);
  const isHls = /hls/i.test(stream.format || '') || /\.m3u8(\?|$)/i.test(uri);
  const isDash = /dash/i.test(stream.format || '') || /\.mpd(\?|$)/i.test(uri);
  return {
    uri,
    ...(headers ? { headers } : {}),
    ...(isHls ? { contentType: 'hls' as const } : isDash ? { contentType: 'dash' as const } : {}),
    useCaching: !isHls,
  };
}

function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function placeholderSeries(id: string): DramaSeries {
  return {
    id, subjectId: id, title: 'Short Drama', cover: '', backdrop: '',
    year: '', rating: '', description: '', genre: 'Short Drama',
    isSeries: true, hasResource: true, tags: [], source: 'phone',
  };
}

// Merge a fresh catalogue snapshot without reshuffling the feed
// under the user: existing pages keep their position (metadata is
// refreshed), new series append. The data layer's own merge puts
// phone items first, which would jump the active page mid-swipe.
function mergePreservingOrder(prev: DramaSeries[], next: DramaSeries[]): DramaSeries[] {
  if (!prev.length) return next;
  const nextById = new Map(next.map((s) => [s.id, s]));
  const merged = prev.map((s) => {
    const fresh = nextById.get(s.id);
    return fresh ? { ...s, ...fresh, cover: fresh.cover || s.cover } : s;
  });
  const known = new Set(prev.map((s) => s.id));
  for (const s of next) if (!known.has(s.id)) merged.push(s);
  return merged;
}

export default function DramaScreen({ navigation, route }: any) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isFocused = useIsFocused();
  // Full-screen feed: hide phone status + navigation bars while focused.
  useImmersive(isFocused);

  const routeId: string | undefined = route?.params?.id;
  const routeSeries: DramaSeries | undefined = route?.params?.series;
  const routeEpisode: number | undefined = route?.params?.episode;

  const [tab, setTab] = useState<FeedTab>('forYou');
  const [catalogue, setCatalogue] = useState<DramaSeries[]>(() => {
    if (routeSeries) return [routeSeries];
    if (routeId) return [placeholderSeries(routeId)];
    return [];
  });
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const online = useOnline();
  const onlineRef = useRef<boolean | null>(null);
  onlineRef.current = online;
  const [hasMore, setHasMore] = useState(false);
  const [followingList, setFollowingList] = useState<DramaSeries[]>([]);
  // Snapshot shown in the Following feed; refreshed on tab entry so
  // unfollowing the active drama does not yank the page away.
  const [followingFeed, setFollowingFeed] = useState<DramaSeries[]>([]);
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [storeLoaded, setStoreLoaded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pageHeight, setPageHeight] = useState(windowHeight);
  const [episodeSel, setEpisodeSel] = useState<Record<string, EpisodeSel>>(() => (
    routeId && routeEpisode && routeEpisode > 0
      ? { [routeId]: { season: 1, number: routeEpisode } }
      : {}
  ));
  const [details, setDetails] = useState<Record<string, DramaDetail>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const [muted, setMuted] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loadState, setLoadState] = useState<'idle' | 'resolving' | 'loading' | 'ready' | 'error'>('idle');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sheetSeries, setSheetSeries] = useState<DramaSeries | null>(null);
  const [downloadingKeys, setDownloadingKeys] = useState<Set<string>>(new Set());
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [retryTick, setRetryTick] = useState(0);

  const list = tab === 'forYou' ? catalogue : followingFeed;
  const activeSeries: DramaSeries | undefined = list[activeIndex];
  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);
  const followingSet = useMemo(
    () => new Set(followingList.map((s) => s.id)), [followingList],
  );

  const listRef = useRef<FlatList<DramaSeries>>(null);
  const indicesRef = useRef<Record<FeedTab, number>>({ forYou: 0, following: 0 });
  const lastFollowingActiveIdRef = useRef<string | null>(null);
  const pagingStateRef = useRef<DramaSourceState[]>([]);
  const loadingMoreRef = useRef(false);
  const catalogueAbortRef = useRef<AbortController | null>(null);
  const detailPromisesRef = useRef(new Map<string, Promise<DramaDetail>>());
  const playbackCacheRef = useRef(new Map<string, { playback: DramaPlayback; at: number }>());
  const progressRef = useRef(new Map<string, DramaProgress>());
  const handledRouteIdRef = useRef<string | undefined>(routeId);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Player bookkeeping (refs: listener callbacks must never see stale state).
  const loadTokenRef = useRef(0);
  const loadedKeyRef = useRef<string | null>(null);
  const streamsRef = useRef<StreamSource[]>([]);
  const streamIdxRef = useRef(0);
  const triedUrlsRef = useRef(new Set<string>());
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSkipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const consecutiveFailuresRef = useRef(0);
  const handledEndTokenRef = useRef(0);
  const pendingSeekRef = useRef(0);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const progressBarWidthRef = useRef(0);

  // Create the player ONCE with no source (PlayerScreen rule).
  const player = useVideoPlayer(null, (pl) => {
    try { pl.loop = false; pl.timeUpdateEventInterval = 0.5; } catch { /* not ready */ }
  });

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const selFor = useCallback((series: DramaSeries): EpisodeSel => {
    const chosen = episodeSel[series.id];
    if (chosen) return chosen;
    const progress = progressRef.current.get(series.id);
    if (progress) return { season: progress.season, number: progress.episode };
    return { season: 1, number: 1 };
  }, [episodeSel]);

  const activeSel: EpisodeSel | null = activeSeries ? selFor(activeSeries) : null;
  const activeDetail = activeSeries ? details[activeSeries.id] : undefined;
  const activeEpisode: DramaEpisode | undefined = activeDetail && activeSel
    ? activeDetail.episodes.find(
      (e) => e.season === activeSel.season && e.number === activeSel.number,
    )
    : undefined;

  // Live mirror for listener/timer callbacks.
  const liveRef = useRef({
    tab, list, activeIndex, activeSeries, activeSel, activeDetail,
    activeEpisode, isFocused, appActive, userPaused, searchOpen,
    sheetOpen: !!sheetSeries, muted, loadState, hasMore,
  });
  liveRef.current = {
    tab, list, activeIndex, activeSeries, activeSel, activeDetail,
    activeEpisode, isFocused, appActive, userPaused, searchOpen,
    sheetOpen: !!sheetSeries, muted, loadState, hasMore,
  };
  const shouldPlay = isFocused && appActive && !userPaused && !searchOpen && !sheetSeries;

  const saveProgressNow = useCallback((force?: DramaProgress) => {
    const live = liveRef.current;
    const entry = force ?? (live.activeSeries && live.activeSel && positionRef.current > 3
      ? {
        seriesId: live.activeSeries.id,
        season: live.activeSel.season,
        episode: live.activeSel.number,
        positionSec: positionRef.current,
        durationSec: durationRef.current,
        updatedAt: Date.now(),
      }
      : null);
    if (!entry) return;
    progressRef.current.set(entry.seriesId, entry);
    dramaStore.saveProgress(entry).catch(() => {});
  }, []);

  /* ---------------- Catalogue + local store ---------------- */

  const loadCatalogue = useCallback(async () => {
    catalogueAbortRef.current?.abort();
    const controller = new AbortController();
    catalogueAbortRef.current = controller;
    setCatalogueLoading(true);
    cacheGet<any[]>('dramaCatalogue').then((items) => {
      if (items?.length && !controller.signal.aborted) {
        setCatalogue((prev) => (prev.length ? prev : mergePreservingOrder(prev, items as any)));
      }
    }).catch(() => {});
    try {
      const result = await fetchDramaCatalogue({
        signal: controller.signal,
        onItems: (items) => {
          if (controller.signal.aborted) return;
          setCatalogue((prev) => mergePreservingOrder(prev, items));
        },
      });
      if (controller.signal.aborted) return;
      setCatalogue((prev) => mergePreservingOrder(prev, result.items));
      pagingStateRef.current = result.state;
      setHasMore(result.hasMore);
      setCatalogueError(result.error ?? null);
      if (result.items?.length) cacheSet('dramaCatalogue', result.items.slice(0, 40));
    } catch (error) {
      if (!controller.signal.aborted) {
        setCatalogueError(
          error instanceof Error ? error.message : 'Drama catalogue unavailable.',
        );
      }
    } finally {
      if (!controller.signal.aborted) setCatalogueLoading(false);
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !pagingStateRef.current.length) return;
    loadingMoreRef.current = true;
    try {
      const seenIds = catalogue.map((s) => s.id);
      const batch = await fetchDramaCatalogueBatch({
        state: pagingStateRef.current,
        seenIds,
        targetEnglish: 24,
        onItems: (items) => setCatalogue((prev) => mergePreservingOrder(prev, items)),
      });
      pagingStateRef.current = batch.state;
      setHasMore(batch.hasMore);
      if (batch.items.length) {
        setCatalogue((prev) => mergePreservingOrder(prev, batch.items));
      }
    } catch { /* paging is best-effort; the feed keeps what it has */ }
    loadingMoreRef.current = false;
  }, [catalogue]);

  useEffect(() => {
    let live = true;
    Promise.all([
      dramaStore.getLikedIds(),
      dramaStore.getFollowing(),
      dramaStore.getProgress(),
      dramaStore.getPrefs(),
    ]).then(([likes, following, progress, prefs]) => {
      if (!live) return;
      setLikedIds(likes);
      setFollowingList(following);
      setFollowingFeed(following);
      progress.forEach((p) => progressRef.current.set(p.seriesId, p));
      setMuted(prefs.muted);
      try { player.muted = prefs.muted; } catch { /* ignore */ }
      setStoreLoaded(true);
    }).catch(() => { if (live) setStoreLoaded(true); });
    loadCatalogue();
    return () => {
      live = false;
      catalogueAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Prefetch the next catalogue page before the user reaches the end.
  useEffect(() => {
    if (tab !== 'forYou' || !hasMore || catalogueLoading) return;
    if (catalogue.length > 0 && activeIndex >= catalogue.length - 3) loadMore();
  }, [tab, hasMore, catalogueLoading, catalogue.length, activeIndex, loadMore]);

  /* ---------------- Detail + playback resolution ---------------- */

  const ensureDetail = useCallback((series: DramaSeries): Promise<DramaDetail> => {
    const existing = detailPromisesRef.current.get(series.id);
    if (existing) return existing;
    const promise = fetchDramaDetail(series)
      .then((detail) => {
        setDetails((prev) => ({ ...prev, [series.id]: detail }));
        setDetailErrors((prev) => {
          if (!prev[series.id]) return prev;
          const next = { ...prev };
          delete next[series.id];
          return next;
        });
        return detail;
      })
      .catch((error) => {
        detailPromisesRef.current.delete(series.id);
        setDetailErrors((prev) => ({
          ...prev,
          [series.id]: error instanceof Error
            ? error.message : 'This drama could not load right now.',
        }));
        throw error;
      });
    detailPromisesRef.current.set(series.id, promise);
    return promise;
  }, []);

  const resolvePlayback = useCallback(async (
    series: DramaSeries, episode: DramaEpisode,
  ): Promise<DramaPlayback> => {
    const cached = playbackCacheRef.current.get(episode.id);
    if (cached && Date.now() - cached.at < PLAYBACK_CACHE_TTL_MS) return cached.playback;
    const playback = await resolveDramaEpisodePlayback(
      series, episode, { maxResolution: DRAMA_FEED_MAX_RESOLUTION },
    );
    playbackCacheRef.current.set(episode.id, { playback, at: Date.now() });
    // Bound the cache; oldest entries go first (Map insertion order).
    while (playbackCacheRef.current.size > 24) {
      const oldest = playbackCacheRef.current.keys().next().value;
      if (!oldest) break;
      playbackCacheRef.current.delete(oldest);
    }
    return playback;
  }, []);

  // Pre-resolve a neighbour page (detail + its resume episode stream)
  // without touching the player, so swiping to it starts instantly.
  const preResolve = useCallback(async (series: DramaSeries | undefined) => {
    if (!series) return;
    try {
      const detail = await ensureDetail(series);
      const sel = episodeSel[series.id]
        ?? (() => {
          const p = progressRef.current.get(series.id);
          return p ? { season: p.season, number: p.episode } : { season: 1, number: 1 };
        })();
      const episode = detail.episodes.find(
        (e) => e.season === sel.season && e.number === sel.number,
      ) ?? detail.episodes[0];
      if (episode) await resolvePlayback(detail.series, episode);
    } catch { /* neighbour failure surfaces only if the user lands on it */ }
  }, [ensureDetail, episodeSel, resolvePlayback]);

  useEffect(() => {
    if (!storeLoaded || !list.length) return;
    // Next page first (the likely swipe), then previous.
    const next = list[activeIndex + 1];
    const prev = list[activeIndex - 1];
    let cancelled = false;
    (async () => {
      await preResolve(next);
      if (!cancelled) await preResolve(prev);
    })();
    return () => { cancelled = true; };
  }, [storeLoaded, list, activeIndex, preResolve]);

  /* ---------------- Feed navigation ---------------- */

  const goToIndex = useCallback((index: number, animated = true) => {
    const live = liveRef.current;
    const clamped = Math.max(0, Math.min(index, live.list.length - 1));
    if (clamped === live.activeIndex && animated) return;
    saveProgressNow();
    try { player.pause(); } catch { /* ignore */ }
    setLoadState('resolving');
    setUserPaused(false);
    setExpandedId(null);
    setPosition(0);
    positionRef.current = 0;
    setDuration(0);
    durationRef.current = 0;
    indicesRef.current[live.tab] = clamped;
    if (live.tab === 'following') {
      lastFollowingActiveIdRef.current = live.list[clamped]?.id ?? null;
    }
    setActiveIndex(clamped);
    try {
      listRef.current?.scrollToIndex({ index: clamped, animated });
    } catch {
      listRef.current?.scrollToOffset({ offset: clamped * pageHeight, animated });
    }
  }, [pageHeight, saveProgressNow, player]);

  const goNextDrama = useCallback((auto = false) => {
    const live = liveRef.current;
    if (live.activeIndex + 1 < live.list.length) {
      goToIndex(live.activeIndex + 1);
    } else if (live.tab === 'forYou' && live.hasMore) {
      loadMore();
      if (!auto) showToast('Loading more dramas…');
    } else if (!auto) {
      showToast("You're all caught up");
    }
  }, [goToIndex, loadMore, showToast]);

  const selectEpisode = useCallback((series: DramaSeries, sel: EpisodeSel) => {
    saveProgressNow();
    try { player.pause(); } catch { /* ignore */ }
    setLoadState('resolving');
    setUserPaused(false);
    setPosition(0);
    positionRef.current = 0;
    setDuration(0);
    durationRef.current = 0;
    setEpisodeSel((prev) => ({ ...prev, [series.id]: sel }));
  }, [saveProgressNow, player]);

  const goNextEpisode = useCallback(async (series: DramaSeries) => {
    try {
      const detail = details[series.id] ?? await ensureDetail(series);
      const sel = selFor(series);
      const idx = detail.episodes.findIndex(
        (e) => e.season === sel.season && e.number === sel.number,
      );
      const next = detail.episodes[idx + 1];
      if (next) {
        selectEpisode(series, { season: next.season, number: next.number });
      } else {
        showToast('Last episode — next drama');
        goNextDrama();
      }
    } catch {
      showToast('This drama could not load right now.');
    }
  }, [details, ensureDetail, selFor, selectEpisode, goNextDrama, showToast]);

  const switchTab = useCallback((next: FeedTab) => {
    if (next === tab) return;
    saveProgressNow();
    try { player.pause(); } catch { /* ignore */ }
    indicesRef.current[tab] = activeIndex;
    setUserPaused(false);
    setPosition(0);
    positionRef.current = 0;
    setDuration(0);
    durationRef.current = 0;
    let index = indicesRef.current[next];
    if (next === 'following') {
      setFollowingFeed(followingList);
      const lastId = lastFollowingActiveIdRef.current;
      const found = lastId ? followingList.findIndex((s) => s.id === lastId) : -1;
      index = found >= 0 ? found : Math.min(index, Math.max(0, followingList.length - 1));
      lastFollowingActiveIdRef.current = followingList[index]?.id ?? null;
    } else {
      index = Math.min(index, Math.max(0, catalogue.length - 1));
    }
    indicesRef.current[next] = index;
    setTab(next);
    setActiveIndex(index);
    setTimeout(() => {
      try { listRef.current?.scrollToOffset({ offset: index * pageHeight, animated: false }); }
      catch { /* list not laid out yet; viewability will settle it */ }
    }, 60);
  }, [tab, activeIndex, followingList, catalogue.length, pageHeight, saveProgressNow, player]);

  // Jump to a series from search / a fresh deep link: scroll to it if
  // it is already in the feed, otherwise insert it after the current
  // page and swipe to it.
  const jumpToSeries = useCallback((series: DramaSeries, episode?: number) => {
    if (episode && episode > 0) {
      setEpisodeSel((prev) => ({ ...prev, [series.id]: { season: 1, number: episode } }));
    }
    const applyJump = (items: DramaSeries[]) => {
      const found = items.findIndex((s) => s.id === series.id);
      if (found >= 0) {
        setCatalogue(mergePreservingOrder(items, [series]));
        setTimeout(() => goToIndex(found), 60);
        return;
      }
      const insertAt = Math.min(liveRef.current.activeIndex + 1, items.length);
      const next = [...items.slice(0, insertAt), series, ...items.slice(insertAt)];
      setCatalogue(next);
      setTimeout(() => goToIndex(insertAt), 60);
    };
    if (liveRef.current.tab !== 'forYou') {
      indicesRef.current[liveRef.current.tab] = liveRef.current.activeIndex;
      setTab('forYou');
      setActiveIndex(indicesRef.current.forYou);
      setTimeout(() => applyJump(catalogue), 80);
    } else {
      applyJump(catalogue);
    }
  }, [catalogue, goToIndex]);

  // Deep link arriving while the feed is already mounted.
  useEffect(() => {
    if (!routeId || routeId === handledRouteIdRef.current) return;
    handledRouteIdRef.current = routeId;
    jumpToSeries(routeSeries ?? placeholderSeries(routeId), routeEpisode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId]);

  /* ---------------- Player activation + failover ---------------- */

  const cancelAutoSkip = useCallback(() => {
    if (autoSkipTimerRef.current) {
      clearTimeout(autoSkipTimerRef.current);
      autoSkipTimerRef.current = null;
    }
  }, []);

  // Episode/detail failure: honest error card with Retry, plus an
  // auto-skip to the next drama after a short pause — capped, so a
  // region gate or dead network never becomes a skip loop.
  const episodeFailed = useCallback((message: string) => {
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    setLoadState('error');
    setLoadError(onlineRef.current === false
      ? 'No internet connection. This episode will retry automatically when you reconnect.'
      : message);
    if (onlineRef.current === false) { setIsPlaying(false); return; } // stay put offline, no skip loop
    setIsPlaying(false);
    const live = liveRef.current;
    const hasNext = live.activeIndex + 1 < live.list.length;
    if (!hasNext || consecutiveFailuresRef.current >= MAX_AUTO_SKIPS) return;
    cancelAutoSkip();
    autoSkipTimerRef.current = setTimeout(() => {
      const now = liveRef.current;
      if (!now.isFocused || !now.appActive || now.searchOpen || now.sheetOpen) return;
      if (now.loadState !== 'error') return;
      consecutiveFailuresRef.current += 1;
      goNextDrama(true);
    }, 2600);
  }, [cancelAutoSkip, goNextDrama]);

  const loadStream = useCallback((index: number, token: number) => {
    const stream = streamsRef.current[index];
    if (!stream) {
      episodeFailed('This episode is not available right now.');
      return;
    }
    streamIdxRef.current = index;
    triedUrlsRef.current.add(stream.url);
    setLoadState('loading');
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      if (loadTokenRef.current === token) failStreamRef.current('timeout');
    }, STREAM_WATCHDOG_MS);
    try {
      player.replace(sourceFor(stream));
      player.muted = liveRef.current.muted;
    } catch {
      failStreamRef.current('load failed');
      return;
    }
    const live = liveRef.current;
    if (live.isFocused && live.appActive && !live.userPaused
      && !live.searchOpen && !live.sheetOpen) {
      try { player.play(); } catch { /* statusChange surfaces errors */ }
    }
  }, [player, episodeFailed]);

  const failStream = useCallback((_reason: unknown) => {
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    const token = loadTokenRef.current;
    const attempts = triedUrlsRef.current.size;
    const next = attempts < MAX_STREAM_ATTEMPTS
      ? streamsRef.current.findIndex((s) => !triedUrlsRef.current.has(s.url))
      : -1;
    if (next >= 0) {
      loadStream(next, token); // invisible failover, like the movie player
      return;
    }
    // Evict the cached resolution so Retry re-resolves fresh URLs.
    const live = liveRef.current;
    if (live.activeEpisode) playbackCacheRef.current.delete(live.activeEpisode.id);
    episodeFailed('This episode could not play right now. Check your connection and try again.');
  }, [loadStream, episodeFailed]);
  const failStreamRef = useRef(failStream);
  failStreamRef.current = failStream;

  const activeSeriesId = activeSeries?.id;
  const activeSeason = activeSel?.season;
  const activeNumber = activeSel?.number;
  const detailReady = !!activeDetail;
  const detailError = activeSeries ? detailErrors[activeSeries.id] : undefined;

  useEffect(() => {
    if (!storeLoaded || !activeSeriesId || !activeSeason || !activeNumber) return;
    const live = liveRef.current;
    const series = live.activeSeries;
    if (!series) return;
    const token = ++loadTokenRef.current;
    cancelAutoSkip();
    setLoadError(null);

    if (!detailReady) {
      if (detailError) {
        episodeFailed(detailError);
        return;
      }
      setLoadState('resolving');
      ensureDetail(series).catch(() => {
        if (loadTokenRef.current === token) {
          episodeFailed(
            detailErrors[series.id] ?? 'This drama could not load right now.',
          );
        }
      });
      return;
    }

    const detail = live.activeDetail;
    if (!detail) return;
    const episode = detail.episodes.find(
      (e) => e.season === activeSeason && e.number === activeNumber,
    );
    if (!episode) {
      const first = detail.episodes[0];
      if (first) {
        setEpisodeSel((prev) => ({
          ...prev, [series.id]: { season: first.season, number: first.number },
        }));
      } else {
        episodeFailed('This drama has no playable episodes right now.');
      }
      return;
    }

    const key = `${episode.id}|${retryTick}`;
    if (loadedKeyRef.current === key && live.loadState !== 'resolving') {
      // Same episode already loaded/loading (e.g. tab switch): keep
      // it, but re-arm the watchdog under the new token.
      if (live.loadState === 'loading') {
        if (watchdogRef.current) clearTimeout(watchdogRef.current);
        watchdogRef.current = setTimeout(() => {
          if (loadTokenRef.current === token) failStreamRef.current('timeout');
        }, STREAM_WATCHDOG_MS);
      }
      return;
    }
    loadedKeyRef.current = key;
    handledEndTokenRef.current = 0;
    setLoadState('resolving');
    setPosition(0);
    positionRef.current = 0;
    setDuration(0);
    durationRef.current = 0;
    const progress = progressRef.current.get(series.id);
    pendingSeekRef.current = progress
      && progress.season === episode.season
      && progress.episode === episode.number
      && progress.positionSec > 5
      ? progress.positionSec
      : 0;

    let cancelled = false;
    resolvePlayback(detail.series, episode)
      .then((playback) => {
        if (cancelled || loadTokenRef.current !== token) return;
        streamsRef.current = playback.streams;
        triedUrlsRef.current = new Set();
        loadStream(0, token);
      })
      .catch((error) => {
        if (cancelled || loadTokenRef.current !== token) return;
        loadedKeyRef.current = null;
        episodeFailed(
          error instanceof Error
            ? error.message : 'This episode is not available right now.',
        );
      });
    return () => { cancelled = true; };
    // Primitive deps only: re-activating on unrelated state churn
    // would restart the episode. Objects are read via liveRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeLoaded, tab, activeSeriesId, activeSeason, activeNumber, detailReady, detailError, retryTick]);

  const handlePlayToEnd = useCallback(() => {
    const token = loadTokenRef.current;
    if (handledEndTokenRef.current === token) return; // stale end event
    const live = liveRef.current;
    if (!live.activeSeries || !live.activeDetail || !live.activeEpisode) return;
    if (!loadedKeyRef.current?.startsWith(`${live.activeEpisode.id}|`)) return;
    handledEndTokenRef.current = token;
    const detail = live.activeDetail;
    const idx = detail.episodes.findIndex((e) => e.id === live.activeEpisode!.id);
    const next = detail.episodes[idx + 1];
    if (next) {
      saveProgressNow({
        seriesId: live.activeSeries.id,
        season: next.season,
        episode: next.number,
        positionSec: 0,
        durationSec: 0,
        updatedAt: Date.now(),
      });
      selectEpisode(live.activeSeries, { season: next.season, number: next.number });
      return;
    }
    saveProgressNow({
      seriesId: live.activeSeries.id,
      season: live.activeEpisode.season,
      episode: live.activeEpisode.number,
      positionSec: durationRef.current,
      durationSec: durationRef.current,
      updatedAt: Date.now(),
    });
    const hasNextDrama = live.activeIndex + 1 < live.list.length
      || (live.tab === 'forYou' && live.hasMore);
    if (hasNextDrama) {
      goNextDrama(true);
    } else {
      // Nothing after this: loop the episode instead of a dead screen.
      showToast("You're all caught up");
      try { player.currentTime = 0; player.play(); } catch { /* ignore */ }
      handledEndTokenRef.current = 0;
    }
  }, [player, saveProgressNow, selectEpisode, goNextDrama, showToast]);
  const handleEndRef = useRef(handlePlayToEnd);
  handleEndRef.current = handlePlayToEnd;

  useEffect(() => {
    let statusSub: { remove: () => void } | undefined;
    let playingSub: { remove: () => void } | undefined;
    let timeSub: { remove: () => void } | undefined;
    let endSub: { remove: () => void } | undefined;
    try {
      statusSub = player.addListener('statusChange', ({ status, error }: any) => {
        if (status === 'readyToPlay') {
          if (watchdogRef.current) clearTimeout(watchdogRef.current);
          consecutiveFailuresRef.current = 0;
          setLoadState('ready');
          setLoadError(null);
          try {
            const d = player.duration || 0;
            durationRef.current = d;
            setDuration(d);
            const seekTo = pendingSeekRef.current;
            pendingSeekRef.current = 0;
            if (seekTo > 5 && (!d || seekTo < d - 5)) {
              player.currentTime = seekTo;
              positionRef.current = seekTo;
              setPosition(seekTo);
            }
          } catch { /* ignore */ }
          // Pre-resolve the next episode for a seamless auto-advance.
          const live = liveRef.current;
          if (live.activeDetail && live.activeEpisode) {
            const idx = live.activeDetail.episodes.findIndex(
              (e) => e.id === live.activeEpisode!.id,
            );
            const next = live.activeDetail.episodes[idx + 1];
            if (next) {
              resolvePlayback(live.activeDetail.series, next).catch(() => {});
            }
          }
        } else if (status === 'error') {
          failStreamRef.current(error);
        } else if (status === 'loading') {
          setLoadState((prev) => (prev === 'ready' ? 'loading' : prev));
        }
      });
    } catch { /* listener unavailable */ }
    try {
      playingSub = player.addListener('playingChange', ({ isPlaying: playing }: any) => {
        setIsPlaying(!!playing);
      });
    } catch { /* ignore */ }
    try {
      timeSub = player.addListener('timeUpdate', ({ currentTime }: any) => {
        if (typeof currentTime === 'number' && isFinite(currentTime)) {
          positionRef.current = currentTime;
          setPosition(currentTime);
        }
        try {
          const d = player.duration || 0;
          if (d && d !== durationRef.current) {
            durationRef.current = d;
            setDuration(d);
          }
        } catch { /* ignore */ }
      });
    } catch { /* ignore */ }
    try {
      endSub = player.addListener('playToEnd', () => handleEndRef.current());
    } catch { /* ignore */ }
    return () => {
      try { statusSub?.remove(); } catch { /* ignore */ }
      try { playingSub?.remove(); } catch { /* ignore */ }
      try { timeSub?.remove(); } catch { /* ignore */ }
      try { endSub?.remove(); } catch { /* ignore */ }
    };
  }, [player, resolvePlayback]);

  // Central play/pause gate: blur, background, modal/sheet and the
  // user's own tap-pause all funnel through shouldPlay.
  useEffect(() => {
    try {
      const live = liveRef.current;
      const loadedForActive = !!live.activeEpisode
        && !!loadedKeyRef.current?.startsWith(`${live.activeEpisode.id}|`);
      if (shouldPlay && loadedForActive
        && (loadState === 'ready' || loadState === 'loading')) {
        player.play();
      } else if (!shouldPlay || !live.activeSeries) {
        player.pause();
        if (!shouldPlay) saveProgressNow();
      }
    } catch { /* player released */ }
  }, [player, shouldPlay, loadState, saveProgressNow, tab, activeIndex, activeSeriesId]);

  useEffect(() => {
    try { player.muted = muted; } catch { /* ignore */ }
  }, [player, muted]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state !== 'active') saveProgressNow();
    });
    return () => sub.remove();
  }, [saveProgressNow]);

  useFocusEffect(useCallback(() => {
    ScreenOrientation.lockAsync(
      ScreenOrientation.OrientationLock.PORTRAIT_UP,
    ).catch(() => {});
    return () => { saveProgressNow(); };
  }, [saveProgressNow]));

  useEffect(() => {
    if (isPlaying && isFocused) {
      activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    } else {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    }
  }, [isPlaying, isFocused]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (liveRef.current.loadState === 'ready') saveProgressNow();
    }, 5000);
    return () => clearInterval(timer);
  }, [saveProgressNow]);

  useEffect(() => () => {
    cancelAutoSkip();
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    saveProgressNow();
    try { player.pause(); } catch { /* already released */ }
    deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const retryActive = useCallback(() => {
    cancelAutoSkip();
    consecutiveFailuresRef.current = 0;
    const live = liveRef.current;
    if (live.activeSeries) {
      detailPromisesRef.current.delete(live.activeSeries.id);
      setDetailErrors((prev) => {
        if (!prev[live.activeSeries!.id]) return prev;
        const next = { ...prev };
        delete next[live.activeSeries!.id];
        return next;
      });
      if (live.activeEpisode) playbackCacheRef.current.delete(live.activeEpisode.id);
    }
    loadedKeyRef.current = null;
    setLoadError(null);
    setLoadState('resolving');
    setRetryTick((t) => t + 1);
  }, [cancelAutoSkip]);

  useReconnect(online, () => {
    if (!catalogue.length || catalogueError) loadCatalogue();
    if (loadState === 'error') retryActive();
  });

  /* ---------------- Page actions ---------------- */

  const toggleLike = useCallback(async (series: DramaSeries) => {
    const result = await dramaStore.toggleLike(series.id).catch(() => null);
    if (result) setLikedIds(result.ids);
  }, []);

  const toggleSave = useCallback(async (series: DramaSeries) => {
    const detail = details[series.id];
    const snapshot = detail ? { ...series, ...detail.series } : series;
    const result = await dramaStore.toggleFollowing(snapshot).catch(() => null);
    if (!result) return;
    setFollowingList(result.list);
    showToast(result.following ? 'Saved to Following' : 'Removed from Following');
  }, [details, showToast]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      dramaStore.setMuted(!prev).catch(() => {});
      return !prev;
    });
  }, []);

  const shareSeries = useCallback((series: DramaSeries) => {
    const sel = selFor(series);
    shareDrama({
      id: series.id,
      title: details[series.id]?.series.title || series.title,
      episode: sel.number,
      episodesTotal: details[series.id]?.episodesTotal || series.episodesTotal,
    }).catch(() => {});
  }, [details, selFor]);

  const downloadEpisode = useCallback(async (
    series: DramaSeries, episode?: DramaEpisode,
  ) => {
    let detail: DramaDetail;
    try {
      detail = details[series.id] ?? await ensureDetail(series);
    } catch {
      showToast('This drama could not load right now.');
      return;
    }
    const sel = selFor(series);
    const target = episode ?? detail.episodes.find(
      (e) => e.season === sel.season && e.number === sel.number,
    ) ?? detail.episodes[0];
    if (!target || downloadingKeys.has(target.id)) return;
    setDownloadingKeys((prev) => new Set(prev).add(target.id));
    showToast(`Preparing Ep ${target.number} download…`);
    try {
      const titleDetail = dramaDetailToTitleDetail(detail);
      const direct = target.videoUrl
        || detail.directEpisodeUrls[`${target.season}|${target.number}`]
        || '';
      // Only a genuine MP4 goes down the direct path; an HLS/DASH
      // playlist must resolve to a downloadable MP4 instead of being
      // saved as a fake .mp4 (downloads.ts rule).
      const directMp4 = direct && !/\.(m3u8|mpd)(\?|$)/i.test(direct)
        ? direct : undefined;
      const message = target.season === 1
        ? await startDramaDownload(titleDetail, target.number, directMp4)
        : directMp4
          ? await startDirectDownload({
            id: titleDetail.id, title: titleDetail.title, cover: titleDetail.cover,
            kind: 'drama', season: target.season, episode: target.number,
            detailPath: titleDetail.detailPath, url: directMp4,
          })
          : await startDownload(titleDetail, target.season, target.number, 'drama');
      showToast(message);
    } catch {
      showToast('Download unavailable for this source.');
    } finally {
      setDownloadingKeys((prev) => {
        const next = new Set(prev);
        next.delete(target.id);
        return next;
      });
    }
  }, [details, ensureDetail, selFor, downloadingKeys, showToast]);

  const onTapPage = useCallback(() => {
    if (liveRef.current.loadState === 'error') return;
    setUserPaused((prev) => {
      if (!prev) saveProgressNow();
      return !prev;
    });
  }, [saveProgressNow]);

  const onSeekBar = useCallback((locationX: number) => {
    const width = progressBarWidthRef.current;
    const total = durationRef.current;
    if (!width || !total) return;
    const target = Math.max(0, Math.min(total, (locationX / width) * total));
    try {
      player.currentTime = target;
      positionRef.current = target;
      setPosition(target);
    } catch { /* ignore */ }
  }, [player]);

  const handleIndexChange = useCallback((index: number) => {
    const live = liveRef.current;
    if (index === live.activeIndex || index < 0 || index >= live.list.length) return;
    saveProgressNow();
    try { player.pause(); } catch { /* ignore */ }
    setLoadState('resolving');
    indicesRef.current[live.tab] = index;
    if (live.tab === 'following') {
      lastFollowingActiveIdRef.current = live.list[index]?.id ?? null;
    }
    setUserPaused(false);
    setExpandedId(null);
    setPosition(0);
    positionRef.current = 0;
    setDuration(0);
    durationRef.current = 0;
    setActiveIndex(index);
  }, [saveProgressNow, player]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      const first = viewableItems.find((v) => v.isViewable && v.index != null);
      if (first?.index != null) handleIndexChangeRef.current(first.index);
    },
  ).current;
  const handleIndexChangeRef = useRef(handleIndexChange);
  handleIndexChangeRef.current = handleIndexChange;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 80 }).current;

  /* ---------------- Render ---------------- */

  const accent = colors.accent;
  const firstPageHeightRef = useRef(true);
  useEffect(() => {
    if (firstPageHeightRef.current) {
      firstPageHeightRef.current = false;
      return;
    }
    try {
      listRef.current?.scrollToOffset({
        offset: liveRef.current.activeIndex * pageHeight, animated: false,
      });
    } catch { /* ignore */ }
  }, [pageHeight]);

  const renderRailButton = (
    key: string, icon: string, label: string, onPress: () => void,
    options: { active?: boolean; activeColor?: string; busy?: boolean; dim?: boolean } = {},
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={[styles.railBtn, options.dim ? { opacity: 0.45 } : null]}>
      <View style={[
        styles.railCircle,
        options.active ? { backgroundColor: accent, borderColor: accent } : null,
      ]}>
        {options.busy
          ? <ActivityIndicator color="#fff" size="small" />
          : (
            <Ionicons
              name={icon as any}
              size={21}
              color={options.activeColor ?? '#fff'}
            />
          )}
      </View>
      <Text style={styles.railLabel}>{label}</Text>
    </Pressable>
  );

  const renderPage = ({ item, index }: { item: DramaSeries; index: number }) => {
    const isActive = index === activeIndex;
    const detail = details[item.id];
    const displaySeries = detail?.series ?? item;
    const sel = selFor(item);
    const episodesTotal = detail?.episodesTotal || item.episodesTotal;
    const liked = likedSet.has(item.id);
    const saved = followingSet.has(item.id);
    const poster = displaySeries.cover || displaySeries.backdrop;
    const isPlaceholder = !detail && item.title === 'Short Drama' && !item.cover;
    const progressPct = isActive && duration > 0
      ? Math.min(100, (position / duration) * 100) : 0;
    const downloading = detail
      ? downloadingKeys.has(
        detail.episodes.find((e) => e.season === sel.season && e.number === sel.number)?.id ?? '',
      )
      : false;
    const isLastDrama = index >= list.length - 1 && !(tab === 'forYou' && hasMore);

    return (
      <View style={{ width: windowWidth, height: pageHeight, backgroundColor: '#000' }}>
        {poster ? (
          <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.posterFallback]}>
            <Ionicons name="phone-portrait-outline" size={54} color="rgba(255,255,255,0.35)" />
          </View>
        )}
        {isActive && loadState !== 'error' ? (
          <VideoView
            player={player}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            nativeControls={false}
            allowsFullscreen={false}
            allowsPictureInPicture={false}
            startsPictureInPictureAutomatically={false}
          />
        ) : null}

        {/* Tap to pause/play (active page only). */}
        {isActive ? (
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onTapPage}
            accessibilityRole="button"
            accessibilityLabel={userPaused ? 'Play' : 'Pause'}
          />
        ) : null}

        {/* No dark covers over the video (Max 2026-12-17): text shadow + small button pills only. */}

        {/* Centre state: loading / paused / error (active page only). */}
        {isActive && loadState === 'error' ? (
          <View style={styles.centerOverlay} pointerEvents="box-none">
            <View style={styles.errorCard}>
              <Ionicons name="cloud-offline-outline" size={38} color="#fff" />
              <Text style={styles.errorTitle}>Couldn't play this episode</Text>
              <Text style={styles.errorText}>
                {loadError ?? 'This episode is not available right now.'}
              </Text>
              <View style={styles.errorActions}>
                <Pressable
                  onPress={retryActive}
                  accessibilityRole="button"
                  style={[styles.errorBtn, { backgroundColor: accent }]}>
                  <Ionicons name="refresh" size={16} color="#fff" />
                  <Text style={styles.errorBtnText}>Retry</Text>
                </Pressable>
                <Pressable
                  onPress={() => goNextDrama()}
                  accessibilityRole="button"
                  style={styles.errorBtnGhost}>
                  <Text style={styles.errorBtnText}>Next drama</Text>
                  <Ionicons name="chevron-down" size={16} color="#fff" />
                </Pressable>
              </View>
            </View>
          </View>
        ) : isActive && userPaused && loadState === 'ready' ? (
          <View style={styles.centerOverlay} pointerEvents="none">
            <View style={styles.bigPlay}>
              <Ionicons name="play" size={40} color="#fff" style={{ marginLeft: 4 }} />
            </View>
          </View>
        ) : isActive && (loadState === 'resolving' || loadState === 'loading' || loadState === 'idle') ? (
          <View style={styles.centerOverlay} pointerEvents="none">
            <ActivityIndicator color="#fff" size="large" />
            <Text style={styles.loadingText}>Loading…</Text>
          </View>
        ) : null}

        {/* Bottom info */}
        <View style={[styles.info, { bottom: insets.bottom + 26 }]}>
          <Text style={styles.dramaTitle} numberOfLines={2}>
            {isPlaceholder ? 'Loading drama…' : displaySeries.title}
          </Text>
          <Text style={styles.epLine}>
            {[
              `Ep ${sel.number}${episodesTotal ? ` / ${episodesTotal}` : ''}`,
              sel.season > 1 ? `Season ${sel.season}` : '',
              displaySeries.genre && displaySeries.genre !== 'Short Drama'
                ? displaySeries.genre : '',
              displaySeries.rating && displaySeries.rating !== '0'
                ? `★ ${displaySeries.rating}` : '',
            ].filter(Boolean).join('  •  ')}
          </Text>
          {displaySeries.description ? (
            <Pressable onPress={() => setExpandedId(expandedId === item.id ? null : item.id)}>
              <Text
                style={styles.description}
                numberOfLines={expandedId === item.id ? 6 : 2}>
                {displaySeries.description}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => setSheetSeries(item)}
            accessibilityRole="button"
            accessibilityLabel="All episodes"
            style={styles.episodesPill}>
            <Ionicons name="grid-outline" size={15} color="#fff" />
            <Text style={styles.episodesPillText}>
              Episodes{episodesTotal ? ` (${episodesTotal})` : ''}
            </Text>
          </Pressable>
        </View>

        {/* Right action rail */}
        <View style={[styles.rail, { bottom: insets.bottom + 92 }]}>
          {renderRailButton(
            'like', liked ? 'heart' : 'heart-outline', liked ? 'Liked' : 'Like',
            () => toggleLike(item),
            { activeColor: liked ? '#FF4D6D' : '#fff' },
          )}
          {renderRailButton(
            'save', saved ? 'bookmark' : 'bookmark-outline', saved ? 'Saved' : 'Save',
            () => toggleSave(item), { active: saved },
          )}
          {renderRailButton('share', 'arrow-redo-outline', 'Share', () => shareSeries(item))}
          {renderRailButton(
            'mute', muted ? 'volume-mute' : 'volume-high', muted ? 'Unmute' : 'Mute',
            toggleMute,
          )}
          {renderRailButton(
            'download', 'download-outline', 'Download',
            () => downloadEpisode(item), { busy: downloading },
          )}
          {renderRailButton(
            'next-ep', 'play-skip-forward-outline', 'Next Ep',
            () => goNextEpisode(item),
          )}
          {renderRailButton(
            'next-drama', 'chevron-down', 'Next',
            () => goNextDrama(), { dim: isLastDrama },
          )}
        </View>

        {/* Progress bar (tap to seek on the active page) */}
        <Pressable
          disabled={!isActive}
          onLayout={(e) => { progressBarWidthRef.current = e.nativeEvent.layout.width; }}
          onPress={(e) => onSeekBar(e.nativeEvent.locationX)}
          style={[styles.progressTrack, { bottom: insets.bottom + 10 }]}
          accessibilityRole="adjustable"
          accessibilityLabel={isActive && duration
            ? `Progress ${fmtTime(position)} of ${fmtTime(duration)}` : 'Progress'}>
          <View style={styles.progressTrackBg} />
          <View style={[styles.progressFill, { width: `${progressPct}%`, backgroundColor: accent }]} />
        </Pressable>
        {isActive && duration > 0 ? (
          <Text style={[styles.timeText, { bottom: insets.bottom + 16 }]}>
            {fmtTime(position)} / {fmtTime(duration)}
          </Text>
        ) : null}
      </View>
    );
  };

  const topBar = (
    <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
      <Pressable
        onPress={() => navigation.goBack()}
        accessibilityRole="button"
        accessibilityLabel="Back"
        hitSlop={8}
        style={styles.topCircle}>
        <Ionicons name="chevron-back" size={22} color="#fff" />
      </Pressable>
      <View style={{ alignItems: 'center' }}>
        <Text style={{ color: '#2F7CFF', fontWeight: '900', fontSize: 11, letterSpacing: 0.6 }}>MAX<Text style={{ color: '#fff' }}>MOVIES</Text></Text>
        <View style={styles.tabs}>
        {(['forYou', 'following'] as FeedTab[]).map((t) => (
          <Pressable
            key={t}
            onPress={() => switchTab(t)}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
            hitSlop={6}
            style={styles.tabBtn}>
            <Text style={[styles.tabText, tab === t ? styles.tabTextActive : null]}>
              {t === 'forYou' ? 'For You' : 'Following'}
            </Text>
            <View style={[
              styles.tabUnderline,
              { backgroundColor: tab === t ? accent : 'transparent' },
            ]} />
          </Pressable>
        ))}
        </View>
      </View>
      <View style={styles.topActions}>
        {tab === 'forYou' ? (
          <Pressable
            onPress={loadCatalogue}
            disabled={catalogueLoading}
            accessibilityRole="button"
            accessibilityLabel="Refresh dramas"
            hitSlop={8}
            style={styles.topCircle}>
            {catalogueLoading
              ? <ActivityIndicator color="#fff" size="small" />
              : <Ionicons name="refresh" size={19} color="#fff" />}
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => setSearchOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Search dramas"
          hitSlop={8}
          style={styles.topCircle}>
          <Ionicons name="search" size={20} color="#fff" />
        </Pressable>
      </View>
    </View>
  );

  const emptyState = () => {
    if (!storeLoaded || (tab === 'forYou' && catalogueLoading && !catalogue.length)) {
      return (
        <View style={styles.emptyWrap}>
          <ActivityIndicator color={accent} size="large" />
          <Text style={styles.emptyTitle}>Loading short dramas…</Text>
        </View>
      );
    }
    if (tab === 'following') {
      return (
        <View style={styles.emptyWrap}>
          <Ionicons name="bookmark-outline" size={46} color="rgba(255,255,255,0.6)" />
          <Text style={styles.emptyTitle}>Nothing saved yet</Text>
          <Text style={styles.emptyText}>
            Tap Save on any drama and it will wait for you here, ready to
            continue where you left off.
          </Text>
          <Pressable
            onPress={() => switchTab('forYou')}
            accessibilityRole="button"
            style={[styles.emptyBtn, { backgroundColor: accent }]}>
            <Text style={styles.emptyBtnText}>Browse For You</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.emptyWrap}>
        <Ionicons name="cloud-offline-outline" size={46} color="rgba(255,255,255,0.6)" />
        <Text style={styles.emptyTitle}>Short Drama isn't available right now</Text>
        <Text style={styles.emptyText}>
          {catalogueError
            ?? 'No short dramas could be loaded. Check your connection and try again.'}
        </Text>
        <Text style={styles.emptyHint}>
          Short dramas load directly on your phone and may not be
          available in every region or on every network.
        </Text>
        <Pressable
          onPress={loadCatalogue}
          accessibilityRole="button"
          style={[styles.emptyBtn, { backgroundColor: accent }]}>
          <Ionicons name="refresh" size={16} color="#fff" />
          <Text style={styles.emptyBtnText}>Retry</Text>
        </Pressable>
      </View>
    );
  };

  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 0 && Math.abs(h - pageHeight) > 1) setPageHeight(h);
      }}>
      <StatusBar hidden barStyle="light-content" backgroundColor="transparent" translucent />
      {list.length && storeLoaded ? (
        <FlatList
          ref={listRef}
          data={list}
          keyExtractor={(item) => item.id}
          renderItem={renderPage}
          extraData={{
            activeIndex, likedIds, followingList, muted, loadState,
            userPaused, position, duration, details, episodeSel,
            expandedId, downloadingKeys, tab, hasMore,
          }}
          pagingEnabled
          snapToInterval={pageHeight}
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          removeClippedSubviews={false}
          getItemLayout={(_, index) => ({
            length: pageHeight, offset: pageHeight * index, index,
          })}
          viewabilityConfig={viewabilityConfig}
          onViewableItemsChanged={onViewableItemsChanged}
          onMomentumScrollEnd={(e) => {
            const index = Math.round(e.nativeEvent.contentOffset.y / pageHeight);
            handleIndexChange(index);
          }}
          onEndReached={() => { if (tab === 'forYou' && hasMore) loadMore(); }}
          onEndReachedThreshold={1.5}
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({
              offset: info.index * pageHeight, animated: false,
            });
          }}
        />
      ) : emptyState()}

      {topBar}

      {tab === 'forYou' && catalogueError && catalogue.length ? (
        <Pressable
          onPress={loadCatalogue}
          accessibilityRole="button"
          style={[styles.banner, { top: insets.top + 58 }]}>
          <Ionicons name="cloud-offline-outline" size={15} color="#fff" />
          <Text style={styles.bannerText} numberOfLines={1}>
            Couldn't load new dramas — showing saved ones. Tap to retry.
          </Text>
        </Pressable>
      ) : null}

      {toast ? (
        <View style={[styles.toast, { bottom: insets.bottom + 150 }]} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}

      <DramaSearchModal
        visible={searchOpen}
        accent={accent}
        pool={[...catalogue, ...followingList]}
        following={followingList}
        onClose={() => setSearchOpen(false)}
        onSelect={(series) => {
          setSearchOpen(false);
          jumpToSeries(series);
        }}
      />
      <EpisodeSheet
        series={sheetSeries}
        detail={sheetSeries ? details[sheetSeries.id] : undefined}
        detailError={sheetSeries ? detailErrors[sheetSeries.id] : undefined}
        sel={sheetSeries ? selFor(sheetSeries) : { season: 1, number: 1 }}
        accent={accent}
        downloadingKeys={downloadingKeys}
        onClose={() => setSheetSeries(null)}
        onRetryDetail={() => { if (sheetSeries) ensureDetail(sheetSeries).catch(() => {}); }}
        onSelect={(episode) => {
          if (!sheetSeries) return;
          const series = sheetSeries;
          setSheetSeries(null);
          selectEpisode(series, { season: episode.season, number: episode.number });
          if (activeSeries?.id !== series.id) jumpToSeries(series, episode.number);
        }}
        onDownload={(episode) => {
          if (sheetSeries) downloadEpisode(sheetSeries, episode);
        }}
      />
    </View>
  );
}

/* ---------------- Search modal ---------------- */

function DramaSearchModal({ visible, accent, pool, following, onClose, onSelect }: {
  visible: boolean;
  accent: string;
  pool: DramaSeries[];
  following: DramaSeries[];
  onClose: () => void;
  onSelect: (series: DramaSeries) => void;
}) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<DramaSeries[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const poolRef = useRef(pool);
  poolRef.current = pool;

  useEffect(() => {
    if (!visible) {
      abortRef.current?.abort();
      return;
    }
    const term = query.trim();
    if (term.length < 2) {
      abortRef.current?.abort();
      setResults([]);
      setSearching(false);
      setSearchError(null);
      setSearched(false);
      return;
    }
    setSearching(true);
    setSearchError(null);
    const timer = setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      searchDramaCatalogue(term, {
        pool: poolRef.current,
        signal: controller.signal,
        onMatches: (matches) => {
          if (!controller.signal.aborted) setResults(matches);
        },
      }).then((result) => {
        if (controller.signal.aborted) return;
        setResults(result.matches);
        setSearching(false);
        setSearched(true);
      }).catch((error) => {
        if (controller.signal.aborted) return;
        setSearching(false);
        setSearched(true);
        setSearchError(
          error instanceof Error
            ? error.message : 'Drama search is unavailable right now.',
        );
      });
    }, 450);
    return () => clearTimeout(timer);
  }, [visible, query]);

  const showFollowing = query.trim().length < 2 && following.length > 0;
  const rows = showFollowing ? following : results;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.modalRoot, { paddingTop: insets.top + 10 }]}>
        <View style={styles.modalHeader}>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={19} color="#93A1B8" />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search short dramas…"
              placeholderTextColor="#93A1B8"
              autoFocus
              returnKeyType="search"
              style={styles.searchInput}
              accessibilityLabel="Search short dramas"
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={19} color="#93A1B8" />
              </Pressable>
            ) : null}
          </View>
          <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
            <Text style={[styles.modalClose, { color: accent }]}>Close</Text>
          </Pressable>
        </View>

        {searching ? (
          <View style={styles.searchStatus}>
            <ActivityIndicator color={accent} size="small" />
            <Text style={styles.searchStatusText}>Searching dramas…</Text>
          </View>
        ) : null}
        {showFollowing ? (
          <Text style={styles.searchSection}>Your Following</Text>
        ) : null}
        {searchError && !results.length ? (
          <View style={styles.searchEmpty}>
            <Ionicons name="cloud-offline-outline" size={36} color="#93A1B8" />
            <Text style={styles.searchEmptyText}>{searchError}</Text>
            <Text style={styles.searchEmptyHint}>
              Search loads directly on your phone and may not work in
              every region or on every network.
            </Text>
          </View>
        ) : searched && !searching && !results.length && query.trim().length >= 2 ? (
          <View style={styles.searchEmpty}>
            <Ionicons name="search-outline" size={36} color="#93A1B8" />
            <Text style={styles.searchEmptyText}>
              No dramas matched “{query.trim()}”.
            </Text>
            <Text style={styles.searchEmptyHint}>
              Try a shorter title, or one word from it — for example
              “Billionaire” or “Revenge”.
            </Text>
          </View>
        ) : !rows.length && !searching ? (
          <View style={styles.searchEmpty}>
            <Ionicons name="phone-portrait-outline" size={36} color="#93A1B8" />
            <Text style={styles.searchEmptyText}>Search short dramas by title.</Text>
            <Text style={styles.searchEmptyHint}>
              Results appear as they are found — tap one to start watching.
            </Text>
          </View>
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onSelect(item)}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                style={styles.resultRow}>
                {item.cover ? (
                  <Image source={{ uri: item.cover }} style={styles.resultPoster} resizeMode="cover" />
                ) : (
                  <View style={[styles.resultPoster, styles.posterFallback]}>
                    <Ionicons name="phone-portrait-outline" size={20} color="#93A1B8" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.resultTitle} numberOfLines={2}>{item.title}</Text>
                  <Text style={styles.resultMeta} numberOfLines={1}>
                    {[
                      item.episodesTotal ? `${item.episodesTotal} episodes` : 'Short drama',
                      item.genre && item.genre !== 'Short Drama' ? item.genre : '',
                      item.rating && item.rating !== '0' ? `★ ${item.rating}` : '',
                    ].filter(Boolean).join('  •  ')}
                  </Text>
                  <View style={[styles.resultPlay, { backgroundColor: accent }]}>
                    <Ionicons name="play" size={12} color="#fff" />
                    <Text style={styles.resultPlayText}>Watch</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#93A1B8" />
              </Pressable>
            )}
          />
        )}
      </View>
    </Modal>
  );
}

/* ---------------- Episode grid sheet ---------------- */

function EpisodeSheet({
  series, detail, detailError, sel, accent, downloadingKeys,
  onClose, onRetryDetail, onSelect, onDownload,
}: {
  series: DramaSeries | null;
  detail?: DramaDetail;
  detailError?: string;
  sel: EpisodeSel;
  accent: string;
  downloadingKeys: Set<string>;
  onClose: () => void;
  onRetryDetail: () => void;
  onSelect: (episode: DramaEpisode) => void;
  onDownload: (episode: DramaEpisode) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [season, setSeason] = useState(sel.season);
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!series) return;
    setSeason(sel.season);
    store.getDownloads()
      .then((records) => {
        setDownloaded(new Set(
          records
            .filter((d) => d.kind === 'drama' && d.id === series.id && d.status === 'completed')
            .map((d) => `${d.season}|${d.episode}`),
        ));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series?.id]);

  const episodes = (detail?.episodes ?? []).filter((e) => e.season === season);
  const seasons = detail?.seasons ?? [];
  const current = detail?.episodes.find(
    (e) => e.season === sel.season && e.number === sel.number,
  );
  const cell = Math.floor((width - 32 - 4 * 10) / 5);

  return (
    <Modal
      visible={!!series}
      transparent
      animationType="slide"
      onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose} accessibilityLabel="Close episodes" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 14 }]}>
        <View style={styles.sheetHandle} />
        {series ? (
          <>
            <View style={styles.sheetHeader}>
              {series.cover ? (
                <Image source={{ uri: series.cover }} style={styles.sheetPoster} resizeMode="cover" />
              ) : null}
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  {detail?.series.title || series.title}
                </Text>
                <Text style={styles.sheetMeta}>
                  {detail
                    ? `${detail.episodesTotal} episodes  •  now on Ep ${sel.number}`
                    : 'Loading episodes…'}
                </Text>
              </View>
              <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={24} color="#fff" />
              </Pressable>
            </View>

            {seasons.length > 1 ? (
              <View style={styles.seasonRow}>
                {seasons.map((s) => (
                  <Pressable
                    key={s.season}
                    onPress={() => setSeason(s.season)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: season === s.season }}
                    style={[
                      styles.seasonChip,
                      season === s.season
                        ? { backgroundColor: accent, borderColor: accent } : null,
                    ]}>
                    <Text style={styles.seasonChipText}>Season {s.season}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {current ? (
              <Pressable
                onPress={() => onDownload(current)}
                accessibilityRole="button"
                style={[styles.sheetDownload, { backgroundColor: accent }]}>
                {downloadingKeys.has(current.id)
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Ionicons name="download-outline" size={17} color="#fff" />}
                <Text style={styles.sheetDownloadText}>
                  Download Ep {current.number} for offline
                </Text>
              </Pressable>
            ) : null}
            <Text style={styles.sheetHint}>
              Tap an episode to watch. Long-press an episode to download it.
            </Text>

            {!detail && !detailError ? (
              <View style={styles.sheetLoading}>
                <ActivityIndicator color={accent} size="large" />
              </View>
            ) : !detail && detailError ? (
              <View style={styles.sheetLoading}>
                <Text style={styles.searchEmptyText}>{detailError}</Text>
                <Pressable
                  onPress={onRetryDetail}
                  accessibilityRole="button"
                  style={[styles.emptyBtn, { backgroundColor: accent }]}>
                  <Text style={styles.emptyBtnText}>Retry</Text>
                </Pressable>
              </View>
            ) : (
              <FlatList
                style={{ flex: 1 }}
                data={episodes}
                keyExtractor={(item) => item.id}
                numColumns={5}
                initialNumToRender={50}
                maxToRenderPerBatch={50}
                windowSize={5}
                columnWrapperStyle={{ gap: 10 }}
                contentContainerStyle={{ gap: 10, paddingBottom: 8 }}
                renderItem={({ item }) => {
                  const isCurrent = item.season === sel.season && item.number === sel.number;
                  const isDownloaded = downloaded.has(`${item.season}|${item.number}`);
                  const isDownloading = downloadingKeys.has(item.id);
                  return (
                    <Pressable
                      onPress={() => onSelect(item)}
                      onLongPress={() => onDownload(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Episode ${item.number}${isCurrent ? ', now playing' : ''}${isDownloaded ? ', downloaded' : ''}`}
                      style={[
                        styles.epCell,
                        { width: cell, height: cell },
                        isCurrent
                          ? { backgroundColor: accent, borderColor: accent } : null,
                      ]}>
                      {isDownloading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Text style={[
                          styles.epCellText,
                          isCurrent ? { color: '#fff', fontWeight: '900' } : null,
                        ]}>
                          {item.number}
                        </Text>
                      )}
                      {isDownloaded && !isDownloading ? (
                        <Ionicons
                          name="checkmark-circle"
                          size={14}
                          color={isCurrent ? '#fff' : '#22C55E'}
                          style={styles.epCellBadge}
                        />
                      ) : null}
                    </Pressable>
                  );
                }}
              />
            )}
          </>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  posterFallback: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#101623' },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28,
  },
  bigPlay: {
    width: 76, height: 76, borderRadius: 38,
    backgroundColor: 'rgba(5,8,14,0.55)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center', justifyContent: 'center',
  },
  loadingText: { color: '#fff', marginTop: 12, fontWeight: '700' },
  errorCard: {
    alignItems: 'center', backgroundColor: 'rgba(16,22,35,0.92)',
    borderWidth: 1, borderColor: 'rgba(120,160,230,0.25)',
    borderRadius: 20, paddingVertical: 24, paddingHorizontal: 22,
    alignSelf: 'stretch',
  },
  errorTitle: { color: '#fff', fontSize: 17, fontWeight: '900', marginTop: 12, textAlign: 'center' },
  errorText: { color: '#C9D6EA', marginTop: 8, textAlign: 'center', lineHeight: 20 },
  errorActions: { flexDirection: 'row', gap: 10, marginTop: 18 },
  errorBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 20, paddingVertical: 11, borderRadius: 999,
  },
  errorBtnGhost: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 18, paddingVertical: 11, borderRadius: 999,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)',
  },
  errorBtnText: { color: '#fff', fontWeight: '800' },
  info: { position: 'absolute', left: 16, right: 88 },
  dramaTitle: { color: '#fff', fontSize: 21, fontWeight: '900', lineHeight: 26, textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 7, textShadowOffset: { width: 0, height: 1 } },
  epLine: { color: '#FFC531', fontWeight: '800', fontSize: 13, marginTop: 5, textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  description: { color: '#fff', fontSize: 13.5, lineHeight: 19, marginTop: 6, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  episodesPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    backgroundColor: 'rgba(5,8,14,0.55)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)', borderRadius: 999,
    paddingHorizontal: 14, paddingVertical: 8, marginTop: 12,
  },
  episodesPillText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  rail: { position: 'absolute', right: 10, alignItems: 'center', gap: 11 },
  railBtn: { alignItems: 'center', gap: 3 },
  railCircle: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: 'rgba(5,8,14,0.5)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center', justifyContent: 'center',
  },
  railLabel: {
    color: '#fff', fontSize: 10.5, fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 4,
  },
  progressTrack: {
    position: 'absolute', left: 0, right: 0, height: 14,
    justifyContent: 'flex-end', backgroundColor: 'transparent',
  },
  progressTrackBg: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  progressFill: { position: 'absolute', left: 0, bottom: 0, height: 3 },
  timeText: {
    position: 'absolute', right: 14, color: 'rgba(255,255,255,0.85)',
    fontSize: 11, fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 4,
  },
  topBar: {
    position: 'absolute', top: 0, left: 0, right: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingBottom: 8,
  },
  topCircle: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(5,8,14,0.45)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center', justifyContent: 'center',
  },
  topActions: { flexDirection: 'row', gap: 10, minWidth: 90, justifyContent: 'flex-end' },
  tabs: { flexDirection: 'row', gap: 26 },
  tabBtn: { alignItems: 'center', gap: 5 },
  tabText: {
    color: 'rgba(255,255,255,0.65)', fontSize: 16, fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 4,
  },
  tabTextActive: { color: '#fff', fontWeight: '900' },
  tabUnderline: { width: 26, height: 3, borderRadius: 2 },
  banner: {
    position: 'absolute', left: 16, right: 16,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(16,22,35,0.88)', borderWidth: 1,
    borderColor: 'rgba(120,160,230,0.3)', borderRadius: 999,
    paddingHorizontal: 14, paddingVertical: 9,
  },
  bannerText: { color: '#fff', fontSize: 12.5, fontWeight: '700', flex: 1 },
  toast: {
    position: 'absolute', left: 24, right: 24, alignItems: 'center',
  },
  toastText: {
    color: '#fff', fontWeight: '800', fontSize: 13.5, textAlign: 'center',
    backgroundColor: 'rgba(16,22,35,0.92)', borderWidth: 1,
    borderColor: 'rgba(120,160,230,0.3)', borderRadius: 999,
    paddingHorizontal: 18, paddingVertical: 10, overflow: 'hidden',
  },
  emptyWrap: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 32, backgroundColor: '#0B0E14',
  },
  emptyTitle: {
    color: '#fff', fontSize: 19, fontWeight: '900',
    marginTop: 16, textAlign: 'center',
  },
  emptyText: {
    color: '#C9D6EA', marginTop: 10, textAlign: 'center', lineHeight: 21,
  },
  emptyHint: {
    color: '#93A1B8', marginTop: 10, textAlign: 'center',
    lineHeight: 19, fontSize: 13,
  },
  emptyBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingHorizontal: 24, paddingVertical: 12, borderRadius: 999, marginTop: 20,
  },
  emptyBtnText: { color: '#fff', fontWeight: '900' },
  modalRoot: { flex: 1, backgroundColor: '#0B0E14' },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingBottom: 12,
  },
  searchBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9,
    backgroundColor: '#151D2E', borderWidth: 1, borderColor: '#22304A',
    borderRadius: 999, paddingHorizontal: 15, height: 46,
  },
  searchInput: { flex: 1, color: '#fff', fontSize: 15, paddingVertical: 0 },
  modalClose: { fontWeight: '900', fontSize: 15 },
  searchStatus: {
    flexDirection: 'row', alignItems: 'center', gap: 9,
    paddingHorizontal: 20, paddingBottom: 8,
  },
  searchStatusText: { color: '#93A1B8', fontWeight: '700' },
  searchSection: {
    color: '#fff', fontWeight: '900', fontSize: 16,
    paddingHorizontal: 16, paddingTop: 6,
  },
  searchEmpty: {
    alignItems: 'center', paddingHorizontal: 36, paddingTop: 70,
  },
  searchEmptyText: {
    color: '#fff', fontWeight: '800', fontSize: 15.5,
    marginTop: 14, textAlign: 'center', lineHeight: 21,
  },
  searchEmptyHint: {
    color: '#93A1B8', marginTop: 8, textAlign: 'center', lineHeight: 19,
  },
  resultRow: {
    flexDirection: 'row', alignItems: 'center', gap: 13,
    backgroundColor: 'rgba(21,29,46,0.85)', borderWidth: 1,
    borderColor: 'rgba(120,160,230,0.22)', borderRadius: 16,
    padding: 11, marginBottom: 11,
  },
  resultPoster: { width: 54, height: 78, borderRadius: 10, backgroundColor: '#151D2E' },
  resultTitle: { color: '#fff', fontWeight: '800', fontSize: 15, lineHeight: 19 },
  resultMeta: { color: '#93A1B8', fontSize: 12, marginTop: 3 },
  resultPlay: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    paddingHorizontal: 13, paddingVertical: 6, borderRadius: 999, marginTop: 9,
  },
  resultPlayText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    backgroundColor: '#101623', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    borderWidth: 1, borderColor: 'rgba(120,160,230,0.22)',
    paddingHorizontal: 16, paddingTop: 10, height: '78%',
  },
  sheetHandle: {
    width: 44, height: 4, borderRadius: 2, alignSelf: 'center',
    backgroundColor: 'rgba(255,255,255,0.3)', marginBottom: 14,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  sheetPoster: { width: 46, height: 66, borderRadius: 9, backgroundColor: '#151D2E' },
  sheetTitle: { color: '#fff', fontWeight: '900', fontSize: 17, lineHeight: 21 },
  sheetMeta: { color: '#93A1B8', fontSize: 12.5, marginTop: 4 },
  seasonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 14 },
  seasonChip: {
    paddingHorizontal: 15, paddingVertical: 8, borderRadius: 999,
    borderWidth: 1, borderColor: '#22304A', backgroundColor: '#151D2E',
  },
  seasonChipText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  sheetDownload: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: 999, paddingVertical: 12, marginTop: 16,
  },
  sheetDownloadText: { color: '#fff', fontWeight: '900' },
  sheetHint: { color: '#93A1B8', fontSize: 12.5, marginTop: 12, marginBottom: 12 },
  sheetLoading: { alignItems: 'center', paddingVertical: 36, gap: 14 },
  epCell: {
    borderRadius: 13, borderWidth: 1, borderColor: '#22304A',
    backgroundColor: '#151D2E', alignItems: 'center', justifyContent: 'center',
  },
  epCellText: { color: '#C9D6EA', fontWeight: '800', fontSize: 15 },
  epCellBadge: { position: 'absolute', top: 5, right: 5 },
});
