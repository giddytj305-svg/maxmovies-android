import { sportsService } from './sportsService';
import { CDN_UA } from './media';
import type {
  SportsChannel, SportsClip, SportsFeedEvent, SportsMatch, StreamSource,
} from '../types';

// Sports stream resolution, reimplemented for MaxMovies from the rules
// the reference app proved out (PRODUCTION_PLAN §1/§2/§5):
//
// 1. A match's streams can come from three places, best first:
//    a. the matching stream-feed event, resolved through the server's
//       sports.channels with the event's `links` channel file (the old
//       app passed match.playPath there, which returns []);
//    b. channels embedded in the match itself (playSource);
//    c. match.playPath when it is a direct playlist URL.
// 2. Channel URLs may carry a "|Header=Value&Header=Value" suffix.
//    Those headers are parsed and sent; they always win over defaults.
// 3. Referer is chosen by CDN host: the match-centre CDNs only answer
//    with the provider site as Referer; feed channels use the channel
//    file's own origin; anything else gets no invented Referer.
// 4. Playable HLS playlists are probed on-device (same headers the
//    player will send, master + first variant) purely to ORDER the
//    list — a failed probe never removes a channel, the phone may
//    still play it. DRM-locked feeds are excluded: expo-video has no
//    licence handling, so offering them would only stall failover.
// 5. At most 10 sources are handed to the player, which fails over
//    between them invisibly (14s watchdog per live source).
//
// None of this is shown in the UI: no server names, hosts or mechanics,
// just Watch / Loading… / an honest "no stream yet" state.

export const MAX_SPORTS_SOURCES = 10;
export const SPORTS_RESOLUTION_TIMEOUT_MS = 14_000;
const PROBE_TIMEOUT_MS = 6_000;
const PROBE_CACHE_MS = 3 * 60_000;

const text = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

// ---------------------------------------------------------------------------
// "|Header=Value" suffix parsing. Suffix pairs are &-joined (older links
// repeat "|" per header — both separators accepted), only the first "="
// splits (cookie/token values contain "="), keys match case-insensitively
// and a later pair wins. Splitting only on "|" glues "&Referer=…" onto
// the User-Agent value, which CDNs answer with 403.
// ---------------------------------------------------------------------------
const CANONICAL_HEADERS: Record<string, string> = {
  'user-agent': 'User-Agent',
  referer: 'Referer',
  origin: 'Origin',
  cookie: 'Cookie',
};

export function parseStreamSuffix(raw: string): { url: string; headers: Record<string, string> } {
  const value = String(raw ?? '');
  const pipe = value.indexOf('|');
  if (pipe < 0) return { url: value.trim(), headers: {} };
  const headers: Record<string, string> = {};
  for (const pair of value.slice(pipe + 1).split(/[&|]/)) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const key = pair.slice(0, eq).trim();
    const headerValue = pair.slice(eq + 1).trim();
    if (!key || !headerValue) continue;
    const existing = Object.keys(headers).find((h) => h.toLowerCase() === key.toLowerCase());
    if (existing) delete headers[existing];
    headers[CANONICAL_HEADERS[key.toLowerCase()] ?? key] = headerValue;
  }
  return { url: value.slice(0, pipe).trim(), headers };
}

function headerOf(headers: Record<string, string>, name: string): string {
  const key = Object.keys(headers).find((h) => h.toLowerCase() === name);
  return key ? headers[key] : '';
}

function originOf(url: string): string {
  try { return new URL(url).origin; } catch { return ''; }
}

/** Default Referer by CDN host. The match-centre signed playlists
 *  (aisports.cc / aoneroom.com) refuse any Referer except the
 *  provider's own site. Feed channels fall back to the channel file's
 *  origin (passed in as context); other hosts get no Referer rather
 *  than a guessed one. A suffix Referer always overrides. */
function defaultReferer(cleanUrl: string, contextReferer?: string): string {
  try {
    const host = new URL(cleanUrl).hostname.toLowerCase();
    if (host === 'aisports.cc' || host.endsWith('.aisports.cc')
      || host === 'aoneroom.com' || host.endsWith('.aoneroom.com')) {
      return 'https://goalnivo.com/';
    }
  } catch { /* fall through */ }
  return contextReferer ?? '';
}

