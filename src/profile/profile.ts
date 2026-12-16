import AsyncStorage from '@react-native-async-storage/async-storage';
export interface LocalProfile { name: string; color: string; icon: string }
export const PROFILE_COLORS = ['#2F7CFF','#00A884','#8F3DFF','#FF6B35','#E91E63','#FFB020','#607D8B','#4CAF50'];
export const PROFILE_ICONS = ['person','film','football','musical-notes','book','game-controller','rocket','star'];
const KEY = 'maxmovies:localProfile';
export const DEFAULT_PROFILE: LocalProfile = { name: 'Guest', color: '#2F7CFF', icon: 'person' };
export async function getLocalProfile(): Promise<LocalProfile> {
  try { const raw = await AsyncStorage.getItem(KEY); if (raw) return { ...DEFAULT_PROFILE, ...JSON.parse(raw) }; } catch {}
  return DEFAULT_PROFILE;
}
export async function setLocalProfile(p: LocalProfile): Promise<void> {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(p)); } catch {}
}
