import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, TextInput, ScrollView, RefreshControl, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { homeService } from '../api/homeService';
import { movieService } from '../api/movieService';
import { searchService } from '../api/searchService';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import {
  PosterCard, ErrorState, EmptyState, ScreenHeader, BrandHeader, Chip, Skeleton, SkeletonGrid,
  SearchResultRow, PressableScale,
} from '../components/ui';
import { store } from '../storage/store';
import type { Title } from '../types';

type TypeFilter = 'all' | 'movies' | 'series';
type SortMode = 'popular' | 'rating' | 'newest';

function useGridWidth() {
  const { width } = useWindowDimensions();
  return Math.floor((width - tokens.screenPad * 2 - tokens.railGap * 2) / 3);
}

function Grid({ data, navigation, onEndReached, refreshing, onRefresh, footer }: any) {
  const { colors } = useTheme();
  const cardWidth = useGridWidth();
  return <FlatList data={data} keyExtractor={(i: Title, idx: number) => `${i.id}-${idx}`} numColumns={3}
    style={{ backgroundColor: colors.bg }}
    contentContainerStyle={{ padding: tokens.screenPad, gap: 18, paddingBottom: 28 }}
    columnWrapperStyle={{ gap: tokens.railGap }} onEndReached={onEndReached} onEndReachedThreshold={0.5}
    ListFooterComponent={footer ?? null}
    refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.accent} /> : undefined}
    renderItem={({ item }: any) => <PosterCard item={item} width={cardWidth}
      onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />} />;
}

