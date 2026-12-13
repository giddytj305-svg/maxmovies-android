import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Image, Alert, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import { EmptyState, PosterCard } from '../components/ui';
import { store } from '../storage/store';
import { cancelDownload, deleteDownload, onDownloadsChanged, pauseDownload, resumeDownload } from '../storage/downloads';
import { updateService, currentVersion } from '../api/updateService';
import type { Title, ProgressEntry, DownloadRecord } from '../types';
import type { ThemeMode } from '../theme';

export function MyListScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [items, setItems] = useState<Title[]>([]);
  useFocusEffect(useCallback(() => { store.getMyList().then(setItems); }, []));
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 56 }}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900', marginBottom: 14 }}>My List</Text>
      {!items.length ? <EmptyState message="Your list is empty. Tap + My List on any movie or series to save it here." />
        : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {items.map((i) => <PosterCard key={i.id} item={i} width={104}
              onPress={() => navigation.navigate('Details', { id: i.id, title: i.title })} />)}
          </View>}
    </ScrollView>
  );
}

export function HistoryScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [history, setHistory] = useState<ProgressEntry[]>([]);
  const load = useCallback(() => { store.getHistory().then(setHistory); }, []);
  useFocusEffect(load);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 56 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900' }}>Watch History</Text>
        {history.length ? <Pressable onPress={() => Alert.alert('Clear history?', 'This also clears Continue Watching.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Clear', style: 'destructive', onPress: async () => { await store.clearHistory(); load(); } },
        ])}><Text style={{ color: colors.danger, fontWeight: '700' }}>Clear</Text></Pressable> : null}
      </View>
      {!history.length ? <EmptyState message="Nothing watched yet. Your history and Continue Watching will appear here." />
        : history.map((h) => (
          <Pressable key={`${h.id}-${h.updatedAt}`} onPress={() => navigation.navigate('Details', { id: h.id, title: h.title })}
            style={{ flexDirection: 'row', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, marginBottom: 10,
              backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center' }}>
            <Image source={{ uri: h.cover }} style={{ width: 52, height: 76, borderRadius: 8, backgroundColor: colors.surface }} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700' }}>{h.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {h.isSeries ? `S${h.season} E${h.episode} • ` : ''}{new Date(h.updatedAt).toLocaleDateString()}</Text>
            </View>
          </Pressable>))}
    </ScrollView>
  );
}

export function DownloadsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [items, setItems] = useState<DownloadRecord[]>([]);
  const load = useCallback(() => { store.getDownloads().then(setItems); }, []);
  useFocusEffect(load);
  useEffect(() => onDownloadsChanged(load), [load]);
  const totalMB = items.reduce((a, d) => a + (d.sizeBytes || 0), 0) / 1048576;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 56 }}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900' }}>Downloads</Text>
      <Text style={{ color: colors.muted, marginTop: 4, marginBottom: 14 }}>
        {items.length} item(s) • {totalMB.toFixed(1)} MB used</Text>
      {!items.length ? <EmptyState message="No downloads yet. Open a movie or episode and tap Download — direct MP4 sources download for offline watching." />
        : items.map((d) => (
          <View key={d.key} style={{ padding: 12, borderRadius: 14, borderWidth: 1, marginBottom: 10, backgroundColor: colors.card, borderColor: colors.border }}>
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
              <Image source={{ uri: d.cover }} style={{ width: 52, height: 76, borderRadius: 8, backgroundColor: colors.surface }} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700' }}>{d.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 12 }}>
                  {d.episode ? `S${d.season} E${d.episode} • ` : ''}{d.label} • {d.status}
                  {d.status === 'downloading' ? ` ${Math.round(d.progress * 100)}%` : ''}
                  {d.sizeBytes ? ` • ${(d.sizeBytes / 1048576).toFixed(0)} MB` : ''}</Text>
                {d.status === 'downloading' || d.status === 'paused' ? (
                  <View style={{ height: 5, backgroundColor: colors.border, borderRadius: 3, marginTop: 8 }}>
                    <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.accent, width: `${Math.round(d.progress * 100)}%` }} />
                  </View>) : null}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              {d.status === 'completed' ? <Pressable onPress={() => navigation.navigate('Player',
                  { title: d.title, localUri: d.fileUri, cover: d.cover })}
                style={{ backgroundColor: colors.accent, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20 }}>
                <Text style={{ color: '#fff', fontWeight: '800' }}>▶ Watch Offline</Text></Pressable> : null}
              {d.status === 'downloading' ? <Pressable onPress={() => pauseDownload(d.key)}
                style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20 }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>Pause</Text></Pressable> : null}
              {d.status === 'paused' ? <Pressable onPress={() => resumeDownload(d.key)}
                style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20 }}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>Resume</Text></Pressable> : null}
              <Pressable onPress={() => (d.status === 'completed' ? deleteDownload(d.key) : cancelDownload(d.key))}
                style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20 }}>
                <Text style={{ color: colors.danger, fontWeight: '700' }}>{d.status === 'completed' ? 'Delete' : 'Cancel'}</Text></Pressable>
            </View>
          </View>))}
    </ScrollView>
  );
}

