// Sync scaffold (Phase B): merge local Phase-A data with Supabase on
// sign-in, then push changes up. Union merge, latest updated_at wins.
// All functions no-op (return skipped) when signed out or backend tables
// don't exist yet — local mode is never blocked or broken by sync.
import { store } from '../storage/store';
import type { Title, ProgressEntry } from '../types';
import { getSession, supabaseDb } from './supabaseClient';

export interface SyncReport {
  skipped?: string;
  myListUp: number; myListDown: number;
  historyUp: number; historyDown: number;
  errors: string[];
}

const empty = (): SyncReport => ({ myListUp: 0, myListDown: 0, historyUp: 0, historyDown: 0, errors: [] });

interface MyListRow { subject_id: string; payload: Title }
interface HistoryRow {
  subject_id: string; title: string; poster: string; kind: string;
  season: number; episode: number; position_sec: number;
  duration_sec: number; updated_at: string;
}

let syncInFlight: Promise<SyncReport> | null = null;

export const syncService = {
  /** Dedupe: sign-in + Profile focus can both ask; one run serves both. */
  syncAll(): Promise<SyncReport> {
    if (!syncInFlight) {
      syncInFlight = syncService.runSync().finally(() => { syncInFlight = null; });
    }
    return syncInFlight;
  },

  async runSync(): Promise<SyncReport> {
    const report = empty();
    const session = await getSession();
    if (!session) return { ...report, skipped: 'signed-out' };
    const uid = session.user.id;

    // ---- My List: union by subject id
    const [localList, remoteList] = await Promise.all([
      store.getMyList(),
      supabaseDb.select<MyListRow>('my_list', 'select=subject_id,payload'),
    ]);
    if (remoteList.error) report.errors.push(`my_list pull: ${remoteList.error}`);
    else {
      const remoteIds = new Set((remoteList.data ?? []).map((r) => r.subject_id));
      const localIds = new Set(localList.map((t) => t.id));
      const toUp = localList.filter((t) => !remoteIds.has(t.id));
      const toDown = (remoteList.data ?? [])
        .filter((r) => !localIds.has(r.subject_id) && r.payload?.id)
        .map((r) => r.payload);
      if (toUp.length) {
        const up = await supabaseDb.upsert('my_list', toUp.map((t) => ({
          user_id: uid, subject_id: t.id,
          kind: t.isSeries ? 'series' : 'movie',
          title: t.title, poster: t.cover, payload: t,
        })), 'user_id,subject_id');
        if (up.error) report.errors.push(`my_list push: ${up.error}`);
        else report.myListUp = toUp.length;
      }
      if (toDown.length) {
        // write merged list back through store toggle-free path:
        for (const t of toDown) await store.toggleMyList(t); // adds (absent locally)
        report.myListDown = toDown.length;
      }
    }

    // ---- Watch history: union by subject+season+episode, latest wins
    const [localHist, remoteHist] = await Promise.all([
      store.getHistory(),
      supabaseDb.select<HistoryRow>('watch_history',
        'select=*&order=updated_at.desc&limit=100'),
    ]);
    if (remoteHist.error) report.errors.push(`history pull: ${remoteHist.error}`);
    else {
      const key = (id: string, s: number, e: number) => `${id}:${s}:${e}`;
      const remoteByKey = new Map((remoteHist.data ?? []).map(
        (r) => [key(r.subject_id, r.season, r.episode), r]));
      const toUp = localHist.filter((h) => {
        const r = remoteByKey.get(key(h.id, h.season, h.episode));
        return !r || h.updatedAt > Date.parse(r.updated_at);
      });
      if (toUp.length) {
        const up = await supabaseDb.upsert('watch_history', toUp.map((h) => ({
          user_id: uid, subject_id: h.id,
          kind: h.isSeries ? 'series' : 'movie',
          title: h.title, poster: h.cover, season: h.season, episode: h.episode,
          position_sec: h.positionSec, duration_sec: h.durationSec,
          updated_at: new Date(h.updatedAt).toISOString(),
        })), 'user_id,subject_id,season,episode');
        if (up.error) report.errors.push(`history push: ${up.error}`);
        else report.historyUp = toUp.length;
      }
      const localByKey = new Map(localHist.map((h) => [key(h.id, h.season, h.episode), h]));
      for (const r of remoteHist.data ?? []) {
        const local = localByKey.get(key(r.subject_id, r.season, r.episode));
        if (!local || Date.parse(r.updated_at) > local.updatedAt) {
          const entry: ProgressEntry = {
            id: r.subject_id, title: r.title, cover: r.poster,
            isSeries: r.kind === 'series', season: r.season, episode: r.episode,
            positionSec: Number(r.position_sec), durationSec: Number(r.duration_sec),
            updatedAt: Date.parse(r.updated_at),
          };
          await store.addHistory(entry);
          report.historyDown += 1;
        }
      }
    }
    return report;
  },

  /** Register/refresh FCM token. Works for guests (user_id null) too. */
  async registerDeviceToken(fcmToken: string, appVersion?: string): Promise<boolean> {
    const session = await getSession();
    const r = await supabaseDb.upsert('device_tokens', [{
      user_id: session?.user.id ?? null,
      fcm_token: fcmToken, platform: 'android',
      app_version: appVersion ?? null,
      notif_enabled: true,
      last_seen_at: new Date().toISOString(),
    }], 'fcm_token', { returning: false });
    return !r.error;
  },

  /** Broadcast + personal inbox rows, newest first (Notification Center merge). */
  async fetchInbox(limit = 50) {
    return supabaseDb.select('notifications',
      `select=*&order=created_at.desc&limit=${limit}`);
  },
};
