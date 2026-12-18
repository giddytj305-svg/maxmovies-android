import { store } from './store';
import type {
  AppNotification, NotificationCategory, NotificationSettings,
} from '../types';

// Local Notification Center inbox (Max, 2026-12-16).
// Entries are created on-device: app-update checks, download complete/failed,
// a once-a-day trending digest, and system notices. There is no server push
// yet, so nothing arrives while the app is closed — when OneSignal/FCM push
// lands later, pushes should also write here so the inbox stays the record.

const listeners = new Set<() => void>();
export const onNotificationsChanged = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const emit = () => listeners.forEach((f) => { try { f(); } catch { /* listener gone */ } });

const MAX_ENTRIES = 100;

export const CATEGORY_SETTING: Record<NotificationCategory, keyof NotificationSettings> = {
  update: 'updates',
  download: 'downloads',
  trending: 'trending',
  system: 'system',
};

export async function getNotificationSettings(): Promise<NotificationSettings> {
  return store.getNotificationSettings();
}

export async function updateNotificationSettings(
  patch: Partial<NotificationSettings>,
): Promise<NotificationSettings> {
  const next = { ...(await store.getNotificationSettings()), ...patch };
  await store.setNotificationSettings(next);
  emit();
  return next;
}

export async function categoryEnabled(category: NotificationCategory): Promise<boolean> {
  const settings = await store.getNotificationSettings().catch(() => null);
  // Default on if settings cannot be read.
  return settings ? settings[CATEGORY_SETTING[category]] !== false : true;
}

export async function getNotifications(): Promise<AppNotification[]> {
  const list = await store.getNotifications().catch(() => [] as AppNotification[]);
  return [...list].sort((a, b) => b.createdAt - a.createdAt);
}

export async function unreadNotificationCount(): Promise<number> {
  const list = await store.getNotifications().catch(() => [] as AppNotification[]);
  return list.filter((n) => !n.read).length;
}

export interface NewNotification {
  dedupeKey?: string;
  category: NotificationCategory;
  title: string;
  body: string;
  image?: string;
  action?: AppNotification['action'];
  createdAt?: number;
}

/**
 * Add an inbox entry. Returns the entry, or null when the category is
 * switched off in settings or an entry with the same dedupeKey already
 * exists (same update version / same download / same day's digest).
 */
export async function addNotification(input: NewNotification): Promise<AppNotification | null> {
  try {
    if (!(await categoryEnabled(input.category))) return null;
    const list = await store.getNotifications();
    if (input.dedupeKey && list.some((n) => n.dedupeKey === input.dedupeKey)) return null;
    const entry: AppNotification = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      dedupeKey: input.dedupeKey,
      category: input.category,
      title: input.title,
      body: input.body,
      image: input.image,
      action: input.action ?? { type: 'none' },
      createdAt: input.createdAt ?? Date.now(),
      read: false,
    };
    await store.setNotifications([entry, ...list].slice(0, MAX_ENTRIES));
    emit();
    return entry;
  } catch {
    return null;
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  const list = await store.getNotifications().catch(() => [] as AppNotification[]);
  if (!list.some((n) => n.id === id && !n.read)) return;
  await store.setNotifications(list.map((n) => (n.id === id ? { ...n, read: true } : n)));
  emit();
}

export async function markAllNotificationsRead(): Promise<void> {
  const list = await store.getNotifications().catch(() => [] as AppNotification[]);
  if (!list.some((n) => !n.read)) return;
  await store.setNotifications(list.map((n) => ({ ...n, read: true })));
  emit();
}

export async function clearNotifications(): Promise<void> {
  await store.setNotifications([]);
  emit();
}

export async function removeNotification(id: string): Promise<void> {
  const list = await store.getNotifications().catch(() => [] as AppNotification[]);
  await store.setNotifications(list.filter((n) => n.id !== id));
  emit();
}

/** "just now", "5m ago", "2h ago", "3d ago", then a short date. */
export function relativeTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
