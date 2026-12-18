import { Image } from 'expo-image';

// Thumbnail pipeline (v1.2.0). Root cause of slow/blank posters: the API
// returns full-size covers (~560 KB each, verified 2026-12-18) for 82px
// cards. The aoneroom CDN supports Alibaba OSS image processing, so we
// request a card-sized variant (~19 KB at w_240/q_80) and let expo-image
// keep it in a persistent disk cache. Unknown CDNs pass through untouched
// (never guess a resize syntax that could 404).

const OSS_HOSTS = /(^|\.)aoneroom\.com$/i;

/** Card-sized variant of a cover URL for the given pixel width. */
export function sizedImageUri(uri: string | undefined | null, widthPx: number): string {
  const u = (uri ?? '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return u;
  const w = Math.max(120, Math.min(1080, Math.round(widthPx)));
  try {
    const url = new URL(u);
    if (OSS_HOSTS.test(url.hostname)) {
      if (url.searchParams.has('x-oss-process')) return u;
      url.searchParams.set('x-oss-process', `image/resize,w_${w}/quality,q_80`);
      return url.toString();
    }
    // TMDB-style size segment: /t/p/w500/... -> /t/p/w342/...
    if (/(^|\.)image\.tmdb\.org$/i.test(url.hostname)) {
      const bucket = w <= 200 ? 'w185' : w <= 380 ? 'w342' : w <= 560 ? 'w500' : 'w780';
      return u.replace(/\/t\/p\/(w\d+|original)\//, `/t/p/${bucket}/`);
    }
    // Existing width params: shrink them, never invent new ones.
    for (const key of ['w', 'width']) {
      const cur = Number(url.searchParams.get(key));
      if (cur > w) { url.searchParams.set(key, String(w)); return url.toString(); }
    }
  } catch { /* malformed URL: use as-is */ }
  return u;
}

const prefetched = new Set<string>();

/** Warm the disk cache for upcoming posters. Deduped per session and
 *  capped so a huge catalogue never floods the network. */
export function prefetchImages(uris: (string | undefined | null)[], widthPx: number, cap = 40) {
  const fresh: string[] = [];
  for (const raw of uris) {
    if (fresh.length >= cap) break;
    const uri = sizedImageUri(raw, widthPx);
    if (uri && !prefetched.has(uri)) { prefetched.add(uri); fresh.push(uri); }
  }
  if (fresh.length) Image.prefetch(fresh, 'memory-disk').catch(() => {});
}
