// Minimal Supabase client over fetch (Auth + PostgREST).
// Why not @supabase/supabase-js yet: it needs URL/Buffer polyfills on
// React Native and adds bundle weight; these endpoints are stable REST.
// Swap to supabase-js later if Realtime/Storage uploads are needed —
// authService/syncService are the only callers, so the swap stays local.
// Every call fails soft: backend down / tables missing => { error } result,
// never a crash, local mode keeps working.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config';

export interface BackendUser { id: string; email?: string; user_metadata?: Record<string, unknown> }
export interface Session {
  access_token: string; refresh_token: string; expires_at: number; // epoch sec
  user: BackendUser;
}
export type Result<T> = { data: T | null; error: string | null };

const SESSION_KEY = 'maxmovies:backendSession';
let cached: Session | null | undefined; // undefined = not loaded yet

export async function getSession(): Promise<Session | null> {
  if (cached !== undefined) return cached;
  try {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    cached = raw ? (JSON.parse(raw) as Session) : null;
  } catch { cached = null; }
  if (cached && cached.expires_at * 1000 < Date.now() + 60_000) {
    const refreshed = await refreshSession(cached.refresh_token);
    cached = refreshed.data;
  }
  return cached;
}

async function saveSession(s: Session | null): Promise<void> {
  cached = s;
  try {
    if (s) await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else await AsyncStorage.removeItem(SESSION_KEY);
  } catch { /* storage unavailable: session lives in memory only */ }
}

async function request<T>(path: string, init: RequestInit, auth = true): Promise<Result<T>> {
  try {
    const session = auth ? await getSession() : null;
    const res = await fetch(`${SUPABASE_URL}${path}`, {
      ...init,
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${session?.access_token ?? SUPABASE_PUBLISHABLE_KEY}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    const body = text ? JSON.parse(text) : null;
    if (!res.ok) {
      return { data: null, error: body?.message ?? body?.msg ?? body?.error_description ?? `HTTP ${res.status}` };
    }
    return { data: body as T, error: null };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'Network error' };
  }
}

function toSession(body: any): Session | null {
  if (!body?.access_token || !body?.user) return null;
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: body.expires_at ?? Math.floor(Date.now() / 1000) + (body.expires_in ?? 3600),
    user: body.user,
  };
}

async function refreshSession(refreshToken: string): Promise<Result<Session>> {
  const r = await request<any>('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', body: JSON.stringify({ refresh_token: refreshToken }),
  }, false);
  const s = toSession(r.data);
  await saveSession(s);
  return { data: s, error: s ? null : (r.error ?? 'Session expired') };
}

export const supabaseAuth = {
  /**
   * No email confirmation: sign-up signs the user straight in.
   * Requires Supabase Dashboard → Authentication → Providers → Email →
   * "Confirm email" OFF, so /signup returns a session immediately.
   * If a session somehow isn't returned, fall back to an immediate
   * password sign-in with the credentials just entered.
   */
  async signUpEmail(email: string, password: string): Promise<Result<Session>> {
    const r = await request<any>('/auth/v1/signup', {
      method: 'POST', body: JSON.stringify({ email, password }),
    }, false);
    if (r.error) return { data: null, error: r.error };
    const s = toSession(r.data);
    if (s) {
      await saveSession(s);
      return { data: s, error: null };
    }
    return supabaseAuth.signInEmail(email, password);
  },
  /** Forgot password: emails a reset link that returns via deep link. */
  async resetPasswordEmail(email: string, redirectTo: string): Promise<Result<null>> {
    const r = await request<any>(
      `/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`,
      { method: 'POST', body: JSON.stringify({ email }) },
      false,
    );
    return { data: null, error: r.error };
  },
  async signInEmail(email: string, password: string): Promise<Result<Session>> {
    const r = await request<any>('/auth/v1/token?grant_type=password', {
      method: 'POST', body: JSON.stringify({ email, password }),
    }, false);
    const s = toSession(r.data);
    if (s) await saveSession(s);
    return { data: s, error: s ? null : (r.error ?? 'Sign-in failed') };
  },
  /** Store session parsed from OAuth deep-link callback fragment. */
  async adoptSessionFromCallback(params: Record<string, string>): Promise<Result<Session>> {
    if (!params.access_token) return { data: null, error: 'No access token in callback' };
    const me = await request<BackendUser>('/auth/v1/user', {
      method: 'GET', headers: { Authorization: `Bearer ${params.access_token}` },
    }, false);
    if (!me.data) return { data: null, error: me.error ?? 'Could not load user' };
    const s: Session = {
      access_token: params.access_token,
      refresh_token: params.refresh_token ?? '',
      expires_at: Number(params.expires_at ?? Math.floor(Date.now() / 1000) + 3600),
      user: me.data,
    };
    await saveSession(s);
    return { data: s, error: null };
  },
  async signOut(): Promise<void> {
    await request('/auth/v1/logout', { method: 'POST' }).catch(() => null);
    await saveSession(null);
  },
};

/** PostgREST helpers. table/columns are ours; values go in JSON body. */
export const supabaseDb = {
  select<T>(table: string, query = 'select=*'): Promise<Result<T[]>> {
    return request<T[]>(`/rest/v1/${table}?${query}`, { method: 'GET' });
  },
  upsert<T>(table: string, rows: unknown, onConflict?: string,
    opts?: { returning?: boolean }): Promise<Result<T[]>> {
    const q = onConflict ? `?on_conflict=${onConflict}` : '';
    // returning:false for tables clients may write but not read
    // (device_tokens has no SELECT policy; return=representation would fail).
    const ret = opts?.returning === false ? 'return=minimal' : 'return=representation';
    return request<T[]>(`/rest/v1/${table}${q}`, {
      method: 'POST',
      headers: { Prefer: `resolution=merge-duplicates,${ret}` },
      body: JSON.stringify(rows),
    });
  },
  remove(table: string, filter: string): Promise<Result<null>> {
    return request<null>(`/rest/v1/${table}?${filter}`, { method: 'DELETE' });
  },
  rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
    return request<T>(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  },
};
