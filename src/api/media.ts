import { API_BASE_URL } from '../config';

// Per Cinemax developer doc (2026-12-14):
// - Subtitle files go through GET /api/media-proxy?url=<url> on ALL platforms
//   (proxy only allows *.hakunaymatata.com, and supplies provider headers).
// - Stream/download media on native is fetched by the phone directly from
//   the provider CDN; media-proxy is only for streams on web.
// Probe 2026-12-14 from a datacenter IP: subtitle direct 200, subtitle via
// proxy 200; stream range GET 429 with no headers, browser headers, and
// ExoPlayer UA alike, 403 via proxy. So headers neither proved nor
// disproved themselves there (likely IP rate-limiting); we keep a
// browser-like UA + referer for hakunaymatata media, consistently for
// both streaming and downloads, and never proxy native streams.
export const isHakunayUrl = (url: string): boolean => {
  try { return /(^|\.)hakunaymatata\.com$/i.test(new URL(url).hostname); }
  catch { return /hakunaymatata\.com/i.test(url); }
};

export function mediaHeaders(url: string): Record<string, string> | undefined {
  if (!isHakunayUrl(url)) return undefined;
  return {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
    Referer: `${API_BASE_URL}/`,
  };
}

export function subtitleFetchUrl(url: string): string {
  return isHakunayUrl(url)
    ? `${API_BASE_URL}/api/media-proxy?url=${encodeURIComponent(url)}`
    : url;
}

// Proxy first for hakunaymatata subtitles (doc), direct as fallback if the
// proxy fails or returns something that is not an SRT file.
export async function fetchSubtitleText(url: string): Promise<string> {
  const candidates = isHakunayUrl(url) ? [subtitleFetchUrl(url), url] : [url];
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
