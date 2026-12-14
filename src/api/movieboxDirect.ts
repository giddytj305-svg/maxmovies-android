import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlaybackData, StreamSource, SubtitleTrack } from '../types';
import { cdnHeaders } from './media';

// Phone-direct MovieBox provider playback resolution.
//
// Why: signed CDN URLs resolved by the Cinemax server are issued to the
// server's IP; Max's phone still got HTTP 429 from bcdnxw.hakunaymatata.com
// after the header fix (2026-12-14). Resolving playback from the phone
// issues the signed URL to the phone's own IP, like the reference app's
// provider fallback.
//
// Shapes probed live 2026-12-14 (datacenter IP, minimal requests):
// - POST https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search-suggest
//   body {keyword}, headers Origin/Referer=<host>, x-request-lang,
//   x-client-info -> 200 {code:0,data:{items,keyword,ops}} and the Bearer
//   token in the `x-user` response header (also Set-Cookie).
// - GET /wefeed-h5api-bff/subject/play?subjectId&se&ep&detailPath with
//   Authorization: Bearer <token> -> 200 {code:0,data:{streams,dash,hls,
//   hasResource,freeNum,limited,vipLocked,codecPriority,playConfig,...}}
// - GET /wefeed-h5api-bff/subject/download?... -> 200 {code:0,data:
//   {captions,downloads,hasResource,...}}
// - Origin host matters (region): moviebox.ph / movie-box.co / moviebox.net
//   returned code 0 from the probe IP; 123movienow.cc / filmboom.top
//   returned 403 "invalid region" there but 123movienow is valid from
//   Max's Kenyan phone IP. Token itself is NOT host-bound (borrowed token
//   play returned 200/code 0 cross-origin); Origin/Referer host decides
//   region validity.
// - CRITICAL (probed 2026-12-14, Stranger Things S1E1): play/download with
//   Referer https://<host>/ return hasResource:false, streams [] on every
//   host/IP, while Referer https://<host>/movies/detail/<detailPath>
//   returns hasResource:true with real streams (480p unlocked, 1080/2160
//   vipLocked with empty url) and download captions. Root-path Referer
//   https://<host>/<detailPath> does NOT work. Token is not even required
//   when the detail Referer is present. Stream items:
//   {id,url,format,resolutions:"480",size,duration,codecName,signCookie,
//   signHeaderKey,vipLocked}; captions {id,url,lan,lanName,size,delay}.
// - Phone diagnostics: only the FIRST bootstrapped host yielded a token;
//   later hosts got no x-user/cookie/body token. Likely RN cookie jar:
//   first set-cookie token is resent on later bootstraps and the provider
//   then issues no new token. Bootstrap therefore uses credentials:'omit'
//   and moviebox.ph (region-valid on both probe and phone IPs) goes first.
//
// Player resolves this FIRST (in parallel with server playback) since
// server-issued signed URLs consistently 429 for Max (2026-12-14, Wi-Fi
// and mobile data); server streams are the fallback pool. Diagnostics
// per host are returned so the error screen can show exactly what each
// provider host answered on the phone.

const BFF = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const HOSTS = ['moviebox.ph', '123movienow.cc', 'movie-box.co', 'moviebox.net', 'filmboom.top'];
const LAST_GOOD_KEY = 'maxmovies:directHost';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';

interface CachedToken { token: string; exp: number }
const tokenCache = new Map<string, CachedToken>();

function headersFor(host: string, token?: string, detailPath?: string): Record<string, string> {
  return {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
    Origin: `https://${host}`,
    // Play/download REQUIRE the detail-page Referer (see header comment);
    // bootstrap/detail use the site root.
    Referer: detailPath ? `https://${host}/movies/detail/${detailPath.replace(/^\/+/, '')}` : `https://${host}/`,
    'x-request-lang': 'en',
    'x-client-info': '{"timezone":"Africa/Nairobi"}',
    ...(token ? { Authorization: `Bearer ${token}`, Cookie: `token=${token}` } : {}),
  };
}

async function fetchJson(url: string, init: RequestInit, timeoutMs = 6000): Promise<{ status: number; headers: Headers; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    let data: any = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    return { status: res.status, headers: res.headers, data };
  } finally {
    clearTimeout(timer);
  }
}

