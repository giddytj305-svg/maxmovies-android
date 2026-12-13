import React from 'react';
import { View, Text, Pressable, Image, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import type { Title } from '../types';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const { colors } = useTheme();
  return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" />
    <Text style={{ color: colors.muted, marginTop: 10 }}>{label}</Text></View>;
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { colors } = useTheme();
  return <View style={styles.center}>
    <Ionicons name="cloud-offline-outline" size={44} color={colors.muted} />
    <Text style={{ color: colors.text, marginTop: 10, textAlign: 'center', paddingHorizontal: 24 }}>{message}</Text>
    {onRetry ? <Pressable onPress={onRetry} style={[styles.btn, { backgroundColor: colors.accent }]}>
      <Text style={{ color: colors.onAccent, fontWeight: '700' }}>Retry</Text></Pressable> : null}
  </View>;
}
export function EmptyState({ message }: { message: string }) {
  const { colors } = useTheme();
  return <View style={styles.center}><Text style={{ color: colors.muted, textAlign: 'center', paddingHorizontal: 24 }}>{message}</Text></View>;
}
export function SkeletonRow() {
  const { colors } = useTheme();
  return <View style={{ flexDirection: 'row', paddingHorizontal: 16, gap: 12 }}>
    {[0,1,2,3].map((i) => <View key={i} style={{ width: 110, height: 165, borderRadius: 12, backgroundColor: colors.card }} />)}
  </View>;
}
export function PosterCard({ item, onPress, width = 110 }: { item: Title; onPress: () => void; width?: number }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} style={{ width }}>
      {item.cover ? <Image source={{ uri: item.cover }} style={{ width, height: width * 1.5, borderRadius: 12, backgroundColor: colors.card }} resizeMode="cover" />
        : <View style={{ width, height: width * 1.5, borderRadius: 12, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="film-outline" size={30} color={colors.muted} /></View>}
      <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12, fontWeight: '600', marginTop: 6 }}>{item.title}</Text>
      <Text style={{ color: colors.muted, fontSize: 11 }}>{[item.year, item.rating && item.rating !== '0' ? `★ ${item.rating}` : ''].filter(Boolean).join('  ')}</Text>
    </Pressable>
  );
}
export function SectionHeader({ title, onSeeAll }: { title: string; onSeeAll?: () => void }) {
  const { colors } = useTheme();
  return <View style={styles.sectionHeader}>
    <Text style={{ color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 }} numberOfLines={1}>{title}</Text>
    {onSeeAll ? <Pressable onPress={onSeeAll}><Text style={{ color: colors.accent, fontWeight: '700' }}>See All</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40 },
  btn: { marginTop: 14, paddingHorizontal: 22, paddingVertical: 10, borderRadius: 20 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginTop: 22, marginBottom: 10 },
});
