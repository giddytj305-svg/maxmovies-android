import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, RefreshControl, StyleSheet, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect } from '@react-navigation/native';
import { homeService } from '../api/homeService';
import { movieService } from '../api/movieService';
import { liveTvService } from '../api/liveTvService';
import { sportsService } from '../api/sportsService';
import { musicService } from '../api/musicService';
import { novelsService } from '../api/novelsService';
import { newsService } from '../api/newsService';
import { useTheme } from '../context/ThemeContext';
import { PosterCard, SectionHeader, Loading, ErrorState, SkeletonRow } from '../components/ui';
import { store } from '../storage/store';
import type { ProgressEntry, Title } from '../types';

const SHORTCUTS = [
  { label: 'Movies', icon: 'film', route: 'Catalog', params: { kind: 'movies' } },
  { label: 'Series', icon: 'tv', route: 'Catalog', params: { kind: 'series' } },
  { label: 'Live TV', icon: 'radio', route: 'LiveTV' },
  { label: 'Sports', icon: 'football', route: 'Sports' },
  { label: 'Music', icon: 'musical-notes', route: 'Music' },
  { label: 'Novels', icon: 'book', route: 'Novels' },
  { label: 'News', icon: 'newspaper', route: 'News' },
] as const;

export default function HomeScreen({ navigation }: any) {
  const { colors, mode, setMode } = useTheme();
  const [continueWatching, setContinueWatching] = useState<ProgressEntry[]>([]);
  useFocusEffect(useCallback(() => { store.getProgress().then(setContinueWatching); }, []));

  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home });
  const trending = useQuery({ queryKey: ['trending', 1], queryFn: () => movieService.trending(1, 20) });
  const live = useQuery({ queryKey: ['liveTv'], queryFn: liveTvService.channels });
  const sports = useQuery({ queryKey: ['sportsHome'], queryFn: sportsService.home });
  const music = useQuery({ queryKey: ['musicHome'], queryFn: () => musicService.search('music', 1) });
  const novels = useQuery({ queryKey: ['novelsHome'], queryFn: () => novelsService.search('love') });
  const news = useQuery({ queryKey: ['news'], queryFn: newsService.list });

  const openTitle = (t: Title) => navigation.navigate('Details', { id: t.id, title: t.title });
  const hero = home.data?.hero?.[0];
  const refreshing = home.isRefetching;
  const onRefresh = () => { home.refetch(); trending.refetch(); live.refetch(); sports.refetch(); music.refetch(); novels.refetch(); news.refetch(); };

  if (home.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading label="Loading MaxMovies…" /></View>;
  if (home.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <ErrorState message="Could not load MaxMovies. Check your connection and try again." onRetry={() => home.refetch()} /></View>;

  const row = (items: Title[]) => (
    <FlatList horizontal data={items} keyExtractor={(i) => i.id} showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
      renderItem={({ item }) => <PosterCard item={item} onPress={() => openTitle(item)} />} />
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}>
      {/* Top bar */}
      <View style={styles.topBar}>
        <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900' }}>Max<Text style={{ color: colors.accent }}>Movies</Text></Text>
        <View style={{ flexDirection: 'row', gap: 18, alignItems: 'center' }}>
          <Pressable onPress={() => navigation.navigate('Search')}><Ionicons name="search" size={24} color={colors.text} /></Pressable>
          <Pressable onPress={() => setMode(mode === 'dark' ? 'light' : 'dark')}>
            <Ionicons name={mode === 'dark' ? 'sunny-outline' : 'moon-outline'} size={24} color={colors.text} /></Pressable>
          <Pressable onPress={() => navigation.navigate('Profile')}><Ionicons name="person-circle-outline" size={28} color={colors.text} /></Pressable>
        </View>
      </View>

      {/* Hero */}
      {hero ? (
        <Pressable onPress={() => openTitle(hero)} style={styles.hero}>
          <Image source={{ uri: hero.backdrop || hero.cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          <View style={styles.heroShade} />
          <View style={{ position: 'absolute', bottom: 18, left: 16, right: 16 }}>
            <Text style={{ color: '#fff', fontSize: 28, fontWeight: '900' }} numberOfLines={2}>{hero.title}</Text>
            <Text style={{ color: '#D7E3F4', marginTop: 4 }}>{[hero.year, hero.genre, hero.rating !== '0' ? `★ ${hero.rating}` : ''].filter(Boolean).join('  •  ')}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Pressable onPress={() => openTitle(hero)} style={[styles.heroBtn, { backgroundColor: colors.accent }]}>
                <Ionicons name="play" size={18} color="#fff" /><Text style={styles.heroBtnText}>Watch Now</Text></Pressable>
              <Pressable onPress={() => openTitle(hero)} style={[styles.heroBtn, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                <Ionicons name="information-circle-outline" size={18} color="#fff" /><Text style={styles.heroBtnText}>More Details</Text></Pressable>
            </View>
          </View>
        </Pressable>
      ) : null}

      {/* Shortcuts */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingTop: 18 }}>
        {SHORTCUTS.map((s) => (
          <Pressable key={s.label} onPress={() => navigation.navigate(s.route as any, (s as any).params)}
            style={[styles.shortcut, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Ionicons name={s.icon as any} size={24} color={colors.accent} />
            <Text style={{ color: colors.text, fontWeight: '700', marginTop: 6, fontSize: 12 }}>{s.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Continue Watching */}
      {continueWatching.length ? <>
        <SectionHeader title="Continue Watching" onSeeAll={() => navigation.navigate('History')} />
        <FlatList horizontal data={continueWatching} keyExtractor={(i) => `${i.id}-${i.season}-${i.episode}`}
          showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
          renderItem={({ item }) => (
            <Pressable style={{ width: 150 }} onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })}>
              <Image source={{ uri: item.cover }} style={{ width: 150, height: 90, borderRadius: 12, backgroundColor: colors.card }} resizeMode="cover" />
              <View style={{ height: 4, backgroundColor: colors.border, borderRadius: 2, marginTop: 6 }}>
                <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.accent,
                  width: `${item.durationSec ? Math.min(100, (item.positionSec / item.durationSec) * 100) : 0}%` }} />
              </View>
              <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600', fontSize: 12, marginTop: 4 }}>{item.title}</Text>
              {item.isSeries ? <Text style={{ color: colors.muted, fontSize: 11 }}>S{item.season} E{item.episode}</Text> : null}
            </Pressable>)} />
      </> : null}

      {/* Trending */}
      <SectionHeader title="Trending Now" onSeeAll={() => navigation.navigate('Catalog', { kind: 'trending' })} />
      {trending.isLoading ? <SkeletonRow /> : trending.data?.length ? row(trending.data)
        : <Text style={[styles.note, { color: colors.muted }]}>Trending is unavailable right now.</Text>}

      {/* API sections */}
      {(home.data?.sections ?? []).filter((s) => s.items?.length).slice(0, 12).map((section, idx) => (
        <View key={`${section.title}-${idx}`}>
          <SectionHeader title={section.title} onSeeAll={() => navigation.navigate('SectionList', { sectionTitle: section.title })} />
          {row(section.items)}
        </View>
      ))}

      {/* Live TV */}
      {live.data?.length ? <>
        <SectionHeader title="Live TV" onSeeAll={() => navigation.navigate('LiveTV')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
          {live.data.map((c) => (
            <Pressable key={c.id} onPress={() => navigation.navigate('LivePlayer', { channel: c })}
              style={[styles.liveCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={[styles.liveBadge, { backgroundColor: colors.live }]}><Text style={{ color: '#fff', fontSize: 10, fontWeight: '900' }}>LIVE</Text></View>
              <Ionicons name="tv-outline" size={30} color={colors.accent} />
              <Text style={{ color: colors.text, fontWeight: '700', marginTop: 8 }}>{c.name}</Text>
            </Pressable>))}
        </ScrollView>
      </> : null}

      {/* Sports */}
      {sports.data?.matches?.length ? <>
        <SectionHeader title="Live Sports" onSeeAll={() => navigation.navigate('Sports')} />
        {sports.data.matches.slice(0, 4).map((m) => (
          <Pressable key={m.id} onPress={() => navigation.navigate('Sports')}
            style={[styles.matchCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 12 }}>{m.league} • {m.live ? 'LIVE' : m.status}</Text>
            <Text style={{ color: colors.text, fontWeight: '700', marginTop: 4 }}>{m.team1?.name} vs {m.team2?.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{new Date(m.startTime).toLocaleString()}</Text>
          </Pressable>))}
      </> : null}

      {/* Music */}
      {music.data?.length ? <>
        <SectionHeader title="Music Discovery" onSeeAll={() => navigation.navigate('Music')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
          {music.data.slice(0, 12).map((m) => (
            <Pressable key={m.id} style={{ width: 110 }} onPress={() => navigation.navigate('Details', { id: m.id, title: m.title })}>
              <Image source={{ uri: m.cover }} style={{ width: 110, height: 110, borderRadius: 12, backgroundColor: colors.card }} />
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12, fontWeight: '600', marginTop: 6 }}>{m.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 11 }}>{m.genre}</Text>
            </Pressable>))}
        </ScrollView>
      </> : null}

      {/* Novels */}
      {novels.data?.length ? <>
        <SectionHeader title="Popular Novels" onSeeAll={() => navigation.navigate('Novels')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
          {novels.data.slice(0, 12).map((n) => (
            <Pressable key={n.id} style={{ width: 110 }} onPress={() => navigation.navigate('NovelChapters', { novel: n })}>
              <Image source={{ uri: n.cover }} style={{ width: 110, height: 165, borderRadius: 12, backgroundColor: colors.card }} />
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12, fontWeight: '600', marginTop: 6 }}>{n.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 11 }}>{n.totalChapters} chapters</Text>
            </Pressable>))}
        </ScrollView>
      </> : null}

      {/* News */}
      {news.data?.length ? <>
        <SectionHeader title="Latest News" onSeeAll={() => navigation.navigate('News')} />
        {news.data.slice(0, 4).map((n) => (
          <Pressable key={n.id} onPress={() => navigation.navigate('NewsArticle', { item: n })}
            style={[styles.newsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {n.image ? <Image source={{ uri: n.image }} style={{ width: 84, height: 64, borderRadius: 10 }} /> : null}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700' }}>{n.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 11, marginTop: 4 }}>{n.age}</Text>
            </View>
          </Pressable>))}
      </> : null}

      <Text style={{ color: colors.muted, textAlign: 'center', paddingVertical: 28, fontSize: 12 }}>MaxMovies — Developed by Max</Text>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 52, paddingBottom: 12 },
  hero: { height: 420, marginHorizontal: 0, backgroundColor: '#000' },
  heroShade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(4,10,24,0.35)' },
  heroBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 24 },
  heroBtnText: { color: '#fff', fontWeight: '800' },
  shortcut: { width: 84, alignItems: 'center', paddingVertical: 14, borderRadius: 16, borderWidth: 1 },
  note: { paddingHorizontal: 16 },
  liveCard: { width: 140, padding: 14, borderRadius: 16, borderWidth: 1 },
  liveBadge: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 10 },
  matchCard: { marginHorizontal: 16, marginBottom: 10, padding: 14, borderRadius: 14, borderWidth: 1 },
  newsCard: { flexDirection: 'row', gap: 12, marginHorizontal: 16, marginBottom: 10, padding: 12, borderRadius: 14, borderWidth: 1 },
});
