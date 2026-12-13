import React, { useMemo, useState } from 'react';
import { View, Text, FlatList, TextInput, Pressable, RefreshControl } from 'react-native';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { homeService } from '../api/homeService';
import { movieService } from '../api/movieService';
import { searchService } from '../api/searchService';
import { useTheme } from '../context/ThemeContext';
import { PosterCard, Loading, ErrorState, EmptyState } from '../components/ui';
import type { Title } from '../types';

function Grid({ data, navigation, onEndReached, refreshing, onRefresh }: any) {
  const { colors } = useTheme();
  return <FlatList data={data} keyExtractor={(i: Title, idx: number) => `${i.id}-${idx}`} numColumns={3}
    style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, gap: 18 }}
    columnWrapperStyle={{ gap: 12 }} onEndReached={onEndReached} onEndReachedThreshold={0.5}
    refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.accent} /> : undefined}
    renderItem={({ item }: any) => <PosterCard item={item} width={104}
      onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />} />;
}

export function CatalogScreen({ route, navigation }: any) {
  const kind = route.params.kind as 'movies' | 'series' | 'trending';
  const { colors } = useTheme();
  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home, enabled: kind !== 'trending' });
  const trending = useInfiniteQuery({
    queryKey: ['trendingPages'], enabled: kind === 'trending',
    queryFn: ({ pageParam }) => movieService.trending(pageParam, 20),
    initialPageParam: 1, getNextPageParam: (last, pages) => (last.length ? pages.length + 1 : undefined),
  });
  const items = useMemo(() => {
    if (kind === 'trending') return (trending.data?.pages ?? []).flat();
    const seen = new Set<string>(); const out: Title[] = [];
    for (const s of home.data?.sections ?? []) for (const i of s.items ?? []) {
      if (i.isSeries === (kind === 'series') && !seen.has(i.id)) { seen.add(i.id); out.push(i); }
    }
    return out;
  }, [kind, home.data, trending.data]);
  const q = kind === 'trending' ? trending : home;
  if (q.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading /></View>;
  if (q.isError) return <View style={{ flex: 1, backgroundColor: colors.bg }}><ErrorState message="Could not load this page." onRetry={() => q.refetch()} /></View>;
  if (!items.length) return <View style={{ flex: 1, backgroundColor: colors.bg }}><EmptyState message="Nothing available here right now." /></View>;
  return <Grid data={items} navigation={navigation} refreshing={q.isRefetching} onRefresh={() => q.refetch()}
    onEndReached={kind === 'trending' ? () => trending.hasNextPage && trending.fetchNextPage() : undefined} />;
}

export function SectionListScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home });
  const items = (home.data?.sections ?? []).filter((s) => s.title === route.params.sectionTitle).flatMap((s) => s.items ?? []);
  if (home.isLoading) return <View style={{ flex: 1, backgroundColor: colors.bg }}><Loading /></View>;
  if (!items.length) return <View style={{ flex: 1, backgroundColor: colors.bg }}><EmptyState message="This section is empty right now." /></View>;
  return <Grid data={items} navigation={navigation} refreshing={home.isRefetching} onRefresh={() => home.refetch()} />;
}

export function SearchScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const [keyword, setKeyword] = useState('');
  React.useEffect(() => { const t = setTimeout(() => setKeyword(text.trim()), 500); return () => clearTimeout(t); }, [text]);
  const search = useInfiniteQuery({
    queryKey: ['search', keyword], enabled: keyword.length > 1,
    queryFn: ({ pageParam }) => searchService.search(keyword, pageParam, 20),
    initialPageParam: 1, getNextPageParam: (last, pages) => (last.length ? pages.length + 1 : undefined),
  });
  const items = (search.data?.pages ?? []).flat();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 52 }}>
      <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900', paddingHorizontal: 16 }}>Search</Text>
      <TextInput value={text} onChangeText={setText} placeholder="Movies, series, music…"
        placeholderTextColor={colors.muted} autoFocus returnKeyType="search"
        style={{ margin: 16, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 14,
          backgroundColor: colors.card, color: colors.text, borderWidth: 1, borderColor: colors.border }} />
      {keyword.length <= 1 ? <EmptyState message="Type at least 2 characters to search MaxMovies." />
        : search.isLoading ? <Loading label={`Searching “${keyword}”…`} />
        : search.isError ? <ErrorState message="Search failed. Try again." onRetry={() => search.refetch()} />
        : !items.length ? <EmptyState message={`No results for “${keyword}”.`} />
        : <Grid data={items} navigation={navigation} refreshing={search.isRefetching} onRefresh={() => search.refetch()}
            onEndReached={() => search.hasNextPage && search.fetchNextPage()} />}
    </View>
  );
}
