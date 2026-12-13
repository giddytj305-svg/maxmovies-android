import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../api/client';
import { API_BASE_URL, APP_NAME, DEVELOPER } from '../config';
import { colors } from '../theme';

export default function SettingsScreen() {
  const [status, setStatus] = useState('Not checked yet');
  const check = async () => {
    setStatus('Checking…');
    try { await api.health(); setStatus('API healthy ✓'); }
    catch (e: any) { setStatus(`API not reachable — sample data mode. (${e?.message ?? 'error'})`); }
  };
  useEffect(() => { check(); }, []);
  return (
    <ScrollView style={styles.screen}>
      <Text style={styles.heading}>Settings</Text>
      <View style={styles.card}>
        <Text style={styles.label}>App</Text><Text style={styles.value}>{APP_NAME} Android v1.0.0</Text>
        <Text style={styles.label}>Developer</Text><Text style={styles.value}>{DEVELOPER}</Text>
        <Text style={styles.label}>API Base URL</Text><Text style={styles.value}>{API_BASE_URL}</Text>
        <Text style={styles.muted}>Change this in src/config.ts — it is the only line you need to edit to go live.</Text>
        <Text style={styles.label}>API Status</Text><Text style={styles.value}>{status}</Text>
        <Pressable style={styles.btn} onPress={check}><Text style={styles.btnText}>Check API Health</Text></Pressable>
      </View>
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '900', marginBottom: 14 },
  card: { backgroundColor: colors.surface, borderRadius: 14, padding: 16, gap: 6 },
  label: { color: colors.muted, fontSize: 12, textTransform: 'uppercase', letterSpacing: 1, marginTop: 10 },
  value: { color: colors.text, fontWeight: '700' },
  muted: { color: colors.muted, lineHeight: 19 },
  btn: { backgroundColor: colors.accent, padding: 13, borderRadius: 10, alignItems: 'center', marginTop: 14 },
  btnText: { color: '#fff', fontWeight: '800' },
});
