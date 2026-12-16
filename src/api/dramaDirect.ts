// Drama (short-drama) data layer — phone-direct.
//
// Why phone-direct: the provider's signed mobile BFF
// (api3.aoneroom.com) region-gates by caller IP. Server/datacenter
// calls get HTTP 403 ("Service not available in current region") and
// the tRPC shorts.* procedures therefore return empty, while a phone
// in Kenya gets the full catalogue (PRODUCTION_PLAN.md §7.3). So the
// Drama feed fetches new releases / most trending / category shorts
// directly from the phone with the same signed requests the official
// mobile clients make, English-filtered and de-duplicated, merged
// with the server "Short Drama" home row and a 14-day on-device
// cache — never an empty tab when any source has data.
//
// Episode playback prefers the direct videoUrl the mini-list can
// carry; otherwise it resolves through the existing Cinemax-exact
// movieboxDirect construction (123movienow first, videoPlayPage
// Referer, uuid cookie, no token — do not change that), with the
// server playback pool as last resort. Feed streams are ordered
// with a ~480p cap (data saver on low-end Android 7 devices).
//
// Signing is pure JS (MD5 + HMAC-MD5 + base64 hand-rolled below):
// React Native has no Node crypto. The gateway signing key is
// public provider client material (every official mobile client
// ships it), not a user credential; it never leaves the phone
// except as an HMAC signature.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  HomeData, PlaybackData, Season, StreamSource, SubtitleTrack, Title, TitleDetail,
} from '../types';
import { homeService } from './homeService';
import { cdnHeaders } from './media';
import { directPlayback } from './movieboxDirect';
import { movieService } from './movieService';
import { playbackService } from './playbackService';

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export type DramaSource = 'phone' | 'cache' | 'server';

/** A short-drama series. Extends Title so existing poster cards,
 *  My List and share helpers work unchanged; `subjectId` is the
 *  provider subject id (always === id) named explicitly because
 *  playback resolution and downloads key off it. */
export interface DramaSeries extends Title {
  subjectId: string;
  detailPath?: string;
  episodesTotal?: number;
  language?: string;
  tags: string[];
  source: DramaSource;
}

export interface DramaEpisode {
  /** Stable key: `${subjectId}|${season}|${number}`. */
  id: string;
  subjectId: string;
  detailPath?: string;
  season: number;
  number: number;
  title: string;
  cover: string;
  /** Direct stream URL from the mini-list, '' when playback must be
   *  resolved via resolveDramaEpisodePlayback's fallback path. */
  videoUrl: string;
}

export interface DramaDetail {
  series: DramaSeries;
  episodes: DramaEpisode[];
  seasons: Season[];
  episodesTotal: number;
  /** 'season|episode' -> direct videoUrl, for episodes that have one. */
  directEpisodeUrls: Record<string, string>;
  /** Cinemax detail, when it was fetched to enrich the series. */
  titleDetail?: TitleDetail;
}

export interface DramaCategory {
  channelId: string;
  label: string;
}

export type DramaCatalogueSource =
  | { kind: 'new' }
  | { kind: 'trending' }
  | { kind: 'category'; channelId: string; label: string };

export interface DramaSourceState {
  source: DramaCatalogueSource;
  nextPage: number;
  exhausted: boolean;
}

export interface DramaCatalogueBatch {
  /** Fresh English-filtered series from this batch, in source order. */
  items: DramaSeries[];
  /** Pass back into the next batch to continue paging. */
  state: DramaSourceState[];
  rawCount: number;
  pagesFetched: number;
  hasMore: boolean;
  /** Set only when every attempted page failed (e.g. region gate). */
  error?: string;
}

export interface DramaCatalogueResult {
  /** Phone items first (freshest), then server row, then cache. */
  items: DramaSeries[];
  /** Continue paging with fetchDramaCatalogueBatch({ state, seenIds }). */
  state: DramaSourceState[];
  hasMore: boolean;
  phoneCount: number;
  serverCount: number;
  cachedCount: number;
  /** Phone-direct failure message when falling back to server/cache. */
  error?: string;
}

export interface DramaSearchResult {
  matches: DramaSeries[];
  /** Every English series seen while scanning (feed the cache with it). */
  discovered: DramaSeries[];
  pagesFetched: number;
  aborted: boolean;
}

export type DramaPlaybackSource = 'direct-url' | 'moviebox-direct' | 'server';

export interface DramaPlayback {
  /** Best stream under the resolution cap — play this first. */
  stream: StreamSource;
  /** Failover order, best first (see orderDramaStreams). */
  streams: StreamSource[];
  subtitles: SubtitleTrack[];
  source: DramaPlaybackSource;
  /** Resolved detailPath ('' when only a direct URL was needed). */
  detailPath: string;
  /** Provider play cap when known (480 probed). */
  maxResolution?: number;
}

export interface DramaBatchOptions {
  state: DramaSourceState[];
  seenIds?: Iterable<string>;
  targetEnglish?: number;
  maxPagesPerSource?: number;
  signal?: AbortSignal;
  /** Cumulative English items after each paging round. */
  onItems?: (items: DramaSeries[]) => void;
}

export interface DramaCatalogueOptions {
  targetEnglish?: number;
  maxPagesPerSource?: number;
  signal?: AbortSignal;
  /** Progressive snapshots: cache+server first, then merged phone. */
  onItems?: (items: DramaSeries[]) => void;
}

export interface DramaSearchOptions {
  /** Series already known on-device; matched instantly, ranked first. */
  pool?: DramaSeries[];
  signal?: AbortSignal;
  maxPagesPerSource?: number;
  targetMatches?: number;
  onMatches?: (matches: DramaSeries[]) => void;
}

export interface DramaPlaybackOptions {
  /** Resolution cap for stream ordering. Default 480 (feed data saver). */
  maxResolution?: number;
}

export const DRAMA_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const DRAMA_CACHE_MAX_ITEMS = 240;
export const DRAMA_FEED_MAX_RESOLUTION = 480;

/* ------------------------------------------------------------------ */
/* Pure-JS MD5 / HMAC-MD5 / base64 (no Node crypto in React Native)    */
/* ------------------------------------------------------------------ */

const MD5_SHIFT = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
// K[i] = floor(abs(sin(i + 1)) * 2^32), the standard MD5 constants.
const MD5_K: number[] = [];
for (let i = 0; i < 64; i++) MD5_K.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296));

