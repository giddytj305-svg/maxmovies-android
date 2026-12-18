// MaxMovies design system (Day 1 redesign, 2026-12-16).
// Dark is the hero theme: near-black background, blue accent, glass cards,
// gold-star rating badges. Light theme kept. No heavy blur anywhere —
// "glass" is translucent fills + hairline borders so Android 7 / low-end
// devices stay smooth (no BlurView dependency).
export interface Palette {
  bg: string; surface: string; card: string; text: string; muted: string;
  accent: string; onAccent: string; border: string; danger: string; live: string;
  /** Translucent card/sheet fill over artwork or bg. */
  glass: string;
  /** Hairline border for glass surfaces. */
  glassBorder: string;
  /** Soft blue wash for active chips / icon tiles. */
  accentSoft: string;
  /** Rating star + badge text. */
  gold: string;
  /** Dark pill behind rating badges / overlay buttons on artwork. */
  badgeBg: string;
}
export const darkPalette: Palette = {
  bg: '#020817', surface: '#071226', card: '#0A1730', text: '#FFFFFF', muted: '#9DB1CC',
  accent: '#1E8CFF', onAccent: '#FFFFFF', border: '#17335E', danger: '#FF4D4F', live: '#FF3B30',
  glass: 'rgba(10,23,48,0.86)', glassBorder: 'rgba(70,140,255,0.28)',
  accentSoft: 'rgba(30,140,255,0.20)', gold: '#FFC531',
  badgeBg: 'rgba(5,8,14,0.78)',
};
export const lightPalette: Palette = {
  bg: '#F5F7FB', surface: '#FFFFFF', card: '#FFFFFF', text: '#0B1630', muted: '#5A6B84',
  accent: '#1D6FF2', onAccent: '#FFFFFF', border: '#DCE4F0', danger: '#D92D20', live: '#E02424',
  glass: 'rgba(255,255,255,0.88)', glassBorder: 'rgba(29,111,242,0.18)',
  accentSoft: 'rgba(29,111,242,0.12)', gold: '#D9930D',
  badgeBg: 'rgba(5,8,14,0.78)',
};
export type ThemeMode = 'system' | 'dark' | 'light';

/** Shared spacing / radius / type tokens for the redesigned core screens. */
export const tokens = {
  screenPad: 16,
  railGap: 12,
  radiusCard: 16,
  radiusPoster: 14,
  radiusChip: 999,
  posterAspect: 1.32, // mockup card ratio (height = width * 1.32)
  type: {
    screenTitle: 28,
    sectionTitle: 19,
    cardTitle: 12.5,
    meta: 11,
    heroTitle: 30,
  },
} as const;
