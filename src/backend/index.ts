// Backend Phase B entry point. Import from here; local mode needs none of it.
export { BACKEND_ENABLED, SUPABASE_URL, AUTH_REDIRECT_URL } from './config';
export { authService, friendlyAuthError, type BackendUser, type Session } from './authService';
export { syncService, type SyncReport } from './syncService';