function utf8Bytes(value: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    let code = value.charCodeAt(i);
    // Combine a surrogate pair into its code point.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

function md5Digest(input: number[]): number[] {
  const bytes = input.slice();
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  // 64-bit little-endian bit length; message sizes here are small
  // enough that JS numbers stay exact.
  let remaining = bitLength;
  for (let i = 0; i < 8; i++) {
    bytes.push(remaining % 256);
    remaining = Math.floor(remaining / 256);
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const words: number[] = [];
    for (let i = 0; i < 16; i++) {
      const j = chunk + i * 4;
      words.push(bytes[j] | (bytes[j + 1] << 8) | (bytes[j + 2] << 16) | (bytes[j + 3] << 24));
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const sum = (a + f + MD5_K[i] + words[g]) | 0;
      const rotated = (sum << MD5_SHIFT[i]) | (sum >>> (32 - MD5_SHIFT[i]));
      const nextB = (b + rotated) | 0;
      a = d;
      d = c;
      c = b;
      b = nextB;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }

  const digest: number[] = [];
  for (const word of [a0, b0, c0, d0]) {
    digest.push(word & 0xff, (word >>> 8) & 0xff, (word >>> 16) & 0xff, (word >>> 24) & 0xff);
  }
  return digest;
}

function md5Hex(value: string): string {
  return md5Digest(utf8Bytes(value))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64Decode(value: string): number[] {
  const clean = value.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64_ALPHABET.indexOf(clean[i]);
    const b = i + 1 < clean.length ? BASE64_ALPHABET.indexOf(clean[i + 1]) : 0;
    const c = i + 2 < clean.length ? BASE64_ALPHABET.indexOf(clean[i + 2]) : -1;
    const d = i + 3 < clean.length ? BASE64_ALPHABET.indexOf(clean[i + 3]) : -1;
    bytes.push(((a << 2) | (b >> 4)) & 0xff);
    if (c >= 0) bytes.push((((b & 0x0f) << 4) | (c >> 2)) & 0xff);
    if (d >= 0) bytes.push((((c & 0x03) << 6) | d) & 0xff);
  }
  return bytes;
}

function base64Encode(bytes: number[]): string {
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    output += BASE64_ALPHABET[a >> 2];
    output += BASE64_ALPHABET[((a & 0x03) << 4) | ((b ?? 0) >> 4)];
    output += b === undefined ? '=' : BASE64_ALPHABET[((b & 0x0f) << 2) | ((c ?? 0) >> 6)];
    output += c === undefined ? '=' : BASE64_ALPHABET[c & 0x3f];
  }
  return output;
}

function hmacMd5Base64(key: number[], message: string): string {
  const blockSize = 64;
  const normalized = key.length > blockSize ? md5Digest(key) : key.slice();
  while (normalized.length < blockSize) normalized.push(0);
  const innerPad = normalized.map((byte) => byte ^ 0x36);
  const outerPad = normalized.map((byte) => byte ^ 0x5c);
  const innerHash = md5Digest(innerPad.concat(utf8Bytes(message)));
  return base64Encode(md5Digest(outerPad.concat(innerHash)));
}

/* ------------------------------------------------------------------ */
/* Signed mobile-BFF client                                            */
/* ------------------------------------------------------------------ */

const MOBILE_BASE = 'https://api3.aoneroom.com';
const SITE = 'https://moviebox.ph';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 15000;

// Provider gateway signing key (public client material, see header).
const GATEWAY_SIGNING_KEY = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';

let appUid = '';

function randomUuid(): string {
  const cryptoObject = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') return cryptoObject.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

type QueryParams = Record<string, string | number | undefined>;

// Build the request URL and the canonical path the gateway signature
// covers (path + query sorted by key, raw decoded values) without
// relying on URL/searchParams, whose RN implementation varies by SDK.
function buildRequestUrl(path: string, params: QueryParams): { url: string; canonicalPath: string } {
  const entries: [string, string][] = [['host', 'moviebox.ph']];
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) entries.push([key, String(value)]);
  }
  const query = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  const canonicalQuery = entries
    .slice()
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return {
    url: `${MOBILE_BASE}${path}?${query}`,
    canonicalPath: canonicalQuery ? `${path}?${canonicalQuery}` : path,
  };
}

// Gateway signature: HMAC-MD5 (base64) over the newline-joined
// canonical request, keyed with the base64-decoded signing key,
// formatted "<timestamp>|2|<mac>". The signature carries its own
// timestamp, separate from the x-client-token timestamp — that is
// the construction the provider accepts, keep it exact.
function gatewaySignature(method: string, canonicalPath: string, body: string | null): string {
  const timestamp = Date.now();
  const canonical = [
    method.toUpperCase(),
    'application/json',
    body ? 'application/json; charset=utf-8' : '',
    body ? String(utf8Bytes(body).length) : '',
    String(timestamp),
    body ? md5Hex(body) : '',
    canonicalPath,
  ].join('\n');
  const mac = hmacMd5Base64(base64Decode(GATEWAY_SIGNING_KEY), canonical);
  return `${timestamp}|2|${mac}`;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  return value == null ? '' : String(value).trim();
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const candidate = text(value);
    if (candidate) return candidate;
  }
  return '';
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function mobileCall(
  method: 'GET' | 'POST',
  path: string,
  params: QueryParams = {},
  body: JsonRecord | null = null,
  signal?: AbortSignal,
): Promise<JsonRecord> {
  const { url, canonicalPath } = buildRequestUrl(path, params);
  const bodyText = body ? JSON.stringify(body) : null;
  const timestamp = String(Date.now());
  if (!appUid) appUid = randomUuid();
  const headers: Record<string, string> = {
    accept: 'application/json',
    'accept-language': 'en-GB,en-US;q=0.9,en;q=0.8',
    'x-client-info': JSON.stringify({ timezone: 'Africa/Nairobi' }),
    'x-request-lang': 'en',
    'x-no-high-risk-restrict': '0',
    'x-vip-restrict': '1',
    'x-u-aid': appUid,
    referer: `${SITE}/`,
    origin: SITE,
    'user-agent': USER_AGENT,
    'x-client-token': `${timestamp},${md5Hex(timestamp.split('').reverse().join(''))}`,
    'x-tr-signature': gatewaySignature(method, canonicalPath, bodyText),
  };
  if (bodyText) headers['content-type'] = 'application/json; charset=utf-8';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: bodyText ?? undefined,
      signal: controller.signal,
    });
    const raw = await response.text();
    let payload: JsonRecord | null = null;
    try {
      payload = asRecord(JSON.parse(raw));
    } catch {
      // Non-JSON body: reported as a provider failure below.
    }
    const code = payload ? Number(payload.code ?? -1) : -1;
    if (!response.ok || code !== 0) {
      const message = firstText(payload?.message, payload?.msg) || `HTTP ${response.status}`;
      throw new Error(`Drama catalogue request failed (${message}).`);
    }
    return asRecord(payload?.data) ?? {};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

/* ------------------------------------------------------------------ */
/* Payload parsing                                                     */
/* ------------------------------------------------------------------ */

function imageUrl(source: JsonRecord | null, keys: string[]): string {
  if (!source) return '';
  for (const key of keys) {
    const raw = source[key];
    const nested = asRecord(raw);
    const candidate = nested ? text(nested.url) : text(raw);
    if (candidate.startsWith('//')) return `https:${candidate}`;
    if (candidate.startsWith('http')) return candidate;
  }
  return '';
}

