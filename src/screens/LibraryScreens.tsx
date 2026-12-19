import React, { useCallback, useEffect, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import { View, Text, ScrollView, Pressable, Image, Linking, Share, TextInput, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import { EmptyState, PosterCard, ScreenHeader, BrandHeader } from '../components/ui';
import { CachedImage } from '../components/CachedImage';
import AccountCard from '../components/AccountCard';
import { store } from '../storage/store';
export { DownloadsScreen } from './DownloadsScreen';
import { updateService, currentVersion } from '../api/updateService';
import { getLocalProfile, setLocalProfile, PROFILE_COLORS, PROFILE_ICONS, type LocalProfile } from '../profile/profile';
import { supabaseDb } from '../backend/supabaseClient';
import { notificationPermission, requestNotificationPermission, notifyUpdateAvailable, getPushStatus, registerPushToken, type PushStatus } from '../api/notifications';
import { QUALITY_OPTIONS, type Title, type ProgressEntry, type QualityPreference, type DiagnosticsRecord } from '../types';
import type { ThemeMode } from '../theme';

export function MyListScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [items, setItems] = useState<Title[]>([]);
  useFocusEffect(useCallback(() => { store.getMyList().then(setItems); }, []));
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 28 }}>
      <ScreenHeader title="My List" subtitle="Movies & series you saved" navigation={navigation} showBack />
      <View style={{ paddingHorizontal: 16 }}>
      {!items.length ? <EmptyState message="Your list is empty. Tap + My List on any movie or series to save it here." />
        : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {items.map((i) => <PosterCard key={i.id} item={i} width={104}
              onPress={() => navigation.navigate('Details', { id: i.id, title: i.title })} />)}
          </View>}
      </View>
    </ScrollView>
  );
}

export function HistoryScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [history, setHistory] = useState<ProgressEntry[]>([]);
  const load = useCallback(() => { store.getHistory().then(setHistory); }, []);
  useFocusEffect(load);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 28 }}>
      <BrandHeader navigation={navigation} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, paddingHorizontal: 16, paddingTop: 14 }}>
        <Text style={{ color: colors.text, fontSize: 26, fontWeight: '900' }}>Watch History</Text>
        {history.length ? <Pressable onPress={() => showDialog('Clear history?', 'This also clears Continue Watching.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Clear', style: 'destructive', onPress: async () => { await store.clearHistory(); load(); } },
        ])}><Text style={{ color: colors.danger, fontWeight: '700' }}>Clear</Text></Pressable> : null}
      </View>
      {!history.length ? <EmptyState message="Nothing watched yet. Your history and Continue Watching will appear here." />
        : history.map((h) => (
          <Pressable key={`${h.id}-${h.updatedAt}`} onPress={() => navigation.navigate('Details', { id: h.id, title: h.title })}
            style={{ flexDirection: 'row', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, marginBottom: 10, marginHorizontal: 16,
              backgroundColor: colors.card, borderColor: colors.border, alignItems: 'center' }}>
            <CachedImage uri={h.cover} widthPx={160} recyclingKey={h.id} style={{ width: 52, height: 76, borderRadius: 8 }} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={{ color: colors.text, fontWeight: '700' }}>{h.title}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {h.isSeries ? `S${h.season} E${h.episode} • ` : ''}{new Date(h.updatedAt).toLocaleDateString()}</Text>
            </View>
          </Pressable>))}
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

function DeveloperCard() {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18,
      borderWidth: 1, marginTop: 6, backgroundColor: colors.card, borderColor: colors.border }}>
      <Image source={require('../../assets/developer-max.jpg')}
        style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: colors.accent }}
        accessibilityLabel="Max, developer of MaxMovies" />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '900', letterSpacing: 1 }}>DEVELOPER</Text>
        <Text style={{ color: colors.text, fontSize: 19, fontWeight: '900', marginTop: 2 }}>Max</Text>
        <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 2 }}>
          Advanced mobile & web developer building machine-learning and automation
          products with JavaScript, TypeScript, Python, React, React Native and Node.js.
          Thanks for using MaxMovies — enjoy every moment.
        </Text>
        <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700', marginTop: 5 }}>— Regards, Max</Text>
      </View>
    </View>
  );
}

