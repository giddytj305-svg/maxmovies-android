import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { showDialog } from '../components/ThemedDialog';
import {
  View, Text, FlatList, Pressable, Image, Switch, Linking,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import {
  getNotifications, markNotificationRead, markAllNotificationsRead,
  clearNotifications, removeNotification, onNotificationsChanged,
  getNotificationSettings, updateNotificationSettings, relativeTime,
} from '../storage/notifications';
import { updateService, currentVersion } from '../api/updateService';
import { BrandHeader } from '../components/ui';
import { CachedImage } from '../components/CachedImage';
import { refreshServerInbox } from '../api/notifications';
import type { AppNotification, NotificationCategory, NotificationSettings } from '../types';

// Notification Center (Max, 2026-12-16): local inbox for app updates,
// download complete/failed, the daily trending digest and system notices.
// Tap an entry to act: update dialog, Downloads tab, or title Details.

const CATEGORY_META: Record<NotificationCategory, { label: string; icon: string }> = {
  update: { label: 'Updates', icon: 'cloud-download-outline' },
  download: { label: 'Downloads', icon: 'download-outline' },
  trending: { label: 'Trending', icon: 'flame-outline' },
  system: { label: 'System', icon: 'information-circle-outline' },
};
const FILTERS: { key: NotificationCategory | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'update', label: 'Updates' },
  { key: 'download', label: 'Downloads' },
  { key: 'trending', label: 'Trending' },
  { key: 'system', label: 'System' },
];
const SETTING_ROWS: { key: keyof NotificationSettings; label: string; hint: string; icon: string }[] = [
  { key: 'updates', label: 'App updates', hint: 'New MaxMovies versions', icon: 'cloud-download-outline' },
  { key: 'downloads', label: 'Downloads', hint: 'Finished or failed downloads', icon: 'download-outline' },
  { key: 'trending', label: 'Trending picks', hint: 'Daily digest of what is trending', icon: 'flame-outline' },
  { key: 'system', label: 'System notices', hint: 'Announcements from MaxMovies', icon: 'information-circle-outline' },
];

