import { API_BASE_URL, SAMPLE_STREAM_URL } from '../config';
import type { HomeData, PlaybackData, StreamSource, TitleItem } from '../types';

// Your API envelope (from maxmoviesv1api README):
// { code: 200, success: true, developer: "Max", data: { ... } }
type Envelope<T> = { code: number; success: boolean; developer: string; data: T; message?: string };

const isConfigured = () => !API_BASE_URL.includes('YOUR-PROJECT-NAME');

function absolute(url?: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http')) return url;
  // Playback/subtitle URLs come back as "/api/proxy?url=..." — make them absolute.
  const origin = API_BASE_URL.replace(/\/api\/?$/, '');
  return origin + (url.startsWith('/') ? url : `/${url}`);
}

async function get<T>(path: string): Promise<T> {
  if (!isConfigured()) throw new Error('API_BASE_URL not configured yet');
  const res = await fetch(`${API_BASE_URL}${path}`, { headers: { Accept: 'application/json' } });
  const json = (await res.json()) as Envelope<T>;
  if (!res.ok || !json.success) throw new Error(json.message || `API error ${res.status}`);
  return json.data;
}

// ---- Normalisers: providers return slightly different field names ----
function normTitle(raw: any): TitleItem {
  return {
    id: String(raw?.id ?? raw?.subjectId ?? raw?.title ?? Math.random()),
    title: raw?.title ?? raw?.name ?? 'Untitled',
    cover: absolute(raw?.cover ?? raw?.poster ?? raw?.image ?? raw?.thumbnail),
    backdrop: absolute(raw?.backdrop ?? raw?.cover),
    year: raw?.year ? String(raw.year) : raw?.releaseDate?.slice?.(0, 4),
    rating: raw?.rating ? String(raw.rating) : undefined,
    isSeries: Boolean(raw?.isSeries ?? raw?.type === 'series'),
    hasResource: raw?.hasResource,
    description: raw?.description ?? raw?.overview ?? raw?.intro,
    genres: Array.isArray(raw?.genres) ? raw.genres.map(String) : undefined,
    seasons: Array.isArray(raw?.seasons)
      ? raw.seasons.map((s: any, i: number) => ({
          season: Number(s?.season ?? s?.seasonNumber ?? i + 1),
          episodeCount: s?.episodeCount ?? s?.episodes?.length,
          episodes: Array.isArray(s?.episodes)
            ? s.episodes.map((e: any, j: number) => ({ episode: Number(e?.episode ?? j + 1), title: e?.title }))
            : undefined,
        }))
      : undefined,
  };
}
function normList(data: any): TitleItem[] {
  const arr = Array.isArray(data) ? data : data?.items ?? data?.results ?? data?.list ?? [];
  return arr.map(normTitle);
}
function normPlayback(data: any, id: string): PlaybackData {
  const streams: StreamSource[] = (data?.streams ?? data?.sources ?? []).map((s: any) => ({
    id: s?.id ? String(s.id) : undefined,
    url: absolute(s?.url) ?? '',
    label: s?.label ?? s?.quality,
    quality: s?.quality ?? s?.label,
    format: s?.format, resolution: s?.resolution, size: s?.size, downloadable: s?.downloadable,
  })).filter((s: StreamSource) => s.url);
  return {
    id, title: data?.title, isSeries: data?.isSeries,
    season: data?.season, episode: data?.episode,
    streams,
    subtitles: (data?.subtitles ?? []).map((t: any) => ({
      id: t?.id ? String(t.id) : undefined, url: absolute(t?.url) ?? '',
      language: t?.language, label: t?.label ?? t?.language,
    })).filter((t: any) => t.url),
  };
}

