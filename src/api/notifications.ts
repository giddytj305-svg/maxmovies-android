import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { addNotification, categoryEnabled } from '../storage/notifications';
import { syncService } from '../backend/syncService';
import type { NotificationCategory } from '../types';

/** Android channels per category. The send-notification Edge Function (deployed slug `swift-action`) sets
 *  the same channel_id in its FCM payload — keep both sides in sync. */
export const CHANNEL_IDS: Record<string, string> = {
  updates: 'maxmovies-updates', update: 'maxmovies-updates',
  downloads: 'maxmovies-downloads', download: 'maxmovies-downloads',
  trending: 'maxmovies-trending',
  live: 'maxmovies-live',
  system: 'maxmovies-system',
};
let configured = false;
export async function configureNotifications(): Promise<void> {
  if (configured || Platform.OS === 'web') return;
  Notifications.setNotificationHandler({ handleNotification: async () => ({
    shouldShowAlert: true, shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('maxmovies-updates', {
      name: 'App updates', description: 'New MaxMovies versions', importance: Notifications.AndroidImportance.DEFAULT, lightColor: '#2F7CFF' });
    await Notifications.setNotificationChannelAsync('maxmovies-downloads', {
      name: 'Downloads', description: 'Offline download status', importance: Notifications.AndroidImportance.DEFAULT, lightColor: '#2F7CFF' });
    await Notifications.setNotificationChannelAsync('maxmovies-trending', {
      name: 'Trending', description: 'Daily trending picks', importance: Notifications.AndroidImportance.LOW, lightColor: '#2F7CFF' });
    await Notifications.setNotificationChannelAsync('maxmovies-live', {
      name: 'Live', description: 'Live TV and sports alerts', importance: Notifications.AndroidImportance.HIGH, lightColor: '#2F7CFF' });
    await Notifications.setNotificationChannelAsync('maxmovies-system', {
      name: 'Announcements', description: 'Important MaxMovies announcements', importance: Notifications.AndroidImportance.DEFAULT, lightColor: '#2F7CFF' });
  }
  configured = true;
}
export async function notificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  await configureNotifications();
  return (await Notifications.getPermissionsAsync()).granted;
}
export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  await configureNotifications();
  const cur = await Notifications.getPermissionsAsync();
  const granted = cur.granted
    ? true
    : cur.canAskAgain === false
      ? false
      : (await Notifications.requestPermissionsAsync()).granted;
  if (granted) registerPushToken().catch(() => {});
  return granted;
}

/**
 * FCM registration (Phase C): with google-services.json in the build,
 * getDevicePushTokenAsync returns the raw Firebase token on Android.
 * Registers it in Supabase device_tokens (guest or signed-in) so the
 * send-notification Edge Function (slug `swift-action`) can reach this phone. Fails soft:
 * Expo Go / no permission / schema not run yet => returns false, app fine.
 * Never prompts — call requestNotificationPermission() for the prompt.
 */
export async function registerPushToken(): Promise<boolean> {
  try {
    if (Platform.OS !== 'android') return false;
    if (!(await notificationPermission())) return false;
    const token = await Notifications.getDevicePushTokenAsync();
    if (!token?.data || typeof token.data !== 'string') return false;
    return await syncService.registerDeviceToken(
      token.data, Constants.expoConfig?.version ?? undefined);
  } catch { return false; }
}

const SERVER_CATEGORY: Record<string, NotificationCategory> = {
  updates: 'update', downloads: 'download', trending: 'trending',
  live: 'system', system: 'system',
};

/**
 * A server push arrived (foreground) or was tapped: mirror it into the
 * local Notification Center inbox, deduped per campaign/notification id,
 * so the inbox stays the record even for targeted sends.
 */
export async function recordPushInInbox(
  data: Record<string, unknown> | undefined,
  title?: string | null, body?: string | null,
): Promise<void> {
  try {
    const d = (data ?? {}) as Record<string, string>;
    if (!d.campaignId && !d.notificationId && d.source !== 'maxmovies-push') return;
    const category = SERVER_CATEGORY[d.category] ?? 'system';
    const deepLink = d.deepLink || '';
    const titleId = deepLink.startsWith('maxmovies://title/')
      ? deepLink.slice('maxmovies://title/'.length).split(/[/?#]/)[0] : '';
    await addNotification({
      dedupeKey: `push-${d.campaignId || d.notificationId}`,
      category,
      title: title || d.title || 'MaxMovies',
      body: body || d.body || '',
      image: d.imageUrl || undefined,
      action: titleId ? { type: 'details', titleId }
        : category === 'update' ? { type: 'update' }
        : category === 'download' ? { type: 'downloads' }
        : { type: 'none' },
    });
  } catch {}
}
/**
 * App update found: always record it in the Notification Center inbox
 * (deduped per version, respects the Updates toggle), and show the Android
 * notification once per version if permission is granted.
 * Server push: FCM via send-notification Edge Function (slug `swift-action`, Phase C).
 */
export async function notifyUpdateAvailable(version: string, title?: string, notes?: string[]): Promise<void> {
  try {
    await addNotification({
      dedupeKey: `update-${version}`,
      category: 'update',
      title: `MaxMovies v${version} is available`,
      body: [title, ...(notes ?? []).slice(0, 2)].filter(Boolean).join(' • ')
        || 'Tap to update inside the app.',
      action: { type: 'update', version },
    });
    const key = 'maxmovies:notifiedUpdateVersion';
    if ((await AsyncStorage.getItem(key)) === version) return;
    if (!(await categoryEnabled('update'))) return;
    if (!(await notificationPermission())) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: `MaxMovies v${version} is available`, body: title || 'Tap to update inside the app.', data: { type: 'maxmovies-update', version } },
      trigger: { channelId: CHANNEL_IDS.updates } });
    await AsyncStorage.setItem(key, version);
  } catch {}
}

/**
 * Download finished: inbox entry (deduped per download record, respects the Downloads toggle) + Android notification if allowed.
 */
export async function notifyDownloadComplete(
  title: string, quality?: string, downloadKey?: string,
): Promise<void> {
  try {
    await addNotification({
      dedupeKey: downloadKey
        ? `download-complete-${downloadKey}-${Math.floor(Date.now() / 60000)}` : undefined,
      category: 'download',
      title: 'Download complete',
      body: `${title}${quality ? ` · ${quality}` : ''} is ready to watch offline.`,
      action: { type: 'downloads' },
    });
    if (!(await categoryEnabled('download'))) return;
    if (!(await notificationPermission())) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Download complete', body: `${title}${quality ? ` · ${quality}` : ''} is ready offline.`, data: { type: 'maxmovies-download-complete' } },
      trigger: { channelId: CHANNEL_IDS.downloads } });
  } catch {}
}

/** Download failed for good: inbox entry + Android notification if allowed. */
export async function notifyDownloadFailed(title: string, downloadKey?: string): Promise<void> {
  try {
    await addNotification({
      // Timestamped key: a later retry that fails again is a new event,
      // but the same failure must not repeat within the same minute.
      dedupeKey: downloadKey
        ? `download-failed-${downloadKey}-${Math.floor(Date.now() / 60000)}` : undefined,
      category: 'download',
      title: 'Download failed',
      body: `${title} could not be downloaded. Open Downloads to retry.`,
      action: { type: 'downloads' },
    });
    if (!(await categoryEnabled('download'))) return;
    if (!(await notificationPermission())) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Download failed', body: `${title} could not be downloaded. Tap to retry.`, data: { type: 'maxmovies-download-failed' } },
      trigger: { channelId: CHANNEL_IDS.downloads } });
  } catch {}
}