export interface DirectHostOutcome {
  host: string;
  token: string;        // 'ok' | 'http <status>' | 'code <n>' | 'no x-user header' | 'timeout/error'
  play: string;         // 'http <status>/code <n>' | 'timeout/error' | '-'
  download: string;
  streams: number;
  hasResource?: boolean;
  cookies?: string;     // cookie NAMES set by play/download responses
}
export interface DirectPlaybackResult {
  data: PlaybackData | null;
  diagnostics: DirectHostOutcome[];
}

function extractToken(headers: Headers, data: any): { token: string | null; source: string } {
  const xu = headers.get('x-user');
  if (xu) return { token: xu, source: 'x-user' };
  // RN fetch may hide x-user but expose combined set-cookie.
  const sc = headers.get('set-cookie') || '';
  const m = sc.match(/(?:^|[,;]\s*)token=([^;,\s]+)/);
  if (m) { try { return { token: decodeURIComponent(m[1]), source: 'set-cookie' }; } catch { return { token: m[1], source: 'set-cookie' }; } }
  const bodyToken = data?.data?.token || data?.token || data?.data?.accessToken || data?.accessToken;
  if (typeof bodyToken === 'string' && bodyToken) return { token: bodyToken, source: 'body' };
  return { token: null, source: 'none' };
}

function cacheToken(host: string, token: string) {
  let exp = Date.now() + 30 * 60_000;
  try {
    const payload = token.split('.')[1];
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (json?.exp) exp = json.exp * 1000;
  } catch { /* keep default */ }
  tokenCache.set(host, { token, exp });
}