// ---- Sample data: only used until API_BASE_URL is set / API is offline ----
const SAMPLE: TitleItem[] = [
  { id: 'sample-1', title: 'Sample Movie — set your API URL in src/config.ts', year: '2026', rating: '8.0', description: 'This is sample data so you can test every screen. Paste your real Vercel API URL in src/config.ts and real titles will load automatically.' },
  { id: 'sample-2', title: 'Sample Series', year: '2025', rating: '7.5', isSeries: true, description: 'Sample series with seasons and episodes for testing navigation.', seasons: [{ season: 1, episodes: [{ episode: 1, title: 'Pilot' }, { episode: 2, title: 'Episode 2' }] }] },
  { id: 'sample-3', title: 'Trending Sample Title', year: '2024', rating: '7.2', description: 'Another sample card for the Netflix-style rows.' },
];

// ---- Public API: real endpoints from your README ----
export const api = {
  async health() { return get('/health'); }, // GET /api/health
  async home(): Promise<HomeData> {
    try {
      const data: any = await get('/home'); // GET /api/home
      const hero = normList(data?.hero ?? []);
      const sections = (data?.sections ?? []).map((s: any) => ({
        title: s?.title ?? s?.name ?? 'Featured',
        items: normList(s?.items ?? s?.titles ?? []),
      })).filter((s: any) => s.items.length);
      if (!hero.length && !sections.length) throw new Error('Empty home');
      return { hero: hero.length ? hero : sections[0]?.items ?? [], sections };
    } catch { return { hero: SAMPLE, sections: [{ title: 'Sample — configure API_BASE_URL', items: SAMPLE }] }; }
  },
  async trending(page = 1, perPage = 20): Promise<TitleItem[]> {
    try { return normList(await get(`/trending?page=${page}&perPage=${perPage}`)); }
    catch { return SAMPLE; }
  },
  async search(query: string, page = 1, perPage = 20): Promise<TitleItem[]> {
    try { return normList(await get(`/search?query=${encodeURIComponent(query)}&page=${page}&perPage=${perPage}`)); }
    catch { return SAMPLE.filter((t) => t.title.toLowerCase().includes(query.toLowerCase())); }
  },
  async detail(id: string): Promise<TitleItem> {
    try { return normTitle(await get(`/detail?id=${encodeURIComponent(id)}`)); }
    catch { return SAMPLE.find((t) => t.id === id) ?? SAMPLE[0]; }
  },
  async sources(id: string, season?: number, episode?: number): Promise<PlaybackData> {
    const q = season && episode ? `&season=${season}&episode=${episode}` : '';
    try {
      const data = normPlayback(await get(`/sources?id=${encodeURIComponent(id)}${q}`), id);
      if (!data.streams.length) throw new Error('No streams');
      return data;
    } catch {
      return { id, season, episode, streams: [{ url: SAMPLE_STREAM_URL, label: 'Sample 720p', quality: '720p', format: 'MP4' }], subtitles: [] };
    }
  },
  async episodes(id: string, season: number, episode: number): Promise<PlaybackData> {
    try {
      const data = normPlayback(await get(`/episodes?id=${encodeURIComponent(id)}&season=${season}&episode=${episode}`), id);
      if (!data.streams.length) throw new Error('No streams');
      return data;
    } catch { return this.sources(id, season, episode); }
  },
  async downloads(id: string, season?: number, episode?: number): Promise<StreamSource[]> {
    const q = season && episode ? `&season=${season}&episode=${episode}` : '';
    try {
      const data: any = await get(`/downloads?id=${encodeURIComponent(id)}${q}`);
      return (data?.downloads ?? []).map((d: any) => ({ ...d, url: absolute(d.url), label: d.quality }));
    } catch { const p = await this.sources(id, season, episode); return p.streams; }
  },
  async subtitles(id: string, season?: number, episode?: number) {
    const q = season && episode ? `&season=${season}&episode=${episode}` : '';
    try {
      const data: any = await get(`/subtitles?id=${encodeURIComponent(id)}${q}`);
      const list = Array.isArray(data) ? data : data?.subtitles ?? [];
      return list.map((t: any) => ({ ...t, url: absolute(t.url) }));
    } catch { return []; }
  },
};
export { absolute };
