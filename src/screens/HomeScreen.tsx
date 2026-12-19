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
import { CachedImage } from '../components/CachedImage';
import { prefetchImages } from '../images';
import { useOnline, useReconnect, cacheGet, cacheSet } from '../offline';
import type { HomeData, ProgressEntry, Title } from '../types';
import { TeamAvatar, LivePill, fmtMatchTime, fmtKickoff, fmtDuration, scoreOf, openClip } from './SportsScreen';

// Mockup category pills; everything else lives behind More (Drama included).
const SHORTCUTS = [
  { label: 'Movies', icon: 'film', route: 'Catalog', params: { kind: 'movies' } },
  { label: 'Series', icon: 'tv', route: 'Catalog', params: { kind: 'series' } },
  { label: 'Novels', icon: 'book', route: 'Novels' },
  { label: 'Live TV', icon: 'radio', route: 'LiveTV' },
  { label: 'Sports', icon: 'football', route: 'Sports' },
] as const;
const MORE_SHORTCUTS = [
  { label: 'Hollywood', icon: 'film', route: 'Hollywood' },
  { label: 'Categories', icon: 'albums', route: 'Categories' },
  { label: 'Drama', icon: 'phone-portrait', route: 'Drama' },
  { label: 'Music', icon: 'musical-notes', route: 'Music' },
  { label: 'News', icon: 'newspaper', route: 'News' },
] as const;


const PAD = 12; // website mobile --padding-sides
const GAP = 10;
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

/** Plain Home section (mockup): heading + rail on the navy background. */
function SectionFrame({ children }: { children: React.ReactNode }) {
  return <View style={{ marginTop: 20 }}>{children}</View>;
}

function HomeSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.topBar}>
        <Image source={require('../../assets/icon.png')} style={styles.brandIcon} />
        <View>
          <Text style={{ color: colors.accent, fontSize: 21, fontWeight: '900' }}>MAX<Text style={{ color: colors.text }}>MOVIES</Text></Text>
          <Text style={{ color: colors.muted, fontSize: 11 }}>{'Stream \u2022 Download \u2022 Enjoy'}</Text>
        </View>
      </View>
      <Skeleton width="94%" height={248} radius={22} style={{ marginHorizontal: 10 }} />
      <View style={{ flexDirection: 'row', gap: 10, padding: tokens.screenPad }}>
        {[86, 86, 96, 86].map((w, i) => <Skeleton key={i} width={w} height={38} radius={999} />)}
      </View>
      <Skeleton width={170} height={20} radius={6} style={{ marginLeft: tokens.screenPad, marginBottom: 12 }} />
      <SkeletonRow />
    </View>
  );
}

