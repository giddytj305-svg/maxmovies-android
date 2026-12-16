// Supabase public client config (Phase B, 2026-12-16).
// The publishable key is SAFE to ship in the app: it only identifies the
// project; Row Level Security in backend/schema.sql decides what anyone can
// read/write. NEVER put the service-role/secret key here, in GitHub, or chat.
// Backend is OPTIONAL: app runs fully in local/guest mode until user logs in.
export const SUPABASE_URL = 'https://woegieirpfwoxdadbwox.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_ETVZOLqkpTHQgJpwFjP15Q_Ouxd7FRc';
export const BACKEND_ENABLED = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
// Deep link Google/email auth returns to (scheme already in app.json).
export const AUTH_REDIRECT_URL = 'maxmovies://auth-callback';
