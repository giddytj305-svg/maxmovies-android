import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from '../config';
import { CDN_ORIGIN, CDN_REFERER, CDN_UA, isHakunayUrl, parseMediaUrl } from './media';
import type { StreamSource } from '../types';

// Self-solving CDN probe (2026-12-14): direct streams resolve on the
// phone (5 streams, Money Heist S1E1) but every hakunaymatata CDN file
// request still returns HTTP 429, and the developer doc's Part 4 (exact
// CDN header set) is truncated/unavailable. Instead of guessing one
// header identity, the app itself tests which profile the CDN accepts
// from THIS phone/IP, with tiny sequential Range requests, then applies
// the winner to playback and downloads.
//
// Rate-limit care: sequential only, max ~11 requests of 1 KB, stop at
// first success, and a winning profile is cached in AsyncStorage so
// later titles cost a single confirmation request. If everything 429s
// we stop — no loops, no hammering.

// v2: r-cinemax-exact must be probed first; a winner cached by the
// a-q sweep must not preempt it.
const CACHE_KEY = 'maxmovies:cdnProfile:v2';
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36';
const EXOPLAYER_UA = 'ExoPlayerLib/1.9.0 (Linux; Android 14)';

export type CdnUrlForm = 'https' | 'http' | 'proxy';

export interface CdnProbeAttempt {
  profile: string;          // profile id, e.g. 'b-web-identity'
  label: string;
  urlForm: CdnUrlForm;
  status: number | 'timeout' | 'network' | 'skipped';
  ok: boolean;
  note?: string;
}
export interface CdnWinner {
  profile: string;
  label: string;
  headers: Record<string, string>;
  urlForm: CdnUrlForm;
}
export interface CdnProbeOutcome {
  winner: CdnWinner | null;
  attempts: CdnProbeAttempt[];
  fromCache: boolean;
}

interface Profile {
  id: string;
  label: string;
  build: (ctx: ProbeContext) => Record<string, string> | null; // null = skip
  noRange?: boolean;        // full GET, abort after headers (profile q)
}
interface ProbeContext {
  host: string;             // resolving provider host, e.g. moviebox.ph
  detailPath: string;
  cookie?: string;          // signCookie / token cookie if the stream carries one
  token?: string;           // x-user Bearer token that resolved the stream
}

const detailReferer = (ctx: ProbeContext) =>
  `https://${ctx.host}/movies/detail/${ctx.detailPath.replace(/^\/+/, '')}`;

