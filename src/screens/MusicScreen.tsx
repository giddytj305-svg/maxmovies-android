// Music (Day 2, 2026-12-16 — PRODUCTION_PLAN §7.1/7.2).
// Default Afrobeats, genre chips + search (both are music.search
// keywords — no genre/charts endpoint exists), 2-col album-art grid,
// favorite hearts persisted locally, favorites + recently-played rails.
// Tap = play immediately in the music-mode player with the current
// result list as the queue; long-press = Details. Content is largely
// music videos/playlists, so playback is the Cinemax-exact video path.
import React, { useCallback, useMemo, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import {
  View, Text, Pressable, Image, TextInput, FlatList,
  ScrollView, RefreshControl, useWindowDimensions, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useFocusEffect } from '@react-navigation/native';
import { musicService } from '../api/musicService';
import { movieService } from '../api/movieService';
import { startDownload } from '../storage/downloads';
import { useTheme } from '../context/ThemeContext';
import {
  EmptyState, OfflineBanner, SectionHeader, ScreenHeader,
  Chip, RatingBadge, PressableScale, Skeleton,
} from '../components/ui';
import { CachedImage } from '../components/CachedImage';
import { tokens } from '../theme';
import {
  MUSIC_GENRES, DEFAULT_MUSIC_GENRE, musicStore,
  musicArtistLine, musicMetaLine,
} from '../music';
import type { MusicItem } from '../types';
import { useOnline, useReconnect, cacheGet, cacheSet } from '../offline';

export default function MusicScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [genre, setGenre] = useState<string>(DEFAULT_MUSIC_GENRE);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<MusicItem[]>([]);
  const [recent, setRecent] = useState<MusicItem[]>([]);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const online = useOnline();
  const [cachedItems, setCachedItems] = useState<MusicItem[]>([]);
  React.useEffect(() => { cacheGet<MusicItem[]>('musicHome').then((d) => { if (d?.length) setCachedItems(d); }); }, []);

  // Debounced search; empty search falls back to the active genre chip.
  React.useEffect(() => {
    const t = setTimeout(() => setSearch(text.trim()), 500);
    return () => clearTimeout(t);
  }, [text]);
  const keyword = search || genre;
  const searching = !!search;

  // Favorites/recent reload on focus so hearts toggled in the player
  // (or a track just played) are reflected when coming back.
  useFocusEffect(useCallback(() => {
    musicStore.getFavorites().then(setFavorites).catch(() => {});
    musicStore.getRecent().then(setRecent).catch(() => {});
  }, []));
  const favoriteIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);

  const q = useInfiniteQuery({
    queryKey: ['music', keyword],
    queryFn: ({ pageParam }) => musicService.search(keyword, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.length ? pages.length + 1 : undefined),
  });
  // Provider pages can repeat items; dedupe so grid keys + queue stay sane.
  React.useEffect(() => {
    const first = q.data?.pages?.[0];
    if (first?.length && !searching && genre === DEFAULT_MUSIC_GENRE) cacheSet('musicHome', first.slice(0, 30));
  }, [q.data, searching, genre]);
  useReconnect(online, () => q.refetch());
  const items = useMemo(() => {
    const seen = new Set<string>();
    const live = (q.data?.pages ?? []).flat();
    const source = live.length ? live : (!searching && genre === DEFAULT_MUSIC_GENRE ? cachedItems : []);
    return source.filter((m) => {
      if (seen.has(m.id)) return false;
      seen.add(m.id);
      return true;
    });
  }, [q.data, cachedItems, searching, genre]);

  const playFrom = (queue: MusicItem[], index: number) => {
    if (!queue.length) return;
    navigation.navigate('MusicPlayer', {
      queue: queue.slice(0, 100),
      index: Math.min(index, Math.min(queue.length, 100) - 1),
      queueTitle: queue === favorites ? 'Favorites'
        : queue === recent ? 'Recently Played'
        : searching ? `“${search}”` : genre,
    });
  };
  const openDetails = (m: MusicItem) =>
    navigation.navigate('Details', { id: m.id, title: m.title, downloadKind: 'music' });
  const toggleFavorite = async (m: MusicItem) => {
    setFavorites(await musicStore.toggleFavorite(m).catch(() => favorites));
  };
  const downloadMusic = async (m: MusicItem) => {
    if (downloadingId) return;
    setDownloadingId(m.id);
    try {
      const detail = await movieService.detail(m.id);
      showDialog('MaxMovies', await startDownload(
        { ...detail, title: detail.title || m.title, cover: m.cover || detail.cover },
        0, 0, 'music'));
    } catch {
      showDialog('MaxMovies', 'Download could not be started. Check your connection and retry.');
    } finally { setDownloadingId(null); }
  };
  const pickGenre = (g: string) => { setGenre(g); setText(''); setSearch(''); };

  const cardW = Math.floor((width - tokens.screenPad * 2 - tokens.railGap) / 2);

  const heartButton = (m: MusicItem, size = 34) => {
    const fav = favoriteIds.has(m.id);
    return (
      <Pressable hitSlop={8} onPress={() => toggleFavorite(m)}
        accessibilityRole="button"
        accessibilityLabel={fav ? `Remove ${m.title} from favorites` : `Add ${m.title} to favorites`}
        style={{
          width: size, height: size, borderRadius: size / 2, alignItems: 'center',
          justifyContent: 'center', backgroundColor: colors.badgeBg,
          borderWidth: 1, borderColor: colors.glassBorder,
        }}>
        <Ionicons name={fav ? 'heart' : 'heart-outline'} size={size * 0.52}
          color={fav ? colors.danger : '#fff'} />
      </Pressable>
    );
  };

  // Horizontal rail card (favorites / recently played).
  const railCard = (queue: MusicItem[]) => ({ item, index }: { item: MusicItem; index: number }) => (
    <PressableScale style={{ width: 118 }} onPress={() => playFrom(queue, index)}
      onLongPress={() => openDetails(item)} accessibilityLabel={item.title}>
      <View style={{
        width: 118, height: 118, borderRadius: tokens.radiusPoster, overflow: 'hidden',
        backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder,
      }}>
        {item.cover
          ? <CachedImage uri={item.cover} widthPx={280} recyclingKey={item.id} style={{ width: '100%', height: '100%' }} />
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="musical-notes-outline" size={30} color={colors.muted} /></View>}
        <RatingBadge rating={item.rating} style={{ position: 'absolute', top: 7, left: 7 }} />
        <View style={{ position: 'absolute', right: 6, bottom: 6 }}>{heartButton(item, 30)}</View>
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12.5, fontWeight: '700', marginTop: 7, lineHeight: 16 }}>
        {item.title}</Text>
      <Text numberOfLines={1} style={{ color: colors.muted, fontSize: tokens.type.meta, marginTop: 2 }}>
        {musicArtistLine(item)}</Text>
    </PressableScale>
  );

  const header = (
    <View>
      <ScreenHeader title="Music" subtitle="Tap to play • long-press for details" navigation={navigation} />
      {/* Search */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 9,
        marginHorizontal: tokens.screenPad, paddingHorizontal: 14,
        borderRadius: 14, backgroundColor: colors.glass,
        borderWidth: 1, borderColor: colors.glassBorder,
      }}>
        <Ionicons name="search" size={19} color={colors.muted} />
        <TextInput value={text} onChangeText={setText}
          placeholder="Search songs, artists…" placeholderTextColor={colors.muted}
          returnKeyType="search" autoCorrect={false}
          style={{ flex: 1, paddingVertical: 13, color: colors.text, fontSize: 15 }} />
        {text ? (
          <Pressable hitSlop={10} onPress={() => { setText(''); setSearch(''); }}
            accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {/* Genre chips */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: tokens.screenPad, paddingTop: 14, gap: 8 }}>
        {MUSIC_GENRES.map((g) => (
          <Chip key={g} label={g} active={!searching && genre === g} onPress={() => pickGenre(g)} />
        ))}
      </ScrollView>

      {!searching && favorites.length ? (
        <View>
          <SectionHeader title="Favorites" badge={`${favorites.length}`} />
          <FlatList horizontal data={favorites} keyExtractor={(i) => `fav-${i.id}`}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap }}
            renderItem={railCard(favorites)} />
        </View>
      ) : null}
      {!searching && !favorites.length ? (
        <Text style={{ color: colors.muted, fontSize: 12.5, paddingHorizontal: tokens.screenPad, marginTop: 16 }}>
          Tap the heart on any track to build your Favorites.</Text>
      ) : null}
      {!searching && recent.length ? (
        <View>
          <SectionHeader title="Recently Played" />
          <FlatList horizontal data={recent} keyExtractor={(i) => `recent-${i.id}`}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: tokens.railGap }}
            renderItem={railCard(recent)} />
        </View>
      ) : null}

      <SectionHeader title={searching ? `Results for “${search}”` : genre} />
    </View>
  );

  const gridCard = ({ item, index }: { item: MusicItem; index: number }) => (
    <PressableScale style={{ width: cardW, marginBottom: 18 }}
      onPress={() => playFrom(items, index)}
      onLongPress={() => openDetails(item)}
      accessibilityLabel={`Play ${item.title}`}>
      <View style={{
        width: cardW, height: cardW, borderRadius: tokens.radiusPoster, overflow: 'hidden',
        backgroundColor: colors.card, borderWidth: 1, borderColor: colors.glassBorder,
      }}>
        {item.cover
          ? <CachedImage uri={item.cover} widthPx={280} recyclingKey={item.id} style={{ width: '100%', height: '100%' }} />
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="musical-notes-outline" size={38} color={colors.muted} /></View>}
        <RatingBadge rating={item.rating} style={{ position: 'absolute', top: 8, left: 8 }} />
        <View style={{ position: 'absolute', top: 8, right: 8 }}>{heartButton(item)}</View>
        <View style={{
          position: 'absolute', left: 8, bottom: 8, width: 38, height: 38, borderRadius: 19,
          backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
        }}>
          <Ionicons name="play" size={19} color={colors.onAccent} style={{ marginLeft: 2 }} />
        </View>
        <Pressable hitSlop={8} disabled={downloadingId === item.id}
          onPress={() => downloadMusic(item)}
          accessibilityLabel={`Download ${item.title} for offline`}
          style={{
            position: 'absolute', right: 8, bottom: 8, width: 34, height: 34, borderRadius: 17,
            alignItems: 'center', justifyContent: 'center', backgroundColor: colors.badgeBg,
            borderWidth: 1, borderColor: colors.glassBorder,
          }}>
          <Ionicons name={downloadingId === item.id ? 'hourglass-outline' : 'download-outline'}
            size={18} color="#fff" />
        </Pressable>
      </View>
      <Text numberOfLines={2} style={{ color: colors.text, fontSize: 13.5, fontWeight: '700', marginTop: 8, lineHeight: 17 }}>
        {item.title}</Text>
      <Text numberOfLines={1} style={{ color: colors.accent, fontSize: 12, fontWeight: '600', marginTop: 2 }}>
        {musicArtistLine(item)}</Text>
      {musicMetaLine(item) ? (
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: tokens.type.meta, marginTop: 2 }}>
          {musicMetaLine(item)}</Text>
      ) : null}
    </PressableScale>
  );

  if (q.isLoading && !items.length) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: tokens.railGap, paddingHorizontal: tokens.screenPad }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i}>
              <Skeleton width={cardW} height={cardW} />
              <Skeleton width={cardW * 0.8} height={11} radius={5} style={{ marginTop: 8 }} />
              <Skeleton width={cardW * 0.55} height={10} radius={5} style={{ marginTop: 5 }} />
            </View>
          ))}
        </View>
      </View>
    );
  }
  if (q.isError && !items.length) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <OfflineBanner onRetry={() => q.refetch()}
          message={online === false
            ? 'No internet connection. Favorites and recently played above still open; new tracks need internet.'
            : "Music couldn't load right now. Tap Retry."} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        numColumns={2}
        columnWrapperStyle={{ gap: tokens.railGap, paddingHorizontal: tokens.screenPad }}
        ListHeaderComponent={<>{header}{online === false ? (
          <OfflineBanner message="No internet connection. Showing saved tracks." />
        ) : null}</>}
        renderItem={gridCard}
        onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage) q.fetchNextPage(); }}
        onEndReachedThreshold={0.6}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => q.refetch()} tintColor={colors.accent} />}
        ListEmptyComponent={
          <EmptyState icon="musical-notes-outline"
            message={searching
              ? `No music found for “${search}”. Try an artist or song name.`
              : `No ${genre} tracks returned right now.`}
            actionLabel={searching ? 'Clear search' : 'Retry'}
            onAction={searching ? () => { setText(''); setSearch(''); } : () => q.refetch()} />
        }
        ListFooterComponent={q.isFetchingNextPage ? (
          <View style={{ paddingVertical: 18, alignItems: 'center' }}>
            <ActivityIndicator color={colors.accent} />
            <Text style={{ color: colors.muted, marginTop: 8 }}>Loading more…</Text>
          </View>
        ) : <View style={{ height: 24 }} />}
      />
    </View>
  );
}
