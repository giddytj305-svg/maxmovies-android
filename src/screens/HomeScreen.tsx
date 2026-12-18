import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, RefreshControl, StyleSheet, FlatList, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { homeService } from '../api/homeService';
import { movieService } from '../api/movieService';
import { liveTvService } from '../api/liveTvService';
import { sportsService } from '../api/sportsService';
import { musicService } from '../api/musicService';
import { fetchDramaCatalogue, type DramaSeries } from '../api/dramaDirect';
import { novelsService } from '../api/novelsService';
import { newsService } from '../api/newsService';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import {
  PosterCard, SectionHeader, ErrorState, Skeleton, SkeletonRow, ProfileAvatarButton,
  NotificationBellButton, Chip, Rail, ContinueWatchingCard, RatingBadge, PressableScale,
} from '../components/ui';
import { store } from '../storage/store';
import type { ProgressEntry, Title } from '../types';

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


const PAD = 14;
const GAP = 8;
const trailerCache = new Map<string, string>();

/** MovieBox-style hero trailer: muted, looping, slow-motion feel
 *  (0.75x), poster underneath as instant fallback. Only the active
 *  hero mounts/plays; pauses when Home loses focus or hero scrolls
 *  offscreen. No dark cover over the artwork. */
function HeroTrailer({ hero, active }: { hero: Title; active: boolean }) {
  const [url, setUrl] = useState<string>(hero.trailer || trailerCache.get(hero.id) || '');
  const [ready, setReady] = useState(false);
  const loadedRef = useRef('');
  const player = useVideoPlayer(null, (pl) => {
    try { pl.loop = true; pl.muted = true; (pl as any).playbackRate = 0.75; } catch { /* older build */ }
  });
  useEffect(() => {
    if (!active || url) return;
    let alive = true;
    movieService.detail(hero.id).then((d) => {
      const t = d?.trailerUrl || '';
      trailerCache.set(hero.id, t);
      if (alive && t) setUrl(t);
    }).catch(() => {});
    return () => { alive = false; };
  }, [active, hero.id, url]);
  useEffect(() => {
    const sub = player.addListener('statusChange', (e: any) => {
      if (e?.status === 'readyToPlay') setReady(true);
      if (e?.status === 'error') setReady(false);
    });
    return () => sub.remove();
  }, [player]);
  useEffect(() => {
    try {
      if (active && url) {
        if (loadedRef.current !== url) {
          loadedRef.current = url; setReady(false);
          player.replace({ uri: url });
          player.muted = true; player.loop = true;
          try { (player as any).playbackRate = 0.75; } catch { /* ignore */ }
        }
        player.play();
      } else {
        player.pause();
      }
    } catch { /* poster fallback stays */ }
  }, [active, url, player]);
  useEffect(() => () => { try { player.pause(); } catch { /* gone */ } }, [player]);
  if (!url) return null;
  return (
    <VideoView player={player} style={[StyleSheet.absoluteFill, { opacity: ready ? 1 : 0 }]}
      contentFit="cover" nativeControls={false} />
  );
}

function HomeSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.topBar}>
        <Text style={{ color: colors.accent, fontSize: 21, fontWeight: '900' }}>MAX<Text style={{ color: colors.text }}>MOVIES</Text></Text>
      </View>
      <Skeleton width="100%" height={330} radius={0} />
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
  const [heroVisible, setHeroVisible] = useState(true);
  const isFocused = useIsFocused();
  const cardW = Math.max(88, Math.min(104, Math.floor((width - PAD * 2 - GAP * 3) / 3.5)));
  const heroRef = useRef<FlatList<Title>>(null);

  useFocusEffect(useCallback(() => {
    store.getProgress().then((list) => { const seen = new Set<string>(); setContinueWatching(list.filter((x) => { if (seen.has(x.id)) return false; seen.add(x.id); return true; })); });
    store.getMyList().then((l) => setMyListIds(new Set(l.map((x) => x.id))));
  }, []));

  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home });
  const trending = useQuery({ queryKey: ['trending', 1], queryFn: () => movieService.trending(1, 20) });
  // Bundled catalogue merged with server channels (Kenya first); the Live
  // TV tab does the on-air checking, Home just shows the first channels.
  const live = useQuery({ queryKey: ['liveTvCatalogue'], queryFn: liveTvService.catalogue });
  const sports = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home });
  const music = useQuery({ queryKey: ['musicHome'], queryFn: () => musicService.search('Afrobeats', 1) });
  // Short Drama rail: phone-direct catalogue (cache + server row paint
  // first inside the data layer). Small target for Home; the feed
  // itself pages deeper. Long staleTime so Home does not re-sign
  // catalogue requests on every visit.
  const drama = useQuery({
    queryKey: ['dramaHomeRail'],
    queryFn: () => fetchDramaCatalogue({ targetEnglish: 16, maxPagesPerSource: 6 }),
    staleTime: 30 * 60 * 1000,
    retry: 0,
  });
  const novels = useQuery({ queryKey: ['novelsHome'], queryFn: () => novelsService.search('love') });
  const news = useQuery({ queryKey: ['news'], queryFn: newsService.list });

  const heroes = (home.data?.hero ?? []).slice(0, 8);

  // Rotating hero: auto-advance every 6s while Home is focused; the timer
  // resets whenever the index changes (including a manual swipe).
  useFocusEffect(useCallback(() => {
    if (heroes.length < 2) return;
    const t = setTimeout(() => {
      const next = (heroIndex + 1) % heroes.length;
      heroRef.current?.scrollToIndex({ index: next, animated: true });
      setHeroIndex(next);
    }, 8000);
    return () => clearTimeout(t);
  }, [heroIndex, heroes.length]));

  const openTitle = (t: Title) => navigation.navigate('Details', { id: t.id, title: t.title });
  const toggleList = async (t: Title) => {
    const nowIn = await store.toggleMyList(t);
    setMyListIds((prev) => {
      const next = new Set(prev);
      if (nowIn) next.add(t.id); else next.delete(t.id);
      return next;
    });
  };
  const refreshing = home.isRefetching;
  const onRefresh = () => { home.refetch(); trending.refetch(); live.refetch(); sports.refetch(); music.refetch(); drama.refetch(); novels.refetch(); news.refetch(); };
  const openDrama = (s: DramaSeries) => navigation.navigate('Drama', { id: s.id, series: s });

  if (home.isLoading) return <HomeSkeleton />;
  if (home.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not load MaxMovies. Check your connection and try again." onRetry={() => home.refetch()} /></View>;

  const renderHero = ({ item: hero, index }: { item: Title; index: number }) => (
    <View style={{ width, height: 330, backgroundColor: '#000' }}>
      <Image source={{ uri: hero.backdrop || hero.cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      <HeroTrailer hero={hero} active={isFocused && heroVisible && index === heroIndex} />
      {/* No dark cover over artwork (Max 2026-12-17): text shadow only. */}
      <RatingBadge rating={hero.rating} style={{ position: 'absolute', top: 10, left: PAD }} />
      <View style={{ position: 'absolute', bottom: 14, left: PAD, right: PAD }}>
        <Text style={{ color: colors.gold, fontWeight: '800', fontSize: 11, letterSpacing: 0.4, textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } }}>
          {hero.isSeries ? 'FEATURED SERIES' : 'FEATURED MOVIE'}
        </Text>
        <Text style={{ color: '#fff', fontSize: 23, fontWeight: '900', lineHeight: 27, marginTop: 3, textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } }} numberOfLines={2}>{hero.title}</Text>
        <Text style={{ color: '#fff', marginTop: 3, fontSize: 12, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.85)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } }}>
          {[hero.year, hero.isSeries ? 'Series' : 'Movie', hero.genre].filter(Boolean).join('  •  ')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <PressableScale onPress={() => openTitle(hero)} style={[styles.heroBtn, { backgroundColor: '#fff' }]}>
            <Ionicons name="play" size={18} color="#0B0E14" />
            <Text style={{ color: '#0B0E14', fontWeight: '900', fontSize: 15 }}>Play</Text>
          </PressableScale>
          <PressableScale onPress={() => toggleList(hero)}
            style={[styles.heroBtn, { backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }]}>
            <Ionicons name={myListIds.has(hero.id) ? 'checkmark' : 'add'} size={18} color="#fff" />
            <Text style={styles.heroBtnText}>{myListIds.has(hero.id) ? 'In My List' : 'My List'}</Text>
          </PressableScale>
          <PressableScale onPress={() => openTitle(hero)}
            style={[styles.heroBtn, { backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }]}>
            <Ionicons name="information-circle-outline" size={18} color="#fff" />
            <Text style={styles.heroBtnText}>Details</Text>
          </PressableScale>
        </View>
      </View>
    </View>
  );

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

      {/* Rotating hero */}
      {heroes.length ? (
        <View>
          <FlatList
            ref={heroRef}
            horizontal pagingEnabled data={heroes}
            keyExtractor={(i) => i.id}
            showsHorizontalScrollIndicator={false}
            getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
            onMomentumScrollEnd={(e) => setHeroIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={renderHero}
          />
          {heroes.length > 1 ? (
            <View style={styles.dots}>
              {heroes.map((h, i) => (
                <View key={h.id} style={{
                  width: i === heroIndex ? 20 : 7, height: 7, borderRadius: 4,
                  backgroundColor: i === heroIndex ? colors.accent : 'rgba(255,255,255,0.4)',
                }} />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Category shortcuts */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP, paddingTop: 12 }}>
        {SHORTCUTS.map((s, i) => (
          <Chip key={s.label} label={s.label} icon={s.icon} active={i === 0}
            onPress={() => navigation.navigate(s.route as any, (s as any).params)} />
        ))}
      </ScrollView>

      {/* Continue Watching */}
      {continueWatching.length ? <>
        <SectionHeader title="Continue Watching" onSeeAll={() => navigation.navigate('History')} />
        <FlatList horizontal data={continueWatching} keyExtractor={(i) => `${i.id}-${i.season}-${i.episode}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          renderItem={({ item }) => (
            <ContinueWatchingCard item={item} width={148}
              onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />
          )} />
      </> : null}

      {/* Short Drama (vertical feed; stack screen like Music) */}
      <SectionHeader title="Short Drama" badge="SWIPE & WATCH"
        onSeeAll={() => navigation.navigate('Drama')} />
      {drama.isLoading ? <SkeletonRow /> : drama.data?.items.length ? (
        <FlatList horizontal data={drama.data.items.slice(0, 12)} keyExtractor={(i) => i.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          renderItem={({ item }) => (
            <PressableScale style={{ width: cardW }} onPress={() => openDrama(item)}
              accessibilityLabel={item.title}>
              <View style={{ width: cardW, height: cardW * 1.5, borderRadius: tokens.radiusPoster, overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }}>
                {item.cover
                  ? <Image source={{ uri: item.cover }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="phone-portrait-outline" size={30} color={colors.muted} /></View>}
                <RatingBadge rating={item.rating} style={{ position: 'absolute', top: 7, left: 7 }} />
                <View style={[styles.dramaBadge, { backgroundColor: colors.badgeBg }]}>
                  <Ionicons name="play" size={9} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 9.5, fontWeight: '800' }}>
                    {item.episodesTotal ? `${item.episodesTotal} EPS` : 'DRAMA'}
                  </Text>
                </View>
              </View>
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11.5, fontWeight: '700', marginTop: 5, lineHeight: 14 }}>{item.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 10.5 }}>
                {item.genre && item.genre !== 'Short Drama' ? item.genre : 'Short drama'}
              </Text>
            </PressableScale>
          )} />
      ) : (
        <PressableScale onPress={() => navigation.navigate('Drama')}
          style={[styles.dramaCta, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
          <View style={[styles.dramaCtaIcon, { backgroundColor: colors.accentSoft }]}>
            <Ionicons name="phone-portrait-outline" size={26} color={colors.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
              Vertical short dramas
            </Text>
            <Text style={{ color: colors.muted, fontSize: 12.5, marginTop: 3, lineHeight: 17 }}>
              Swipe through bite-size episodes. Tap to open the feed —
              dramas load directly on your phone.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </PressableScale>
      )}

      {/* Trending */}
      <SectionHeader title="Trending Now" onSeeAll={() => navigation.navigate('Catalog', { kind: 'trending' })} />
      {trending.isLoading ? <SkeletonRow /> : trending.data?.length ? (
        <FlatList horizontal data={trending.data} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}
          initialNumToRender={5} maxToRenderPerBatch={5} windowSize={5} removeClippedSubviews
          renderItem={({ item }) => <PosterCard item={item} width={cardW} onPress={() => openTitle(item)} />} />
      ) : <Text style={[styles.note, { color: colors.muted }]}>Trending is unavailable right now.</Text>}

      {/* API sections (the server Short Drama row is the dedicated
          rail above, opening the feed instead of Details) */}
      {(home.data?.sections ?? [])
        .filter((s) => s.items?.length && !/short\s*drama/i.test(s.title ?? ''))
        .slice(0, 12).map((section, idx) => (
        <Rail key={`${section.title}-${idx}`} title={section.title} items={section.items}
          badge={section.comingSoon ? 'COMING SOON' : undefined}
          onPressItem={openTitle}
          onSeeAll={() => navigation.navigate('SectionList', { sectionTitle: section.title })} />
      ))}

      {/* Live TV */}
      {live.data?.channels.length ? <>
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
      </> : null}

      {/* Sports */}
      {sports.data?.matches?.length ? <>
        <SectionHeader title="Live Sports" onSeeAll={() => navigation.navigate('Sports')} />
        {sports.data.matches.slice(0, 4).map((m) => (
          <PressableScale key={m.id} onPress={() => navigation.navigate('Sports')}
            style={[styles.matchCard, { backgroundColor: colors.glass, borderColor: colors.glassBorder }]}>
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 12 }}>{m.league} • {m.live ? 'LIVE' : m.status}</Text>
            <Text style={{ color: colors.text, fontWeight: '700', marginTop: 4 }}>{m.team1?.name} vs {m.team2?.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{new Date(m.startTime).toLocaleString()}</Text>
          </PressableScale>))}
      </> : null}

      {/* Music */}
      {music.data?.length ? <>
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
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11.5, fontWeight: '700', marginTop: 5, lineHeight: 14 }}>{m.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 10.5 }}>{[m.genre, m.country].filter(Boolean).join('  •  ')}</Text>
            </PressableScale>))}
        </ScrollView>
      </> : null}

      {/* Novels */}
      {novels.data?.length ? <>
        <SectionHeader title="Popular Novels" onSeeAll={() => navigation.navigate('Novels')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAD, gap: GAP }}>
          {novels.data.slice(0, 12).map((n) => (
            <PressableScale key={n.id} style={{ width: cardW }} onPress={() => navigation.navigate('NovelChapters', { novel: n })}>
              <Image source={{ uri: n.cover }}
                style={{ width: cardW, height: cardW * 1.5, borderRadius: tokens.radiusPoster, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder }} />
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11.5, fontWeight: '700', marginTop: 5, lineHeight: 14 }}>{n.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 10.5 }}>{n.totalChapters} chapters</Text>
            </PressableScale>))}
        </ScrollView>
      </> : null}

      {/* News */}
      {news.data?.length ? <>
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
      </> : null}

      <Text style={{ color: colors.muted, textAlign: 'center', paddingVertical: 18, fontSize: 11 }}>MaxMovies — Developed by Max</Text>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: PAD, paddingTop: 46, paddingBottom: 8 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  heroBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  heroBtnText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  dots: { position: 'absolute', top: 18, right: tokens.screenPad, flexDirection: 'row', gap: 6, alignItems: 'center' },
  note: { paddingHorizontal: tokens.screenPad },
  liveCard: { width: 118, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  liveBadge: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 10 },
  matchCard: { marginHorizontal: PAD, marginBottom: 8, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  newsCard: { flexDirection: 'row', gap: 10, marginHorizontal: PAD, marginBottom: 8, padding: 10, borderRadius: tokens.radiusCard, borderWidth: 1 },
  dramaBadge: { position: 'absolute', bottom: 7, left: 7, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 999 },
  dramaCta: { flexDirection: 'row', alignItems: 'center', gap: 11, marginHorizontal: PAD, padding: 11, borderRadius: tokens.radiusCard, borderWidth: 1 },
  dramaCtaIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
