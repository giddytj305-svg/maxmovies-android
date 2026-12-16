import AsyncStorage from '@react-native-async-storage/async-storage';
import { movieService } from './movieService';
import { addNotification, categoryEnabled } from '../storage/notifications';

// Once-a-day "trending now" digest for the Notification Center, built from
// the real trending endpoint (same data as Home > Trending Now). Honest
// wording: it says what is trending today, it does not claim titles are new
// releases. Runs on app launch, throttled to once per ~20 hours, and only
// when the Trending category is switched on.

const LAST_DIGEST_KEY = 'maxmovies:lastTrendingDigestAt';
const MIN_INTERVAL_MS = 20 * 60 * 60 * 1000;

export async function maybeAddTrendingDigest(): Promise<void> {
  try {
    if (!(await categoryEnabled('trending'))) return;
    const last = Number(await AsyncStorage.getItem(LAST_DIGEST_KEY)) || 0;
    if (Date.now() - last < MIN_INTERVAL_MS) return;
    const trending = await movieService.trending(1, 10);
    const top = (trending ?? []).filter((t) => t?.id && t?.title).slice(0, 3);
    if (!top.length) return;
    const day = new Date().toISOString().slice(0, 10);
    const added = await addNotification({
      dedupeKey: `trending-${day}`,
      category: 'trending',
      title: 'Trending on MaxMovies today',
      body: top.map((t) => t.title).join(' • '),
      image: top[0].cover || top[0].backdrop || undefined,
      action: { type: 'details', titleId: top[0].id, title: top[0].title },
    });
    // Only stamp the throttle when an entry was actually created, so a
    // failed fetch retries on the next launch instead of skipping a day.
    if (added) await AsyncStorage.setItem(LAST_DIGEST_KEY, String(Date.now()));
  } catch { /* offline / endpoint down: no digest, no fake entry */ }
}

/** One-time welcome / system notice so the inbox is never confusingly empty. */
export async function ensureWelcomeNotice(): Promise<void> {
  await addNotification({
    dedupeKey: 'welcome-v1',
    category: 'system',
    title: 'Welcome to MaxMovies',
    body: 'App updates, finished downloads and daily trending picks will appear here.',
    action: { type: 'none' },
  }).catch(() => {});
}
