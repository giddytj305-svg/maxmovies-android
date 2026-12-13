import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api/client';
import { TitleCard } from '../components/TitleCard';
import { colors } from '../theme';
import type { HomeData, TitleItem } from '../types';

export default function HomeScreen({ navigation }: any) {
  const [data, setData] = useState<HomeData | null>(null);
  const [trending, setTrending] = useState<TitleItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const load = async () => {
    const [home, trend] = await Promise.all([api.home(), api.trending()]);
    setData(home); setTrending(trend);
  };
  useEffect(() => { load(); }, []);
  const open = (item: TitleItem) => navigation.navigate('Details', { item });
  if (!data) return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /><Text style={styles.muted}>Loading MaxMovies…</Text></View>;
  const hero = data.hero[0];
  return (
    <ScrollView style={styles.screen} refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.accent} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Text style={styles.logo}>MAX<Text style={{ color: colors.accent }}>MOVIES</Text></Text>
      {hero && (
        <Pressable onPress={() => open(hero)} style={styles.hero}>
          {hero.backdrop || hero.cover ? <Image source={{ uri: hero.backdrop || hero.cover }} style={styles.heroImg} resizeMode="cover" /> : <View style={[styles.heroImg, styles.placeholder]}><Text style={styles.big}>M</Text></View>}
          <View style={styles.heroOverlay}>
            <Text style={styles.heroTitle} numberOfLines={2}>{hero.title}</Text>
            <Text style={styles.muted}>{[hero.year, hero.rating ? `★ ${hero.rating}` : ''].filter(Boolean).join('  ·  ')}</Text>
            <View style={styles.playBtn}><Text style={styles.playText}>▶  Watch Now</Text></View>
          </View>
        </Pressable>
      )}
      <Row title="Trending Now" items={trending} onOpen={open} />
      {data.sections.map((s, i) => <Row key={`${s.title}-${i}`} title={s.title} items={s.items} onOpen={open} />)}
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}
function Row({ title, items, onOpen }: { title: string; items: TitleItem[]; onOpen: (i: TitleItem) => void }) {
  if (!items.length) return null;
  return (
    <View style={styles.row}>
      <Text style={styles.rowTitle}>{title}</Text>
      <FlatList horizontal data={items} keyExtractor={(i, idx) => `${i.id}-${idx}`} showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16 }} renderItem={({ item }) => <TitleCard item={item} onPress={() => onOpen(item)} />} />
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 12 },
  logo: { color: colors.text, fontSize: 24, fontWeight: '900', letterSpacing: 1, padding: 16, paddingBottom: 8 },
  hero: { marginHorizontal: 16, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.card },
  heroImg: { width: '100%', height: 230 },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  big: { color: colors.accent, fontSize: 64, fontWeight: '900' },
  heroOverlay: { padding: 16, gap: 6 },
  heroTitle: { color: colors.text, fontSize: 22, fontWeight: '800' },
  muted: { color: colors.muted },
  playBtn: { backgroundColor: colors.accent, alignSelf: 'flex-start', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8, marginTop: 6 },
  playText: { color: '#fff', fontWeight: '800' },
  row: { marginTop: 22 },
  rowTitle: { color: colors.text, fontSize: 17, fontWeight: '800', paddingHorizontal: 16, marginBottom: 10 },
});
