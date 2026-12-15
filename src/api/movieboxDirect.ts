import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlaybackData, StreamSource, SubtitleTrack } from '../types';
import { cdnHeaders } from './media';

// Phone-direct MovieBox playback resolution, Cinemax-exact construction
// (reference source recovered 2026-12-15, lib/moviebox-direct.ts
// probePlaybackHost/probeAllHosts + bffPlayHeaders). Equivalent
// construction implemented in our architecture (diagnostics, play/
// download pools, cap-aware quality kept); not copied wholesale.
//
// Exact construction:
// - Resolve against the provider HOST itself (not h5-api.aoneroom.com):
//   GET https://<host>/wefeed-h5api-bff/subject/play and .../download
// - Host order: 123movienow.cc, moviebox.ph, movie-box.co,
//   moviebox.net, filmboom.top. Last-good host remembered (persisted)
//   and tried first; if it yields nothing, the remaining hosts are
//   probed in parallel and the first hit in order wins.
// - Referer is the SPA play page:
//   https://<host>/spa/videoPlayPage/movies/<detailPath>
//     ?id=<subjectId>&detailSe=<season>&detailEp=<episode>&lang=en
//   (detailSe/detailEp omitted when 0, as in the reference.)
// - Headers: desktop Chrome 139 (X11 Linux) UA, sec-ch-ua set,
//   sec-fetch same-origin/cors/empty, x-client-info
//   {"timezone":"Africa/Nairobi"}, no-cache, accept-language,
//   cookie uuid=<random UUID> fresh per request. NO token: no Bearer,
//   no x-user, no token cookie, no bootstrap call.
// - Query: subjectId, se, ep, detailPath, _=Date.now().
// - Play + download in parallel per host.
// - CDN file requests carry the fixed 123movienow identity from
//   media.ts cdnHeaders (downloads add Accept: */*).
//
// Earlier builds resolved via h5-api with a bootstrapped Bearer token
// and a /movies/detail/<detailPath> Referer; streams resolved but the
// CDN 429'd every file request on Max's phone (all header profiles
// a-q, both pools, VPN too). This construction is the remaining
// difference from the reference app.

const HOSTS = ['123movienow.cc', 'moviebox.ph', 'movie-box.co', 'moviebox.net', 'filmboom.top'];
const LAST_GOOD_KEY = 'maxmovies:directHost';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';

function randomUuid(): string {
  const cryptoObject = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') return cryptoObject.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function playPageReferer(host: string, subjectId: string, detailPath: string, season: number, episode: number): string {
  const params = new URLSearchParams({ id: subjectId });
  if (season) params.set('detailSe', String(season));
  if (episode) params.set('detailEp', String(episode));
  params.set('lang', 'en');
  return `https://${host}/spa/videoPlayPage/movies/${detailPath.replace(/^\/+/, '')}?${params.toString()}`;
}

// Fresh uuid cookie per request, exactly as the reference builds it.
function playHeaders(referer: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'Accept-Language': 'en-GB,en-US;q=0.9,en;q=0.8',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    'sec-ch-ua': '"Chromium";v="139", "Not;A=Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Linux"',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
    'x-client-info': '{"timezone":"Africa/Nairobi"}',
    Referer: referer,
    'User-Agent': UA,
    Cookie: `uuid=${randomUuid()}`,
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
  token: string;        // always 'none (cinemax-exact)' now; kept for diagnostics shape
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

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  return isFinite(n) ? n : 0;
};