function tagList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  return text(value).split(/[|,]/).map((item) => item.trim()).filter(Boolean);
}

function parseSeries(value: JsonRecord): DramaSeries | null {
  const subject = asRecord(value.subject) ?? value;
  const id = firstText(subject.subjectId, value.subjectId, subject.id, value.id);
  const title = firstText(subject.title, value.title, subject.name, value.name);
  if (!id || !title) return null;
  const tags = tagList(
    subject.tags ?? subject.genre ?? subject.categories ?? value.tags ?? value.genre,
  );
  const episodesTotal = num(
    subject.episodeCount ?? subject.totalEpisode ?? subject.totalEpisodes
    ?? subject.episodeTotal ?? subject.epCount ?? subject.maxEp ?? subject.totalEp
    ?? value.episodeCount ?? value.totalEpisodes,
  );
  const language = firstText(
    subject.language, subject.lang, subject.originalLanguage, subject.audioLanguage,
    subject.subtitleLanguage, value.language, value.lang, value.originalLanguage,
  );
  return {
    id,
    subjectId: id,
    title,
    cover: imageUrl(subject, ['cover', 'poster', 'thumbnail', 'verticalCover', 'coverUrl', 'posterUrl', 'image'])
      || imageUrl(value, ['cover', 'poster', 'thumbnail', 'image']),
    backdrop: imageUrl(subject, ['stills', 'backdrop', 'banner', 'background', 'cover'])
      || imageUrl(value, ['stills', 'backdrop', 'banner', 'cover']),
    year: firstText(subject.releaseDate, subject.year, subject.releaseYear, value.releaseDate).slice(0, 4),
    rating: firstText(subject.imdbRatingValue, subject.score, subject.rating, value.imdbRatingValue, value.score),
    description: firstText(
      subject.description, subject.subtitle, subject.intro, subject.summary,
      value.description, value.subtitle,
    ),
    genre: tags.join(', ') || 'Short Drama',
    isSeries: true,
    hasResource: subject.hasResource !== false && value.hasResource !== false,
    detailPath: firstText(subject.detailPath, value.detailPath) || undefined,
    episodesTotal: episodesTotal > 0 ? episodesTotal : undefined,
    language: language || undefined,
    tags,
    source: 'phone',
  };
}

// The BFF nests series under varying keys (items/list/subjects, or
// deeper wrappers), so walk the payload and collect anything that
// parses as a series, de-duplicated by id. A parsed series is not
// recursed into, so its nested episode/related objects stay out.
function collectSeries(data: unknown): DramaSeries[] {
  const seen = new Set<string>();
  const output: DramaSeries[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 12) return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1));
      return;
    }
    const item = asRecord(value);
    if (!item) return;
    const parsed = parseSeries(item);
    if (parsed) {
      if (!seen.has(parsed.id)) {
        seen.add(parsed.id);
        output.push(parsed);
      }
      return;
    }
    for (const child of Object.values(item)) visit(child, depth + 1);
  };
  const root = asRecord(data);
  visit(root ? (root.items ?? root.list ?? root.subjects ?? root) : data, 0);
  return output;
}

interface CataloguePager {
  hasMore: boolean;
  totalCount: number;
  page: number;
}

function parsePager(data: unknown, requestedPage: number, itemCount: number): CataloguePager {
  const root = asRecord(data);
  const pager = asRecord(root?.pager) ?? asRecord(root?.pagination) ?? {};
  const totalCount = num(pager.totalCount ?? pager.total ?? root?.totalCount ?? root?.total);
  const page = num(pager.page ?? pager.currentPage) || requestedPage;
  let hasMore: boolean;
  if (typeof pager.hasMore === 'boolean') hasMore = pager.hasMore;
  else if (typeof pager.hasNext === 'boolean') hasMore = pager.hasNext;
  else if (totalCount > 0 && itemCount > 0) hasMore = page * itemCount < totalCount;
  else hasMore = itemCount >= 8;
  return { hasMore: hasMore && itemCount > 0, totalCount, page };
}

/* ------------------------------------------------------------------ */
/* English filtering                                                   */
/* ------------------------------------------------------------------ */

// The catalogue mixes languages. A real language field wins when the
// payload carries one; otherwise non-Latin scripts are rejected and
// Latin titles are scored on English vs common non-English title
// words, so Indonesian/Turkish/Spanish titles do not flood the feed
// while ambiguous Latin titles still get through.
const ENGLISH_WORDS = new Set(
  ('the of and to in my me you he she her his him them they was is are be for with on at by from after before when who what not no never '
    + 'love king queen prince princess bride groom wife husband heiress billionaire ceo mafia alpha dragon forbidden revenge marriage married '
    + 'heart life night day world man woman girl boy lady lord mr mrs miss dr face secret return returns falling fall rise story true last first '
    + 'new home baby mother father sister brother daughter son family rich poor contract pregnant divorce wedding enemy boss master servant maid '
    + 'triplets twins curse cursed wolf vampire god goddess war battle power strong weak poorest richest').split(' '),
);

const FOREIGN_WORDS = new Set(
  // Indonesian / Malay
  ('sudah terlambat yang dan dengan untuk cinta istri suami anak raja ratu putri pangeran jangan aku kamu mereka adalah dari ini itu tidak bukan akan telah menjadi kembali rahasia terlarang pernikahan hidup mati dunia hati perempuan lelaki gadis pria wanita '
    // Turkish
    + 've bir bu çok için gibi kadın adam aşk gelin damat evlilik yanlış doğru varis kral kraliçe prens prenses kalp hayat gece gündüz son ilk büyük küçük gizli yasak '
    // Spanish / Portuguese
    + 'el la los las una uno con por para del amor esposa esposo rey reina princesa corazón vida noche secreto prohibido matrimonio heredera o os as um uma com do da marido rei rainha coração noite segredo proibido casamento herdeira '
    // French / German / Italian
    + 'le les des une avec pour dans femme mari roi reine princesse cœur vie nuit interdit mariage héritière der die das und mit für von liebe frau mann könig königin prinzessin herz leben nacht geheimnis verboten heirat il lo gli una per amore moglie marito regina principessa cuore vita notte segreto vietato matrimonio '
    // Tagalog
    + 'ang ng sa ay ako ikaw siya mahal buhay puso asawa hari reyna prinsesa lihim bawal kasal').split(' '),
);

const NON_LATIN = /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;
const LATIN_EXTENDED = /[\u0100-\u024F\u1E00-\u1EFF]/;

