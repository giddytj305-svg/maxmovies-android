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
// 429 investigation: streams carry no |header suffix and no headers
// field. The reference source (recovered 2026-12-15) shows the player
// still sends a fixed identity — Referer https://123movienow.cc/,
// Origin https://123movienow.cc, desktop Chrome 139 UA — see
// cdnHeaders below. A |header suffix, when present, overrides it.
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

// Cinemax-exact CDN identity (reference source recovered 2026-12-15:
// app/player.tsx PLAYER_REFERER + resolveStreamHeaders defaults, and
// lib/downloads.ts MEDIA_HEADERS). Movie playback sends exactly these
// three headers regardless of which provider host resolved the stream;
// downloads add Accept: */*. No token cookie, no detail-page Referer,
// no signCookie/signHeaderKey (empty in every live probe, and the
// reference drops them). A |header suffix on the URL still overrides
// via mergedStreamHeaders, matching the reference's suffix handling.
export const CDN_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';
export const CDN_REFERER = 'https://123movienow.cc/';
export const CDN_ORIGIN = 'https://123movienow.cc';

export function cdnHeaders(options?: { download?: boolean }): Record<string, string> {
  return {
    ...(options?.download ? { Accept: '*/*' } : {}),
    Referer: CDN_REFERER,
    Origin: CDN_ORIGIN,
    'User-Agent': CDN_UA,
  };
}

// Merge per-stream headers with any |header suffix headers (suffix wins).
export function mergedStreamHeaders(stream: { url: string; headers?: Record<string, string> }): Record<string, string> | undefined {
  const merged = { ...(stream.headers ?? {}), ...(parseMediaUrl(stream.url).headers ?? {}) };
  return Object.keys(merged).length ? merged : undefined;
}
