import AsyncStorage from '@react-native-async-storage/async-storage';
import { trpc, asArray } from './client';
import { parseMediaUrl } from './media';
import { BUNDLED_LIVE_CHANNELS } from '../data/liveChannels';
import type { LiveCategory, LiveChannel } from '../types';

// Live TV (Day 2, 2026-12-16). The server list (liveTv.channels) is only a
// handful of channels with no category/logo, so the catalogue is the
// bundled 102-channel HLS list (Kenya first) merged with whatever the
// server returns. Playlists are checked on the phone with bounded
// concurrency and the result is cached, so channels that are not answering
// are hidden instead of opening a broken player. Nothing here describes
// those mechanics to the user — the UI only ever shows channels that are
// on air, plus an honest note if checking itself was impossible.

export const LIVE_CATEGORY_ORDER: LiveCategory[] = [
  'Kenya', 'Africa', 'News', 'Sports', 'Movies', 'Music', 'Kids',
  'Documentary', 'Gospel', 'Entertainment', 'Family', 'General',
];

const PROBE_CACHE_KEY = 'maxmovies:liveProbe:v1';
const PROBE_TIMEOUT_MS = 6000;
const PROBE_CONCURRENCY = 10;
// A channel confirmed on air is trusted for hours; a dead one is rechecked
// sooner, since channels come back. Pull-to-refresh ignores both.
const PROBE_OK_TTL_MS = 6 * 60 * 60 * 1000;
const PROBE_DEAD_TTL_MS = 45 * 60 * 1000;

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'channel';
}
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}
function urlKey(url: string): string {
  return parseMediaUrl(url).uri.trim().toLowerCase();
}

/** Only direct HLS playlists play in MaxMovies. YouTube/embedded sources
 *  and plain-http streams (blocked as cleartext on Android) are dropped
 *  here so they can never reach the grid or the player. A playlist URL
 *  without an .m3u8 path is accepted only when it declares kind "hls"
 *  (short links that redirect to a session playlist); the on-air check
 *  still has to see a real playlist before the channel is shown. */
