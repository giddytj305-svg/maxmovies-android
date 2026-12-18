import { useEffect, useRef, useState } from 'react';
import * as Network from 'expo-network';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Lightweight offline layer (v1.1.7): one network listener per mounted
// screen + tiny JSON cache in AsyncStorage. No polling, no big blobs —
// Home cache is titles/sections only (images use RN's own cache).

export function isOnlineState(s: { isConnected?: boolean | null; isInternetReachable?: boolean | null } | null | undefined): boolean {
  if (!s) return true;
  if (s.isConnected === false) return false;
  if (s.isInternetReachable === false) return false;
  return true;
}

/** null = not known yet (treat as online so nothing flashes). */
export function useOnline(): boolean | null {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    Network.getNetworkStateAsync()
      .then((s) => { if (alive) setOnline(isOnlineState(s)); })
      .catch(() => { if (alive) setOnline(true); });
    const sub = Network.addNetworkStateListener((s) => setOnline(isOnlineState(s)));
    return () => { alive = false; try { sub.remove(); } catch { /* gone */ } };
  }, []);
  return online;
}

/** Run cb once when connectivity returns (false -> true). */
export function useReconnect(online: boolean | null, cb: () => void) {
  const prev = useRef<boolean | null>(null);
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    if (prev.current === false && online === true) cbRef.current();
    prev.current = online;
  }, [online]);
}

const PREFIX = 'maxmovies:cache:v1:';

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed?.data ?? null) as T | null;
  } catch { return null; }
}

export function cacheSet(key: string, data: unknown) {
  try {
    const raw = JSON.stringify({ at: Date.now(), data });
    if (raw.length > 600_000) return; // keep it light; skip oversized payloads
    AsyncStorage.setItem(PREFIX + key, raw).catch(() => {});
  } catch { /* cache is best-effort */ }
}
