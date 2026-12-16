import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';
import type { AppUpdate } from '../types';

/** MaxMovies' OWN update manifest (never Cinemax's). Max edits this file in
 *  the repo + uploads the APK to a GitHub Release when shipping a version. */
export const UPDATE_MANIFEST_URL =
  'https://raw.githubusercontent.com/giddytj305-svg/maxmovies-android/main/maxmovies-update.json';

export const currentVersion = (): string => Constants.expoConfig?.version ?? '1.0.0';

export function isNewer(candidate: string, installed: string): boolean {
  const parse = (v: string) => v.split('.').map((p) => parseInt(p, 10) || 0);
  const next = parse(candidate); const cur = parse(installed);
  for (let i = 0; i < Math.max(next.length, cur.length); i++) {
    const d = (next[i] ?? 0) - (cur[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

export const updateService = {
  async check(): Promise<AppUpdate> {
    const res = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`);
    if (!res.ok) throw new Error('Update information is temporarily unavailable.');
    const m = await res.json();
    if (!m?.version || !m?.url) throw new Error('Update information is temporarily unavailable.');
    return { version: String(m.version), title: String(m.title ?? 'MaxMovies update'),
      notes: Array.isArray(m.notes) ? m.notes.map(String) : [], url: String(m.url),
      available: isNewer(String(m.version), currentVersion()), mandatory: !!m.mandatory };
  },
  /** Download the APK inside the app (progress 0-100), then open Android installer.
   *  User taps Install; first time Android asks to allow installs from MaxMovies. */
  async downloadAndInstall(update: AppUpdate, onProgress?: (pct: number) => void): Promise<void> {
    if (Platform.OS !== 'android' || !FileSystem.cacheDirectory) { await Linking.openURL(update.url); return; }
    const target = `${FileSystem.cacheDirectory}maxmovies-update-${update.version}.apk`;
    await FileSystem.deleteAsync(target, { idempotent: true });
    const task = FileSystem.createDownloadResumable(update.url, target, {}, (p) => {
      if (p.totalBytesExpectedToWrite > 0) onProgress?.(Math.min(100, Math.round((p.totalBytesWritten / p.totalBytesExpectedToWrite) * 100)));
    });
    const result = await task.downloadAsync();
    if (!result?.uri) throw new Error('The update download was cancelled.');
    const contentUri = await FileSystem.getContentUriAsync(result.uri);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri, flags: 1, type: 'application/vnd.android.package-archive' });
  },
};