// Order matters: r-cinemax-exact first — the fixed identity the
// reference player sends (Referer https://123movienow.cc/, Origin
// https://123movienow.cc, X11 Chrome 139 UA), recovered from source
// 2026-12-15. It differs from f-root-referer (resolving-host root +
// old Windows UA) and was never in the a-q sweep. The rest stay as
// diagnostics/fallback if r is rejected.
const PROFILES: Profile[] = [
  { id: 'r-cinemax-exact', label: 'Cinemax exact 123movienow Referer+Origin+UA', build: () => ({
      Referer: CDN_REFERER, Origin: CDN_ORIGIN, 'User-Agent': CDN_UA }) },
  { id: 'a-none', label: 'no custom headers', build: () => ({}) },
  { id: 'b-web-identity', label: 'desktop UA+Origin+detail Referer', build: (c) => ({
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c) }) },
  // Play/download responses Set-Cookie (token=... probed 2026-12-14);
  // CDN may require that cookie WITH the web identity, not alone.
  { id: 'j-cookie-identity', label: 'Cookie+desktop UA+Origin+detail Referer', build: (c) => (c.cookie ? {
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c), Cookie: c.cookie } : null) },
  { id: 'c-mobile', label: 'mobile Chrome UA+detail Referer', build: (c) => ({
      'User-Agent': MOBILE_UA, Referer: detailReferer(c) }) },
  { id: 'd-exoplayer', label: 'ExoPlayer UA only', build: () => ({ 'User-Agent': EXOPLAYER_UA }) },
  { id: 'e-referer-only', label: 'detail Referer only', build: (c) => ({ Referer: detailReferer(c) }) },
  { id: 'f-root-referer', label: 'root Referer+desktop UA', build: (c) => ({
      'User-Agent': CDN_UA, Referer: `https://${c.host}/` }) },
  { id: 'g-origin-only', label: 'Origin only', build: (c) => ({ Origin: `https://${c.host}` }) },
  { id: 'h-accept', label: 'Accept */*+desktop UA', build: () => ({
      'User-Agent': CDN_UA, Accept: '*/*' }) },
  { id: 'i-cookie', label: 'Cookie only', build: (c) => (c.cookie ? { Cookie: c.cookie } : null) },
  // Token-as-header family (2026-12-14 late: VPN also 429 with cookie
  // sent, so the missing piece may be the x-user token presented as a
  // header to the CDN, as the BFF itself requires it that way).
  { id: 'k-xuser', label: 'x-user token+identity', build: (c) => (c.token ? {
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c), 'x-user': c.token } : null) },
  { id: 'l-auth', label: 'Authorization Bearer+identity', build: (c) => (c.token ? {
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c), Authorization: `Bearer ${c.token}` } : null) },
  { id: 'm-token-header', label: 'token header+identity', build: (c) => (c.token ? {
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c), token: c.token } : null) },
  { id: 'n-cookie-xuser', label: 'Cookie+x-user+identity', build: (c) => (c.token && c.cookie ? {
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c), Cookie: c.cookie, 'x-user': c.token } : null) },
  { id: 'o-sec-fetch', label: 'Sec-Fetch video+identity+Cookie', build: (c) => ({
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c),
      'Sec-Fetch-Dest': 'video', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Site': 'cross-site',
      ...(c.cookie ? { Cookie: c.cookie } : {}) }) },
  // p: same as j but explicitly Range+identity+cookie. NOTE: probeOnce
  // already sends Range on every profile; RN fetch may strip/override
  // Range — if p and j differ, Range handling is the variable. Kept as
  // its own line so diagnostics show it was tested deliberately.
  { id: 'p-range-identity', label: 'Range+identity+Cookie', build: (c) => (c.cookie ? {
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c), Cookie: c.cookie, Range: 'bytes=0-1023' } : null) },
  // q: full GET with NO Range header, abort once headers arrive. Some
  // nginx rate-limit rules key on Range requests (anti-download); a
  // plain GET is what a browser <video> first request can look like.
  { id: 'q-no-range', label: 'full GET no Range+identity+Cookie', noRange: true, build: (c) => ({
      'User-Agent': CDN_UA, Origin: `https://${c.host}`, Referer: detailReferer(c),
      ...(c.cookie ? { Cookie: c.cookie } : {}) }) },
];

export function transformCdnUrl(url: string, form: CdnUrlForm): string {
  const { uri } = parseMediaUrl(url);
  if (form === 'http') return uri.replace(/^https:\/\//i, 'http://');
  if (form === 'proxy') return `${API_BASE_URL}/api/media-proxy?url=${encodeURIComponent(uri)}`;
  return uri;
}

// Per-stream auth headers (signHeaderKey / custom) ride along regardless
// of profile. Cookie is profile-controlled (j/i/n/o/p/q include it
// explicitly) so profiles like a-none stay pure — previously the cookie
// leaked into every profile, making diagnostics misleading.
function authHeadersOf(stream: StreamSource): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(stream.headers ?? {})) {
    if (!/^(user-agent|origin|referer|accept|cookie)$/i.test(k)) out[k] = v;
  }
  return out;
}
function cookieOf(stream: StreamSource): string | undefined {
  for (const [k, v] of Object.entries(stream.headers ?? {})) {
    if (/^cookie$/i.test(k)) return v;
  }
  return undefined;
}
function tokenOf(stream: StreamSource): string | undefined {
  if (stream.authToken) return stream.authToken;
  const m = (cookieOf(stream) || '').match(/(?:^|;\s*)token=([^;]+)/);
  return m ? m[1] : undefined;
}