export function isEnglishDrama(item: { title: string; language?: string }): boolean {
  const language = text(item.language).toLowerCase();
  if (language) return /^(en|eng|english|en[-_].*)$/.test(language);
  const title = item.title;
  if (!title || NON_LATIN.test(title)) return false;
  const tokens = title.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  let english = 0;
  let foreign = 0;
  for (const token of tokens) {
    if (ENGLISH_WORDS.has(token)) english++;
    if (FOREIGN_WORDS.has(token)) foreign++;
  }
  if (foreign >= 2) return false;
  if (foreign === 1 && english === 0) return false;
  if (LATIN_EXTENDED.test(title) && english < 2) return false;
  const latin1Accents = (title.match(/[à-öø-ÿ]/gi) ?? []).length;
  if (latin1Accents >= 2 && english === 0) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* Catalogue sources + pagination                                      */
/* ------------------------------------------------------------------ */

const NEW_RELEASE_PER_PAGE = 10;
// A most-trending call with perPage 20 was rejected with "exceed
// limit"; 8 is the accepted size. The request shape (POST with
// string page first) is discovered once, then stuck to.
const TRENDING_PER_PAGE = 8;
type TrendingShape = 'post-string-page' | 'get' | 'post-number-page' | 'post-small';
let trendingShape: TrendingShape | null = null;

async function fetchTrendingPage(page: number, signal?: AbortSignal): Promise<JsonRecord> {
  const path = '/wefeed-mobile-bff/shorts/most-trending';
  const attempts: { shape: TrendingShape; run: () => Promise<JsonRecord> }[] = [
    {
      shape: 'post-string-page',
      run: () => mobileCall('POST', path, {}, {
        page: String(page), perPage: TRENDING_PER_PAGE, sessionId: '', deepLink: '', latest_events: [],
      }, signal),
    },
    {
      shape: 'get',
      run: () => mobileCall('GET', path, { page, perPage: TRENDING_PER_PAGE }, null, signal),
    },
    {
      shape: 'post-number-page',
      run: () => mobileCall('POST', path, {}, {
        page, perPage: TRENDING_PER_PAGE, sessionId: '', deepLink: '', latest_events: [],
      }, signal),
    },
    {
      shape: 'post-small',
      run: () => mobileCall('POST', path, {}, {
        page: String(page), perPage: 5, sessionId: '', deepLink: '', latest_events: [],
      }, signal),
    },
  ];
  const ordered = trendingShape
    ? attempts.filter((attempt) => attempt.shape === trendingShape)
    : attempts;
  let lastError: unknown = null;
  for (const attempt of ordered) {
    try {
      const data = await attempt.run();
      trendingShape = attempt.shape;
      return data;
    } catch (error) {
      lastError = error;
      // Only a parameter rejection justifies trying another shape; a
      // region gate or network failure fails every shape identically.
      const message = error instanceof Error ? error.message : '';
      if (!/exceed|limit|invalid|param/i.test(message)) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Most trending unavailable.');
}

async function fetchCataloguePage(
  source: DramaCatalogueSource,
  page: number,
  signal?: AbortSignal,
): Promise<{ items: DramaSeries[]; pager: CataloguePager }> {
  let data: JsonRecord;
  if (source.kind === 'new') {
    data = await mobileCall(
      'GET', '/wefeed-mobile-bff/shorts/new-release',
      { page, perPage: NEW_RELEASE_PER_PAGE }, null, signal,
    );
  } else if (source.kind === 'trending') {
    data = await fetchTrendingPage(page, signal);
  } else {
    data = await mobileCall('POST', '/wefeed-mobile-bff/subject-api/list', {}, {
      page, perPage: 20, channelId: source.channelId,
    }, signal);
  }
  const items = collectSeries(data);
  return { items, pager: parsePager(data, page, items.length) };
}

/**
 * Drama category channels, when the provider exposes them. Only
 * channels plainly labelled shorts/drama are used — the general
 * subject channels return movies, which must not enter the feed.
 * Best-effort: resolves [] on any failure, never throws.
 */
export async function fetchDramaCategories(signal?: AbortSignal): Promise<DramaCategory[]> {
  try {
    const data = await mobileCall(
      'GET', '/wefeed-mobile-bff/subject-api/filter-items', { tabId: 0 }, null, signal,
    );
    const categories: DramaCategory[] = [];
    const seen = new Set<string>();
    const visit = (value: unknown, depth: number) => {
      if (depth > 12) return;
      if (Array.isArray(value)) {
        value.forEach((item) => visit(item, depth + 1));
        return;
      }
      const item = asRecord(value);
      if (!item) return;
      const channelId = firstText(item.channelId, item.channel_id);
      const label = firstText(item.name, item.title, item.label);
      if (channelId && label && /short|drama|mini|vertical/i.test(label) && !seen.has(channelId)) {
        seen.add(channelId);
        categories.push({ channelId, label });
      }
      for (const child of Object.values(item)) visit(child, depth + 1);
    };
    visit(data.typeList ?? data, 0);
    return categories.slice(0, 3);
  } catch {
    return [];
  }
}

export async function initialDramaCatalogueState(
  signal?: AbortSignal,
): Promise<DramaSourceState[]> {
  const categories = await fetchDramaCategories(signal);
  return [
    { source: { kind: 'new' }, nextPage: 1, exhausted: false },
    { source: { kind: 'trending' }, nextPage: 1, exhausted: false },
    ...categories.map((category) => ({
      source: { kind: 'category', channelId: category.channelId, label: category.label } as DramaCatalogueSource,
      nextPage: 1,
      exhausted: false,
    })),
  ];
}

/**
 * Fetch catalogue pages (all live sources in parallel per round)
 * until the English target is met, sources run out, or the page
 * budget is spent. `onItems` receives the cumulative English items
 * after each round so the feed can grow progressively. A source
 * that errors, empties, or repeats itself is marked exhausted
 * instead of looping; the returned state continues paging.
 */
export async function fetchDramaCatalogueBatch(
  options: DramaBatchOptions,
): Promise<DramaCatalogueBatch> {
  const target = options.targetEnglish ?? 48;
  const maxPages = options.maxPagesPerSource ?? 12;
  const state = options.state.map((entry) => ({ ...entry }));
  const seen = new Set<string>(options.seenIds ?? []);
  const items: DramaSeries[] = [];
  let rawCount = 0;
  let pagesFetched = 0;
  let failures = 0;
  let firstError: unknown = null;
  const startPages = new Map(state.map((entry) => [entry, entry.nextPage]));

  while (items.length < target) {
    if (options.signal?.aborted) break;
    const active = state.filter(
      (entry) => !entry.exhausted && entry.nextPage - (startPages.get(entry) ?? 1) < maxPages,
    );
    if (!active.length) break;
    const results = await Promise.allSettled(
      active.map((entry) => fetchCataloguePage(entry.source, entry.nextPage, options.signal)),
    );
    let progressed = false;
    results.forEach((result, index) => {
      const entry = active[index];
      pagesFetched++;
      entry.nextPage++;
      if (result.status === 'rejected') {
        entry.exhausted = true;
        failures++;
        if (firstError === null) firstError = result.reason;
        return;
      }
      const pageItems = result.value.items;
      rawCount += pageItems.length;
      const fresh = pageItems.filter((item) => !seen.has(item.id));
      fresh.forEach((item) => seen.add(item.id));
      if (!fresh.length || !result.value.pager.hasMore) entry.exhausted = true;
      if (fresh.length) progressed = true;
      items.push(...fresh.filter(isEnglishDrama));
    });
    if (items.length) options.onItems?.(items.slice());
    if (!progressed) break;
  }

  const allFailed = pagesFetched > 0 && failures === pagesFetched && !options.signal?.aborted;
  return {
    items,
    state,
    rawCount,
    pagesFetched,
    hasMore: state.some((entry) => !entry.exhausted),
    error: allFailed
      ? (firstError instanceof Error ? firstError.message : 'Drama catalogue unavailable.')
      : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* On-device cache (14 days, cap 240)                                  */
/* ------------------------------------------------------------------ */

const CACHE_KEY = 'maxmovies:dramaCatalogue';

function normalizeCachedSeries(value: unknown): DramaSeries | null {
  const item = asRecord(value);
  if (!item) return null;
  const id = firstText(item.id, item.subjectId);
  const title = text(item.title);
  if (!id || !title) return null;
  const tags = Array.isArray(item.tags)
    ? item.tags.map(text).filter(Boolean)
    : tagList(item.genre);
  return {
    id,
    subjectId: firstText(item.subjectId, id),
    title,
    cover: text(item.cover),
    backdrop: text(item.backdrop),
    year: text(item.year),
    rating: text(item.rating),
    description: text(item.description),
    genre: text(item.genre) || tags.join(', ') || 'Short Drama',
    isSeries: true,
    hasResource: item.hasResource !== false,
    trailer: text(item.trailer) || undefined,
    detailPath: text(item.detailPath) || undefined,
    episodesTotal: num(item.episodesTotal) > 0 ? num(item.episodesTotal) : undefined,
    language: text(item.language) || undefined,
    tags,
    source: 'cache',
  };
}

export async function loadCachedDramaCatalogue(): Promise<DramaSeries[]> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = asRecord(JSON.parse(raw));
    const savedAt = num(parsed?.savedAt);
    if (!savedAt || Date.now() - savedAt > DRAMA_CACHE_TTL_MS) return [];
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    const seen = new Set<string>();
    const output: DramaSeries[] = [];
    for (const entry of items) {
      const series = normalizeCachedSeries(entry);
      if (series && !seen.has(series.id)) {
        seen.add(series.id);
        output.push(series);
      }
    }
    return output.slice(0, DRAMA_CACHE_MAX_ITEMS);
  } catch {
    return [];
  }
}

export async function saveCachedDramaCatalogue(items: DramaSeries[]): Promise<void> {
  try {
    const seen = new Set<string>();
    const english = items
      .filter((item) => isEnglishDrama(item) && !seen.has(item.id) && seen.add(item.id))
      .slice(0, DRAMA_CACHE_MAX_ITEMS);
    if (!english.length) return;
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), items: english }));
  } catch {
    // Cache is an optimisation; live fetch and the server row still work.
  }
}

