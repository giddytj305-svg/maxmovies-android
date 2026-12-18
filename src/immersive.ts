import { useEffect } from 'react';
import { Platform, StatusBar } from 'react-native';
import * as NavigationBar from 'expo-navigation-bar';

// True immersive fullscreen (Max, 2026-12-18): hiding only the status bar
// left Android's phone control buttons (back/home/recents) covering the
// video. expo-navigation-bar hides the navigation bar too; 'overlay-swipe'
// is sticky immersive — a swipe from the edge reveals the bars briefly and
// they auto-hide again, so they never block the view while watching.
export async function enterImmersive(): Promise<void> {
  StatusBar.setHidden(true, 'fade');
  if (Platform.OS !== 'android') return;
  try {
    await NavigationBar.setBehaviorAsync('overlay-swipe');
    await NavigationBar.setVisibilityAsync('hidden');
  } catch { /* older Android / gesture nav: status bar hidden still applies */ }
}

export async function exitImmersive(): Promise<void> {
  StatusBar.setHidden(false, 'fade');
  if (Platform.OS !== 'android') return;
  try {
    await NavigationBar.setVisibilityAsync('visible');
    await NavigationBar.setBehaviorAsync('inset-touch');
  } catch { /* ignore */ }
}

/** Hide phone status + navigation bars while `active`, restore after. */
export function useImmersive(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    enterImmersive();
    return () => { exitImmersive(); };
  }, [active]);
}
