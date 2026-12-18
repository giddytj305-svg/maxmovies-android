import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, Image, RefreshControl, StyleSheet, FlatList, useWindowDimensions, Animated, Easing } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { homeService } from '../api/homeService';
import { movieService } from '../api/movieService';
import { liveTvService } from '../api/liveTvService';
import { sportsService } from '../api/sportsService';
import { musicService } from '../api/musicService';
import { novelsService } from '../api/novelsService';
import { newsService } from '../api/newsService';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import {
  PosterCard, SectionHeader, OfflineBanner, Skeleton, SkeletonRow, ProfileAvatarButton,
  NotificationBellButton, Chip, Rail, ContinueWatchingCard, RatingBadge, PressableScale,
} from '../components/ui';
import { store } from '../storage/store';
import { useOnline, useReconnect, cacheGet, cacheSet } from '../offline';
import type { HomeData, ProgressEntry, Title } from '../types';

const SHORTCUTS = [
  { label: 'Movies', icon: 'film', route: 'Catalog', params: { kind: 'movies' } },
  { label: 'Series', icon: 'tv', route: 'Catalog', params: { kind: 'series' } },
  { label: 'Live TV', icon: 'radio', route: 'LiveTV' },
  { label: 'Sports', icon: 'football', route: 'Sports' },
  { label: 'Drama', icon: 'phone-portrait', route: 'Drama' },
  { label: 'Music', icon: 'musical-notes', route: 'Music' },
  { label: 'Novels', icon: 'book', route: 'Novels' },
  { label: 'News', icon: 'newspaper', route: 'News' },
] as const;


const PAD = 12; // website mobile --padding-sides
const GAP = 8;
const trailerCache = new Map<string, string>();
/** Website cards show one clean meta line; API genres arrive comma/array-like. */
function cleanGenre(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/[\[\]"]/g, '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 2).join(' • ');
}

/** MovieBox-style hero trailer: muted, looping, slow-motion feel
 *  (0.75x), poster underneath as instant fallback. Only the active
 *  hero mounts/plays; pauses when Home loses focus or hero scrolls
 *  offscreen. No dark cover over the artwork. */
function HeroTrailer({ hero, active, online }: { hero: Title; active: boolean; online: boolean | null }) {
  const [url, setUrl] = useState<string>(hero.trailer || trailerCache.get(hero.id) || '');
  const [ready, setReady] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const loadedRef = useRef('');
  const player = useVideoPlayer(null, (pl) => {
    try { pl.loop = true; pl.muted = true; (pl as any).playbackRate = 0.75; } catch { /* older build */ }
  });
  useEffect(() => {
    if (!active || url || online === false) return; // offline: poster only, never crash Home
    let alive = true;
    movieService.detail(hero.id).then((d) => {
      const t = d?.trailerUrl || '';
      trailerCache.set(hero.id, t);
      if (alive && t) setUrl(t);
    }).catch(() => {});
    return () => { alive = false; };
  }, [active, hero.id, url, online]);
  useEffect(() => {
    const sub = player.addListener('statusChange', (e: any) => {
      if (e?.status === 'readyToPlay') { setReady(true); Animated.timing(fade, { toValue: 1, duration: 1000, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }
      if (e?.status === 'error') { setReady(false); fade.setValue(0); try { player.pause(); } catch { /* poster stays */ } }
    });
    return () => sub.remove();
  }, [player, fade]);
  useEffect(() => {
    try {
      if (active && url && online !== false) {
        if (loadedRef.current !== url) {
          loadedRef.current = url; setReady(false); fade.setValue(0);
          player.replace({ uri: url });
          player.muted = true; player.loop = true;
          try { (player as any).playbackRate = 0.75; } catch { /* ignore */ }
        }
        player.play();
      } else {
        player.pause();
      }
    } catch { /* poster fallback stays */ }
  }, [active, url, player, fade, online]);
  useEffect(() => () => { try { player.pause(); } catch { /* gone */ } }, [player]);
  if (!url) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: fade }]}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
    </Animated.View>
  );
}

/** Every Home section sits in one consistent framed container. */
function SectionFrame({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ marginHorizontal: PAD, marginTop: 12, paddingTop: 2, paddingBottom: 14,
      borderRadius: 18, borderWidth: 1, borderColor: colors.glassBorder, backgroundColor: colors.surface }}>
      {children}
    </View>
  );
}

function HomeSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.topBar}>
        <Text style={{ color: colors.accent, fontSize: 21, fontWeight: '900' }}>MAX<Text style={{ color: colors.text }}>MOVIES</Text></Text>
      </View>
      <Skeleton width="100%" height={340} radius={0} />
      <View style={{ flexDirection: 'row', gap: 10, padding: tokens.screenPad }}>
        {[86, 86, 96, 86].map((w, i) => <Skeleton key={i} width={w} height={38} radius={999} />)}
      </View>
      <Skeleton width={170} height={20} radius={6} style={{ marginLeft: tokens.screenPad, marginBottom: 12 }} />
      <SkeletonRow />
    </View>
  );
}

export default function HomeScreen({ navigation }: any) {
  const { colors, mode, setMode } = useTheme();
  const { width } = useWindowDimensions();
  const [continueWatching, setContinueWatching] = useState<ProgressEntry[]>([]);
  const [myListIds, setMyListIds] = useState<Set<string>>(new Set());
  const [heroIndex, setHeroIndex] = useState(0);
  const [prevHeroIndex, setPrevHeroIndex] = useState<number | null>(null);
  const heroFade = useRef(new Animated.Value(1)).current;
  const heroZoom = useRef(new Animated.Value(1)).current;
  const heroContent = useRef(new Animated.Value(1)).current;
  const [heroVisible, setHeroVisible] = useState(true);
  const isFocused = useIsFocused();
  const cardW = Math.max(84, Math.min(96, Math.floor((width - PAD * 2 - GAP * 3) / 3.7))); // website mobile card 90px

  useFocusEffect(useCallback(() => {
    store.getProgress().then((list) => { const seen = new Set<string>(); setContinueWatching(list.filter((x) => { if (seen.has(x.id)) return false; seen.add(x.id); return true; })); });
    store.getMyList().then((l) => setMyListIds(new Set(l.map((x) => x.id))));
  }, []));

  const online = useOnline();
  const [cachedHome, setCachedHome] = useState<HomeData | null>(null);
  const [cachedTrending, setCachedTrending] = useState<Title[] | null>(null);
  useEffect(() => {
    cacheGet<HomeData>('home').then((d) => { if (d) setCachedHome(d); });
    cacheGet<Title[]>('trending').then((d) => { if (d) setCachedTrending(d); });
  }, []);
  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home });
  const trending = useQuery({ queryKey: ['trending', 1], queryFn: () => movieService.trending(1, 20) });
  // Bundled catalogue merged with server channels (Kenya first); the Live
  // TV tab does the on-air checking, Home just shows the first channels.
  const live = useQuery({ queryKey: ['liveTvCatalogue'], queryFn: liveTvService.catalogue });
  const sports = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home });
  const music = useQuery({ queryKey: ['musicHome'], queryFn: () => musicService.search('Afrobeats', 1) });
  const novels = useQuery({ queryKey: ['novelsHome'], queryFn: () => novelsService.search('love') });
  const news = useQuery({ queryKey: ['news'], queryFn: newsService.list });

  useEffect(() => { if (home.data) cacheSet('home', home.data); }, [home.data]);
  useEffect(() => { if (trending.data?.length) cacheSet('trending', trending.data); }, [trending.data]);
  const homeData = home.data ?? cachedHome;
  const trendingData = trending.data?.length ? trending.data : (cachedTrending ?? []);
  const heroes = (homeData?.hero ?? []).slice(0, 8);

  // Website hero is one featured title, not a fast pager: hold 10s,
  // crossfade backdrop 900ms with a slow zoom, content rises gently.
  const goHero = useCallback((next: number) => {
    setHeroIndex((cur) => {
      if (next === cur) return cur;
      setPrevHeroIndex(cur);
      heroFade.setValue(0); heroZoom.setValue(1); heroContent.setValue(0);
      Animated.parallel([
        Animated.timing(heroFade, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(heroZoom, { toValue: 1.06, duration: 10000, easing: Easing.linear, useNativeDriver: true }),
        Animated.timing(heroContent, { toValue: 1, duration: 650, delay: 120, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]).start(() => setPrevHeroIndex(null));
      return next;
    });
  }, [heroFade, heroZoom, heroContent]);
  useFocusEffect(useCallback(() => {
    if (heroes.length < 2 || !heroVisible) return;
    const t = setTimeout(() => goHero((heroIndex + 1) % heroes.length), 10000);
    return () => clearTimeout(t);
  }, [heroIndex, heroes.length, heroVisible, goHero]));

  const openTitle = (t: Title) => navigation.navigate('Details', { id: t.id, title: t.title });
  const toggleList = async (t: Title) => {
    const nowIn = await store.toggleMyList(t);
    setMyListIds((prev) => {
      const next = new Set(prev);
      if (nowIn) next.add(t.id); else next.delete(t.id);
      return next;
    });
  };
  useReconnect(online, () => { home.refetch(); trending.refetch(); live.refetch(); sports.refetch(); music.refetch(); novels.refetch(); news.refetch(); });
  const refreshing = home.isRefetching;
  const onRefresh = () => { home.refetch(); trending.refetch(); live.refetch(); sports.refetch(); music.refetch(); novels.refetch(); news.refetch(); };

  if (home.isLoading && !homeData) return <HomeSkeleton />;
  const showOfflineBanner = online === false || (home.isError && !!homeData);
  const noDataYet = !homeData;

  const hero = heroes[Math.min(heroIndex, heroes.length - 1)];
  const prevHero = prevHeroIndex != null ? heroes[prevHeroIndex] : null;
  const renderHero = () => hero ? (
    <View style={{ width, height: 340, backgroundColor: '#000', overflow: 'hidden' }}>
      {prevHero ? <Image source={{ uri: prevHero.backdrop || prevHero.cover }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: heroFade, transform: [{ scale: heroZoom }] }]}>
        <Image source={{ uri: hero.backdrop || hero.cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <HeroTrailer hero={hero} active={isFocused && heroVisible} online={online} />
      </Animated.View>
      <RatingBadge rating={hero.rating} style={{ position: 'absolute', top: 12, left: PAD }} />
      {heroes.length > 1 ? (
        <View style={styles.dots}>
          {heroes.map((h, i) => (
            <PressableScale key={h.id} onPress={() => goHero(i)} accessibilityLabel={`Featured ${i + 1}`} hitSlop={8}>
              <View style={{ width: i === heroIndex ? 20 : 7, height: 7, borderRadius: 4,
                backgroundColor: i === heroIndex ? colors.accent : 'rgba(255,255,255,0.45)' }} />
            </PressableScale>
          ))}
        </View>
      ) : null}
      <Animated.View style={{ position: 'absolute', bottom: 16, left: PAD, right: PAD, opacity: heroContent,
        transform: [{ translateY: heroContent.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>
        <Text style={[styles.heroKicker, { color: colors.gold }]}>{hero.isSeries ? 'FEATURED SERIES' : 'FEATURED MOVIE'}</Text>
        <Text style={styles.heroTitle} numberOfLines={2}>{hero.title}</Text>
        <Text style={styles.heroMeta} numberOfLines={1}>
          {[hero.year, hero.isSeries ? 'Series' : 'Movie', cleanGenre(hero.genre)].filter(Boolean).join('  •  ')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <PressableScale onPress={() => openTitle(hero)} style={[styles.heroBtn, { flex: 1.05, backgroundColor: '#fff' }]}>
            <Ionicons name="play" size={18} color="#0B0E14" /><Text style={[styles.heroBtnText, { color: '#0B0E14' }]}>Play</Text>
          </PressableScale>
          <PressableScale onPress={() => toggleList(hero)} style={[styles.heroBtn, { flex: 1, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }]}>
            <Ionicons name={myListIds.has(hero.id) ? 'checkmark' : 'add'} size={18} color="#fff" />
            <Text style={styles.heroBtnText} numberOfLines={1}>{myListIds.has(hero.id) ? 'In My List' : 'My List'}</Text>
          </PressableScale>
          <PressableScale onPress={() => openTitle(hero)} style={[styles.heroBtn, { flex: 1, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }]}>
            <Ionicons name="information-circle-outline" size={18} color="#fff" /><Text style={styles.heroBtnText}>Details</Text>
          </PressableScale>
        </View>
      </Animated.View>
    </View>
  ) : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} scrollEventThrottle={64}
      onScroll={(e) => { const v = e.nativeEvent.contentOffset.y < 300; setHeroVisible((prev) => (prev === v ? prev : v)); }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}>
      {/* Top bar */}
      <View style={styles.topBar}>
        <Text style={{ color: colors.accent, fontSize: 21, fontWeight: '900', letterSpacing: 0.3 }}>
          MAX<Text style={{ color: colors.text }}>MOVIES</Text>
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <PressableScale onPress={() => navigation.navigate('Search')} accessibilityLabel="Search"
            style={[styles.iconCircle, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Ionicons name="search" size={20} color={colors.text} />
          </PressableScale>
          <PressableScale onPress={() => setMode(mode === 'dark' ? 'light' : 'dark')} accessibilityLabel="Toggle theme"
            style={[styles.iconCircle, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Ionicons name={mode === 'dark' ? 'sunny-outline' : 'moon-outline'} size={20} color={colors.text} />
          </PressableScale>
          <NotificationBellButton navigation={navigation} size={34} />
          <ProfileAvatarButton navigation={navigation} size={34} />
        </View>
      </View>

      {renderHero()}
      {showOfflineBanner ? (
        <OfflineBanner onRetry={() => home.refetch()}
          message={online === false
            ? 'No internet connection. Showing saved titles — trailers and streams need internet.'
            : 'Could not refresh. Showing saved titles.'} />
      ) : null}
      {noDataYet ? (
        <View style={{ marginHorizontal: PAD, marginTop: 12, padding: 16, borderRadius: 18, borderWidth: 1,
          borderColor: colors.glassBorder, backgroundColor: colors.surface, alignItems: 'center' }}>
          <Ionicons name="cloud-offline-outline" size={34} color={colors.muted} />
          <Text style={{ color: colors.text, fontWeight: '800', marginTop: 8, textAlign: 'center' }}>
            {online === false ? 'You are offline' : 'Titles could not load yet'}
          </Text>
          <Text style={{ color: colors.muted, marginTop: 4, textAlign: 'center', lineHeight: 18, fontSize: 12.5 }}>
            Your downloads still play. Connect to the internet and MaxMovies will load automatically.
          </Text>
          <PressableScale onPress={() => { home.refetch(); trending.refetch(); }}
            style={{ marginTop: 12, paddingHorizontal: 22, paddingVertical: 9, borderRadius: 999, backgroundColor: colors.accent }}>
            <Text style={{ color: colors.onAccent, fontWeight: '800' }}>Retry</Text>
          </PressableScale>
        </View>
      ) : null}

      {/* Category shortcuts */}
      <SectionFrame>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP, paddingTop: 12 }}>
        {SHORTCUTS.map((s, i) => (
          <Chip key={s.label} label={s.label} icon={s.icon} active={i === 0}
            onPress={() => navigation.navigate(s.route as any, (s as any).params)} />
        ))}
      </ScrollView>
      </SectionFrame>

      {/* Continue Watching */}
      {continueWatching.length ? <SectionFrame>
        <SectionHeader title="Continue Watching" onSeeAll={() => navigation.navigate('History')} />
        <FlatList horizontal data={continueWatching} keyExtractor={(i) => `${i.id}-${i.season}-${i.episode}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          renderItem={({ item }) => (
            <ContinueWatchingCard item={item} width={148}
              onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />
          )} />
      </SectionFrame> : null}

      {/* Trending */}
      <SectionFrame>
      <SectionHeader title="Trending Now" onSeeAll={() => navigation.navigate('Catalog', { kind: 'trending' })} />
      {trending.isLoading && !trendingData.length ? <SkeletonRow /> : trendingData.length ? (
        <FlatList horizontal data={trendingData} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          initialNumToRender={5} maxToRenderPerBatch={5} windowSize={5} removeClippedSubviews
          renderItem={({ item }) => <PosterCard item={item} width={cardW} onPress={() => openTitle(item)} />} />
      ) : <Text style={[styles.note, { color: colors.muted }]}>Trending is unavailable right now.</Text>}
      </SectionFrame>

      {/* API sections (server drama row excluded: Drama is footer-tab only) */}
      {(homeData?.sections ?? [])
        .filter((s) => s.items?.length && !/short\s*drama/i.test(s.title ?? ''))
        .slice(0, 12).map((section, idx) => (
        <Rail key={`${section.title}-${idx}`} title={section.title} items={section.items}
          badge={section.comingSoon ? 'COMING SOON' : undefined}
          onPressItem={openTitle}
          onSeeAll={() => navigation.navigate('SectionList', { sectionTitle: section.title })} />
      ))}

      {/* Live TV */}
      {live.data?.channels.length ? <SectionFrame>
        <SectionHeader title="Live TV" onSeeAll={() => navigation.navigate('LiveTV')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
          {live.data.channels.slice(0, 12).map((c) => (
            <PressableScale key={c.id} onPress={() => navigation.navigate('LivePlayer', { channel: c })}
              style={[styles.liveCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
              <View style={[styles.liveBadge, { backgroundColor: colors.live }]}>
                <Text style={{ color: '#fff', fontSize: 10, fontWeight: '900' }}>LIVE</Text>
              </View>
              <Ionicons name="tv-outline" size={30} color={colors.accent} />
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>{c.name}</Text>
              <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>{c.category ?? 'Live'}</Text>
            </PressableScale>))}
        </ScrollView>
      </SectionFrame> : null}

      {/* Sports */}
      {sports.data?.matches?.length ? <SectionFrame>
        <SectionHeader title="Live Sports" onSeeAll={() => navigation.navigate('Sports')} />
        {sports.data.matches.slice(0, 4).map((m) => (
          <PressableScale key={m.id} onPress={() => navigation.navigate('Sports')}
            style={[styles.matchCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 12 }}>{m.league} • {m.live ? 'LIVE' : m.status}</Text>
            <Text style={{ color: colors.text, fontWeight: '700', marginTop: 4 }}>{m.team1?.name} vs {m.team2?.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{new Date(m.startTime).toLocaleString()}</Text>
          </PressableScale>))}
      </SectionFrame> : null}

      {/* Music */}
      {music.data?.length ? <SectionFrame>
        <SectionHeader title="Music Discovery" onSeeAll={() => navigation.navigate('Music')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
          {music.data.slice(0, 12).map((m, i) => (
            <PressableScale key={m.id} style={{ width: cardW }}
              onPress={() => navigation.navigate('MusicPlayer', { queue: music.data.slice(0, 12), index: i, queueTitle: 'Afrobeats' })}
              onLongPress={() => navigation.navigate('Details', { id: m.id, title: m.title, downloadKind: 'music' })}>
              <View style={{ width: cardW, height: cardW, borderRadius: tokens.radiusPoster, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
                <Image source={{ uri: m.cover }} style={{ width: '100%', height: '100%' }} />
                <RatingBadge rating={m.rating} style={{ position: 'absolute', top: 7, left: 7 }} />
              </View>
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12, fontWeight: '700', marginTop: 6, lineHeight: 15, height: 15 }}>{m.title}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5, lineHeight: 13, height: 13, marginTop: 2 }}>{[cleanGenre(m.genre), m.country].filter(Boolean).join('  •  ')}</Text>
            </PressableScale>))}
        </ScrollView>
      </SectionFrame> : null}

      {/* Novels */}
      {novels.data?.length ? <SectionFrame>
        <SectionHeader title="Popular Novels" onSeeAll={() => navigation.navigate('Novels')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
          {novels.data.slice(0, 12).map((n) => (
            <PressableScale key={n.id} style={{ width: cardW }} onPress={() => navigation.navigate('NovelChapters', { novel: n })}>
              <Image source={{ uri: n.cover }}
                style={{ width: cardW, height: cardW * 1.5, borderRadius: tokens.radiusPoster, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }} />
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12, fontWeight: '700', marginTop: 6, lineHeight: 15, height: 15 }}>{n.title}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5, lineHeight: 13, height: 13, marginTop: 2 }}>{n.totalChapters} chapters</Text>
            </PressableScale>))}
        </ScrollView>
      </SectionFrame> : null}

      {/* News */}
      {news.data?.length ? <SectionFrame>
        <SectionHeader title="Latest News" onSeeAll={() => navigation.navigate('News')} />
        {news.data.slice(0, 4).map((n) => (
          <PressableScale key={n.id} onPress={() => navigation.navigate('NewsArticle', { item: n })}
            style={[styles.newsCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
            {n.image ? <Image source={{ uri: n.image }} style={{ width: 72, height: 54, borderRadius: 10 }} /> : null}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700' }}>{n.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 11, marginTop: 4 }}>{[n.age, n.reads ? `${n.reads} reads` : ''].filter(Boolean).join('  •  ')}</Text>
            </View>
          </PressableScale>))}
      </SectionFrame> : null}

      <Text style={{ color: colors.muted, textAlign: 'center', paddingVertical: 18, fontSize: 11 }}>MaxMovies — Developed by Max</Text>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: PAD, paddingTop: 46, paddingBottom: 8 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  heroBtn: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 10, borderRadius: 999 },
  heroKicker: { fontWeight: '800', fontSize: 11, letterSpacing: 0.6, textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  heroTitle: { color: '#fff', fontSize: 26, fontWeight: '900', lineHeight: 30, marginTop: 4, textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } },
  heroMeta: { color: '#fff', marginTop: 4, fontSize: 12.5, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  heroBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  dots: { position: 'absolute', top: 16, right: PAD, flexDirection: 'row', gap: 6, alignItems: 'center' },
  note: { paddingHorizontal: tokens.screenPad },
  liveCard: { width: 112, height: 112, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  liveBadge: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 10 },
  matchCard: { marginHorizontal: PAD, marginBottom: 8, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  newsCard: { flexDirection: 'row', gap: 10, marginHorizontal: PAD, marginBottom: 8, padding: 10, borderRadius: tokens.radiusCard, borderWidth: 1 },
});
