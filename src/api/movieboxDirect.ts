import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PlaybackData, StreamSource, SubtitleTrack } from '../types';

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
//   returned code 0; 123movienow.cc / filmboom.top returned 403
//   "invalid region" from the probe IP; legacy h5.aoneroom.com play/download
//   also 403 invalid region; direct https://<host>/wefeed-h5api-bff timed
//   out. Streams were EMPTY from the datacenter IP for every allowed host
//   (hasResource:false) while BFF detail said hasResource:true, so stream
//   item fields could not be observed; mapping below is alias-defensive and
//   only accepts items with a real http(s) URL. On a Kenyan phone IP the
//   same requests are expected to return streams (reference app behaviour).
//
// Server playback stays primary; this is the 429/no-stream fallback.

const BFF = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const HOSTS = ['123movienow.cc', 'moviebox.ph', 'movie-box.co', 'moviebox.net', 'filmboom.top'];
const LAST_GOOD_KEY = 'maxmovies:directHost';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';

interface CachedToken { token: string; exp: number }
const tokenCache = new Map<string, CachedToken>();

function headersFor(host: string, token?: string): Record<string, string> {
  return {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
    Origin: `https://${host}`,
    Referer: `https://${host}/`,
    'x-request-lang': 'en',
    'x-client-info': '{"timezone":"Africa/Nairobi"}',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

async function tokenFor(host: string): Promise<string | null> {
  const cached = tokenCache.get(host);
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  try {
    const { status, headers, data } = await fetchJson(`${BFF}/subject/search-suggest`, {
      method: 'POST',
      headers: { ...headersFor(host), 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyword: 'a' }),
    });
    const token = headers.get('x-user');
    if (status !== 200 || data?.code !== 0 || !token) return null;
    // JWT payload exp (seconds) when parseable; else cache 30 minutes.
    let exp = Date.now() + 30 * 60_000;
    try {
      const payload = token.split('.')[1];
      const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
      if (json?.exp) exp = json.exp * 1000;
    } catch { /* keep default */ }
    tokenCache.set(host, { token, exp });
    return token;
  } catch {
    return null;
  }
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
  const resolution = num(raw.resolution) || num(raw.height) || num(String(raw.quality ?? '').replace(/\D/g, ''));
  const format = str(raw.format) || str(raw.type) || (kind === 'hls' ? 'HLS' : kind === 'dash' ? 'DASH' : /\.m3u8/i.test(url) ? 'HLS' : /\.mpd/i.test(url) ? 'DASH' : 'MP4');
  return {
    id: str(raw.id) || `direct-${kind}-${i}`,
    url,
    label: str(raw.label) || (resolution ? `${resolution}p` : format),
    format,
    resolution,
    size: num(raw.size) || num(raw.fileSize) || num(raw.bytes),
  };
}

function mapSubtitle(raw: any): SubtitleTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const url = str(raw.url) || str(raw.link) || str(raw.src);
  if (!/^https?:\/\//i.test(url)) return null;
  const language = str(raw.language) || str(raw.lanName) || str(raw.name) || str(raw.lan) || str(raw.code);
  return { url, code: str(raw.code) || str(raw.lan) || language, language };
}

async function playFromHost(
  host: string, subjectId: string, detailPath: string, season: number, episode: number,
): Promise<PlaybackData | null> {
  const token = await tokenFor(host);
  if (!token) return null;
  const qs = new URLSearchParams({
    subjectId, se: String(season), ep: String(episode), detailPath,
  }).toString();
  const init = { method: 'GET', headers: headersFor(host, token) };
  const [play, download] = await Promise.allSettled([
    fetchJson(`${BFF}/subject/play?${qs}`, init),
    fetchJson(`${BFF}/subject/download?${qs}`, init),
  ]);
  const streams: StreamSource[] = [];
  const subtitles: SubtitleTrack[] = [];
  const collect = (res: PromiseSettledResult<any>) => {
    if (res.status !== 'fulfilled') return;
    const d = res.value?.data;
    if (res.value?.status !== 200 || d?.code !== 0 || !d?.data) return;
    for (const kind of ['streams', 'downloads', 'hls', 'dash']) {
      const arr = Array.isArray(d.data[kind]) ? d.data[kind] : [];
      arr.forEach((raw: any, i: number) => {
        const s = mapStream(raw, kind, i);
        if (s) streams.push(s);
      });
    }
    const caps = Array.isArray(d.data.captions) ? d.data.captions : [];
    caps.forEach((raw: any) => { const s = mapSubtitle(raw); if (s) subtitles.push(s); });
  };
  collect(play);
  collect(download);
  if (!streams.length) return null;
  const deduped = [...new Map(streams.map((s) => [s.url, s])).values()]
    .sort((a, b) => (a.resolution || 0) - (b.resolution || 0));
  const subs = [...new Map(subtitles.map((s) => [s.url, s])).values()];
  return { streams: deduped, subtitles: subs };
}

export async function directPlayback(
  subjectId: string, detailPath: string, season = 0, episode = 0,
): Promise<PlaybackData | null> {
  if (!subjectId) return null;
  let ordered = HOSTS;
  try {
    const last = await AsyncStorage.getItem(LAST_GOOD_KEY);
    if (last && HOSTS.includes(last)) ordered = [last, ...HOSTS.filter((h) => h !== last)];
  } catch { /* ignore */ }
  for (const host of ordered) {
    const result = await playFromHost(host, subjectId, detailPath, season, episode).catch(() => null);
    if (result?.streams.length) {
      AsyncStorage.setItem(LAST_GOOD_KEY, host).catch(() => {});
      return result;
    }
    // Reference fallback: season/episode 0/0 when the specific episode is empty.
    if (season !== 0 || episode !== 0) {
      const fallback = await playFromHost(host, subjectId, detailPath, 0, 0).catch(() => null);
      if (fallback?.streams.length) {
        AsyncStorage.setItem(LAST_GOOD_KEY, host).catch(() => {});
        return fallback;
      }
    }
  }
  return null;
}