export async function clearCachedDramaCatalogue(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CACHE_KEY);
  } catch {
    // Nothing to clear is fine.
  }
}

/* ------------------------------------------------------------------ */
/* Server home-row fallback                                            */
/* ------------------------------------------------------------------ */

/** Extract the "Short Drama" sections from moviebox.home data. */
export function extractServerDramaCatalogue(home: HomeData | null | undefined): DramaSeries[] {
  if (!home) return [];
  const seen = new Set<string>();
  const items: DramaSeries[] = [];
  for (const section of home.sections ?? []) {
    if (!/short\s*drama/i.test(section.title ?? '')) continue;
    for (const item of section.items ?? []) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push({
        ...item,
        subjectId: item.id,
        tags: tagList(item.genre),
        source: 'server',
      });
    }
  }
  return items;
}

export async function fetchServerDramaCatalogue(): Promise<DramaSeries[]> {
  const home = await homeService.home();
  return extractServerDramaCatalogue(home);
}

function mergeCatalogues(...groups: DramaSeries[][]): DramaSeries[] {
  const seen = new Set<string>();
  const merged: DramaSeries[] = [];
  for (const group of groups) {
    for (const item of group) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Initial catalogue load: cache + server row paint instantly via
 * onItems, then phone-direct pages merge in (phone copy wins
 * de-duplication) and the merged English catalogue is cached for
 * 14 days. When the phone path fails (region gate, offline), the
 * server/cache items are returned with `error` set — the tab is
 * only empty when every source is. Continue paging with
 * fetchDramaCatalogueBatch using the returned state and the ids
 * already shown as seenIds.
 */
export async function fetchDramaCatalogue(
  options: DramaCatalogueOptions = {},
): Promise<DramaCatalogueResult> {
  const [cached, server] = await Promise.all([
    loadCachedDramaCatalogue(),
    fetchServerDramaCatalogue().catch(() => [] as DramaSeries[]),
  ]);
  const initial = mergeCatalogues(server, cached);
  if (initial.length) options.onItems?.(initial);

  const state = await initialDramaCatalogueState(options.signal);
  const batch = await fetchDramaCatalogueBatch({
    state,
    targetEnglish: options.targetEnglish ?? 48,
    maxPagesPerSource: options.maxPagesPerSource ?? 12,
    signal: options.signal,
    onItems: (phoneItems) => options.onItems?.(mergeCatalogues(phoneItems, server, cached)),
  });

  const items = mergeCatalogues(batch.items, server, cached);
  if (batch.items.length) {
    await saveCachedDramaCatalogue(mergeCatalogues(batch.items, cached, server));
  }
  return {
    items,
    state: batch.state,
    hasMore: batch.hasMore,
    phoneCount: batch.items.length,
    serverCount: server.length,
    cachedCount: cached.length,
    error: batch.error,
  };
}

/* ------------------------------------------------------------------ */
/* Search (no provider shorts-search endpoint: title-match paging)     */
/* ------------------------------------------------------------------ */

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

// Rank a series against a query; -1 means no match. Every query
// token must appear in the title (word, word prefix, or substring).
// Exact/prefix/phrase matches rank first, then token matches, with
// a small richness bonus so fuller copies win de-duplication.
function dramaSearchScore(series: DramaSeries, query: string): number {
  const needle = normalizeSearchText(query);
  if (!needle) return -1;
  const title = normalizeSearchText(series.title);
  if (!title) return -1;
  const tokens = needle.split(' ');
  const words = title.split(' ');

  let score: number;
  if (title === needle) score = 1000;
  else if (title.startsWith(`${needle} `)) score = 900;
  else if (title.includes(needle)) score = 800;
  else {
    let tokenScore = 0;
    for (const token of tokens) {
      if (words.some((word) => word === token)) tokenScore += 60;
      else if (words.some((word) => word.startsWith(token))) tokenScore += 45;
      else if (title.includes(token)) tokenScore += 25;
      else return -1;
    }
    score = 400 + tokenScore;
  }
  score -= Math.min(60, Math.max(0, title.length - needle.length));
  if (series.episodesTotal) score += 4;
  if (series.cover) score += 2;
  if (series.source === 'server') score += 1;
  return score;
}

/** Search a pool of known series: de-duplicated, best matches first. */
export function searchDramas(pool: DramaSeries[], query: string): DramaSeries[] {
  if (!normalizeSearchText(query)) return [];
  const byId = new Map<string, { series: DramaSeries; score: number; index: number }>();
  pool.forEach((series, index) => {
    if (!series.id) return;
    const score = dramaSearchScore(series, query);
    if (score < 0) return;
    const existing = byId.get(series.id);
    if (!existing || score > existing.score) byId.set(series.id, { series, score, index });
  });
  return [...byId.values()]
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.series);
}

/**
 * Search with depth: pool matches report instantly, then the
 * phone-direct catalogue sources page title-matching as they land.
 * Stops at the match target, page budget, exhausted sources, or
 * abort. Throws only when every source fails before yielding
 * anything and the pool had no matches, so the UI can show an
 * honest error beside whatever local results it already has.
 */
export async function searchDramaCatalogue(
  query: string,
  options: DramaSearchOptions = {},
): Promise<DramaSearchResult> {
  const pool = options.pool ?? [];
  const maxPages = options.maxPagesPerSource ?? 36;
  const target = options.targetMatches ?? 30;
  const discoveredById = new Map<string, DramaSeries>();
  let pagesFetched = 0;
  let failures = 0;
  let firstError: unknown = null;

  const report = () => {
    const matches = searchDramas([...pool, ...discoveredById.values()], query);
    if (matches.length) options.onMatches?.(matches);
    return matches;
  };
  let matches = report();

  const state = await initialDramaCatalogueState(options.signal);
  const seen = new Set<string>();
  while (matches.length < target) {
    if (options.signal?.aborted) break;
    const active = state.filter((entry) => !entry.exhausted && entry.nextPage <= maxPages);
    if (!active.length) break;
    const results = await Promise.allSettled(
      active.map((entry) => fetchCataloguePage(entry.source, entry.nextPage, options.signal)),
    );
    let progressed = false;
    results.forEach((result, index) => {
      const entry = active[index];
      pagesFetched++;
      entry.nextPage++;
      if (result.status === 'rejected') {
        entry.exhausted = true;
        failures++;
        if (firstError === null) firstError = result.reason;
        return;
      }
      const fresh = result.value.items.filter((item) => !seen.has(item.id));
      fresh.forEach((item) => seen.add(item.id));
      if (!fresh.length || !result.value.pager.hasMore) entry.exhausted = true;
      if (fresh.length) progressed = true;
      for (const item of fresh) {
        if (isEnglishDrama(item) && !discoveredById.has(item.id)) {
          discoveredById.set(item.id, item);
        }
      }
    });
    matches = report();
    if (options.signal?.aborted) break;
    if (!progressed && state.every((entry) => entry.exhausted)) break;
  }

  const aborted = Boolean(options.signal?.aborted);
  if (!aborted && failures > 0 && !discoveredById.size && !matches.length
    && pagesFetched === failures) {
    throw firstError instanceof Error ? firstError : new Error('Drama search unavailable.');
  }
  return {
    matches,
    discovered: [...discoveredById.values()],
    pagesFetched,
    aborted,
  };
}

/* ------------------------------------------------------------------ */
/* Series detail + episodes                                            */
/* ------------------------------------------------------------------ */

function episodeKey(season: number, number: number): string {
  return `${season}|${number}`;
}

function makeEpisode(
  series: DramaSeries,
  season: number,
  number: number,
  partial: Partial<DramaEpisode> = {},
): DramaEpisode {
  return {
    id: `${series.subjectId}|${season}|${number}`,
    subjectId: series.subjectId,
    detailPath: partial.detailPath ?? series.detailPath,
    season,
    number,
    title: partial.title || `Episode ${number}`,
    cover: partial.cover || series.cover,
    videoUrl: partial.videoUrl ?? '',
  };
}

function parseMiniEpisodes(data: unknown, series: DramaSeries): DramaEpisode[] {
  const output: DramaEpisode[] = [];
  const seen = new Set<string>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 12) return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth + 1));
      return;
    }
    const item = asRecord(value);
    if (!item) return;
    const number = num(item.ep ?? item.episode ?? item.episodeNumber ?? item.number);
    const season = num(item.se ?? item.season) || 1;
    const rawUrl = firstText(
      item.videoUrl,
      asRecord(item.videoAddress)?.url,
      asRecord(item.playUrl)?.url,
      typeof item.url === 'string' && /\.(mp4|m3u8|mpd)(\?|$)/i.test(item.url) ? item.url : '',
    );
    const miniId = firstText(item.miniId, item.videoId);
    if (number > 0 && (miniId || rawUrl || firstText(item.title))) {
      const key = episodeKey(season, number);
      if (!seen.has(key)) {
        seen.add(key);
        output.push(makeEpisode(series, season, number, {
          title: firstText(item.title, item.name) || undefined,
          cover: imageUrl(item, ['thumbnail', 'cover', 'image', 'firstFrame', 'still']) || undefined,
          videoUrl: rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl,
        }));
      }
      return;
    }
    for (const child of Object.values(item)) visit(child, depth + 1);
  };
  visit(data, 0);
  return output.sort((a, b) => a.season - b.season || a.number - b.number);
}

