import React, { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as FileSystem from 'expo-file-system';
import { store } from '../storage/store';
import { colors } from '../theme';
import type { DownloadRecord } from '../types';

export default function DownloadsScreen({ navigation }: any) {
  const [items, setItems] = useState<DownloadRecord[]>([]);
  useFocusEffect(useCallback(() => { store.getDownloads().then(setItems); }, []));
  const remove = async (rec: DownloadRecord) => {
    if (rec.localUri) { try { await FileSystem.deleteAsync(rec.localUri, { idempotent: true }); } catch {} }
    const next = items.filter((d) => d.id !== rec.id);
    setItems(next); await store.saveDownloads(next);
  };
  return (
    <View style={styles.screen}>
      <Text style={styles.heading}>Downloads</Text>
      <FlatList data={items} keyExtractor={(d) => d.id}
        ListEmptyComponent={<Text style={styles.muted}>No downloads yet. Open a title and tap Download for offline viewing.</Text>}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.muted}>{[item.quality, item.status, item.size ? `${(item.size / 1048576).toFixed(0)} MB` : ''].filter(Boolean).join('  ·  ')}</Text>
            </View>
            {item.status === 'done' && item.localUri && (
              <Pressable style={styles.btn} onPress={() => navigation.navigate('Player', { item: { id: item.id, title: item.title }, localUri: item.localUri })}>
                <Text style={styles.btnText}>▶ Play</Text>
              </Pressable>
            )}
            <Pressable style={styles.btn} onPress={() => Alert.alert('Delete download?', item.title, [{ text: 'Cancel' }, { text: 'Delete', style: 'destructive', onPress: () => remove(item) }])}>
              <Text style={[styles.btnText, { color: colors.danger }]}>Delete</Text>
            </Pressable>
          </View>
        )} />
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '900', marginBottom: 14 },
  muted: { color: colors.muted },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, padding: 14, borderRadius: 12, marginBottom: 10 },
  title: { color: colors.text, fontWeight: '700' },
  btn: { backgroundColor: colors.card, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8 },
  btnText: { color: colors.accent, fontWeight: '800' },
});
