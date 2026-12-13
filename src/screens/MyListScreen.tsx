import React, { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { TitleCard } from '../components/TitleCard';
import { store } from '../storage/store';
import { colors } from '../theme';
import type { TitleItem } from '../types';

export default function MyListScreen({ navigation }: any) {
  const [items, setItems] = useState<TitleItem[]>([]);
  useFocusEffect(useCallback(() => { store.getMyList().then(setItems); }, []));
  return (
    <View style={styles.screen}>
      <Text style={styles.heading}>My List</Text>
      <FlatList data={items} numColumns={3} keyExtractor={(i) => i.id} contentContainerStyle={styles.grid}
        ListEmptyComponent={<Text style={styles.muted}>Nothing saved yet. Tap “+ My List” on any title.</Text>}
        renderItem={({ item }) => <TitleCard item={item} width={104} onPress={() => navigation.navigate('Details', { item })} />} />
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '900', marginBottom: 14 },
  grid: { gap: 14 },
  muted: { color: colors.muted, textAlign: 'center', marginTop: 32 },
});