/** Clean URL + the exact headers the player/probe should send. */
export function resolveSportsHeaders(
  raw: string,
  contextReferer?: string,
): { url: string; headers: Record<string, string> } {
  const { url, headers: suffix } = parseStreamSuffix(raw);
  const referer = headerOf(suffix, 'referer') || defaultReferer(url, contextReferer);
  const origin = headerOf(suffix, 'origin') || (referer ? originOf(referer) : '');
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(suffix)) {
    const lower = key.toLowerCase();
    if (lower === 'referer' || lower === 'origin' || lower === 'user-agent') continue;
    headers[key] = value;
  }
  if (referer) headers.Referer = referer;
  if (origin) headers.Origin = origin;
  headers['User-Agent'] = headerOf(suffix, 'user-agent') || CDN_UA;
  return { url, headers };
}

// ---------------------------------------------------------------------------
// Channel normalisation / ordering
// ---------------------------------------------------------------------------
function playableKind(cleanUrl: string): 'HLS' | 'DASH' | 'MP4' | null {
  let parsed: URL;
  try { parsed = new URL(cleanUrl); } catch { return null; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const path = parsed.pathname.toLowerCase();
  if (path.endsWith('.m3u8')) return 'HLS';
  if (path.endsWith('.mpd')) return 'DASH';
  if (path.endsWith('.mp4')) return 'MP4';
  return null;
}

/** Validate one raw channel row (server sports.channels shape, embedded
 *  match channel, or a bare URL string). Returns null for rows with no
 *  playable playlist — including the feed's "no_link" placeholders and
 *  wrapper URLs whose nested stream parameter is not a playlist. */
export function normalizeChannel(raw: unknown): SportsChannel | null {
  const item = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawUrl = typeof raw === 'string' ? raw : text(item.url) || text(item.path) || text(item.link);
  if (!rawUrl || rawUrl.includes('no_link')) return null;
  let { url } = parseStreamSuffix(rawUrl);
  if (!playableKind(url)) {
    // Wrapper URL carrying the real playlist in a query parameter.
    try {
      const nested = new URL(url).searchParams;
      const candidate = nested.get('url') || nested.get('playUrl')
        || nested.get('videoUrl') || nested.get('src') || '';
      if (candidate && playableKind(parseStreamSuffix(candidate).url)) url = candidate;
    } catch { /* not a URL at all */ }
  }
  const kind = playableKind(parseStreamSuffix(url).url);
  if (!kind) return null;
  const scheme = text(item.scheme);
  const api = text(item.api);
  return {
    name: text(item.name) || text(item.title) || 'Live stream',
    // Keep the original string (suffix included) when it was the playable
    // one; headers are resolved from it at play/probe time.
    url: playableKind(parseStreamSuffix(rawUrl).url) ? rawUrl : url,
    tag: text(item.tag) || text(item.linkTag),
    scheme,
    api,
    tokenApi: text(item.tokenApi),
    // The feed stamps scheme "0" on everything; only a named scheme, a
    // licence API field, or a DASH manifest means DRM-locked.
    drm: kind === 'DASH' || Boolean(api) || (scheme !== '' && scheme !== '0'),
    alive: typeof item.alive === 'boolean' ? item.alive : null,
  };
}

export function normalizeChannels(raw: unknown): SportsChannel[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: SportsChannel[] = [];
  for (const entry of list) {
    const channel = normalizeChannel(entry);
    if (!channel) continue;
    const key = parseStreamSuffix(channel.url).url;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(channel);
  }
  return out;
}

/** Play order: probe-confirmed HLS first, unprobed next, probe-failed
 *  after that (still offered), DRM last. Stable within each group so
 *  the provider's own ordering survives. */
export function orderChannels<T extends SportsChannel>(channels: T[]): T[] {
  const rank = (c: SportsChannel) =>
    c.drm ? 3 : c.alive === true ? 0 : c.alive === null || c.alive === undefined ? 1 : 2;
  return channels
    .map((channel, index) => ({ channel, index }))
    .sort((a, b) => rank(a.channel) - rank(b.channel) || a.index - b.index)
    .map((entry) => entry.channel);
}

// ---------------------------------------------------------------------------
// On-device playlist probe (ordering only, never a gate)
// ---------------------------------------------------------------------------
const probeCache = new Map<string, { alive: boolean; at: number }>();

function firstVariantUrl(playlist: string, masterUrl: string): string {
  const lines = playlist.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = lines[j].trim();
      if (!candidate) continue;
      if (candidate.startsWith('#')) break;
      try { return new URL(candidate, masterUrl).toString(); } catch { return ''; }
    }
  }
  return '';
}