export function isPlayableLiveUrl(url: unknown, kind?: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false;
  const { uri } = parseMediaUrl(url.trim());
  if (!/^https:\/\//i.test(uri)) return false;
  if (/youtube\.com|youtu\.be/i.test(uri)) return false;
  const k = typeof kind === 'string' ? kind.toLowerCase() : '';
  if (k && k !== 'hls') return false;
  const path = uri.split(/[?#]/)[0].toLowerCase();
  return path.endsWith('.m3u8') || k === 'hls';
}

export function inferLiveCategory(channel: { name: string; category?: string }): LiveCategory {
  if (channel.category && (LIVE_CATEGORY_ORDER as string[]).includes(channel.category)) {
    return channel.category as LiveCategory;
  }
  const name = channel.name.toLowerCase();
  if (/(kenya|citizen|\bntv\b|\bktn\b|\bk24\b|inooro|kameme|akili|\bkbc\b|tv47|switch tv|look ?up tv|emaisha)/.test(name)) return 'Kenya';
  if (/(kids|children|cartoon|baby|toon)/.test(name)) return 'Kids';
  if (/(gospel|faith|church|god tv|daystar|ewtn|hope channel|christ|bible)/.test(name)) return 'Gospel';
  if (/(sport|football|fifa|bein|espn|tennis|golf|racing|wrestling|boxing|\bmma\b)/.test(name)) return 'Sports';
  if (/(news|al jazeera|bbc world|\bcnn\b|france 24|euronews|sky news|\bdw\b)/.test(name)) return 'News';
  if (/(movie|cinema|film|nolly|hallmark)/.test(name)) return 'Movies';
  if (/(music|vevo|trace|\bmtv\b|afrobeat|dance|clubbing|stingray|hit list)/.test(name)) return 'Music';
  if (/(documentary|nature|wild|earth|history|science|curiosity|magellan|court tv|law &)/.test(name)) return 'Documentary';
  if (/family/.test(name)) return 'Family';
  if (/(africa|afro|ghana|nigeria|uganda|tanzania|zambia|cape town|wazobia|bukedde)/.test(name)) return 'Africa';
  if (/(comedy|game show|entertainment|food|travel|tastemade|bounce)/.test(name)) return 'Entertainment';
  return 'General';
}

/** Normalise one raw bundled/server entry; null when it cannot play in-app. */
export function normalizeLiveChannel(raw: any): LiveChannel | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? raw.title ?? '').trim();
  const url = typeof raw.url === 'string' ? raw.url.trim()
    : typeof raw.streamUrl === 'string' ? raw.streamUrl.trim() : '';
  const kind = String(raw.kind ?? raw.type ?? 'hls').toLowerCase();
  if (!name || !isPlayableLiveUrl(url, kind)) return null;
  const logoRaw = raw.logo ?? raw.image ?? raw.icon ?? raw.cover;
  const logo = typeof logoRaw === 'string' && /^https:\/\//i.test(logoRaw.trim())
    ? logoRaw.trim() : undefined;
  const alternates = asArray<string>(raw.alternates)
    .filter((u) => isPlayableLiveUrl(u, 'hls') && urlKey(u) !== urlKey(url));
  return {
    id: String(raw.id ?? '').trim() || slugify(name),
    name,
    url,
    kind: 'hls',
    category: inferLiveCategory({ name, category: raw.category }),
    ...(logo ? { logo } : {}),
    ...(alternates.length ? { alternates } : {}),
  };
}

/** Merge bundled + server channels: dedupe by playlist URL, and when the
 *  same channel arrives twice with different playlists keep the extra URL
 *  as a failover alternate instead of showing the channel twice. Result is
 *  Kenya-first by category, stable within a category. */
export function mergeLiveChannels(
  bundled: readonly LiveChannel[],
  server: readonly LiveChannel[],
): LiveChannel[] {
  const byUrl = new Map<string, LiveChannel>();
  const byIdentity = new Map<string, LiveChannel>();
  const merged: LiveChannel[] = [];
  for (const raw of [...bundled, ...server]) {
    const channel = normalizeLiveChannel(raw);
    if (!channel) continue;
    const sameUrl = byUrl.get(urlKey(channel.url));
    if (sameUrl) {
      if (!sameUrl.logo && channel.logo) sameUrl.logo = channel.logo;
      continue;
    }
    const identity = byIdentity.get(channel.id) ?? byIdentity.get(nameKey(channel.name));
    if (identity) {
      const known = new Set([identity.url, ...(identity.alternates ?? [])].map(urlKey));
      const extra = [channel.url, ...(channel.alternates ?? [])].filter((u) => !known.has(urlKey(u)));
      if (extra.length) identity.alternates = [...(identity.alternates ?? []), ...extra];
      if (!identity.logo && channel.logo) identity.logo = channel.logo;
      for (const u of [channel.url, ...(channel.alternates ?? [])]) byUrl.set(urlKey(u), identity);
      continue;
    }
    const entry: LiveChannel = { ...channel, alternates: channel.alternates ? [...channel.alternates] : undefined };
    merged.push(entry);
    byUrl.set(urlKey(entry.url), entry);
    for (const u of entry.alternates ?? []) byUrl.set(urlKey(u), entry);
    byIdentity.set(entry.id, entry);
    byIdentity.set(nameKey(entry.name), entry);
  }
  const rank = (c: LiveChannel) => LIVE_CATEGORY_ORDER.indexOf(c.category ?? 'General');
  return merged
    .map((channel, index) => ({ channel, index }))
    .sort((a, b) => rank(a.channel) - rank(b.channel) || a.index - b.index)
    .map(({ channel }) => channel);
}

// ---- On-air checking ----------------------------------------------------

interface ProbeCacheEntry { ok: boolean; at: number }
type ProbeCache = Record<string, ProbeCacheEntry>;

async function readProbeCache(): Promise<ProbeCache> {
  try {
    const raw = await AsyncStorage.getItem(PROBE_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}
async function writeProbeCache(cache: ProbeCache) {
  try {
    // Prune anything older than a week so the cache cannot grow forever.
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const pruned = Object.fromEntries(
      Object.entries(cache).filter(([, v]) => v && typeof v.at === 'number' && v.at > cutoff));
    await AsyncStorage.setItem(PROBE_CACHE_KEY, JSON.stringify(pruned));
  } catch { /* storage unavailable */ }
}

function cachedVerdict(cache: ProbeCache, url: string): boolean | null {
  const entry = cache[url];
  if (!entry || typeof entry.at !== 'number') return null;
  const ttl = entry.ok ? PROBE_OK_TTL_MS : PROBE_DEAD_TTL_MS;
  return Date.now() - entry.at < ttl ? !!entry.ok : null;
}

/** True only when the playlist itself answers with an HLS manifest.
 *  "|Header=value" suffix headers are sent, exactly as the player sends
 *  them, so header-gated playlists are judged fairly. */
export async function probeLiveChannelUrl(
  url: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const { uri, headers } = parseMediaUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(uri, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
        ...(headers ?? {}),
      },
    });
    if (!response.ok) return false;
    const body = await response.text();
    return body.slice(0, 4096).includes('#EXTM3U');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface LiveProbeResult {
  /** Channels confirmed on air, in catalogue (Kenya-first) order. When
   *  `allFailed` is true this is the full unfiltered catalogue instead. */
  channels: LiveChannel[];
  total: number;
  /** Channels hidden because no playlist answered. */
  hidden: number;
  /** Every check failed — almost certainly no connection, not 100 dead
   *  channels. The catalogue is returned unfiltered and nothing is cached
   *  as dead, so the next visit checks again. */
  allFailed: boolean;
}

/** Check every channel (primary playlist, then alternates) with bounded
 *  concurrency, reporting confirmed channels progressively so Kenya shows
 *  first instead of waiting for the whole catalogue. A channel whose
 *  primary is dead but an alternate answers is kept, with the answering
 *  playlist promoted to primary. */
export async function probeLiveChannels(
  channels: readonly LiveChannel[],
  options?: {
    force?: boolean;
    onProgress?: (confirmed: LiveChannel[], checked: number, total: number) => void;
  },
): Promise<LiveProbeResult> {
  const total = channels.length;
  if (!total) return { channels: [], total: 0, hidden: 0, allFailed: false };
  const cache = options?.force ? {} : await readProbeCache();
  const fresh: ProbeCache = { ...cache };
  const alive: (LiveChannel | null)[] = new Array(total).fill(null);
  let networkProbes = 0;

  const checkUrl = async (url: string): Promise<boolean> => {
    if (!options?.force) {
      const verdict = cachedVerdict(cache, url);
      if (verdict !== null) return verdict;
    }
    networkProbes += 1;
    const ok = await probeLiveChannelUrl(url);
    fresh[url] = { ok, at: Date.now() };
    return ok;
  };

  const checkChannel = async (channel: LiveChannel): Promise<LiveChannel | null> => {
    const urls = [channel.url, ...(channel.alternates ?? [])];
    for (let i = 0; i < urls.length; i += 1) {
      // Sequential per channel: alternates are only touched when the
      // primary is dead, so the common case costs one request.
      // eslint-disable-next-line no-await-in-loop
      if (await checkUrl(urls[i])) {
        if (i === 0) return channel;
        const rest = urls.filter((_, j) => j !== i);
        return { ...channel, url: urls[i], alternates: rest.length ? rest : undefined };
      }
    }
    return null;
  };

  for (let start = 0; start < total; start += PROBE_CONCURRENCY) {
    const batch = channels.slice(start, start + PROBE_CONCURRENCY);
    // eslint-disable-next-line no-await-in-loop
    const results = await Promise.all(batch.map(checkChannel));
    results.forEach((result, offset) => { alive[start + offset] = result; });
    options?.onProgress?.(
      alive.filter((c): c is LiveChannel => !!c),
      Math.min(start + PROBE_CONCURRENCY, total),
      total,
    );
  }

  const confirmed = alive.filter((c): c is LiveChannel => !!c);
  const allFailed = confirmed.length === 0 && networkProbes > 0;
  if (!allFailed) {
    // Only cache dead verdicts once the network has proven itself by
    // answering for somebody; otherwise an offline visit would hide the
    // whole catalogue for the dead-TTL window.
    if (confirmed.length === 0) {
      for (const [url, entry] of Object.entries(fresh)) {
        if (!entry.ok && !cache[url]) delete fresh[url];
      }
    }
    await writeProbeCache(fresh);
  }
  return {
    channels: allFailed ? [...channels] : confirmed,
    total,
    hidden: allFailed ? 0 : total - confirmed.length,
    allFailed,
  };
}

// ---- Service --------------------------------------------------------------

export interface LiveCatalogue {
  channels: LiveChannel[];
  /** False when the server list could not be fetched; the bundled
   *  catalogue is still complete on its own. */
  serverOk: boolean;
}

export const liveTvService = {
  /** Server channels only (liveTv.channels), normalised to playable HLS. */
  channels: async (): Promise<LiveChannel[]> => {
    const d = await trpc<any>('liveTv.channels', null);
    return asArray<any>(d?.channels ?? d)
      .map(normalizeLiveChannel)
      .filter((c): c is LiveChannel => !!c);
  },

  /** Bundled catalogue merged with server channels, not yet checked. */
  catalogue: async (): Promise<LiveCatalogue> => {
    let server: LiveChannel[] = [];
    let serverOk = true;
    try {
      server = await liveTvService.channels();
    } catch {
      serverOk = false; // bundled catalogue stands on its own
    }
    return { channels: mergeLiveChannels(BUNDLED_LIVE_CHANNELS, server), serverOk };
  },

  /** Full load for the Live TV screen: merge, then hide channels that are
   *  not answering, reporting confirmed channels as they land. */
  load: async (
    onProgress?: (confirmed: LiveChannel[], checked: number, total: number) => void,
    force = false,
  ): Promise<LiveProbeResult & { serverOk: boolean; catalogue: LiveChannel[] }> => {
    const { channels, serverOk } = await liveTvService.catalogue();
    const result = await probeLiveChannels(channels, { force, onProgress });
    return { ...result, serverOk, catalogue: channels };
  },
};