async function probeOnce(
  url: string, form: CdnUrlForm, headers: Record<string, string>, timeoutMs = 2500, noRange = false,
): Promise<{ status: number | 'timeout' | 'network'; ok: boolean; note?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(transformCdnUrl(url, form), {
      method: 'GET',
      credentials: 'omit',
      headers: noRange ? headers : { Range: 'bytes=0-1023', ...headers },
      signal: controller.signal,
    });
    // Never download the file: headers/status are the whole answer.
    try { await res.body?.cancel(); } catch { /* ignore */ }
    const type = res.headers.get('content-type') || '';
    // A 200 HTML page is an error page, not video bytes.
    const ok = (res.status === 200 || res.status === 206) && !/text\/html/i.test(type);
    return { status: res.status, ok, note: ok ? undefined : /text\/html/i.test(type) ? 'html response' : undefined };
  } catch (e: any) {
    return { status: e?.name === 'AbortError' ? 'timeout' : 'network', ok: false };
  } finally {
    clearTimeout(timer);
  }
}

interface CachedProfile { profile: string; urlForm: CdnUrlForm; savedAt: number }

async function readCache(): Promise<CachedProfile | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.profile === 'string' && ['https', 'http', 'proxy'].includes(parsed?.urlForm)) return parsed;
  } catch { /* ignore */ }
  return null;
}

export async function clearCachedCdnProfile(): Promise<void> {
  try { await AsyncStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
}

/**
 * Probe the CDN with the given stream URL. Returns the winning header
 * profile + URL form, or null if every profile was rejected.
 * Only meaningful for hakunaymatata URLs; returns null winner with no
 * attempts for anything else.
 */
export async function probeCdn(
  stream: StreamSource, detailPath: string, host = '123movienow.cc',
  options?: { onlyProfiles?: string[]; skipAltForms?: boolean; deadline?: number },
): Promise<CdnProbeOutcome> {
  const attempts: CdnProbeAttempt[] = [];
  if (!isHakunayUrl(stream.url)) return { winner: null, attempts, fromCache: false };
  const auth = authHeadersOf(stream);
  const ctx: ProbeContext = { host, detailPath, cookie: cookieOf(stream), token: tokenOf(stream) };
  const byId = new Map(PROFILES.map((p) => [p.id, p]));

  const tryProfile = async (profile: Profile, form: CdnUrlForm): Promise<CdnWinner | null> => {
    const built = profile.build(ctx);
    if (built === null) {
      attempts.push({ profile: profile.id, label: `${stream.pool ?? 'play'}-pool ${profile.label}`, urlForm: form, status: 'skipped', ok: false, note: 'no token/cookie available' });
      return null;
    }
    const headers = { ...built, ...auth };
    const r = await probeOnce(stream.url, form, headers, 2500, profile.noRange);
    attempts.push({ profile: profile.id, label: `${stream.pool ?? 'play'}-pool ${profile.label}`, urlForm: form, status: r.status, ok: r.ok, note: r.note });
    return r.ok ? { profile: profile.id, label: profile.label, headers, urlForm: form } : null;
  };

  // Cached winner first: one confirmation request in the common case.
  const cached = await readCache();
  if (cached && byId.has(cached.profile)) {
    const winner = await tryProfile(byId.get(cached.profile)!, cached.urlForm);
    if (winner) return { winner, attempts, fromCache: true };
    // Cached profile stopped working: fall through to the full sweep.
  }

  for (const profile of PROFILES) {
    if (options?.deadline && Date.now() > options.deadline) break; // total probe budget
    if (options?.onlyProfiles && !options.onlyProfiles.includes(profile.id)) continue;
    if (cached && profile.id === cached.profile && cached.urlForm === 'https') continue; // just failed
    const winner = await tryProfile(profile, 'https');
    if (winner) {
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify(
        { profile: winner.profile, urlForm: winner.urlForm, savedAt: Date.now() } satisfies CachedProfile)).catch(() => {});
      return { winner, attempts, fromCache: false };
    }
  }

  // Alternate URL forms, one tiny probe each: plain http (some CDNs
  // rate-limit only the TLS endpoint / SNI), then the media-proxy
  // (documented web-only and 403 from datacenter, but the phone is a
  // different IP — worth exactly one probe).
  const altForms: { form: CdnUrlForm; profile: Profile }[] = [
    { form: 'http', profile: byId.get('b-web-identity')! },
    // Proxy probed 2026-12-14: no headers -> 426, identity headers ->
    // 403 JSON. Different gate; test proxy WITH identity+cookie on phone.
    { form: 'proxy', profile: byId.get('j-cookie-identity')! },
    { form: 'proxy', profile: byId.get('a-none')! },
  ];
  for (const { form, profile } of options?.skipAltForms ? [] : altForms) {
    if (options?.deadline && Date.now() > options.deadline) break;
    if (cached && cached.urlForm === form && cached.profile === profile.id) continue;
    const winner = await tryProfile(profile, form);
    if (winner) {
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify(
        { profile: winner.profile, urlForm: winner.urlForm, savedAt: Date.now() } satisfies CachedProfile)).catch(() => {});
      return { winner, attempts, fromCache: false };
    }
  }

  // Everything rejected: drop any stale cache so the next title probes
  // fresh, and stop. No loop.
  await clearCachedCdnProfile();
  return { winner: null, attempts, fromCache: false };
}

