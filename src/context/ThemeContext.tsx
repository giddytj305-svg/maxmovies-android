import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import { darkPalette, lightPalette, type Palette, type ThemeMode } from '../theme';
import { store } from '../storage/store';

interface ThemeCtx { mode: ThemeMode; setMode: (m: ThemeMode) => void; colors: Palette; isDark: boolean }
const Ctx = createContext<ThemeCtx>({ mode: 'dark', setMode: () => {}, colors: darkPalette, isDark: true });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('dark');
  useEffect(() => { store.getTheme().then(setModeState); }, []);
  const setMode = (m: ThemeMode) => { setModeState(m); store.setTheme(m); };
  const isDark = mode === 'system' ? system !== 'light' : mode === 'dark';
  const value = useMemo<ThemeCtx>(() => ({ mode, setMode, colors: isDark ? darkPalette : lightPalette, isDark }), [mode, isDark]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useTheme = () => useContext(Ctx);