export default function HomeScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [continueWatching, setContinueWatching] = useState<ProgressEntry[]>([]);
  const [heroIndex, setHeroIndex] = useState(0);
  const [prevHeroIndex, setPrevHeroIndex] = useState<number | null>(null);
  const heroFade = useRef(new Animated.Value(1)).current;
  const heroZoom = useRef(new Animated.Value(1)).current;
  const heroContent = useRef(new Animated.Value(1)).current;
  const [heroVisible, setHeroVisible] = useState(true);
  const [showMore, setShowMore] = useState(false);
  const isFocused = useIsFocused();
  const cardW = Math.max(76, Math.min(92, Math.floor((width - PAD * 2 - GAP * 3) / 4.25))); // mockup: 4 posters + peek

  useFocusEffect(useCallback(() => {
    store.getProgress().then((list) => { const seen = new Set<string>(); setContinueWatching(list.filter((x) => { if (seen.has(x.id)) return false; seen.add(x.id); return true; })); });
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
  // Constantly-loaded thumbnails: warm disk cache for heroes (720px) and
  // the first rails' posters (220px) as soon as data lands.
  useEffect(() => {
    if (!homeData) return;
    prefetchImages((homeData.hero ?? []).map((h) => h.backdrop || h.cover), 720, 8);
    prefetchImages((homeData.sections ?? []).slice(0, 6).flatMap((sec) => (sec.items ?? []).map((i) => i.cover)), 220, 60);
  }, [homeData]);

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
  useReconnect(online, () => { home.refetch(); trending.refetch(); live.refetch(); sports.refetch(); music.refetch(); novels.refetch(); news.refetch(); });
  const refreshing = home.isRefetching;
  const onRefresh = () => { home.refetch(); trending.refetch(); live.refetch(); sports.refetch(); music.refetch(); novels.refetch(); news.refetch(); };

  if (home.isLoading && !homeData) return <HomeSkeleton />;
  const showOfflineBanner = online === false || (home.isError && !!homeData);
  const noDataYet = !homeData;

  const hero = heroes[Math.min(heroIndex, heroes.length - 1)];
  const prevHero = prevHeroIndex != null ? heroes[prevHeroIndex] : null;
  const heroWords = (hero?.title ?? '').trim().split(/\s+/);
  const heroSplit = Math.max(1, Math.ceil(heroWords.length / 2));
  const heroLine1 = heroWords.slice(0, heroSplit).join(' ');
  const heroLine2 = heroWords.slice(heroSplit).join(' ');
  const renderHero = () => hero ? (
    <View>
      <View style={{ marginHorizontal: 10, height: 248, borderRadius: 22, overflow: 'hidden',
        backgroundColor: '#000' }}>
        {prevHero ? <CachedImage uri={prevHero.backdrop || prevHero.cover} widthPx={720} priority="high" style={StyleSheet.absoluteFill} /> : null}
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: heroFade, transform: [{ scale: heroZoom }] }]}>
          <CachedImage uri={hero.backdrop || hero.cover} widthPx={720} priority="high" recyclingKey={hero.id} style={StyleSheet.absoluteFill} />
          <HeroTrailer hero={hero} active={isFocused && heroVisible} online={online} />
        </Animated.View>
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, bottom: 0, width: '88%', height: 168 }}>
          {[0.02, 0.07, 0.14, 0.23, 0.34, 0.46, 0.58].map((a, i) => (
            <View key={i} style={{ flex: 1, backgroundColor: `rgba(0,0,0,${a})` }} />
          ))}
        </View>
        <View style={{ position: 'absolute', top: 12, left: 14, flexDirection: 'row', alignItems: 'center', gap: 5,
          paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999,
          backgroundColor: 'rgba(2,8,23,0.42)', borderWidth: 1, borderColor: 'rgba(140,190,255,0.38)' }}>
          <Ionicons name="star" size={9} color="#fff" />
          <Text style={{ color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.7 }}>FEATURED</Text>
        </View>
        <Animated.View style={{ position: 'absolute', left: 16, right: 16, bottom: 16, alignItems: 'flex-start', opacity: heroContent,
          transform: [{ translateY: heroContent.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>
          <Text style={styles.heroTitle} numberOfLines={2}>
            {heroLine1}{heroLine2 ? <Text style={{ color: colors.accent }}>{'\n'}{heroLine2}</Text> : null}
          </Text>
          <Text style={styles.heroMeta} numberOfLines={1}>
            {[hero.year, hero.isSeries ? 'Series' : 'Movie', cleanGenre(hero.genre)].filter(Boolean).join('  \u2022  ')}
          </Text>
          {hero.description ? (
            <Text style={styles.heroDesc} numberOfLines={2}>{hero.description}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 9, marginTop: 11 }}>
            <PressableScale onPress={() => openTitle(hero)} accessibilityLabel={`Play ${hero.title}`}
              style={[styles.heroBtn, { backgroundColor: colors.accent, paddingHorizontal: 20,
                shadowColor: colors.accent, shadowOpacity: 0.6, shadowRadius: 12,
                shadowOffset: { width: 0, height: 4 }, elevation: 7 }]}>
              <Ionicons name="play" size={16} color="#fff" /><Text style={styles.heroBtnText}>Play Now</Text>
            </PressableScale>
            <PressableScale onPress={() => openTitle(hero)} accessibilityLabel={`More info ${hero.title}`}
              style={[styles.heroBtn, { backgroundColor: 'rgba(0,0,0,0.16)', borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.34)', paddingHorizontal: 17 }]}>
              <Ionicons name="information-circle-outline" size={17} color="#fff" />
              <Text style={styles.heroBtnText}>More Info</Text>
            </PressableScale>
          </View>
        </Animated.View>
      </View>
      {heroes.length > 1 ? (
        <View style={styles.dots}>
          {heroes.map((h, i) => (
            <PressableScale key={h.id} onPress={() => goHero(i)} accessibilityLabel={`Featured ${i + 1}`} hitSlop={8}>
              <View style={{ width: i === heroIndex ? 20 : 6.5, height: 6.5, borderRadius: 4,
                backgroundColor: i === heroIndex ? colors.accent : 'rgba(255,255,255,0.35)' }} />
            </PressableScale>
          ))}
        </View>
      ) : null}
    </View>
  ) : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} scrollEventThrottle={64}
      onScroll={(e) => { const v = e.nativeEvent.contentOffset.y < 300; setHeroVisible((prev) => (prev === v ? prev : v)); }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}>
      {/* Top bar */}
      <View style={styles.topBar}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1 }}>
          <Image source={require('../../assets/icon.png')} style={styles.brandIcon} accessibilityLabel="MaxMovies" />
          <View>
            <Text style={{ color: colors.accent, fontSize: 21, fontWeight: '900', letterSpacing: 0.3, lineHeight: 24 }}>
              MAX<Text style={{ color: colors.text }}>MOVIES</Text>
            </Text>
            <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 14 }}>{'Stream \u2022 Download \u2022 Enjoy'}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 9, alignItems: 'center' }}>
          <PressableScale onPress={() => navigation.navigate('Search')} accessibilityLabel="Search"
            style={[styles.iconCircle, { backgroundColor: colors.surface, borderColor: colors.glassBorder }]}>
            <Ionicons name="search" size={20} color={colors.text} />
          </PressableScale>
          <NotificationBellButton navigation={navigation} size={42} />
          <ProfileAvatarButton navigation={navigation} size={42} />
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

      {/* Category pills (mockup) + More for Drama/Music/Novels/News */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 14 }}
        contentContainerStyle={{ paddingHorizontal: PAD, gap: 9 }}>
        {SHORTCUTS.map((s, i) => (
          <Chip key={s.label} label={s.label} icon={s.icon} active={i === 0}
            onPress={() => navigation.navigate(s.route as any, (s as any).params)} />
        ))}
        <Chip label="More" icon="grid" chevron active={showMore} onPress={() => setShowMore((v) => !v)} />
      </ScrollView>
      {showMore ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 9 }}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: 9 }}>
          {MORE_SHORTCUTS.map((s) => (
            <Chip key={s.label} label={s.label} icon={s.icon}
              onPress={() => navigation.navigate(s.route as any)} />
          ))}
        </ScrollView>
      ) : null}

      {/* Continue Watching */}
      {continueWatching.length ? <SectionFrame>
        <SectionHeader title="Continue Watching" onSeeAll={() => navigation.navigate('History')} />
        <FlatList horizontal data={continueWatching} keyExtractor={(i) => `${i.id}-${i.season}-${i.episode}`}
          showsHorizontalScrollIndicator={false} snapToInterval={width - PAD} decelerationRate="fast"
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          renderItem={({ item }) => (
            <ContinueWatchingCard item={item} width={width - PAD * 2}
              onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />
          )} />
      </SectionFrame> : null}

      {/* Trending */}
      <SectionFrame>
      <SectionHeader title="Trending Now" icon="flame" iconColor="#FF7A1A" onSeeAll={() => navigation.navigate('Catalog', { kind: 'trending' })} />
      {trending.isLoading && !trendingData.length ? <SkeletonRow /> : trendingData.length ? (
        <FlatList horizontal data={trendingData} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          initialNumToRender={5} maxToRenderPerBatch={5} windowSize={5} removeClippedSubviews
          renderItem={({ item }) => <PosterCard item={item} width={cardW} onPress={() => openTitle(item)} />} />
      ) : <Text style={[styles.note, { color: colors.muted }]}>Trending is unavailable right now.</Text>}
      </SectionFrame>

      {/* API sections (drama footer-only; Must-watch Black Shows only on online stream page) */}
      {(homeData?.sections ?? [])
        .filter((s) => s.items?.length && !/short\s*drama/i.test(s.title ?? '') && !/black.*shows?|must[- ]?watch/i.test(s.title ?? ''))
        .slice(0, 12).map((section, idx) => (
        <Rail key={`${section.title}-${idx}`}
          title={String(section.title ?? '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim()}
          items={section.items}
          badge={section.comingSoon ? 'COMING SOON' : undefined}
          onPressItem={openTitle}
          onSeeAll={() => navigation.navigate('SectionList', { sectionTitle: section.title })} />
      ))}

      {/* Live TV */}
      {live.data?.channels.length ? <SectionFrame>
        <SectionHeader title="Live TV" icon="tv" onSeeAll={() => navigation.navigate('LiveTV')} />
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

      {/* Live Sports (v2 sketch): logo-vs-logo cards, tap opens the match
          page; compact highlights strip underneath. Real API fields only. */}
      {(sports.data?.matches?.length || sports.data?.highlights?.length) ? <SectionFrame>
        <SectionHeader title="Live Sports" icon="football"
          badge={sports.data?.matches?.some((m) => m.live) ? `${sports.data.matches.filter((m) => m.live).length} LIVE` : undefined}
          onSeeAll={() => navigation.navigate('Sports')} />
        {(sports.data?.matches ?? []).slice()
          .sort((a, b) => Number(b.live) - Number(a.live) || a.startTime - b.startTime)
          .slice(0, 4).map((m) => (
          <PressableScale key={m.id} accessibilityLabel={`${m.team1?.name} vs ${m.team2?.name}`}
            onPress={() => navigation.navigate('SportsMatch', { match: m })}
            style={[styles.matchCard, { backgroundColor: colors.glass,
              borderColor: m.live ? colors.live : colors.glassBorder }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text numberOfLines={1} style={{ color: colors.accent, fontWeight: '800', fontSize: 12, flex: 1 }}>
                {[m.league, m.round].filter(Boolean).join(' • ')}
              </Text>
              {m.live ? <LivePill /> : (
                <View style={{ backgroundColor: colors.accentSoft, paddingHorizontal: 8, paddingVertical: 3,
                  borderRadius: 999, borderWidth: 1, borderColor: colors.glassBorder }}>
                  <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '900', letterSpacing: 0.6 }}>
                    {m.ended ? 'FT' : fmtMatchTime(m.startTime)}
                  </Text>
                </View>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 12 }}>
              {[m.team1, m.team2].map((team, i) => (
                <React.Fragment key={i}>
                  {i === 1 ? (
                    <View style={{ alignItems: 'center', minWidth: 76, paddingTop: 4 }}>
                      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900' }}>
                        {m.live || m.ended ? `${scoreOf(m.team1)} : ${scoreOf(m.team2)}` : 'vs'}
                      </Text>
                      <Text numberOfLines={1} style={{ color: m.live ? colors.live : colors.muted,
                        fontSize: 10.5, fontWeight: '800', marginTop: 3 }}>
                        {m.live ? 'LIVE now' : m.ended ? 'Full time' : fmtKickoff(m.startTime)}
                      </Text>
                    </View>
                  ) : null}
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <TeamAvatar name={team?.name} avatar={team?.avatar} size={56} />
                    <Text numberOfLines={2} style={{ color: colors.text, fontSize: 13, fontWeight: '800',
                      textAlign: 'center', marginTop: 7, lineHeight: 17, minHeight: 34 }}>
                      {team?.name || (i === 0 ? 'Home' : 'Away')}
                    </Text>
                    {team?.abbreviation ? (
                      <Text style={{ color: colors.muted, fontSize: 10, fontWeight: '900', letterSpacing: 0.8 }}>
                        {team.abbreviation}
                      </Text>
                    ) : null}
                  </View>
                </React.Fragment>
              ))}
            </View>
          </PressableScale>))}
        {sports.data?.highlights?.length ? (
          <>
            <SectionHeader title="Highlights" icon="flash-outline"
              badge={`${sports.data.highlights.length} clips`}
              onSeeAll={() => navigation.navigate('SportsClips')} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
              {sports.data.highlights.slice(0, 10).map((c, i) => (
                <PressableScale key={`${c.id || c.url}-${i}`} style={{ width: 176 }}
                  accessibilityLabel={c.title || 'Highlight'} onPress={() => openClip(navigation, c)}>
                  <View style={{ width: 176, height: 99, borderRadius: tokens.radiusPoster, overflow: 'hidden',
                    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
                    <CachedImage uri={c.cover} widthPx={420} recyclingKey={c.id} style={{ width: '100%', height: '100%' }} />
                    <View style={{ position: 'absolute', right: 7, bottom: 7, width: 30, height: 30, borderRadius: 15,
                      backgroundColor: colors.badgeBg, alignItems: 'center', justifyContent: 'center',
                      borderWidth: 1, borderColor: colors.glassBorder }}>
                      <Ionicons name="play" size={14} color="#fff" style={{ marginLeft: 1 }} />
                    </View>
                    {c.durationSec ? (
                      <View style={{ position: 'absolute', left: 7, top: 7, paddingHorizontal: 6, paddingVertical: 2,
                        borderRadius: 6, backgroundColor: colors.badgeBg }}>
                        <Text style={{ color: '#fff', fontSize: 10.5, fontWeight: '800' }}>{fmtDuration(c.durationSec)}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12, fontWeight: '700',
                    marginTop: 6, lineHeight: 16, minHeight: 32 }}>{c.title || 'Highlight'}</Text>
                  {c.source ? <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5 }}>{c.source}</Text> : null}
                </PressableScale>
              ))}
            </ScrollView>
          </>
        ) : null}
      </SectionFrame> : null}

      {/* Music */}
      {music.data?.length ? <SectionFrame>
        <SectionHeader title="Music Discovery" icon="musical-notes" onSeeAll={() => navigation.navigate('Music')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
          {music.data.slice(0, 12).map((m, i) => (
            <PressableScale key={m.id} style={{ width: cardW }}
              onPress={() => navigation.navigate('MusicPlayer', { queue: music.data.slice(0, 12), index: i, queueTitle: 'Afrobeats' })}
              onLongPress={() => navigation.navigate('Details', { id: m.id, title: m.title, downloadKind: 'music' })}>
              <View style={{ width: cardW, height: cardW, borderRadius: tokens.radiusPoster, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
                <CachedImage uri={m.cover} widthPx={240} recyclingKey={m.id} style={{ width: '100%', height: '100%' }} />
                <RatingBadge rating={m.rating} style={{ position: 'absolute', top: 7, left: 7 }} />
              </View>
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12.5, fontWeight: '700', marginTop: 6, lineHeight: 15.5, height: 31 }}>{m.title}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5, lineHeight: 13, height: 13, marginTop: 2 }}>{[cleanGenre(m.genre), m.country].filter(Boolean).join('  •  ')}</Text>
            </PressableScale>))}
        </ScrollView>
      </SectionFrame> : null}

      {/* Novels */}
      {novels.data?.length ? <SectionFrame>
        <SectionHeader title="Popular Novels" icon="book" onSeeAll={() => navigation.navigate('Novels')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
          {novels.data.slice(0, 12).map((n) => (
            <PressableScale key={n.id} style={{ width: cardW }} onPress={() => navigation.navigate('NovelChapters', { novel: n })}>
              <CachedImage uri={n.cover} widthPx={240} recyclingKey={n.id}
                style={{ width: cardW, height: cardW * 1.5, borderRadius: tokens.radiusPoster, borderWidth: 1, borderColor: colors.glassBorder }} />
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12.5, fontWeight: '700', marginTop: 6, lineHeight: 15.5, height: 31 }}>{n.title}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 10.5, lineHeight: 13, height: 13, marginTop: 2 }}>{n.totalChapters} chapters</Text>
            </PressableScale>))}
        </ScrollView>
      </SectionFrame> : null}

      {/* News */}
      {news.data?.length ? <SectionFrame>
        <SectionHeader title="Latest News" icon="newspaper" onSeeAll={() => navigation.navigate('News')} />
        {news.data.slice(0, 4).map((n) => (
          <PressableScale key={n.id} onPress={() => navigation.navigate('NewsArticle', { item: n })}
            style={[styles.newsCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
            {n.image ? <CachedImage uri={n.image} widthPx={220} style={{ width: 72, height: 54, borderRadius: 10 }} /> : null}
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
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: PAD, paddingTop: 46, paddingBottom: 13 },
  brandIcon: { width: 40, height: 40, borderRadius: 11 },
  iconCircle: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  heroBtn: { height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 999 },
  heroTitle: { color: '#fff', fontSize: 30, fontWeight: '900', lineHeight: 33, maxWidth: '68%', textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 9, textShadowOffset: { width: 0, height: 1 } },
  heroMeta: { color: '#EAF2FF', marginTop: 5, fontSize: 12, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  heroDesc: { color: '#D7E4F7', marginTop: 4, fontSize: 12, lineHeight: 16, maxWidth: '62%', textShadowColor: 'rgba(0,0,0,0.9)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  heroBtnText: { color: '#fff', fontWeight: '800', fontSize: 13.5 },
  dots: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  note: { paddingHorizontal: tokens.screenPad },
  liveCard: { width: 112, height: 112, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  liveBadge: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 10 },
  matchCard: { marginHorizontal: PAD, marginBottom: 10, padding: 14, borderRadius: tokens.radiusCard, borderWidth: 1 },
  newsCard: { flexDirection: 'row', gap: 10, marginHorizontal: PAD, marginBottom: 8, padding: 10, borderRadius: tokens.radiusCard, borderWidth: 1 },
});