function mapStream(raw: any, kind: string, i: number): StreamSource | null {
  if (!raw || typeof raw !== 'object') return null;
  const url = str(raw.url) || str(raw.link) || str(raw.playUrl) || str(raw.src);
  if (!/^https?:\/\//i.test(url)) return null;
  const resolution = num(raw.resolution) || num(raw.resolutions) || num(raw.height) || num(String(raw.quality ?? '').replace(/\D/g, ''));
  const format = str(raw.format) || str(raw.type) || (kind === 'hls' ? 'HLS' : kind === 'dash' ? 'DASH' : /\.m3u8/i.test(url) ? 'HLS' : /\.mpd/i.test(url) ? 'DASH' : 'MP4');
  const pool = kind === 'downloads' ? 'download' as const : 'play' as const;
  return {
    id: str(raw.id) || `direct-${kind}-${i}`,
    url,
    label: str(raw.label) || (resolution ? `${resolution}p` : format),
    format,
    resolution,
    size: num(raw.size) || num(raw.fileSize) || num(raw.bytes),
    pool,
    // Cinemax-exact CDN identity; download-pool streams also carry
    // Accept: */* (reference lib/downloads.ts MEDIA_HEADERS).
    headers: cdnHeaders({ download: pool === 'download' }),
  };
}

function mapSubtitle(raw: any): SubtitleTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const url = str(raw.url) || str(raw.link) || str(raw.src);
  if (!/^https?:\/\//i.test(url)) return null;
  const language = str(raw.language) || str(raw.lanName) || str(raw.name) || str(raw.lan) || str(raw.code);
  return { url, code: str(raw.code) || str(raw.lan) || language, language };
}

// Cookie NAMES from Set-Cookie, for diagnostics only (values never
// shown, and no longer sent to the CDN — reference sends none).
function cookieNamesFromHeaders(headers: Headers): string[] {
  const raw = headers.get('set-cookie') || '';
  const names: string[] = [];
  for (const part of raw.split(/,(?=\s*[A-Za-z0-9_\-]+=)/)) {
    const first = part.split(';')[0].trim();
    const eq = first.indexOf('=');
    if (eq > 0) names.push(first.slice(0, eq));
  }
  return names;
}

async function playFromHost(
  host: string, subjectId: string, detailPath: string, season: number, episode: number,
): Promise<{ data: PlaybackData | null; outcome: DirectHostOutcome }> {
  const outcome: DirectHostOutcome = { host, token: 'none (cinemax-exact)', play: '-', download: '-', streams: 0 };
  const referer = playPageReferer(host, subjectId, detailPath, season, episode);
  const qs = () => new URLSearchParams({
    subjectId, se: String(season), ep: String(episode), detailPath, _: String(Date.now()),
  }).toString();
  // Play + download parallel; each request gets its own fresh uuid
  // cookie and cache-buster, as in the reference probe.
  const [play, download] = await Promise.allSettled([
    fetchJson(`https://${host}/wefeed-h5api-bff/subject/play?${qs()}`,
      { method: 'GET', credentials: 'omit', headers: playHeaders(referer) }),
    fetchJson(`https://${host}/wefeed-h5api-bff/subject/download?${qs()}`,
      { method: 'GET', credentials: 'omit', headers: playHeaders(referer) }),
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
    if (res.value?.headers) cookieNamesFromHeaders(res.value.headers).forEach((n) => cookieNames.add(n));
    const cap = num(d?.data?.playConfig?.maxResolution);
    if (cap) maxResolution = cap;
    if (typeof d?.data?.hasResource === 'boolean') outcome.hasResource = d.data.hasResource;
    if (res.value?.status !== 200 || d?.code !== 0 || !d?.data) return;
    for (const kind of ['streams', 'downloads', 'hls', 'dash']) {
      const arr = Array.isArray(d.data[kind]) ? d.data[kind] : [];
      arr.forEach((raw: any, i: number) => {
        const mapped = mapStream(raw, kind, i);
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
  // Reference order: first host (last-good or 123movienow.cc) alone;
  // if it yields nothing, remaining hosts in parallel, first hit in
  // order wins and becomes the remembered last-good host.
  const attempt = (host: string) => playFromHost(host, subjectId, detailPath, season, episode)
    .catch(() => ({ data: null, outcome: { host, token: 'none (cinemax-exact)', play: 'error', download: '-', streams: 0 } as DirectHostOutcome }));
  const first = await attempt(ordered[0]);
  diagnostics.push(first.outcome);
  if (first.data?.streams.length) {
    AsyncStorage.setItem(LAST_GOOD_KEY, ordered[0]).catch(() => {});
    return first.data;
  }
  if (ordered.length > 1) {
    const rest = await Promise.all(ordered.slice(1).map(attempt));
    rest.forEach((r) => diagnostics.push(r.outcome));
    const hit = rest.findIndex((r) => r.data?.streams.length);
    if (hit >= 0) {
      AsyncStorage.setItem(LAST_GOOD_KEY, ordered[hit + 1]).catch(() => {});
      return rest[hit].data;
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
  // Reference fallback order: episode without season tries 0/0 first;
  // otherwise the specific season/episode, then 0/0.
  let data: PlaybackData | null = null;
  if (season === 0 && episode > 0) {
    data = await resolveAcrossHosts(ordered, subjectId, detailPath, 0, 0, diagnostics);
    if (!data?.streams.length) data = await resolveAcrossHosts(ordered, subjectId, detailPath, season, episode, diagnostics);
  } else {
    data = await resolveAcrossHosts(ordered, subjectId, detailPath, season, episode, diagnostics);
    if (!data?.streams.length && (season > 0 || episode > 0)) {
      data = await resolveAcrossHosts(ordered, subjectId, detailPath, 0, 0, diagnostics);
    }
  }
  return { data, diagnostics };
}

export async function directPlayback(
  subjectId: string, detailPath: string, season = 0, episode = 0,
): Promise<PlaybackData | null> {
  const { data } = await directPlaybackWithDiagnostics(subjectId, detailPath, season, episode);
  return data;
}