function AboutAppCard() {
  const { colors } = useTheme();
  return (
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, marginTop: 10,
      backgroundColor: colors.card, borderColor: colors.border }}>
      <Text style={{ color: colors.accent, fontSize: 10.5, fontWeight: '900', letterSpacing: 1 }}>ABOUT MAXMOVIES</Text>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: '900', marginTop: 3 }}>Stream • Download • Enjoy</Text>
      <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 4 }}>
        Movies, series, short drama, live TV, sports and music in one fast app —
        with offline downloads, notifications and a clean, classic design. v{currentVersion()}
      </Text>
    </View>
  );
}

export function ProfileScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [profile, setProfile] = useState<LocalProfile>({ name: 'Guest', color: '#2F7CFF', icon: 'person' });
  const [editing, setEditing] = useState(false);
  const [stats, setStats] = useState({ list: 0, history: 0, downloads: 0 });
  const [notif, setNotif] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const load = useCallback(() => {
    getLocalProfile().then(setProfile);
    Promise.all([store.getMyList(), store.getHistory(), store.getDownloads()])
      .then(([l, h, d]) => setStats({ list: l.length, history: h.length, downloads: d.filter((x: any) => x.status === 'completed' || x.completedAt).length }))
      .catch(() => {});
    notificationPermission().then(setNotif).catch(() => {});
    getPushStatus().then(setPushStatus).catch(() => {});
  }, []);
  useFocusEffect(load);
  const save = (patch: Partial<LocalProfile>) => { const next = { ...profile, ...patch }; setProfile(next); setLocalProfile(next); };
  const toggleNotif = async (on: boolean) => { if (on) { setNotif(await requestNotificationPermission()); await registerPushToken().catch(() => {}); setPushStatus(await getPushStatus().catch(() => null)); } else showDialog('Notifications', 'Turn off MaxMovies notifications in Android Settings > Apps > MaxMovies > Notifications.'); };
  const checkUpdate = async () => {
    try { const u = await updateService.check();
      if (u.available) { notifyUpdateAvailable(u.version, u.title, u.notes).catch(() => {});
        showDialog(`MaxMovies v${u.version} available`, [u.title, ...(u.notes ?? []).map((n) => `• ${n}`)].join('\n'), [
        { text: 'Later', style: 'cancel' }, { text: 'Update now', onPress: () => updateService.downloadAndInstall(u).catch(() => Linking.openURL(u.url)) }]); }
      else showDialog('Up to date', `You're on the latest version (v${currentVersion()}).`);
    } catch { showDialog('Update check failed', 'Try again later.'); }
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 28 }}>
      <BrandHeader navigation={navigation} />
      <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
      <View style={{ alignItems: 'center', marginBottom: 18 }}>
        <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: profile.color, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={profile.icon as any} size={46} color="#fff" /></View>
        <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900', marginTop: 10 }}>{profile.name}</Text>
        <Text style={{ color: colors.muted }}>{accountEmail ? `Signed in as ${accountEmail}` : 'Local profile • No account needed'}</Text>
        <Pressable onPress={() => setEditing(!editing)} style={{ marginTop: 10, paddingHorizontal: 18, paddingVertical: 9, borderRadius: 20, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}>
          <Text style={{ color: colors.text, fontWeight: '800' }}>{editing ? 'Done' : 'Edit profile'}</Text></Pressable>
      </View>
      {editing ? <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 16 }}>
        <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 8 }}>Name</Text>
        <TextInput value={profile.name} onChangeText={(t) => save({ name: t.slice(0, 24) })} placeholder="Your name" placeholderTextColor={colors.muted}
          style={{ color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, marginBottom: 14 }} />
        <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 8 }}>Avatar colour</Text>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          {PROFILE_COLORS.map((c) => <Pressable key={c} onPress={() => save({ color: c })}
            style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderWidth: profile.color === c ? 3 : 0, borderColor: colors.text }} />)}</View>
        <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 8 }}>Avatar icon</Text>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          {PROFILE_ICONS.map((i) => <Pressable key={i} onPress={() => save({ icon: i })}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: profile.icon === i ? colors.accent : colors.surface }}>
            <Ionicons name={i as any} size={22} color="#fff" /></Pressable>)}</View>
      </View> : null}
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
        {[['My List', stats.list], ['Watched', stats.history], ['Downloads', stats.downloads]].map(([label, n]: any) =>
          <View key={label} style={{ flex: 1, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 14, alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontSize: 22, fontWeight: '900' }}>{n}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text></View>)}
      </View>
      <AccountCard onUserChange={setAccountEmail} />
      <Row icon="heart-outline" label="My List" onPress={() => navigation.navigate('MyList')} />
      <Row icon="time-outline" label="Watch History" onPress={() => navigation.navigate('History')} />
      <Row icon="notifications-outline" label="Notification Center" onPress={() => navigation.navigate('NotificationCenter')} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 14, borderWidth: 1, marginBottom: 10, backgroundColor: colors.card, borderColor: colors.border }}>
        <Ionicons name="notifications-outline" size={24} color={colors.accent} />
        <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontWeight: '700' }}>Update notifications</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Get notified when a new MaxMovies version is ready</Text></View>
        <Switch value={notif} onValueChange={toggleNotif} /></View>
      <Text style={{ color: pushStatus?.registered ? '#22C55E' : colors.muted, fontSize: 12, marginBottom: 10, marginLeft: 4 }}>
        {pushStatus?.registered
          ? `Push registered on this phone${pushStatus.tokenSuffix ? ` (…${pushStatus.tokenSuffix})` : ''} — announcements can reach you.`
          : `Push not registered${pushStatus?.error ? `: ${pushStatus.error}` : ''}. Turn notifications on, then reopen the app.`}
      </Text>
      <Row icon="cloud-download-outline" label={`Check for Updates (v${currentVersion()})`} onPress={checkUpdate} />
      <Row icon="settings-outline" label="Settings" onPress={() => navigation.navigate('Settings')} />
      <DeveloperCard />
      <AboutAppCard />
      </View>
    </ScrollView>
  );
}