function genresOf(items: Title[]): string[] {
  const counts = new Map<string, number>();
  for (const i of items) {
    for (const g of (i.genre ?? '').split(/[,/]/).map((x) => x.trim()).filter(Boolean)) {
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([g]) => g);
}

export function CatalogScreen({ route, navigation }: any) {
  const kind = route.params.kind as 'movies' | 'series' | 'trending';
  const { colors } = useTheme();
  const cardWidth = useGridWidth();
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(kind === 'trending' ? 'all' : kind);
  const [genre, setGenre] = useState<string | null>(null);
  const [sort, setSort] = useState<SortMode>('popular');

  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home, enabled: kind !== 'trending' });
  const trending = useInfiniteQuery({
    queryKey: ['trendingPages'], enabled: kind === 'trending',
    queryFn: ({ pageParam }) => movieService.trending(pageParam, 20),
    initialPageParam: 1, getNextPageParam: (last, pages) => (last.length ? pages.length + 1 : undefined),
  });

  const baseItems = useMemo(() => {
    if (kind === 'trending') return (trending.data?.pages ?? []).flat();
    const seen = new Set<string>(); const out: Title[] = [];
    for (const s of home.data?.sections ?? []) for (const i of s.items ?? []) {
      if (!seen.has(i.id)) { seen.add(i.id); out.push(i); }
    }
    return out;
  }, [kind, home.data, trending.data]);

  const genreOptions = useMemo(() => genresOf(baseItems), [baseItems]);
  const items = useMemo(() => {
    let out = baseItems.filter((i) =>
      (typeFilter === 'all' || i.isSeries === (typeFilter === 'series')) &&
      (!genre || (i.genre ?? '').toLowerCase().includes(genre.toLowerCase())));
    if (sort === 'rating') out = [...out].sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
    if (sort === 'newest') out = [...out].sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
    return out;
  }, [baseItems, typeFilter, genre, sort]);

  const q = kind === 'trending' ? trending : home;
  const isTab = route.name === 'Movies';
  const title = kind === 'trending' ? 'Trending' : kind === 'series' ? 'Series' : 'Movies';
  const subtitle = kind === 'trending' ? 'Movies & series • updated today' : 'Browse movies & series';
  const clearFilters = () => { setTypeFilter(kind === 'trending' ? 'all' : kind); setGenre(null); setSort('popular'); };

  const header = <ScreenHeader title={title} subtitle={subtitle} navigation={navigation} showBack={!isTab} />;

  if (q.isLoading) return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: tokens.screenPad, paddingVertical: 12 }}>
        {[64, 84, 84, 76].map((w, i) => <Skeleton key={i} width={w} height={38} radius={999} />)}
      </View>
      <SkeletonGrid cardWidth={cardWidth} />
    </View>
  );
  if (q.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}>{header}
    <ErrorState message="Could not load this page." onRetry={() => q.refetch()} /></View>;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      {/* Filters: type + genre (derived from loaded titles), then sort. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: 9, paddingVertical: 10 }}>
        {([['all', 'All'], ['movies', 'Movies'], ['series', 'Series']] as [TypeFilter, string][]).map(([v, label]) => (
          <Chip key={v} label={label} active={typeFilter === v} onPress={() => setTypeFilter(v)} />
        ))}
        {genreOptions.map((g) => (
          <Chip key={g} label={g} active={genre === g} onPress={() => setGenre(genre === g ? null : g)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: tokens.screenPad, gap: 9, paddingBottom: 4 }}>
        {([['popular', 'Popular'], ['rating', 'Top rated'], ['newest', 'Newest']] as [SortMode, string][]).map(([v, label]) => (
          <Chip key={v} label={label} icon={v === 'rating' ? 'star' : v === 'newest' ? 'calendar-outline' : 'flame-outline'}
            active={sort === v} onPress={() => setSort(v)} />
        ))}
      </ScrollView>
      {!items.length
        ? <EmptyState icon="filter-outline"
            message={baseItems.length ? 'No titles match these filters.' : 'Nothing available here right now.'}
            actionLabel={baseItems.length ? 'Clear filters' : undefined}
            onAction={baseItems.length ? clearFilters : undefined} />
        : <Grid data={items} navigation={navigation} refreshing={q.isRefetching} onRefresh={() => q.refetch()}
            onEndReached={kind === 'trending' ? () => trending.hasNextPage && trending.fetchNextPage() : undefined}
            footer={kind === 'trending' && trending.isFetchingNextPage
              ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} /> : null} />}
    </View>
  );
}

export function SectionListScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const cardWidth = useGridWidth();
  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home });
  const section = (home.data?.sections ?? []).find((s) => s.title === route.params.sectionTitle);
  const items = /black.*shows?|must[- ]?watch/i.test(route.params.sectionTitle ?? '') ? [] : (home.data?.sections ?? []).filter((s) => s.title === route.params.sectionTitle).flatMap((s) => s.items ?? []);
  const header = <ScreenHeader title={route.params.sectionTitle} subtitle="From the MaxMovies catalogue" navigation={navigation} showBack />;
  if (home.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}>{header}<SkeletonGrid cardWidth={cardWidth} /></View>;
  if (!items.length) return <View style={{ flex: 1, backgroundColor: colors.bg }}>{header}
    <EmptyState message="This section is empty right now." /></View>;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      {section?.comingSoon ? (
        <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 12, paddingHorizontal: tokens.screenPad, paddingTop: 12 }}>
          COMING SOON
        </Text>
      ) : null}
      <Grid data={items} navigation={navigation} refreshing={home.isRefetching} onRefresh={() => home.refetch()} />
    </View>
  );
}

export function SearchScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const [keyword, setKeyword] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { store.getRecentSearches().then(setRecent).catch(() => {}); }, []);
  useEffect(() => { const t = setTimeout(() => setKeyword(text.trim()), 500); return () => clearTimeout(t); }, [text]);

  const search = useInfiniteQuery({
    queryKey: ['search', keyword], enabled: keyword.length > 1,
    queryFn: ({ pageParam }) => searchService.search(keyword, pageParam, 20),
    initialPageParam: 1, getNextPageParam: (last, pages) => (last.length ? pages.length + 1 : undefined),
  });
  const popular = useQuery({ queryKey: ['trending', 1], queryFn: () => movieService.trending(1, 20) });
  const items = (search.data?.pages ?? []).flat();

  // Remember searches that actually returned something.
  useEffect(() => {
    if (keyword.length > 1 && items.length) {
      store.addRecentSearch(keyword).then(setRecent).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, items.length > 0]);

  const runSearch = (term: string) => { setText(term); setKeyword(term.trim()); };
  const searching = keyword.length > 1;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BrandHeader navigation={navigation} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: tokens.screenPad, paddingTop: 14 }}>
        <PressableScale onPress={() => navigation.goBack()} accessibilityLabel="Back"
          style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}>
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontSize: tokens.type.screenTitle, fontWeight: '900' }}>Search</Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>Find movies, series, music & novels</Text>
        </View>
      </View>

      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 10, margin: tokens.screenPad,
        paddingHorizontal: 16, paddingVertical: 4, borderRadius: 999,
        backgroundColor: colors.glass, borderWidth: 1,
        borderColor: searching ? colors.accent : colors.glassBorder,
      }}>
        <Ionicons name="search" size={19} color={colors.muted} />
        <TextInput value={text} onChangeText={setText} placeholder="Movies, series, music…"
          placeholderTextColor={colors.muted} autoFocus returnKeyType="search"
          onSubmitEditing={() => runSearch(text)}
          style={{ flex: 1, paddingVertical: 12, color: colors.text, fontSize: 15 }} />
        {text ? (
          <PressableScale onPress={() => { setText(''); setKeyword(''); }} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </PressableScale>
        ) : null}
      </View>

      {!searching ? (
        <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
          {recent.length ? <>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: tokens.screenPad, marginTop: 6 }}>
              <Text style={{ color: colors.text, fontSize: 17, fontWeight: '900', flex: 1 }}>Recent searches</Text>
              <PressableScale hitSlop={8} onPress={() => { store.clearRecentSearches(); setRecent([]); }}>
                <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>Clear</Text>
              </PressableScale>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, padding: tokens.screenPad }}>
              {recent.map((r) => <Chip key={r} label={r} icon="time-outline" onPress={() => runSearch(r)} />)}
            </View>
          </> : null}
          {popular.data?.length ? <>
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: '900', paddingHorizontal: tokens.screenPad, marginTop: 10 }}>
              Popular right now
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, padding: tokens.screenPad }}>
              {popular.data.slice(0, 8).map((t) => (
                <Chip key={t.id} label={t.title} icon="flame-outline" onPress={() => runSearch(t.title)} />
              ))}
            </View>
          </> : null}
          {!recent.length && !popular.data?.length
            ? <EmptyState icon="search-outline" message="Type at least 2 characters to search MaxMovies." /> : null}
        </ScrollView>
      ) : search.isLoading ? (
        <View style={{ paddingHorizontal: tokens.screenPad, gap: 11 }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 13, padding: 11, borderRadius: tokens.radiusCard,
              backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
              <Skeleton width={54} height={78} radius={10} />
              <View style={{ flex: 1, gap: 8, paddingTop: 4 }}>
                <Skeleton width="75%" height={15} radius={5} />
                <Skeleton width="45%" height={12} radius={5} />
                <Skeleton width={72} height={26} radius={999} />
              </View>
            </View>
          ))}
        </View>
      ) : search.isError ? (
        <ErrorState message="Search failed. Check your connection and try again." onRetry={() => search.refetch()} />
      ) : !items.length ? (
        <EmptyState icon="search-outline"
          message={`No exact match for “${keyword}”. Try another spelling or a shorter title.`}
          actionLabel="Clear search" onAction={() => { setText(''); setKeyword(''); }} />
      ) : (
        <FlatList data={items} keyExtractor={(i, idx) => `${i.id}-${idx}`}
          contentContainerStyle={{ paddingBottom: 28 }}
          onEndReached={() => search.hasNextPage && search.fetchNextPage()} onEndReachedThreshold={0.5}
          refreshControl={<RefreshControl refreshing={search.isRefetching} onRefresh={() => search.refetch()} tintColor={colors.accent} />}
          ListHeaderComponent={
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: '900', paddingHorizontal: tokens.screenPad, marginBottom: 12 }}>
              Top results
            </Text>}
          ListFooterComponent={
            <View>
              {search.isFetchingNextPage
                ? <ActivityIndicator color={colors.accent} style={{ marginVertical: 14 }} /> : null}
              {/* Search falls back to closest catalogue matches instead of
                  returning empty — say so honestly instead of faking a
                  "no results" state. */}
              <View style={{ marginHorizontal: tokens.screenPad, marginTop: 8, padding: 16, borderRadius: tokens.radiusCard,
                backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
                <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>Can't find it?</Text>
                <Text style={{ color: colors.muted, marginTop: 4, lineHeight: 19 }}>
                  Showing closest matches from the catalogue for “{keyword}”. Try the exact title if it's not here.
                </Text>
              </View>
            </View>}
          renderItem={({ item }) => (
            <SearchResultRow item={item}
              onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />
          )} />
      )}
    </View>
  );
}
