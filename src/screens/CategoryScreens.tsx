import React, { useMemo, useState } from 'react';
import { View, Text, FlatList, Pressable, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { homeService } from '../api/homeService';
import { hollywoodService } from '../api/hollywoodService';
import { useTheme } from '../context/ThemeContext';
import { tokens } from '../theme';
import { PosterCard, ErrorState, EmptyState, Chip, SkeletonGrid, PressableScale } from '../components/ui';
import type { Title } from '../types';

// Category screens (2026-12-18 audit): the Cinemax home payload carries
// ~33 sections but Home only renders the first 12 rails, so later real
// categories (Action Movies, New Releases, Horror Movies, Romantic
// Movie, Must-watch Black Shows, ...) were unreachable. Categories
// lists every API section; Hollywood is the verified-US filter (see
// hollywoodService — real detail-country data, no mock titles).

/** Server section titles sometimes carry emojis; Max wants symbols only. */
export function cleanSectionTitle(raw?: string): string {
  return String(raw ?? '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
}

function useGridWidth() {
  const { width } = useWindowDimensions();
  return Math.floor((width - tokens.screenPad * 2 - tokens.railGap * 2) / 3);
}

function Header({ title, subtitle, navigation }: any) {
  const { colors } = useTheme();
  return (
    <View style={{ paddingHorizontal: tokens.screenPad, paddingTop: 48, paddingBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <PressableScale onPress={() => navigation.goBack()} accessibilityLabel="Back"
          style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
          <Ionicons name="arrow-back" size={21} color={colors.text} />
        </PressableScale>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900' }}>{title}</Text>
          {subtitle ? <Text style={{ color: colors.muted, fontSize: 12.5, marginTop: 2 }}>{subtitle}</Text> : null}
        </View>
      </View>
    </View>
  );
}

type TypeFilter = 'all' | 'movies' | 'series';

export function HollywoodScreen({ navigation }: any) {
  const { colors } = useTheme();
  const cardWidth = useGridWidth();
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const q = useQuery({ queryKey: ['hollywood'], queryFn: hollywoodService.hollywood, staleTime: 30 * 60 * 1000 });
  const items = useMemo(() => (q.data ?? []).filter((i) =>
    typeFilter === 'all' || i.isSeries === (typeFilter === 'series')), [q.data, typeFilter]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Header title="Hollywood" subtitle="US movies & series from the catalog" navigation={navigation} />
      <View style={{ flexDirection: 'row', gap: 9, paddingHorizontal: tokens.screenPad, paddingVertical: 10 }}>
        {([['all', 'All'], ['movies', 'Movies'], ['series', 'Series']] as [TypeFilter, string][]).map(([v, label]) => (
          <Chip key={v} label={label} active={typeFilter === v} onPress={() => setTypeFilter(v)} />
        ))}
      </View>
      {q.isLoading ? <SkeletonGrid cardWidth={cardWidth} />
        : q.isError ? <ErrorState message="Could not load Hollywood titles." onRetry={() => q.refetch()} />
        : !items.length ? <EmptyState message="No Hollywood titles verified right now. Pull back later." />
        : (
          <FlatList data={items} keyExtractor={(i: Title, idx: number) => `${i.id}-${idx}`} numColumns={3}
            contentContainerStyle={{ padding: tokens.screenPad, gap: 18, paddingBottom: 28 }}
            columnWrapperStyle={{ gap: tokens.railGap }}
            renderItem={({ item }: any) => <PosterCard item={item} width={cardWidth}
              onPress={() => navigation.navigate('Details', { id: item.id, title: item.title })} />} />
        )}
    </View>
  );
}

export function CategoriesScreen({ navigation }: any) {
  const { colors } = useTheme();
  const cardWidth = useGridWidth();
  const home = useQuery({ queryKey: ['home'], queryFn: homeService.home });
  const categories = useMemo(() => {
    const map = new Map<string, { title: string; rawTitle: string; count: number; comingSoon: boolean }>();
    for (const s of home.data?.sections ?? []) {
      if (!s.items?.length || /short\s*drama/i.test(s.title ?? '')) continue;
      const title = cleanSectionTitle(s.title);
      if (!title) continue;
      const prev = map.get(title);
      if (prev) { prev.count += s.items.length; prev.comingSoon = prev.comingSoon || !!s.comingSoon; }
      else map.set(title, { title, rawTitle: s.title, count: s.items.length, comingSoon: !!s.comingSoon });
    }
    return [...map.values()];
  }, [home.data]);

  const row = (icon: string, title: string, subtitle: string, onPress: () => void, badge?: string) => (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 14,
      paddingHorizontal: 16, paddingVertical: 15, borderRadius: 16, marginBottom: 10,
      backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
      <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.accentSoft }}>
        <Ionicons name={icon as any} size={20} color={colors.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontSize: 15.5, fontWeight: '800' }}>{title}</Text>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{subtitle}</Text>
      </View>
      {badge ? <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '900' }}>{badge}</Text> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Header title="Categories" subtitle="Every category in the catalog" navigation={navigation} />
      {home.isLoading ? <SkeletonGrid cardWidth={cardWidth} />
        : home.isError ? <ErrorState message="Could not load categories." onRetry={() => home.refetch()} />
        : (
          <FlatList data={categories} keyExtractor={(c) => c.title}
            contentContainerStyle={{ padding: tokens.screenPad, paddingBottom: 28 }}
            ListHeaderComponent={row('film', 'Hollywood', 'US movies & series', () => navigation.navigate('Hollywood'))}
            renderItem={({ item }) => row('albums-outline', item.title, `${item.count} titles`,
              () => navigation.navigate('SectionList', { sectionTitle: item.rawTitle }),
              item.comingSoon ? 'COMING SOON' : undefined)} />
        )}
    </View>
  );
}
