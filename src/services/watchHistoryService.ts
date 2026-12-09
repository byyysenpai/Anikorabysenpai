import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore';
import { db, logFirestoreError, OperationType } from '../lib/firebase';
import { trackFirestoreRead, trackFirestoreWrite } from './resourceMonitor';
import { WatchEpisodeRecord, WatchHistoryEntry, WatchLanguageOption } from '../types/watch';

const GUEST_WATCH_HISTORY_KEY = 'anikora:watch_history:guest:v1';
const MAX_HISTORY_ITEMS = 30;
const MAX_COMPLETED_EPISODES = 200;

function readGuestHistory(): WatchHistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GUEST_WATCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is WatchHistoryEntry => Boolean(item && typeof item.anilistId === 'number'))
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function writeGuestHistory(entries: WatchHistoryEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      GUEST_WATCH_HISTORY_KEY,
      JSON.stringify(entries.slice(0, MAX_HISTORY_ITEMS))
    );
  } catch {
    // Ignore localStorage quota errors
  }
}

export async function fetchWatchHistory(uid: string | null): Promise<WatchHistoryEntry[]> {
  if (!uid) {
    return readGuestHistory();
  }

  const path = `users/${uid}/watch_history`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'watch_history'),
        orderBy('updatedAt', 'desc'),
        limit(MAX_HISTORY_ITEMS)
      )
    );
    trackFirestoreRead('watch:historyLoad', Math.max(1, snap.size));

    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const updatedAtMs =
        data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : Date.now();
      return {
        anilistId: Number(data.anilistId ?? d.id),
        animeTitle: String(data.animeTitle ?? 'Anime'),
        coverImageUrl: String(data.coverImageUrl ?? ''),
        lastEpisodeId: String(data.lastEpisodeId ?? ''),
        lastSeasonNumber: Number(data.lastSeasonNumber ?? 1),
        lastEpisodeNumber: Number(data.lastEpisodeNumber ?? 1),
        lastEpisodeTitle: String(data.lastEpisodeTitle ?? 'Episode'),
        lastProviderId: String(data.lastProviderId ?? ''),
        lastProviderName: String(data.lastProviderName ?? ''),
        lastLanguage: (data.lastLanguage as WatchLanguageOption) || 'Japanese',
        progressSeconds: Math.max(0, Math.floor(Number(data.progressSeconds ?? 0))),
        durationSeconds: Math.max(0, Math.floor(Number(data.durationSeconds ?? 0))),
        completedEpisodeIds: Array.isArray(data.completedEpisodeIds)
          ? data.completedEpisodeIds.map(String).slice(0, MAX_COMPLETED_EPISODES)
          : [],
        updatedAtMs,
      };
    });
  } catch (err) {
    logFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function saveWatchHistoryEntry(
  uid: string | null,
  input: {
    anilistId: number;
    animeTitle: string;
    coverImageUrl: string;
    episode: WatchEpisodeRecord;
    progressSeconds: number;
    durationSeconds: number;
    completedEpisodeIds: string[];
  }
): Promise<WatchHistoryEntry> {
  const safeProgress = Math.max(0, Math.min(86400, Math.floor(input.progressSeconds || 0)));
  const safeDuration = Math.max(0, Math.min(86400, Math.floor(input.durationSeconds || 0)));
  const uniqueCompleted = Array.from(new Set(input.completedEpisodeIds)).slice(
    0,
    MAX_COMPLETED_EPISODES
  );

  const entry: WatchHistoryEntry = {
    anilistId: Math.floor(input.anilistId),
    animeTitle: input.animeTitle.trim().slice(0, 160) || input.episode.animeTitle.slice(0, 160),
    coverImageUrl: (input.coverImageUrl || '').slice(0, 500),
    lastEpisodeId: input.episode.id,
    lastSeasonNumber: input.episode.seasonNumber,
    lastEpisodeNumber: input.episode.episodeNumber,
    lastEpisodeTitle: input.episode.episodeTitle.slice(0, 160),
    lastProviderId: input.episode.providerId.slice(0, 64),
    lastProviderName: input.episode.providerName.slice(0, 80),
    lastLanguage: input.episode.language,
    progressSeconds: safeProgress,
    durationSeconds: safeDuration,
    completedEpisodeIds: uniqueCompleted,
    updatedAtMs: Date.now(),
  };

  if (!uid) {
    const existing = readGuestHistory().filter((h) => h.anilistId !== entry.anilistId);
    writeGuestHistory([entry, ...existing]);
    return entry;
  }

  const docId = String(entry.anilistId);
  const path = `users/${uid}/watch_history/${docId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'watch_history', docId), {
      uid,
      anilistId: entry.anilistId,
      animeTitle: entry.animeTitle,
      coverImageUrl: entry.coverImageUrl,
      lastEpisodeId: entry.lastEpisodeId,
      lastSeasonNumber: entry.lastSeasonNumber,
      lastEpisodeNumber: entry.lastEpisodeNumber,
      lastEpisodeTitle: entry.lastEpisodeTitle,
      lastProviderId: entry.lastProviderId,
      lastProviderName: entry.lastProviderName,
      lastLanguage: entry.lastLanguage,
      progressSeconds: entry.progressSeconds,
      durationSeconds: entry.durationSeconds,
      completedEpisodeIds: entry.completedEpisodeIds,
      updatedAt: serverTimestamp(),
    });
    trackFirestoreWrite('watch:historySave', 1);
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, path);
  }

  return entry;
}

export async function removeWatchHistoryEntry(
  uid: string | null,
  anilistId: number
): Promise<void> {
  if (!uid) {
    const next = readGuestHistory().filter((h) => h.anilistId !== anilistId);
    writeGuestHistory(next);
    return;
  }

  const docId = String(Math.floor(anilistId));
  const path = `users/${uid}/watch_history/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watch_history', docId));
    trackFirestoreWrite('watch:historyDelete', 1);
  } catch (err) {
    logFirestoreError(err, OperationType.DELETE, path);
  }
}