async function tokenFor(host: string): Promise<{ token: string | null; outcome: string }> {
  const cached = tokenCache.get(host);
  if (cached && cached.exp > Date.now() + 60_000) return { token: cached.token, outcome: 'ok (cached)' };
  // Two bootstrap shapes: reference keyword, then empty keyword.
  // credentials:'omit' so RN's cookie jar does not resend the first host's
  // token cookie on later bootstraps (phone: only first host got a token).
  let lastOutcome = 'no token (x-user/cookie/body)';
  for (const keyword of ['a', '']) {
    try {
      const { status, headers, data } = await fetchJson(`${BFF}/subject/search-suggest`, {
        method: 'POST',
        credentials: 'omit',
        headers: { ...headersFor(host), 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
        body: JSON.stringify({ keyword }),
      });
      const hdr = `hdr x-user:${headers.get('x-user') ? 'y' : 'n'} set-cookie:${headers.get('set-cookie') ? 'y' : 'n'}`;
      if (status !== 200) return { token: null, outcome: `http ${status} ${hdr}` };
      if (data?.code !== 0) return { token: null, outcome: `code ${data?.code ?? '?'} ${hdr}` };
      const { token, source } = extractToken(headers, data);
      if (token) { cacheToken(host, token); return { token, outcome: `ok (${source}) http ${status}` }; }
      lastOutcome = `no token http ${status} ${hdr}`;
    } catch (e: any) {
      return { token: null, outcome: e?.name === 'AbortError' ? 'timeout' : 'network error' };
    }
  }
  return { token: null, outcome: lastOutcome };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  return isFinite(n) ? n : 0;
};

function mapStream(raw: any, kind: string, i: number, host: string, detailPath: string, cookieHeader?: string, authToken?: string | null): StreamSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const url = str(raw.url) || str(raw.link) || str(raw.playUrl) || str(raw.src);
  if (!/^https?:\/\//i.test(url)) return null;
  const resolution = num(raw.resolution) || num(raw.resolutions) || num(raw.height) || num(String(raw.quality ?? '').replace(/\D/g, ''));
  const format = str(raw.format) || str(raw.type) || (kind === 'hls' ? 'HLS' : kind === 'dash' ? 'DASH' : /\.m3u8/i.test(url) ? 'HLS' : /\.mpd/i.test(url) ? 'DASH' : 'MP4');
  return {
    id: str(raw.id) || `direct-${kind}-${i}`,
    url,
    label: str(raw.label) || (resolution ? `${resolution}p` : format),
    format,
    resolution,
    size: num(raw.size) || num(raw.fileSize) || num(raw.bytes),
    pool: kind === 'downloads' ? 'download' : 'play',
    // x-user Bearer token that resolved this stream, for CDN probe
    // profiles k-n (token as header). Never shown in diagnostics.
    authToken: authToken ?? undefined,
    headers: (() => {
      const h = cdnHeaders(host, detailPath, raw, url);
      // Cookies set by the play/download response itself (probed
      // 2026-12-14: Set-Cookie token=... on both) may be what the CDN
      // checks; carry them on the file request, merged with any
      // signCookie from the stream item.
      if (cookieHeader) h.Cookie = h.Cookie ? `${h.Cookie}; ${cookieHeader}` : cookieHeader;
      return h;
    })(),
  };
}

function mapSubtitle(raw: any): SubtitleTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const url = str(raw.url) || str(raw.link) || str(raw.src);
  if (!/^https?:\/\//i.test(url)) return null;
  const language = str(raw.language) || str(raw.lanName) || str(raw.name) || str(raw.lan) || str(raw.code);
  return { url, code: str(raw.code) || str(raw.lan) || language, language };
}

// Parse Set-Cookie response header into a Cookie request header value +
// cookie names (for diagnostics; values never shown). RN may combine
// multiple cookies into one string; split on commas that precede a
// new name= pair.
function cookiesFromHeaders(headers: Headers): { header: string; names: string[] } {
  const raw = headers.get('set-cookie') || '';
  const pairs: string[] = []; const names: string[] = [];
  for (const part of raw.split(/,(?=\s*[A-Za-z0-9_\-]+=)/)) {
    const first = part.split(';')[0].trim();
    const eq = first.indexOf('=');
    if (eq > 0) { pairs.push(first); names.push(first.slice(0, eq)); }
  }
  return { header: pairs.join('; '), names };
}

async function playFromHost(
  host: string, subjectId: string, detailPath: string, season: number, episode: number,
  borrowed?: { token: string; from: string },
): Promise<{ data: PlaybackData | null; outcome: DirectHostOutcome }> {
  const outcome: DirectHostOutcome = { host, token: '-', play: '-', download: '-', streams: 0 };
  let token: string | null = null;
  if (borrowed) { token = borrowed.token; outcome.token = `borrowed from ${borrowed.from}`; }
  else {
    const r = await tokenFor(host);
    token = r.token; outcome.token = r.outcome;
  }
  // No token is not fatal: with the detail-page Referer, play/download
  // returned streams even unauthenticated in probes. Still attempt.
  if (!token) outcome.token = `${outcome.token}; play attempted without token`;
  const qs = new URLSearchParams({
    subjectId, se: String(season), ep: String(episode), detailPath,
  }).toString();
  const init = { method: 'GET', credentials: 'omit' as const, headers: headersFor(host, token ?? undefined, detailPath) };
  const [play, download] = await Promise.allSettled([
    fetchJson(`${BFF}/subject/play?${qs}`, init),
    fetchJson(`${BFF}/subject/download?${qs}`, init),
  ]);
  const streams: StreamSource[] = [];
  const subtitles: SubtitleTrack[] = [];
  const cookieNames = new Set<string>();
  let maxResolution = 0;
  const collect = (res: PromiseSettledResult<any>, field: 'play' | 'download') => {
    if (res.status !== 'fulfilled') {
      outcome[field] = res.reason?.name === 'AbortError' ? 'timeout' : 'network error';
      return;
    }
    const d = res.value?.data;
    outcome[field] = `http ${res.value?.status}/code ${d?.code ?? '?'}`;
    const cookies = res.value?.headers ? cookiesFromHeaders(res.value.headers) : { header: '', names: [] as string[] };
    cookies.names.forEach((n) => cookieNames.add(n));
    const cap = num(d?.data?.playConfig?.maxResolution);
    if (cap) maxResolution = cap;
    if (typeof d?.data?.hasResource === 'boolean') outcome.hasResource = d.data.hasResource;
    if (res.value?.status !== 200 || d?.code !== 0 || !d?.data) return;
    for (const kind of ['streams', 'downloads', 'hls', 'dash']) {
      const arr = Array.isArray(d.data[kind]) ? d.data[kind] : [];
      arr.forEach((raw: any, i: number) => {
        const mapped = mapStream(raw, kind, i, host, detailPath, cookies.header || undefined, token);
        if (mapped) streams.push(mapped);
      });
    }
    const caps = Array.isArray(d.data.captions) ? d.data.captions : [];
    caps.forEach((raw: any) => { const sub = mapSubtitle(raw); if (sub) subtitles.push(sub); });
  };
  collect(play, 'play');
  collect(download, 'download');
  const deduped = [...new Map(streams.map((st) => [st.url, st])).values()]
    .sort((a, b) => (a.resolution || 0) - (b.resolution || 0));
  outcome.streams = deduped.length;
  outcome.cookies = cookieNames.size ? [...cookieNames].join(',') : 'none';
  if (!deduped.length) return { data: null, outcome };
  const subs = [...new Map(subtitles.map((sub) => [sub.url, sub])).values()];
  return { data: { streams: deduped, subtitles: subs, maxResolution: maxResolution || undefined, cookieNames: [...cookieNames] }, outcome };
}

async function resolveAcrossHosts(
  ordered: string[], subjectId: string, detailPath: string, season: number, episode: number,
  diagnostics: DirectHostOutcome[],
): Promise<PlaybackData | null> {
  // Sequential per host (parallel bootstrap on phone yielded missing
  // x-user for 4/5 hosts, 2026-12-14 diagnostics); play+download within
  // a host stay parallel. First token obtained is borrowed for hosts
  // whose own bootstrap yields none.
  let borrowed: { token: string; from: string } | undefined;
  for (const host of ordered) {
    let result = await playFromHost(host, subjectId, detailPath, season, episode)
      .catch(() => ({ data: null, outcome: { host, token: 'error', play: '-', download: '-', streams: 0 } as DirectHostOutcome }));
    diagnostics.push(result.outcome);
    const cached = tokenCache.get(host);
    if (cached && !borrowed) borrowed = { token: cached.token, from: host };
    if (result.data?.streams.length) {
      AsyncStorage.setItem(LAST_GOOD_KEY, host).catch(() => {});
      return result.data;
    }
    // Own bootstrap failed but another host gave a token: retry this
    // Origin with the borrowed token before giving up on it.
    if (result.outcome.play === '-' && borrowed && borrowed.from !== host) {
      result = await playFromHost(host, subjectId, detailPath, season, episode, borrowed)
        .catch(() => ({ data: null, outcome: { host, token: 'error', play: '-', download: '-', streams: 0 } as DirectHostOutcome }));
      diagnostics.push(result.outcome);
      if (result.data?.streams.length) {
        AsyncStorage.setItem(LAST_GOOD_KEY, host).catch(() => {});
        return result.data;
      }
    }
  }
  return null;
}

export async function directPlaybackWithDiagnostics(
  subjectId: string, detailPath: string, season = 0, episode = 0,
): Promise<DirectPlaybackResult> {
  const diagnostics: DirectHostOutcome[] = [];
  if (!subjectId) return { data: null, diagnostics };
  let ordered = HOSTS;
  try {
    const last = await AsyncStorage.getItem(LAST_GOOD_KEY);
    if (last && HOSTS.includes(last)) ordered = [last, ...HOSTS.filter((h) => h !== last)];
  } catch { /* ignore */ }
  let data = await resolveAcrossHosts(ordered, subjectId, detailPath, season, episode, diagnostics);
  // Reference fallback: season/episode 0/0 when the specific episode is empty.
  if (!data?.streams.length && (season !== 0 || episode !== 0)) {
    data = await resolveAcrossHosts(ordered, subjectId, detailPath, 0, 0, diagnostics);
  }
  return { data, diagnostics };
}

export async function directPlayback(
  subjectId: string, detailPath: string, season = 0, episode = 0,
): Promise<PlaybackData | null> {
  const { data } = await directPlaybackWithDiagnostics(subjectId, detailPath, season, episode);
  return data;
}