/** Probe play-pool first; if rejected, abbreviated sweep on the
 *  download-pool URL (bcdnw vs bcdnxw are different CDN hosts and may
 *  rate-limit independently). */
export async function probeCdnPools(
  streams: StreamSource[], detailPath: string, host = '123movienow.cc',
): Promise<CdnProbeOutcome> {
  const hakunay = streams.filter((st) => isHakunayUrl(st.url));
  const playTarget = hakunay.find((st) => st.pool !== 'download') ?? hakunay[0];
  if (!playTarget) return { winner: null, attempts: [], fromCache: false };
  const deadline = Date.now() + 20000; // hard probe budget (18 profiles now) so diagnostics still appear fast
  const first = await probeCdn(playTarget, detailPath, host, { deadline });
  if (first.winner) return first;
  const dlTarget = hakunay.find((st) => st.pool === 'download' && st.url !== playTarget.url);
  if (!dlTarget) return first;
  const second = await probeCdn(dlTarget, detailPath, host,
    { onlyProfiles: ['r-cinemax-exact', 'a-none', 'j-cookie-identity', 'k-xuser', 'n-cookie-xuser', 'o-sec-fetch', 'q-no-range'], skipAltForms: true, deadline });
  return { winner: second.winner, attempts: [...first.attempts, ...second.attempts], fromCache: false };
}

/** Apply a probe winner to a stream: URL form + identity headers,
 *  preserving that stream's own auth headers. Non-CDN streams unchanged. */
export function applyCdnWinner(stream: StreamSource, winner: CdnWinner | null): StreamSource {
  if (!winner || !isHakunayUrl(stream.url)) return stream;
  return {
    ...stream,
    url: transformCdnUrl(stream.url, winner.urlForm),
    headers: { ...winner.headers, ...authHeadersOf(stream) },
  };
}

export function formatProbeAttempts(outcome: CdnProbeOutcome | null): string {
  if (!outcome || !outcome.attempts.length) return 'CDN probe: not run';
  const lines = outcome.attempts.map((a) =>
    `probe ${a.profile} (${a.label}) via ${a.urlForm} -> ${typeof a.status === 'number' ? `HTTP ${a.status}` : a.status}${a.ok ? ' OK' : ''}${a.note ? ` (${a.note})` : ''}`);
  lines.push(outcome.winner
    ? `CDN probe winner: ${outcome.winner.profile} via ${outcome.winner.urlForm}${outcome.fromCache ? ' (cached)' : ''}`
    : 'CDN probe winner: none — every header profile rejected');
  return lines.join('\n');
}
