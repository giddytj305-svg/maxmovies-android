// Profile "Account & sync" card (Phase B login UI).
// Guest-first: nothing here runs until the user taps sign-in; every backend
// failure fails soft with plain language and the app keeps working locally.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { showDialog } from './ThemedDialog';
import { View, Text, Pressable, TextInput, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { authService, friendlyAuthError, syncService, type BackendUser } from '../backend';
import { registerPushToken } from '../api/notifications';

// Sync once per app session when we first see a signed-in user (covers
// Google deep-link return + app restart), plus on demand via Sync now.
let syncedThisSession = false;

type Busy = 'google' | 'email' | 'signout' | 'sync' | null;

function displayName(user: BackendUser): string {
  const meta = user.user_metadata ?? {};
  const name = (meta.full_name ?? meta.name) as string | undefined;
  if (name) return name;
  return user.email ? user.email.split('@')[0] : 'MaxMovies account';
}

export default function AccountCard({ onUserChange }: { onUserChange?: (email: string | null) => void }) {
  const { colors } = useTheme();
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<BackendUser | null>(null);
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const runSync = useCallback(async (manual = false) => {
    if (manual) setBusy('sync');
    setSyncStatus('Syncing your list and history…');
    try {
      registerPushToken().catch(() => {}); // claim this phone's FCM token
      const r = await syncService.syncAll();
      if (!mounted.current) return;
      if (r.skipped) { setSyncStatus(null); return; }
      syncedThisSession = true;
      if (r.errors.length) {
        setSyncStatus('Signed in. Sync isn’t ready yet — your list and history on this phone are safe, and sync will pick up automatically later.');
      } else {
        const moved = r.myListUp + r.myListDown + r.historyUp + r.historyDown;
        setSyncStatus(moved
          ? `Synced just now • ${r.myListUp + r.myListDown} list item(s), ${r.historyUp + r.historyDown} history item(s) updated.`
          : 'Synced just now • Everything is up to date.');
      }
    } catch {
      if (mounted.current) setSyncStatus('Signed in. Sync will retry later — your list and history on this phone are safe.');
    } finally {
      if (manual && mounted.current) setBusy(null);
    }
  }, []);

  const applyUser = useCallback((u: BackendUser | null, justSignedIn = false) => {
    setUser(u);
    setChecking(false);
    onUserChange?.(u?.email ?? null);
    if (u && (justSignedIn || !syncedThisSession)) runSync();
    if (!u) setSyncStatus(null);
  }, [onUserChange, runSync]);

  useEffect(() => {
    let live = true;
    authService.currentUser()
      .then((u) => { if (live) applyUser(u); })
      .catch(() => { if (live) applyUser(null); });
    const off = authService.onAuthChange((u) => { if (live) applyUser(u, Boolean(u)); });
    return () => { live = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startGoogle = async () => {
    setError(null); setInfo(null); setBusy('google');
    const r = await authService.startGoogleSignIn().catch(() => ({ data: null, error: 'network' }));
    if (!mounted.current) return;
    setBusy(null);
    if (r.error) setError(friendlyAuthError(r.error));
    else setInfo('Finish signing in in your browser — you’ll come straight back here when you’re done.');
  };

  const submitEmail = async () => {
    const e = email.trim().toLowerCase();
    setError(null); setInfo(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setError('Enter a valid email address.'); return; }
    if (mode === 'signup' && password.length < 6) { setError('Your password needs at least 6 characters.'); return; }
    if (mode !== 'forgot' && !password) { setError('Enter your password.'); return; }
    setBusy('email');
    try {
      if (mode === 'forgot') {
        const r = await authService.resetPasswordEmail(e);
        if (!mounted.current) return;
        if (r.error) setError(friendlyAuthError(r.error));
        else {
          setMode('signin');
          setInfo(`If an account exists for ${e}, a password reset link is on its way. Open it on this phone to sign back in.`);
        }
      } else if (mode === 'signup') {
        // No email confirmation: account creation signs straight in and
        // onAuthChange swaps this card to the signed-in state + sync.
        const r = await authService.signUpEmail(e, password);
        if (!mounted.current) return;
        if (r.error || !r.data) setError(friendlyAuthError(r.error));
        else { setPassword(''); setInfo('Account created — welcome to MaxMovies!'); }
      } else {
        const r = await authService.signInEmail(e, password);
        if (!mounted.current) return;
        if (r.error || !r.data) setError(friendlyAuthError(r.error));
        else { setPassword(''); setInfo(null); } // onAuthChange updates the card + syncs
      }
    } catch {
      if (mounted.current) setError(friendlyAuthError('network'));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const signOut = () => {
    showDialog('Sign out?', 'Your list, history and downloads stay on this phone. You can sign in again any time to sync.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: async () => {
        setBusy('signout'); syncedThisSession = false;
        await authService.signOut().catch(() => {});
        if (mounted.current) { setBusy(null); setInfo('Signed out. You’re using MaxMovies as a guest — everything on this phone still works.'); }
      } },
    ]);
  };

  const card = { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 16 } as const;
  const input = { color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, backgroundColor: colors.surface } as const;

  if (checking) {
    return (
      <View style={card}>
        <Text style={{ color: colors.text, fontWeight: '900', fontSize: 16 }}>Account & sync</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <ActivityIndicator color={colors.accent} />
          <Text style={{ color: colors.muted }}>Checking your account…</Text>
        </View>
      </View>
    );
  }

  if (user) {
    return (
      <View style={card}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="person" size={24} color="#fff" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontWeight: '900', fontSize: 16 }}>{displayName(user)}</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{user.email ?? 'Signed in'}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Ionicons name="checkmark-circle" size={16} color="#00A884" />
            <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>Sync on</Text>
          </View>
        </View>
        <Text style={{ color: colors.muted, marginTop: 12, lineHeight: 20 }}>
          {syncStatus ?? 'Your My List and watch history sync to your account, so they follow you to another phone.'}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          <Pressable onPress={() => runSync(true)} disabled={busy !== null}
            style={{ flex: 1, backgroundColor: colors.accent, padding: 13, borderRadius: 26, alignItems: 'center', opacity: busy ? 0.6 : 1 }}>
            {busy === 'sync'
              ? <ActivityIndicator color="#fff" />
              : <Text style={{ color: '#fff', fontWeight: '900' }}>Sync now</Text>}
          </Pressable>
          <Pressable onPress={signOut} disabled={busy !== null}
            style={{ flex: 1, borderWidth: 1, borderColor: colors.border, padding: 13, borderRadius: 26, alignItems: 'center', opacity: busy ? 0.6 : 1 }}>
            {busy === 'signout'
              ? <ActivityIndicator color={colors.danger} />
              : <Text style={{ color: colors.danger, fontWeight: '800' }}>Sign out</Text>}
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={card}>
      <Text style={{ color: colors.text, fontWeight: '900', fontSize: 16 }}>Account & sync</Text>
      <Text style={{ color: colors.muted, marginTop: 6, lineHeight: 20 }}>
        Sign in to keep your My List and watch history synced across phones.
        No account? No problem — everything keeps working on this phone as a guest.
      </Text>

      <Pressable onPress={startGoogle} disabled={busy !== null}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: '#FFFFFF',
          padding: 14, borderRadius: 26, marginTop: 16, opacity: busy ? 0.6 : 1 }}>
        {busy === 'google'
          ? <ActivityIndicator color="#1D6FF2" />
          : <Ionicons name="logo-google" size={20} color="#1D6FF2" />}
        <Text style={{ color: '#0B1630', fontWeight: '900' }}>Continue with Google</Text>
      </Pressable>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 16 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>OR WITH EMAIL</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      </View>

      <TextInput value={email} onChangeText={setEmail} placeholder="Email address" placeholderTextColor={colors.muted}
        keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
        editable={busy === null} style={{ ...input, marginBottom: 10 }} />
      {mode !== 'forgot' ? (
      <View style={{ flexDirection: 'row', alignItems: 'center', ...input, paddingVertical: 0, paddingRight: 6 }}>
        <TextInput value={password} onChangeText={setPassword}
          placeholder={mode === 'signup' ? 'Create a password (6+ characters)' : 'Password'}
          placeholderTextColor={colors.muted} secureTextEntry={!showPassword}
          autoCapitalize="none" autoCorrect={false}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          editable={busy === null} onSubmitEditing={submitEmail}
          style={{ flex: 1, color: colors.text, paddingVertical: 12 }} />
        <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={8} style={{ padding: 6 }}>
          <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
        </Pressable>
      </View>
      ) : null}

      {error ? <Text style={{ color: colors.danger, marginTop: 12, lineHeight: 19 }}>{error}</Text> : null}
      {info ? <Text style={{ color: colors.accent, marginTop: 12, lineHeight: 19 }}>{info}</Text> : null}

      <Pressable onPress={submitEmail} disabled={busy !== null}
        style={{ backgroundColor: colors.accent, padding: 14, borderRadius: 26, alignItems: 'center', marginTop: 16, opacity: busy ? 0.6 : 1 }}>
        {busy === 'email'
          ? <ActivityIndicator color="#fff" />
          : <Text style={{ color: '#fff', fontWeight: '900' }}>{mode === 'signup' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}</Text>}
      </Pressable>

      {mode === 'signin' ? (
        <Pressable onPress={() => { setMode('forgot'); setError(null); setInfo(null); }}
          disabled={busy !== null} style={{ alignItems: 'center', marginTop: 14 }}>
          <Text style={{ color: colors.accent, fontWeight: '800' }}>Forgot password?</Text>
        </Pressable>
      ) : null}

      <Pressable onPress={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(null); setInfo(null); }}
        disabled={busy !== null} style={{ alignItems: 'center', marginTop: 14 }}>
        <Text style={{ color: colors.muted }}>
          {mode === 'signin' ? 'New to MaxMovies? ' : 'Already have an account? '}
          <Text style={{ color: colors.accent, fontWeight: '800' }}>{mode === 'signin' ? 'Create account' : 'Sign in'}</Text>
        </Text>
      </Pressable>
    </View>
  );
}
