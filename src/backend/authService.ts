// Auth (Phase B). Local/guest mode is the default and untouched: nothing
// here runs until the user explicitly signs in from Profile. Google works
// once Max enables the provider in Supabase (see backend README); email
// sign-up signs in immediately — no email confirmation (Supabase
// Authentication → Providers → Email → "Confirm email" must be OFF).
// Forgot-password reset links and Google are unchanged.
import { Linking } from 'react-native';
import { SUPABASE_URL, AUTH_REDIRECT_URL } from './config';
import { getSession, supabaseAuth, type BackendUser, type Result, type Session } from './supabaseClient';

export type { Session, BackendUser };

// Tiny pub/sub so Profile UI reacts when sign-in finishes elsewhere
// (e.g. Google returns via deep link while Profile is already mounted).
type AuthListener = (user: BackendUser | null) => void;
const listeners = new Set<AuthListener>();
function emit(user: BackendUser | null) {
  listeners.forEach((fn) => { try { fn(user); } catch { /* listener errors never break auth */ } });
}

/** Turn backend error text into plain language. Never show raw jargon. */
export function friendlyAuthError(raw: string | null | undefined): string {
  const e = (raw ?? '').toLowerCase();
  if (!e) return 'Something went wrong. Please try again.';
  if (e.includes('invalid login credentials') || e.includes('invalid_credentials'))
    return "That email and password don't match an account. Check them and try again.";
  if (e.includes('email not confirmed') || e.includes('not confirmed'))
    // Only reachable for accounts created before confirmation was turned
    // off, or if the dashboard toggle hasn't been flipped yet.
    return "That account isn't ready to sign in yet. Try again in a moment, or use Forgot password below.";
  if (e.includes('already registered') || e.includes('already exists') || e.includes('user_already_exists'))
    return 'That email already has an account. Try signing in instead.';
  if (e.includes('password') && (e.includes('at least') || e.includes('too short') || e.includes('weak')))
    return 'Your password needs at least 6 characters.';
  if (e.includes('provider') && (e.includes('not enabled') || e.includes('unsupported')))
    return "Google sign-in isn't switched on yet. Use email for now — everything else works the same.";
  if (e.includes('rate limit') || e.includes('too many') || e.includes('over_email_send_rate_limit'))
    return 'Too many tries just now. Wait a few minutes, then try again.';
  if (e.includes('network') || e.includes('fetch') || e.includes('failed to') || e.includes('timeout'))
    return "Couldn't reach the account service. Check your connection and try again — you can keep using MaxMovies as a guest meanwhile.";
  if (e.includes('invalid email') || e.includes('unable to validate email'))
    return "That email address doesn't look right. Check it and try again.";
  if (e.includes('access_denied') || e.includes('cancel'))
    return 'Sign-in was cancelled. No problem — you can try again any time.';
  return "Sign-in didn't work this time. Please try again in a moment.";
}

export const authService = {
  currentUser: async () => (await getSession())?.user ?? null,
  isSignedIn: async () => Boolean(await getSession()),

  /** Subscribe to sign-in/sign-out. Returns an unsubscribe function. */
  onAuthChange(fn: AuthListener): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },

  async signUpEmail(email: string, password: string) {
    // Straight in: signUp returns a session (auto sign-in fallback inside).
    const r = await supabaseAuth.signUpEmail(email.trim().toLowerCase(), password);
    if (r.data) emit(r.data.user);
    return r;
  },
  async resetPasswordEmail(email: string) {
    return supabaseAuth.resetPasswordEmail(email.trim().toLowerCase(), AUTH_REDIRECT_URL);
  },
  async signInEmail(email: string, password: string) {
    const r = await supabaseAuth.signInEmail(email.trim().toLowerCase(), password);
    if (r.data) emit(r.data.user);
    return r;
  },
  async signOut(): Promise<void> {
    await supabaseAuth.signOut().catch(() => {});
    emit(null);
  },

  googleSignInUrl(): string {
    const redirect = encodeURIComponent(AUTH_REDIRECT_URL);
    return `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${redirect}`;
  },
  async startGoogleSignIn(): Promise<Result<null>> {
    try {
      await Linking.openURL(authService.googleSignInUrl());
      return { data: null, error: null };
    } catch {
      return { data: null, error: 'Could not open your browser for Google sign-in. Try email instead.' };
    }
  },
  /** Call from App linking handler when maxmovies://auth-callback#... arrives. */
  async handleAuthCallback(url: string): Promise<Result<Session>> {
    const fragment = url.split('#')[1] ?? url.split('?')[1] ?? '';
    const params: Record<string, string> = {};
    for (const pair of fragment.split('&')) {
      // indexOf, not split('='): token values can contain '=' padding.
      const eq = pair.indexOf('=');
      if (eq > 0) params[decodeURIComponent(pair.slice(0, eq))] = decodeURIComponent(pair.slice(eq + 1));
    }
    if (params.error_description || params.error)
      return { data: null, error: params.error_description ?? params.error };
    const r = await supabaseAuth.adoptSessionFromCallback(params);
    if (r.data) emit(r.data.user);
    return r;
  },
};
