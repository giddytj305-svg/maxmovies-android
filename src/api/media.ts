import { API_BASE_URL } from '../config';

// Per Cinemax developer docs (2026-12-14):
// - Subtitle files go through GET /api/media-proxy?url=<url> on ALL platforms
//   (proxy only allows *.hakunaymatata.com, and supplies provider headers).
// - Stream/download media on native is fetched by the phone directly from
//   the provider CDN; media-proxy is only for streams on web.
// - Stream URLs may carry a "|Header=value&Header2=value2" suffix; those
//   headers (and only those) are sent with playback AND downloads. Parsing:
//   URL is before the first |, suffix split on both & and |, pairs split on
//   the first = only, keys case-insensitive.
//
// 429 investigation 2026-12-14: live moviebox.playback probe (2 movies +
// 1 episode) returned streams {id,label,format,resolution,size,url} on
// bcdnxw.hakunaymatata.com, signed ?sign=&t=, NO |header suffix and NO
// headers field. So the reference app sends no custom headers for these
// streams. Our previous invented browser User-Agent + Referer pointing at
// the Cinemax server domain was therefore wrong and a prime suspect for
// CDN anti-hotlink/rate-limit 429s on the phone. Removed: headers now come
// only from a |header suffix when the provider actually supplies one.
export const isHakunayUrl = (url: string): boolean => {
  try { return /(^|\.)hakunaymatata\.com$/i.test(new URL(url.split('|')[0]).hostname); }
  catch { return /hakunaymatata\.com/i.test(url); }
};

export interface ParsedMediaUrl { uri: string; headers?: Record<string, string> }

export function parseMediaUrl(raw: string): ParsedMediaUrl {
  const pipe = raw.indexOf('|');
  if (pipe < 0) return { uri: raw.trim() };
  const uri = raw.slice(0, pipe).trim();
  const headers: Record<string, string> = {};
  for (const part of raw.slice(pipe + 1).split(/[&|]/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!key || !value) continue;
    // Normalise common header casing; keep others as supplied.
    const canonical = /^user-agent$/i.test(key) ? 'User-Agent'
      : /^referer$/i.test(key) ? 'Referer'
      : /^origin$/i.test(key) ? 'Origin'
      : /^cookie$/i.test(key) ? 'Cookie'
      : key;
    headers[canonical] = value;
  }
  return Object.keys(headers).length ? { uri, headers } : { uri };
}

// Back-compat helper: headers for a media URL = its |header suffix only.
export function mediaHeaders(url: string): Record<string, string> | undefined {
  return parseMediaUrl(url).headers;
}

export function subtitleFetchUrl(url: string): string {
  const { uri } = parseMediaUrl(url);
  return isHakunayUrl(uri)
    ? `${API_BASE_URL}/api/media-proxy?url=${encodeURIComponent(uri)}`
    : uri;
}

// Proxy first for hakunaymatata subtitles (doc), direct as fallback if the
// proxy fails or returns something that is not an SRT file.
export async function fetchSubtitleText(url: string): Promise<string> {
  const { uri } = parseMediaUrl(url);
  const candidates = isHakunayUrl(uri) ? [subtitleFetchUrl(uri), uri] : [uri];
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate);
      if (!res.ok) throw new Error(`Subtitle request failed: ${res.status}`);
      const text = await res.text();
      if (!text.includes('-->')) throw new Error('Subtitle response was not SRT');
      return text;
    } catch (e) { lastError = e; }
  }
  throw lastError instanceof Error ? lastError : new Error('Subtitle download failed');
}

// Per-stream CDN headers (2026-12-14, Money Heist diagnostics: direct
// streams resolve via moviebox.ph but every CDN file request 429s).
// Direct play stream items carry signCookie/signHeaderKey fields — EMPTY
// strings in live probes, and server playback streams have no such fields
// at all — so they cannot be the missing piece for these titles, but when
// a provider does populate them they must ride along on the file request:
//   signCookie    -> Cookie: <value>            (already name=value form)
//   signHeaderKey -> "Name=value" split on first =, or a bare header name
//                    whose value is the URL's ?sign= parameter.
// Additionally the CDN file request now carries the same identity as the
// web player that unlocked the streams: detail-page Referer + desktop
// Chrome UA + Origin of the resolving host. All header variants still
// 429 from a datacenter IP, so this is defensive, phone-verified next.
export const CDN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';

export function signFieldHeaders(raw: any, url: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const cookie = typeof raw?.signCookie === 'string' ? raw.signCookie.trim() : '';
  if (cookie) headers.Cookie = cookie;
  const shk = typeof raw?.signHeaderKey === 'string' ? raw.signHeaderKey.trim() : '';
  if (shk) {
    const eq = shk.indexOf('=');
    if (eq > 0 && shk.length < 500) headers[shk.slice(0, eq).trim()] = shk.slice(eq + 1).trim();
    else if (/^[A-Za-z0-9\-_]+$/.test(shk)) {
      const sign = url.match(/[?&]sign=([^&]+)/)?.[1];
      if (sign) { try { headers[shk] = decodeURIComponent(sign); } catch { headers[shk] = sign; } }
    }
  }
  return headers;
}

export function cdnHeaders(host: string, detailPath: string, raw?: any, url = ''): Record<string, string> {
  return {
    'User-Agent': CDN_UA,
    Origin: `https://${host}`,
    Referer: `https://${host}/movies/detail/${detailPath.replace(/^\/+/, '')}`,
    ...signFieldHeaders(raw, url),
  };
}

// Merge per-stream headers with any |header suffix headers (suffix wins).
export function mergedStreamHeaders(stream: { url: string; headers?: Record<string, string> }): Record<string, string> | undefined {
  const merged = { ...(stream.headers ?? {}), ...(parseMediaUrl(stream.url).headers ?? {}) };
  return Object.keys(merged).length ? merged : undefined;
}
