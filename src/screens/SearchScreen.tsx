import React, { useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../api/client';
import { TitleCard } from '../components/TitleCard';
import { colors } from '../theme';
import type { TitleItem } from '../types';

export default function SearchScreen({ navigation }: any) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TitleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const run = async () => {
    if (!query.trim()) return;
    setLoading(true); setSearched(true);
    setResults(await api.search(query.trim()));
    setLoading(false);
  };
  return (
    <View style={styles.screen}>
      <Text style={styles.heading}>Search</Text>
      <TextInput value={query} onChangeText={setQuery} onSubmitEditing={run} returnKeyType="search"
        placeholder="Search movies & series…" placeholderTextColor={colors.muted} style={styles.input} />
      {loading ? <ActivityIndicator color={colors.accent} style={{ marginTop: 32 }} />
        : <FlatList data={results} numColumns={3} keyExtractor={(i, idx) => `${i.id}-${idx}`}
            contentContainerStyle={styles.grid}
            ListEmptyComponent={<Text style={styles.muted}>{searched ? 'No results. Try another title.' : 'Type a title and press search.'}</Text>}
            renderItem={({ item }) => <TitleCard item={item} width={104} onPress={() => navigation.navigate('Details', { item })} />} />}
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '900', marginBottom: 14 },
  input: { backgroundColor: colors.surface, color: colors.text, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, borderWidth: 1, borderColor: colors.border, fontSize: 16 },
  grid: { paddingTop: 18, gap: 14 },
  muted: { color: colors.muted, textAlign: 'center', marginTop: 32 },
});
