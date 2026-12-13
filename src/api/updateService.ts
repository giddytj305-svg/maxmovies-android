import Constants from 'expo-constants';
import { trpc } from './client';
import type { AppUpdate } from '../types';
export const currentVersion = (): string => Constants.expoConfig?.version ?? '1.0.0';
export const updateService = {
  check: (): Promise<AppUpdate> => trpc('appUpdate.check', { currentVersion: currentVersion() }),
  health: (): Promise<{ ok: boolean }> => trpc('system.health', { timestamp: Date.now() }),
};
