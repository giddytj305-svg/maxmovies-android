export interface Palette {
  bg: string; surface: string; card: string; text: string; muted: string;
  accent: string; onAccent: string; border: string; danger: string; live: string;
}
export const darkPalette: Palette = {
  bg: '#0B0F19', surface: '#111827', card: '#16202F', text: '#FFFFFF', muted: '#9AA7B8',
  accent: '#2F7CFF', onAccent: '#FFFFFF', border: '#22304A', danger: '#FF4D4F', live: '#FF3B30',
};
export const lightPalette: Palette = {
  bg: '#F5F7FB', surface: '#FFFFFF', card: '#FFFFFF', text: '#0B1630', muted: '#5A6B84',
  accent: '#1D6FF2', onAccent: '#FFFFFF', border: '#DCE4F0', danger: '#D92D20', live: '#E02424',
};
export type ThemeMode = 'system' | 'dark' | 'light';