export default function NotificationCenterScreen({ navigation }: any) {
  const { colors } = useTheme();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [filter, setFilter] = useState<NotificationCategory | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const load = useCallback(() => {
    getNotifications().then((list) => { setItems(list); setLoading(false); }).catch(() => setLoading(false));
    getNotificationSettings().then(setSettings).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { load(); refreshServerInbox().then(load).catch(() => {}); }, [load]));
  useEffect(() => onNotificationsChanged(load), [load]);

  const unread = items.filter((n) => !n.read).length;
  const visible = useMemo(
    () => (filter === 'all' ? items : items.filter((n) => n.category === filter)),
    [items, filter],
  );

  const openUpdateDialog = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const u = await updateService.check();
      if (u.available && u.url) {
        showDialog(`MaxMovies v${u.version} available`,
          [u.title, ...(u.notes ?? []).map((n) => `• ${n}`), '',
            'The update downloads inside MaxMovies, then Android asks you to tap Install. Your downloads and settings are kept.'].join('\n'),
          [...(u.mandatory ? [] : [{ text: 'Later', style: 'cancel' as const }]),
           { text: 'Update now', onPress: () => updateService.downloadAndInstall(u).catch(() => Linking.openURL(u.url)) }]);
      } else {
        showDialog('Up to date', `You're on the latest version (v${currentVersion()}).`);
      }
    } catch {
      showDialog('Update check failed', 'Check your connection and try again.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const onTap = (n: AppNotification) => {
    markNotificationRead(n.id).catch(() => {});
    const action = n.action;
    if (!action || action.type === 'none') return;
    if (action.type === 'update') openUpdateDialog();
    else if (action.type === 'downloads') navigation.navigate('Tabs', { screen: 'Downloads' });
    else if (action.type === 'details') {
      navigation.navigate('Details', { id: action.titleId, title: action.title });
    }
  };

  const confirmClear = () => {
    if (!items.length) return;
    showDialog('Clear notifications?', 'All entries in your Notification Center will be removed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear all', style: 'destructive', onPress: () => clearNotifications().catch(() => {}) },
    ]);
  };

  const toggleSetting = async (key: keyof NotificationSettings, value: boolean) => {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
    setSettings(await updateNotificationSettings({ [key]: value }).catch(() => settings));
  };

  const renderItem = ({ item }: { item: AppNotification }) => {
    const meta = CATEGORY_META[item.category];
    return (
      <Pressable
        onPress={() => onTap(item)}
        onLongPress={() => showDialog(item.title, undefined, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => removeNotification(item.id).catch(() => {}) },
        ])}
        style={{
          flexDirection: 'row', gap: 12, padding: 14, marginHorizontal: 16, marginBottom: 10,
          borderRadius: 16, borderWidth: 1, borderColor: colors.border,
          backgroundColor: item.read ? colors.card : colors.surface,
        }}>
        {item.image ? (
          <CachedImage uri={item.image} widthPx={200}
            style={{ width: 46, height: 64, borderRadius: 10, backgroundColor: colors.card }} />
        ) : (
          <View style={{
            width: 46, height: 46, borderRadius: 23, backgroundColor: colors.card,
            borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
          }}>
            <Ionicons name={meta.icon as any} size={22} color={colors.accent} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '900', textTransform: 'uppercase' }}>
              {meta.label}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 11 }}>• {relativeTime(item.createdAt)}</Text>
            {!item.read ? (
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
            ) : null}
          </View>
          <Text style={{
            color: colors.text, fontSize: 15, marginTop: 3,
            fontWeight: item.read ? '600' : '900',
          }}>{item.title}</Text>
          {item.body ? (
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 2 }} numberOfLines={3}>
              {item.body}
            </Text>
          ) : null}
          {item.action?.type === 'update' ? (
            <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 13, marginTop: 6 }}>
              {checkingUpdate ? 'Checking…' : 'Tap to update'}
            </Text>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} style={{ alignSelf: 'center' }} />
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BrandHeader navigation={navigation} />
      {/* Header */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10,
      }}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={10} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontSize: 24, fontWeight: '900' }}>Notifications</Text>
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>
            {unread ? `${unread} unread` : 'All caught up'}
          </Text>
        </View>
        {unread ? (
          <Pressable onPress={() => markAllNotificationsRead().catch(() => {})} hitSlop={8}>
            <Text style={{ color: colors.accent, fontWeight: '800' }}>Mark all read</Text>
          </Pressable>
        ) : null}
        {items.length ? (
          <Pressable onPress={confirmClear} hitSlop={8} accessibilityLabel="Clear all notifications">
            <Ionicons name="trash-outline" size={21} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      {/* Category filters */}
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 12, flexWrap: 'wrap' }}>
        {FILTERS.map((f) => {
          const active = filter === f.key;
          const count = f.key === 'all'
            ? items.filter((n) => !n.read).length
            : items.filter((n) => n.category === f.key && !n.read).length;
          return (
            <Pressable key={f.key} onPress={() => setFilter(f.key)} style={{
              paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1,
              backgroundColor: active ? colors.accent : colors.card, borderColor: colors.border,
            }}>
              <Text style={{ color: active ? colors.onAccent : colors.text, fontWeight: '800', fontSize: 13 }}>
                {f.label}{count ? ` (${count})` : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <FlatList
        data={visible}
        keyExtractor={(n) => n.id}
        renderItem={renderItem}
        contentContainerStyle={{ paddingBottom: 28 }}
        refreshing={false}
        onRefresh={() => { refreshServerInbox().then(load).catch(() => {}); }}
        ListEmptyComponent={loading ? (
          <View style={{ alignItems: 'center', paddingTop: 70 }}>
            <ActivityIndicator color={colors.accent} size="large" />
          </View>
        ) : (
          <View style={{ alignItems: 'center', paddingTop: 64, paddingHorizontal: 36 }}>
            <View style={{
              width: 84, height: 84, borderRadius: 42, backgroundColor: colors.card,
              borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
            }}>
              <Ionicons name="notifications-off-outline" size={38} color={colors.muted} />
            </View>
            <Text style={{ color: colors.text, fontSize: 17, fontWeight: '900', marginTop: 16 }}>
              No notifications{filter !== 'all' ? ' here' : ' yet'}
            </Text>
            <Text style={{ color: colors.muted, textAlign: 'center', lineHeight: 20, marginTop: 6 }}>
              App updates, finished downloads and daily trending picks will appear here.
            </Text>
          </View>
        )}
        ListFooterComponent={settings ? (
          <View style={{ marginHorizontal: 16, marginTop: 14 }}>
            <Text style={{ color: colors.text, fontSize: 16, fontWeight: '900', marginBottom: 4 }}>
              Notification settings
            </Text>
            <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginBottom: 12 }}>
              Choose what lands here and in your Android notifications. Entries are
              created when you open the app or a download finishes — server announcements
              also appear here when you open the app.
            </Text>
            <View style={{
              backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1,
              borderRadius: 16, paddingHorizontal: 14,
            }}>
              {SETTING_ROWS.map((row, i) => (
                <View key={row.key} style={{
                  flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13,
                  borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.border,
                }}>
                  <Ionicons name={row.icon as any} size={22} color={colors.accent} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontWeight: '700' }}>{row.label}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{row.hint}</Text>
                  </View>
                  <Switch
                    value={settings[row.key]}
                    onValueChange={(v) => toggleSetting(row.key, v)}
                    trackColor={{ true: colors.accent }}
                  />
                </View>
              ))}
            </View>
          </View>
        ) : null}
      />
    </View>
  );
}