async function probeEntry(entry: ChannelEntry): Promise<boolean> {
  const { url, headers } = resolveSportsHeaders(entry.channel.url, entry.contextReferer);
  const cached = probeCache.get(url);
  if (cached && Date.now() - cached.at < PROBE_CACHE_MS) return cached.alive;
  let alive = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (res.ok) {
      const body = await res.text();
      if (body.includes('#EXTM3U')) {
        // A master playlist can answer while every variant refuses, so
        // confirm one variant answers too before calling it alive.
        const variant = firstVariantUrl(body, url);
        if (!variant) alive = true;
        else {
          const vRes = await fetch(variant, { headers, signal: controller.signal });
          alive = vRes.ok && (await vRes.text()).includes('#EXTM3U');
        }
      }
    }
  } catch {
    alive = false;
  } finally {
    clearTimeout(timer);
  }
  probeCache.set(url, { alive, at: Date.now() });
  return alive;
}

// ---------------------------------------------------------------------------
// Turning channels / clips into player sources
// ---------------------------------------------------------------------------
interface ChannelEntry { channel: SportsChannel; contextReferer?: string }

function entryToSource(entry: ChannelEntry, index: number): StreamSource {
  const { url, headers } = resolveSportsHeaders(entry.channel.url, entry.contextReferer);
  return {
    id: `sports-${index}`,
    url,
    // Deliberately generic: channel/server names are mechanics and
    // never reach the UI (player quality button reads "Auto").
    label: 'Auto',
    format: playableKind(url) ?? 'HLS',
    resolution: 0,
    size: 0,
    headers,
  };
}

async function entriesToSources(entries: ChannelEntry[]): Promise<StreamSource[]> {
  const playable = entries.filter((e) => !e.channel.drm).slice(0, MAX_SPORTS_SOURCES);
  const probed = await Promise.all(playable.map(async (entry) => {
    const kind = playableKind(parseStreamSuffix(entry.channel.url).url);
    if (kind !== 'HLS') return entry;
    return { ...entry, channel: { ...entry.channel, alive: await probeEntry(entry) } };
  }));
  const ordered = probed
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const rank = (c: SportsChannel) => (c.alive === true ? 0 : c.alive == null ? 1 : 2);
      return rank(a.entry.channel) - rank(b.entry.channel) || a.index - b.index;
    })
    .map(({ entry }) => entry);
  return ordered.map(entryToSource);
}

export function isPlayableClip(clip: SportsClip | null | undefined): boolean {
  return !!clip && !!playableKind(parseStreamSuffix(clip.url ?? '').url);
}

/** Highlight/replay MP4 as a player source, with the same header rules
 *  (provider CDN host → provider Referer, suffix headers win). */
export function clipToSource(clip: SportsClip): StreamSource | null {
  if (!isPlayableClip(clip)) return null;
  const { url, headers } = resolveSportsHeaders(clip.url);
  return {
    id: `clip-${clip.id || url}`,
    url,
    label: 'Auto',
    format: playableKind(url) ?? 'MP4',
    resolution: 0,
    size: 0,
    headers,
  };
}

