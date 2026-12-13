import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';
import type { TitleItem } from '../types';

export function TitleCard({ item, onPress, width = 128 }: { item: TitleItem; onPress: () => void; width?: number }) {
  const uri = item.cover || item.poster;
  return (
    <Pressable onPress={onPress} style={[styles.card, { width }]}>
      {uri ? <Image source={{ uri }} style={[styles.poster, { width, height: width * 1.45 }]} resizeMode="cover" />
        : <View style={[styles.poster, styles.placeholder, { width, height: width * 1.45 }]}><Text style={styles.big}>M</Text></View>}
      <Text numberOfLines={2} style={styles.title}>{item.title}</Text>
      <Text style={styles.meta}>{[item.year, item.rating ? `★ ${item.rating}` : '', item.isSeries ? 'Series' : 'Movie'].filter(Boolean).join('  ·  ')}</Text>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  card: { marginRight: 12 },
  poster: { borderRadius: 10, backgroundColor: colors.card },
  placeholder: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
  big: { color: colors.accent, fontSize: 42, fontWeight: '800' },
  title: { color: colors.text, fontSize: 13, fontWeight: '600', marginTop: 6 },
  meta: { color: colors.muted, fontSize: 11, marginTop: 2 },
});