// Mini-list windows of 200. A near-full window with new episodes
// pages the next window (long dramas); a provider that ignores the
// positions and repeats itself stops the loop via de-duplication.
async function fetchMiniListEpisodes(
  series: DramaSeries,
  signal?: AbortSignal,
): Promise<DramaEpisode[]> {
  const byKey = new Map<string, DramaEpisode>();
  let start = 0;
  for (let window = 0; window < 5; window++) {
    const data = await mobileCall('GET', '/wefeed-mobile-bff/shorts/mini-list', {
      subjectId: series.subjectId,
      startPosition: start,
      endPosition: start + 200,
      pagerMode: '1',
    }, null, signal);
    const episodes = parseMiniEpisodes(data, series);
    let added = 0;
    for (const episode of episodes) {
      const key = episodeKey(episode.season, episode.number);
      if (!byKey.has(key)) {
        byKey.set(key, episode);
        added++;
      }
    }
    if (episodes.length < 180 || added === 0) break;
    start += 200;
  }
  return [...byKey.values()].sort((a, b) => a.season - b.season || a.number - b.number);
}

function mergeSeries(base: DramaSeries, info: DramaSeries | null): DramaSeries {
  if (!info) return base;
  const merged: DramaSeries = { ...base };
  const fields: (keyof DramaSeries)[] = [
    'title', 'cover', 'backdrop', 'year', 'rating', 'description', 'genre',
    'detailPath', 'episodesTotal', 'language',
  ];
  for (const field of fields) {
    const value = info[field];
    if (value !== '' && value !== undefined && value !== null) {
      (merged as unknown as JsonRecord)[field] = value;
    }
  }
  if (info.tags.length) merged.tags = info.tags;
  merged.id = base.id;
  merged.subjectId = base.subjectId;
  merged.source = base.source;
  return merged;
}