function Row({ icon, label, onPress }: any) {
  const { colors } = useTheme();
  return <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16,
    borderRadius: 14, borderWidth: 1, marginBottom: 10, backgroundColor: colors.card, borderColor: colors.border }}>
    <Ionicons name={icon} size={24} color={colors.accent} />
    <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>{label}</Text>
    <Ionicons name="chevron-forward" size={20} color={colors.muted} />
  </Pressable>;
}

export function ProfileScreen({ navigation }: any) {
  const { colors } = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 56 }}>
      <View style={{ alignItems: 'center', marginBottom: 22 }}>
        <Ionicons name="person-circle" size={84} color={colors.accent} />
        <Text style={{ color: colors.text, fontSize: 22, fontWeight: '900', marginTop: 8 }}>MaxMovies</Text>
        <Text style={{ color: colors.muted }}>Developed by Max • No account needed</Text>
      </View>
      <Row icon="heart-outline" label="My List" onPress={() => navigation.navigate('MyList')} />
      <Row icon="time-outline" label="Watch History" onPress={() => navigation.navigate('History')} />
      <Row icon="download-outline" label="Downloads" onPress={() => navigation.navigate('Downloads')} />
      <Row icon="settings-outline" label="Settings" onPress={() => navigation.navigate('Settings')} />
    </ScrollView>
  );
}

export function SettingsScreen() {
  const { colors, mode, setMode } = useTheme();
  const [updateText, setUpdateText] = useState('');
  const checkUpdate = async () => {
    setUpdateText('Checking…');
    try {
      const u = await updateService.check();
      if (u.available) {
        setUpdateText(`Update available: v${u.version} — ${u.title}`);
        if (u.url) Alert.alert('Update available', `Version ${u.version}\n${(u.notes ?? []).join('\n')}`, [
          { text: 'Later', style: 'cancel' }, { text: 'Update', onPress: () => Linking.openURL(u.url) }]);
      } else setUpdateText(`You're on the latest version (v${currentVersion()}).`);
    } catch { setUpdateText('Update check failed. Try again later.'); }
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 56 }}>
      <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900', marginBottom: 16 }}>Settings</Text>
      <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 10 }}>Theme</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 24 }}>
        {(['system', 'dark', 'light'] as ThemeMode[]).map((m) => (
          <Pressable key={m} onPress={() => setMode(m)}
            style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, borderWidth: 1,
              backgroundColor: mode === m ? colors.accent : colors.card, borderColor: colors.border }}>
            <Text style={{ color: mode === m ? '#fff' : colors.text, fontWeight: '800', textTransform: 'capitalize' }}>{m}</Text>
          </Pressable>))}
      </View>
      <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 10 }}>App</Text>
      <Text style={{ color: colors.muted, marginBottom: 12 }}>MaxMovies v{currentVersion()} • Developed by Max</Text>
      <Pressable onPress={checkUpdate} style={{ backgroundColor: colors.accent, padding: 14, borderRadius: 26, alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '900' }}>Check for Updates</Text></Pressable>
      {updateText ? <Text style={{ color: colors.muted, marginTop: 12, textAlign: 'center' }}>{updateText}</Text> : null}
    </ScrollView>
  );
}