// ---------------------------------------------------------------------------
// Matching a fixture to its stream-feed event. Team names differ between
// feeds ("Manchester United" vs "Man Utd"), so matching is token-based:
// filler words drop out, common abbreviations expand, a token matches on
// a ≥3-char prefix, the shorter name must be fully covered with at least
// one exact token, and extra tokens on the longer side must be generic
// (United, City, …). Both teams must match, in either orientation —
// that keeps "Man Utd" from ever matching "Manchester City".
// ---------------------------------------------------------------------------
const GENERIC_TOKENS = new Set([
  'united', 'city', 'town', 'rovers', 'wanderers', 'albion', 'county',
  'athletic', 'hotspur', 'hove', 'real', 'deportivo',
]);
const TOKEN_EXPANSIONS: Record<string, string> = {
  utd: 'united', spurs: 'tottenham', wolves: 'wolverhampton',
};

function teamTokens(name: string): string[] {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !['fc', 'afc', 'sc', 'cf', 'the'].includes(t))
    .map((t) => TOKEN_EXPANSIONS[t] ?? t);
}

export function sameTeam(a: string, b: string): boolean {
  const x = teamTokens(a);
  const y = teamTokens(b);
  if (!x.length || !y.length) return false;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  const used = new Set<number>();
  let exact = false;
  for (const token of shorter) {
    const index = longer.findIndex((other, i) => !used.has(i)
      && (token === other
        || (Math.min(token.length, other.length) >= 3
          && (token.startsWith(other) || other.startsWith(token)))));
    if (index < 0) return false;
    used.add(index);
    if (token === longer[index]) exact = true;
  }
  if (!exact) return false;
  return longer.every((token, i) => used.has(i) || GENERIC_TOKENS.has(token));
}

export function findFeedEvent(
  events: SportsFeedEvent[],
  match: SportsMatch,
): SportsFeedEvent | undefined {
  const candidates = (events ?? []).filter((event) => event.links && !event.ended
    && ((sameTeam(event.teamA, match.team1?.name ?? '')
        && sameTeam(event.teamB, match.team2?.name ?? ''))
      || (sameTeam(event.teamA, match.team2?.name ?? '')
        && sameTeam(event.teamB, match.team1?.name ?? ''))));
  // Live first, then the event closest to the fixture's kickoff.
  return candidates.sort((a, b) =>
    Number(b.live) - Number(a.live)
    || Math.abs((a.startMs || 0) - (match.startTime || 0))
      - Math.abs((b.startMs || 0) - (match.startTime || 0)))[0];
}

// ---------------------------------------------------------------------------
// Resolution entry points. Both return player-ready sources (≤10) or []
// for an honest no-stream state; neither throws.
// ---------------------------------------------------------------------------
export async function resolveEventSources(event: SportsFeedEvent): Promise<StreamSource[]> {
  if (!event?.links || event.ended) return [];
  try {
    const raw = await withTimeout(
      sportsService.channels(event.links), SPORTS_RESOLUTION_TIMEOUT_MS);
    const contextReferer = `${originOf(event.links)}/`;
    return entriesToSources(
      normalizeChannels(raw).map((channel) => ({ channel, contextReferer })));
  } catch {
    return [];
  }
}

export async function resolveMatchSources(
  match: SportsMatch,
  events: SportsFeedEvent[] = [],
): Promise<StreamSource[]> {
  if (!match || match.ended) return [];
  const entries: ChannelEntry[] = [];

  // Feed event first: its channels are the open ones that actually
  // play; the match's own signed link can refuse the phone.
  const feedEvent = findFeedEvent(events, match);
  if (feedEvent?.links) {
    try {
      const raw = await withTimeout(
        sportsService.channels(feedEvent.links), SPORTS_RESOLUTION_TIMEOUT_MS);
      const contextReferer = `${originOf(feedEvent.links)}/`;
      for (const channel of normalizeChannels(raw)) entries.push({ channel, contextReferer });
    } catch {
      // Server resolution failed/timed out — embedded sources below
      // still get their chance; no error reaches the UI from here.
    }
  }

  for (const channel of normalizeChannels(match.channels)) entries.push({ channel });

  const playPathChannel = match.playPath ? normalizeChannel(match.playPath) : null;
  if (playPathChannel) entries.push({ channel: playPathChannel });

  const seen = new Set<string>();
  const deduped = entries.filter((entry) => {
    const key = parseStreamSuffix(entry.channel.url).url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return entriesToSources(deduped);
}