function seasonsFromEpisodes(episodes: DramaEpisode[]): Season[] {
  const bySeason = new Map<number, number>();
  for (const episode of episodes) {
    bySeason.set(episode.season, Math.max(bySeason.get(episode.season) ?? 0, episode.number));
  }
  return [...bySeason.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([season, maxEpisode]) => ({ season, maxEpisode }));
}

// Fill placeholder episodes up to the known total for a
// single-season drama (mini-list may return only the first window,
// or fail while get-info still knows the count). Placeholders have
// no videoUrl; playback resolution handles them per episode.
function fillEpisodesToTotal(
  series: DramaSeries,
  episodes: DramaEpisode[],
  total: number,
): DramaEpisode[] {
  if (total <= 0) return episodes;
  if (episodes.some((episode) => episode.season > 1)) return episodes;
  const have = new Set(episodes.map((episode) => episode.number));
  const filled = episodes.slice();
  for (let number = 1; number <= total; number++) {
    if (!have.has(number)) filled.push(makeEpisode(series, 1, number));
  }
  return filled.sort((a, b) => a.season - b.season || a.number - b.number);
}

function buildDetail(
  series: DramaSeries,
  episodes: DramaEpisode[],
  titleDetail?: TitleDetail,
): DramaDetail {
  const directEpisodeUrls: Record<string, string> = {};
  for (const episode of episodes) {
    if (episode.videoUrl) directEpisodeUrls[episodeKey(episode.season, episode.number)] = episode.videoUrl;
  }
  const seasons = seasonsFromEpisodes(episodes);
  const episodesTotal = Math.max(
    series.episodesTotal ?? 0,
    episodes.length,
    ...seasons.map((season) => season.maxEpisode),
    0,
  );
  return {
    series: { ...series, episodesTotal: episodesTotal || series.episodesTotal },
    episodes,
    seasons,
    episodesTotal,
    directEpisodeUrls,
    titleDetail,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function detailFromTitleDetail(
  series: DramaSeries,
  titleDetail: TitleDetail,
  phoneEpisodes: DramaEpisode[],
): DramaDetail {
  const enriched: DramaSeries = {
    ...series,
    title: titleDetail.title || series.title,
    cover: titleDetail.cover || series.cover,
    backdrop: titleDetail.backdrop || series.backdrop,
    year: titleDetail.year || series.year,
    rating: titleDetail.rating || series.rating,
    description: titleDetail.description || series.description,
    genre: titleDetail.genre || series.genre,
    detailPath: titleDetail.detailPath || series.detailPath,
    tags: titleDetail.genres?.length ? titleDetail.genres : series.tags,
  };
  // Union: generated placeholders for every season/episode the
  // Cinemax detail knows, phone mini-list metadata + direct URLs
  // winning where present.
  const byKey = new Map<string, DramaEpisode>();
  for (const season of titleDetail.seasons ?? []) {
    for (let number = 1; number <= season.maxEpisode; number++) {
      byKey.set(
        episodeKey(season.season, number),
        makeEpisode(enriched, season.season, number),
      );
    }
  }
  for (const episode of phoneEpisodes) {
    const key = episodeKey(episode.season, episode.number);
    const placeholder = byKey.get(key);
    byKey.set(key, {
      ...(placeholder ?? makeEpisode(enriched, episode.season, episode.number)),
      title: episode.title,
      cover: episode.cover || placeholder?.cover || enriched.cover,
      videoUrl: episode.videoUrl,
      detailPath: enriched.detailPath,
    });
  }
  let episodes = [...byKey.values()]
    .sort((a, b) => a.season - b.season || a.number - b.number);
  episodes = fillEpisodesToTotal(enriched, episodes, enriched.episodesTotal ?? 0);
  return buildDetail(enriched, episodes, titleDetail);
}

/**
 * Resolve a series into playable detail with its episode list.
 * - Server-row series keep the proven Cinemax detail path.
 * - Phone/cache series resolve phone-direct first (get-info +
 *   mini-list; direct episode URLs when the provider supplies
 *   them). Without a direct URL for episode 1, the Cinemax detail
 *   is also fetched and merged (detailPath, seasons, metadata),
 *   so per-episode playback resolution always has what it needs.
 * Throws only when neither path yields episodes, so the feed can
 * skip the series instead of hanging on it.
 */
export async function fetchDramaDetail(
  series: DramaSeries,
  options: { signal?: AbortSignal } = {},
): Promise<DramaDetail> {
  if (series.source === 'server') {
    const titleDetail = await withTimeout(
      movieService.detail(series.subjectId), 25000, 'Drama detail took too long.',
    );
    const detail = detailFromTitleDetail(series, titleDetail, []);
    if (!detail.episodes.length) {
      throw new Error('This drama has no playable episodes right now.');
    }
    return detail;
  }

  const [infoResult, episodesResult] = await Promise.allSettled([
    mobileCall('GET', '/wefeed-mobile-bff/shorts/get-info',
      { subjectId: series.subjectId }, null, options.signal),
    fetchMiniListEpisodes(series, options.signal),
  ]);
  const infoCandidates = infoResult.status === 'fulfilled'
    ? collectSeries(infoResult.value)
    : [];
  const info = infoCandidates.find((item) => item.id === series.id)
    ?? infoCandidates[0]
    ?? null;
  const merged = mergeSeries(series, info);
  const phoneEpisodes = (episodesResult.status === 'fulfilled' ? episodesResult.value : [])
    .map((episode) => ({ ...episode, detailPath: merged.detailPath }));

  const hasDirectFirst = phoneEpisodes.some(
    (episode) => episode.season === 1 && episode.number === 1 && episode.videoUrl,
  );
  if (phoneEpisodes.length && hasDirectFirst) {
    return buildDetail(
      merged,
      fillEpisodesToTotal(merged, phoneEpisodes, merged.episodesTotal ?? 0),
    );
  }

  let titleDetail: TitleDetail | undefined;
  try {
    titleDetail = await withTimeout(
      movieService.detail(series.subjectId), 25000, 'Drama detail took too long.',
    );
  } catch {
    titleDetail = undefined;
  }
  if (titleDetail) {
    const detail = detailFromTitleDetail(merged, titleDetail, phoneEpisodes);
    if (detail.episodes.length) return detail;
  }

  const episodes = fillEpisodesToTotal(merged, phoneEpisodes, merged.episodesTotal ?? 0);
  if (episodes.length) return buildDetail(merged, episodes);
  throw new Error('This drama has no playable episodes right now.');
}

/**
 * TitleDetail view of a drama detail, for existing paths that take
 * one (startDramaDownload, Details navigation, share). Uses the
 * fetched Cinemax detail when present, otherwise synthesises an
 * honest equivalent from the phone-direct data — no fake cast,
 * trailer, or related titles.
 */
export function dramaDetailToTitleDetail(detail: DramaDetail): TitleDetail {
  const { series } = detail;
  if (detail.titleDetail) {
    return {
      ...detail.titleDetail,
      detailPath: detail.titleDetail.detailPath || series.detailPath || '',
    };
  }
  const episodes: Record<string, unknown> = {};
  for (const season of detail.seasons) {
    episodes[String(season.season)] = detail.episodes
      .filter((episode) => episode.season === season.season)
      .map((episode) => ({
        number: episode.number,
        title: episode.title,
        image: episode.cover,
        overview: '',
        minutes: 0,
        rating: '',
      }));
  }
  return {
    id: series.id,
    title: series.title,
    cover: series.cover,
    backdrop: series.backdrop,
    year: series.year,
    rating: series.rating,
    description: series.description,
    genre: series.genre,
    isSeries: true,
    hasResource: series.hasResource,
    trailer: series.trailer,
    detailPath: series.detailPath ?? '',
    duration: '',
    contentRating: '',
    country: '',
    trailerUrl: '',
    genres: series.tags,
    cast: [],
    seasons: detail.seasons,
    episodes,
    related: [],
  };
}

/* ------------------------------------------------------------------ */
/* Playback resolution + 480p cap                                      */
/* ------------------------------------------------------------------ */

/** CDN identity for drama stream requests (123movienow Referer/
 *  Origin + desktop UA, same as movie playback). Streams returned
 *  by resolveDramaEpisodePlayback already carry these headers;
 *  use this when playing a raw mini-list videoUrl directly. */
export function dramaPlaybackHeaders(): Record<string, string> {
  return cdnHeaders();
}

const POOL_RANK: Record<string, number> = { play: 0, server: 1, download: 2 };

/**
 * Order streams for the portrait feed under a resolution cap
 * (default 480p, data saver): known resolutions at or under the
 * cap first, highest first (closest to the cap); unknown
 * resolution next; over-cap last, lowest first — an over-cap
 * download-pool URL is only a failover, never the opener (it may
 * poison rate limits). Play pool beats server beats download pool
 * at equal resolution; MP4 beats HLS/DASH for caching/downloads.
 * Duplicate URLs are dropped, first occurrence wins.
 */
export function orderDramaStreams(
  streams: StreamSource[],
  maxResolution: number = DRAMA_FEED_MAX_RESOLUTION,
): StreamSource[] {
  const cap = maxResolution > 0 ? maxResolution : DRAMA_FEED_MAX_RESOLUTION;
  const tier = (stream: StreamSource): number => {
    const resolution = stream.resolution || 0;
    if (resolution > 0 && resolution <= cap) return 0;
    if (resolution === 0) return 1;
    return 2;
  };
  const deduped = [...new Map(streams.filter((s) => s?.url).map((s) => [s.url, s])).values()];
  return deduped.sort((a, b) => {
    const tierDiff = tier(a) - tier(b);
    if (tierDiff) return tierDiff;
    const resA = a.resolution || 0;
    const resB = b.resolution || 0;
    // Under cap: highest first. Over cap: lowest first.
    const resDiff = tier(a) === 2 ? resA - resB : resB - resA;
    if (resDiff) return resDiff;
    const poolDiff = (POOL_RANK[a.pool ?? 'play'] ?? 0) - (POOL_RANK[b.pool ?? 'play'] ?? 0);
    if (poolDiff) return poolDiff;
    const mp4 = (s: StreamSource) => (/mp4/i.test(s.format ?? '') || /\.mp4(\?|$)/i.test(s.url) ? 0 : 1);
    return mp4(a) - mp4(b);
  });
}

/** Best stream under the cap (default 480p), or null when empty. */
export function pickDramaStream(
  streams: StreamSource[],
  maxResolution: number = DRAMA_FEED_MAX_RESOLUTION,
): StreamSource | null {
  return orderDramaStreams(streams, maxResolution)[0] ?? null;
}

function directUrlStream(episode: DramaEpisode): StreamSource {
  const format = /\.m3u8(\?|$)/i.test(episode.videoUrl)
    ? 'HLS'
    : /\.mpd(\?|$)/i.test(episode.videoUrl)
      ? 'DASH'
      : 'MP4';
  return {
    id: `drama-direct-${episode.id}`,
    url: episode.videoUrl,
    label: 'Stream',
    format,
    resolution: 0,
    size: 0,
    origin: 'direct',
    pool: 'play',
    headers: dramaPlaybackHeaders(),
  };
}

/**
 * Resolve one episode to playable streams, best first under the
 * ~480p cap. Order: mini-list direct videoUrl when present; else
 * Cinemax-exact phone-direct resolution (movieboxDirect, untouched
 * construction) using the series/episode detailPath — fetched via
 * moviebox.detail when neither carries one; else the server
 * playback pool. Throws a friendly error when nothing resolves, so
 * the feed can skip/auto-advance past the episode.
 */
export async function resolveDramaEpisodePlayback(
  series: DramaSeries,
  episode: DramaEpisode,
  options: DramaPlaybackOptions = {},
): Promise<DramaPlayback> {
  const cap = options.maxResolution ?? DRAMA_FEED_MAX_RESOLUTION;

  if (episode.videoUrl) {
    const stream = directUrlStream(episode);
    return {
      stream,
      streams: [stream],
      subtitles: [],
      source: 'direct-url',
      detailPath: episode.detailPath ?? series.detailPath ?? '',
    };
  }

  let detailPath = episode.detailPath ?? series.detailPath ?? '';
  if (!detailPath) {
    try {
      const titleDetail = await withTimeout(
        movieService.detail(series.subjectId), 25000, 'Drama detail took too long.',
      );
      detailPath = titleDetail.detailPath ?? '';
    } catch {
      detailPath = '';
    }
  }
  if (!detailPath) {
    throw new Error('This episode is not available right now.');
  }

  const direct: PlaybackData | null = await directPlayback(
    series.subjectId, detailPath, episode.season, episode.number,
  ).catch(() => null);
  if (direct?.streams.length) {
    const streams = orderDramaStreams(direct.streams, cap);
    return {
      stream: streams[0],
      streams,
      subtitles: direct.subtitles ?? [],
      source: 'moviebox-direct',
      detailPath,
      maxResolution: direct.maxResolution,
    };
  }

  const server: PlaybackData | null = await playbackService
    .playback(series.subjectId, detailPath, episode.season, episode.number)
    .catch(() => null);
  if (server?.streams.length) {
    const streams = orderDramaStreams(server.streams, cap);
    return {
      stream: streams[0],
      streams,
      subtitles: server.subtitles ?? [],
      source: 'server',
      detailPath,
      maxResolution: server.maxResolution,
    };
  }

  throw new Error('This episode is not available right now.');
}