export function SettingsScreen({ navigation }: any) {
  const { colors, mode, setMode } = useTheme();
  const [updateText, setUpdateText] = useState('');
  const [quality, setQuality] = useState<QualityPreference>('auto');
  const [diagnostics, setDiagnostics] = useState<DiagnosticsRecord | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    store.getQuality().then(setQuality).catch(() => {});
    supabaseDb.rpc<boolean>('is_admin').then((r) => {
      const admin = r.data === true;
      setIsAdmin(admin);
      if (admin) store.getDiagnostics().then(setDiagnostics).catch(() => {});
    }).catch(() => setIsAdmin(false));
  }, []);
  const pickQuality = (q: QualityPreference) => { setQuality(q); store.setQuality(q).catch(() => {}); };
  const checkUpdate = async () => {
    setUpdateText('Checking…');
    try {
      const u = await updateService.check();
      if (u.available) {
        notifyUpdateAvailable(u.version, u.title, u.notes).catch(() => {});
        setUpdateText(`Update available: v${u.version} — ${u.title}`);
        if (u.url) showDialog('Update available', `Version ${u.version}\n${(u.notes ?? []).join('\n')}`, [
          { text: 'Later', style: 'cancel' }, { text: 'Update', onPress: () => Linking.openURL(u.url) }]);
      } else setUpdateText(`You're on the latest version (v${currentVersion()}).`);
    } catch { setUpdateText('Update check failed. Try again later.'); }
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ paddingBottom: 28 }}>
      <ScreenHeader title="Settings" subtitle="Theme, quality & app" navigation={navigation} showBack />
      <View style={{ paddingHorizontal: 16 }}>
      <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 10 }}>Theme</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 24 }}>
        {(['system', 'dark', 'light'] as ThemeMode[]).map((m) => (
          <Pressable key={m} onPress={() => setMode(m)}
            style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, borderWidth: 1,
              backgroundColor: mode === m ? colors.accent : colors.card, borderColor: colors.border }}>
            <Text style={{ color: mode === m ? '#fff' : colors.text, fontWeight: '800', textTransform: 'capitalize' }}>{m}</Text>
          </Pressable>))}
      </View>
      <Text style={{ color: colors.text, fontWeight: '800', marginBottom: 10 }}>Stream Quality</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
        {QUALITY_OPTIONS.map((o) => (
          <Pressable key={String(o.value)} onPress={() => pickQuality(o.value)}
            style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22, borderWidth: 1,
              backgroundColor: quality === o.value ? colors.accent : colors.card, borderColor: colors.border }}>
            <Text style={{ color: quality === o.value ? '#fff' : colors.text, fontWeight: '800' }}>{o.label}</Text>
          </Pressable>))}
      </View>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 24 }}>
        Default quality for playback. If it isn't available for a title, the closest quality plays automatically.
      </Text>
      <Pressable onPress={checkUpdate} style={{ backgroundColor: colors.accent, padding: 14, borderRadius: 26, alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '900' }}>Check for Updates</Text></Pressable>
      {updateText ? <Text style={{ color: colors.muted, marginTop: 12, textAlign: 'center' }}>{updateText}</Text> : null}

      {isAdmin ? <>
      <Text style={{ color: colors.text, fontWeight: '800', marginTop: 28, marginBottom: 10 }}>Diagnostics</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 12 }}>
        Technical playback details for troubleshooting. Only needed if support asks for them.
      </Text>
      <Pressable onPress={() => setShowDiagnostics((v) => !v)}
        style={{ borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
          padding: 14, borderRadius: 26, alignItems: 'center' }}>
        <Text style={{ color: colors.text, fontWeight: '800' }}>
          {showDiagnostics ? 'Hide Diagnostics' : 'Show Diagnostics'}</Text></Pressable>
      {showDiagnostics ? (
        diagnostics ? <View style={{ marginTop: 14 }}>
          <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>
            Last playback issue: {new Date(diagnostics.savedAt).toLocaleString()}</Text>
          <Text selectable style={{ color: colors.muted, fontSize: 12, lineHeight: 17 }}>{diagnostics.text}</Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
            <Pressable onPress={() => Share.share({ message: diagnostics.text }).catch(() => {})}
              style={{ backgroundColor: colors.accent, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>Share Diagnostics</Text></Pressable>
            {diagnostics.streamUrl ? <Pressable onPress={() => Linking.openURL(diagnostics.streamUrl!).catch(() => {})}
              style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Open Stream in Browser</Text></Pressable> : null}
            {diagnostics.downloadUrl ? <Pressable onPress={() => Linking.openURL(diagnostics.downloadUrl!).catch(() => {})}
              style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Open Download Link</Text></Pressable> : null}
            {diagnostics.providerUrl ? <Pressable onPress={() => Linking.openURL(diagnostics.providerUrl!).catch(() => {})}
              style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Open Provider Page</Text></Pressable> : null}
            <Pressable onPress={async () => { await store.clearDiagnostics(); setDiagnostics(null); }}
              style={{ borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20 }}>
              <Text style={{ color: colors.danger, fontWeight: '700' }}>Clear</Text></Pressable>
          </View>
        </View>
        : <Text style={{ color: colors.muted, marginTop: 14 }}>No playback issues recorded.</Text>
      ) : null}
      </> : null}
          </View>
    </ScrollView>
  );
}
