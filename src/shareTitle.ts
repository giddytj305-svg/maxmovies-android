import { Share } from 'react-native';

// Share a movie/series (Max, 2026-12-16). The deep link opens the title
// straight in MaxMovies for anyone who has the app (scheme "maxmovies"
// in app.json, linking config in App.tsx: maxmovies://title/<id>).
// The website link is the fallback for everyone else.
export const APP_WEBSITE = 'https://maxmovies-254.vercel.app/';

export interface ShareableTitle {
  id?: string;
  title: string;
  year?: string;
  rating?: string;
  isSeries?: boolean;
  season?: number;
  episode?: number;
}

export function titleDeepLink(id: string): string {
  return `maxmovies://title/${encodeURIComponent(id)}`;
}

export function buildShareMessage(t: ShareableTitle): string {
  const meta = [
    t.year ? `(${t.year})` : '',
    t.rating && t.rating !== '0' ? `★ ${t.rating}` : '',
    t.isSeries && t.episode ? `S${t.season ?? 1} E${t.episode}` : '',
  ].filter(Boolean).join(' ');
  const lines = [
    `🎬 ${t.title}${meta ? ` ${meta}` : ''}`,
    `Watch it on MaxMovies${t.isSeries ? ' — movies, series, live TV & more' : ''}:`,
  ];
  if (t.id) lines.push(titleDeepLink(t.id));
  lines.push(`Get the app: ${APP_WEBSITE}`);
  return lines.join('\n');
}

export async function shareTitle(t: ShareableTitle): Promise<void> {
  try {
    await Share.share({ title: t.title, message: buildShareMessage(t) });
  } catch { /* user dismissed the share sheet */ }
}

// Short Drama share (2026-12-16): maxmovies://drama/<id> opens the
// vertical drama feed on that series (linking config in App.tsx).
export function dramaDeepLink(id: string): string {
  return `maxmovies://drama/${encodeURIComponent(id)}`;
}

export interface ShareableDrama {
  id: string;
  title: string;
  episode?: number;
  episodesTotal?: number;
}

export function buildDramaShareMessage(d: ShareableDrama): string {
  const meta = [
    d.episode ? `Ep ${d.episode}` : '',
    d.episodesTotal ? `${d.episodesTotal} episodes` : '',
  ].filter(Boolean).join('  •  ');
  return [
    `📱 ${d.title}${meta ? ` — ${meta}` : ''}`,
    'Watch this short drama on MaxMovies:',
    dramaDeepLink(d.id),
    `Get the app: ${APP_WEBSITE}`,
  ].join('\n');
}

export async function shareDrama(d: ShareableDrama): Promise<void> {
  try {
    await Share.share({ title: d.title, message: buildDramaShareMessage(d) });
  } catch { /* user dismissed the share sheet */ }
}
