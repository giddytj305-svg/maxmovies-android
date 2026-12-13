import React, { useMemo } from 'react';
import { View, Text, ScrollView, Pressable, Image, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { movieService } from '../api/movieService';
import { searchService } from '../api/searchService';
import { useTheme } from '../context/ThemeContext';
import { Loading, ErrorState, EmptyState } from '../components/ui';
import type { CastMember, Title } from '../types';

export function staffRoleLabel(member: CastMember): string {
  if (member.staffType === 1) return 'Actor';
  if (member.staffType === 2) return 'Director';
  if (member.staffType === 3) return 'Writer';
  return member.character || '';
}

/**
 * Filmography, verified — no invented endpoints.
 * Live probe (2026-12-14): moviebox.search {keyword: cast name} returns a MIX
 * of that person's real titles and unrelated title-word matches (e.g.
 * "Lili Reinhart" -> Riverdale, Hal & Harper, Chemical Hearts, but also
 * "White Lily", "Assault Lily"). So candidates are verified one by one via
 * moviebox.detail: a title only counts if its cast list contains this
 * staffId. Unverified search hits are never shown as filmography.
 */
async function verifiedFilmography(member: CastMember, excludeId?: string): Promise<Title[]> {
  const candidates = await searchService.search(member.name, 1, 20);
  const seen = new Set<string>();
  const unique = candidates.filter((t) => {
    if (!t?.id || t.id === excludeId || seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  }).slice(0, 20);
  const verified: Title[] = [];
  for (let i = 0; i < unique.length; i += 6) {
    const batch = unique.slice(i, i + 6);
    const results = await Promise.allSettled(batch.map((t) => movieService.detail(t.id)));
    results.forEach((r, j) => {
      if (r.status !== 'fulfilled') return;
      const cast = r.value?.cast ?? [];
      if (cast.some((c) => String(c.staffId) === String(member.staffId))) verified.push(batch[j]);
    });
  }
  return verified;
}

export default function CastProfileScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const member: CastMember = route.params.member;
  const fromTitleId: string | undefined = route.params.fromTitleId;
  const fromTitle: string | undefined = route.params.fromTitle;
  const role = staffRoleLabel(member);

  const filmography = useQuery({
    queryKey: ['filmography', member.staffId, member.name, fromTitleId],
    queryFn: () => verifiedFilmography(member, fromTitleId),
    staleTime: 30 * 60 * 1000,
  });
  const titles = useMemo(() => filmography.data ?? [], [filmography.data]);
  const colW = (width - 16 * 2 - 12 * 2) / 3;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 32 }}>
      <View>
        {member.avatar ? (
          <Image source={{ uri: member.avatar }} resizeMode="cover"
            style={{ width: '100%', height: Math.min(width * 1.15, 520), backgroundColor: colors.card }} />
        ) : (
          <View style={{ width: '100%', height: 320, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="person-outline" size={90} color={colors.muted} />
          </View>
        )}
        {/* gradient-like fade into the page background */}
        <View pointerEvents="none" style={[styles.fade, { backgroundColor: colors.bg }]} />
        <View pointerEvents="none" style={[styles.fade2, { backgroundColor: colors.bg }]} />
        <Pressable onPress={() => navigation.goBack()} style={styles.back} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </Pressable>
      </View>

      <View style={{ paddingHorizontal: 16, marginTop: -34 }}>
        <Text style={{ color: colors.text, fontSize: 30, fontWeight: '900' }}>{member.name}</Text>
        <Text style={{ color: colors.muted, marginTop: 5, fontSize: 14 }}>
          {[role, member.character && member.character !== role ? `as ${member.character}` : '',
            fromTitle ? `in ${fromTitle}` : ''].filter(Boolean).join('  •  ')}
        </Text>
      </View>

      <Text style={[styles.heading, { color: colors.text }]}>Filmography</Text>
      <Text style={{ color: colors.muted, paddingHorizontal: 16, marginBottom: 14, fontSize: 12 }}>
        Titles verified from cast credits for {member.name}.
      </Text>

      {filmography.isLoading ? <Loading label={`Finding titles with ${member.name}…`} />
        : filmography.isError ? <ErrorState message="Could not load filmography." onRetry={() => filmography.refetch()} />
        : !titles.length ? <EmptyState message={`No other verified titles found for ${member.name} in the catalogue right now.`} />
        : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16 }}>
            {titles.map((t) => (
              <Pressable key={t.id} style={{ width: colW }}
                onPress={() => navigation.push('Details', { id: t.id, title: t.title })}>
                {t.cover ? <Image source={{ uri: t.cover }} resizeMode="cover"
                  style={{ width: colW, height: colW * 1.5, borderRadius: 12, backgroundColor: colors.card }} />
                  : <View style={{ width: colW, height: colW * 1.5, borderRadius: 12, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="film-outline" size={28} color={colors.muted} /></View>}
                <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12, fontWeight: '600', marginTop: 6 }}>{t.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 11 }}>
                  {[t.year, t.isSeries ? 'Series' : 'Movie',
                    t.rating && t.rating !== '0' ? `★ ${t.rating}` : ''].filter(Boolean).join('  •  ')}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  back: { position: 'absolute', top: 48, left: 16, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 20, padding: 8 },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 90, opacity: 0.55 },
  fade2: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 44, opacity: 0.85 },
  heading: { fontSize: 20, fontWeight: '900', marginTop: 26, marginBottom: 4, paddingHorizontal: 16 },
});
