import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import { VERIFIED_WATCH_EPISODES } from '../src/data/verifiedWatchCatalogue.ts';
import type {
  SenpaiActivityEntry,
  SenpaiActivityKind,
  SenpaiAdminNotification,
  SenpaiCatalogueReport,
  SenpaiExpectedSeasonCount,
  SenpaiIssueCategory,
  SenpaiIssueDisposition,
  SenpaiIssueRecord,
  SenpaiManagerDashboardSnapshot,
  SenpaiNotificationKind,
  SenpaiRealtimeEvent,
  SenpaiRepairActionType,
  SenpaiRepairRecord,
  SenpaiWatchErrorRecord,
} from '../src/types/senpaiManager.ts';
import type { WatchEpisodeRecord, WatchLanguageOption } from '../src/types/watch.ts';
import { getSenpaiRuntimeConfig } from './senpaiConfig.ts';
import {
  applySenpaiStateMutation,
  getWatchStateForSenpaiInspection,
  registerWatchLifecycleListener,
  runWatchDiscoverySync,
} from './watchScheduler.ts';
import { verifyYouTubeVideoAvailability } from './watchVerification.ts';

const DATA_DIR = path.resolve(process.cwd(), '.anikora-watch-data');
const MANAGER_STATE_FILE = path.resolve(DATA_DIR, 'senpai-manager-state.json');

interface PersistedSenpaiManagerState {
  lastScanAt: string | null;
  scanIntervalHours: number;
  lastKnownEpisodeIds: string[];
  lastKnownAnimeIds: number[];
  lastKnownSeasonKeys: string[];
  reports: SenpaiCatalogueReport[];
  issues: SenpaiIssueRecord[];
  repairs: SenpaiRepairRecord[];
  notifications: SenpaiAdminNotification[];
  activityHistory: SenpaiActivityEntry[];
  expectedSeasonCounts: SenpaiExpectedSeasonCount[];
  watchErrors: SenpaiWatchErrorRecord[];
  /** Admin manual overrides by issue fingerprint (e.g., marked not_a_problem or dismissed). */
  fingerprintDecisions: Record<
    string,
    { disposition: SenpaiIssueDisposition; updatedAt: string; note?: string }
  >;
}

let storageMode: 'file-persisted' | 'memory-fallback' = 'memory-fallback';
let scanInProgress = false;
let scanTimer: ReturnType<typeof setInterval> | null = null;
let nextScheduledScanAt: string | null = null;
let initialized = false;

type SenpaiRealtimeListener = (event: SenpaiRealtimeEvent) => void;
const realtimeListeners = new Set<SenpaiRealtimeListener>();

let managerState: PersistedSenpaiManagerState = {
  lastScanAt: null,
  scanIntervalHours: 6,
  lastKnownEpisodeIds: [],
  lastKnownAnimeIds: [],
  lastKnownSeasonKeys: [],
  reports: [],
  issues: [],
  repairs: [],
  notifications: [],
  activityHistory: [],
  expectedSeasonCounts: [],
  watchErrors: [],
  fingerprintDecisions: {},
};

function loadManagerStateFromDisk(): void {
  try {
    if (!MANAGER_STATE_FILE.startsWith(DATA_DIR)) return;
    if (fs.existsSync(MANAGER_STATE_FILE)) {
      const raw = fs.readFileSync(MANAGER_STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedSenpaiManagerState>;
      if (parsed && typeof parsed === 'object') {
        managerState = {
          lastScanAt: typeof parsed.lastScanAt === 'string' ? parsed.lastScanAt : null,
          scanIntervalHours:
            typeof parsed.scanIntervalHours === 'number' && parsed.scanIntervalHours >= 1
              ? Math.min(48, Math.round(parsed.scanIntervalHours))
              : 6,
          lastKnownEpisodeIds: Array.isArray(parsed.lastKnownEpisodeIds)
            ? parsed.lastKnownEpisodeIds.slice(0, 10000)
            : [],
          lastKnownAnimeIds: Array.isArray(parsed.lastKnownAnimeIds)
            ? parsed.lastKnownAnimeIds.slice(0, 2000)
            : [],
          lastKnownSeasonKeys: Array.isArray(parsed.lastKnownSeasonKeys)
            ? parsed.lastKnownSeasonKeys.slice(0, 4000)
            : [],
          reports: Array.isArray(parsed.reports) ? parsed.reports.slice(0, 40) : [],
          issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 400) : [],
          repairs: Array.isArray(parsed.repairs) ? parsed.repairs.slice(0, 200) : [],
          notifications: Array.isArray(parsed.notifications)
            ? parsed.notifications.slice(0, 150)
            : [],
          activityHistory: Array.isArray(parsed.activityHistory)
            ? parsed.activityHistory.slice(0, 250)
            : [],
          expectedSeasonCounts: Array.isArray(parsed.expectedSeasonCounts)
            ? parsed.expectedSeasonCounts.slice(0, 500)
            : [],
          watchErrors: Array.isArray(parsed.watchErrors) ? parsed.watchErrors.slice(0, 150) : [],
          fingerprintDecisions:
            parsed.fingerprintDecisions && typeof parsed.fingerprintDecisions === 'object'
              ? parsed.fingerprintDecisions
              : {},
        };
      }
      storageMode = 'file-persisted';
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(MANAGER_STATE_FILE, JSON.stringify(managerState, null, 2), 'utf8');
      storageMode = 'file-persisted';
    }
  } catch {
    storageMode = 'memory-fallback';
  }
}

function saveManagerStateToDisk(): void {
  if (storageMode !== 'file-persisted') return;
  try {
    if (!MANAGER_STATE_FILE.startsWith(DATA_DIR)) return;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(MANAGER_STATE_FILE, JSON.stringify(managerState, null, 2), 'utf8');
  } catch {
    storageMode = 'memory-fallback';
  }
}

loadManagerStateFromDisk();

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isEpisodePlayable(ep: WatchEpisodeRecord): boolean {
  return (
    ep.published !== false &&
    ep.embeddable === true &&
    (ep.verificationStatus === 'verified' || ep.verificationStatus === 'available')
  );
}

function isValidYouTubeThumbnail(url?: string): boolean {
  if (!url) return false;
  return /^https:\/\/(i\.ytimg\.com|img\.youtube\.com)\/vi\/[a-zA-Z0-9_-]{11}\/[a-zA-Z0-9_.-]+\.(jpg|webp)(\?.*)?$/i.test(
    url.trim()
  );
}

function isNumericallySorted(list: WatchEpisodeRecord[]): boolean {
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    if (a.anilistId !== b.anilistId) {
      if (a.anilistId > b.anilistId) return false;
      continue;
    }
    if (a.seasonNumber !== b.seasonNumber) {
      if (a.seasonNumber > b.seasonNumber) return false;
      continue;
    }
    if (a.episodeNumber !== b.episodeNumber) {
      if (a.episodeNumber > b.episodeNumber) return false;
      continue;
    }
    if (a.language !== b.language) {
      if (a.language.localeCompare(b.language) > 0) return false;
      continue;
    }
    if (a.providerName.localeCompare(b.providerName) > 0) return false;
  }
  return true;
}

function sortEpisodesNumerically(list: WatchEpisodeRecord[]): WatchEpisodeRecord[] {
  return [...list].sort((a, b) => {
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId;
    if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
    if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
    if (a.language !== b.language) return a.language.localeCompare(b.language);
    return a.providerName.localeCompare(b.providerName);
  });
}

function extractExplicitSeasonFromText(text: string): number | null {
  const m =
    text.match(/\b(?:season|s)\s*0?([1-9][0-9]?)\b/i) ||
    text.match(/\b([2-9])(?:nd|rd|th)\s+season\b/i);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isInteger(num) && num >= 1 && num <= 20 ? num : null;
}

function buildSlotKey(ep: WatchEpisodeRecord): string {
  const partMatch = ep.episodeTitle.match(/\b(?:episode|ep\.?)\s*[-:#]?\s*\d+([AB])\b/i);
  const part = partMatch?.[1]?.toUpperCase() || '';
  return `${ep.providerId}:${ep.seriesRootId ?? ep.anilistId}:s${ep.seasonNumber}e${ep.episodeNumber}${part}:${ep.language}`;
}

/**
 * Returns the COMPLETE merged ANIKORA WATCH catalogue (bundled baseline + server auto-published
 * + admin manual/playlist-imported episodes), deduplicated by YouTube video ID with manual
 * records taking highest priority. Used by BOTH SENPAI Manager & SENPAI User Assistant.
 */
export function getCompleteMergedWatchCatalogue(): {
  allEpisodes: WatchEpisodeRecord[];
  playableEpisodes: WatchEpisodeRecord[];
  unavailableEpisodes: WatchEpisodeRecord[];
  rawAutoEpisodes: WatchEpisodeRecord[];
  rawManualEpisodes: WatchEpisodeRecord[];
  bundledEpisodes: WatchEpisodeRecord[];
} {
  const watchState = getWatchStateForSenpaiInspection();
  const byVideoId = new Map<string, WatchEpisodeRecord>();

  for (const ep of VERIFIED_WATCH_EPISODES) {
    byVideoId.set(ep.youtubeVideoId, {
      ...ep,
      entryOrigin: ep.entryOrigin || 'automatic',
      adminLocked: ep.adminLocked === true,
      source: 'bundled',
    });
  }
  for (const ep of watchState.autoPublishedEpisodes) {
    byVideoId.set(ep.youtubeVideoId, {
      ...ep,
      entryOrigin: ep.entryOrigin || 'automatic',
      adminLocked: ep.adminLocked === true,
    });
  }
  for (const ep of watchState.manualEpisodes) {
    byVideoId.set(ep.youtubeVideoId, {
      ...ep,
      entryOrigin: ep.entryOrigin || 'manual',
      adminLocked: ep.adminLocked !== false,
    });
  }

  const allEpisodes = sortEpisodesNumerically(Array.from(byVideoId.values()));
  const playableEpisodes = allEpisodes.filter(isEpisodePlayable);
  const unavailableEpisodes = allEpisodes.filter((ep) => !isEpisodePlayable(ep));

  return {
    allEpisodes,
    playableEpisodes,
    unavailableEpisodes,
    rawAutoEpisodes: watchState.autoPublishedEpisodes,
    rawManualEpisodes: watchState.manualEpisodes,
    bundledEpisodes: VERIFIED_WATCH_EPISODES,
  };
}

/**
 * Read-only catalogue query helper for SENPAI User Assistant (`query_anikora_watch_catalogue`).
 * Strictly exposes ONLY public Watch availability data — NEVER admin reports, repair logs, or internal errors.
 */
export function queryWatchCatalogueForUser(params: {
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  language?: string;
  provider?: string;
  lastWatchedEpisode?: number;
}): {
  totalCatalogueAnime: number;
  totalPlayableEpisodes: number;
  matchedAnime: Array<{
    animeTitle: string;
    anilistId: number;
    seasonsAvailable: number[];
    languagesAvailable: string[];
    providersAvailable: string[];
    totalPlayableEpisodes: number;
    episodesBySeason: Array<{
      seasonNumber: number;
      languages: string[];
      providers: string[];
      playableEpisodeNumbers: number[];
      unavailableEpisodes: Array<{
        episodeNumber: number;
        language: string;
        providerName: string;
        reason: string;
      }>;
      nextEpisodeSuggestion?: {
        seasonNumber: number;
        episodeNumber: number;
        episodeTitle: string;
        language: string;
        providerName: string;
      } | null;
    }>;
  }>;
  availableCatalogueSample: string[];
  note: string;
} {
  const { allEpisodes, playableEpisodes } = getCompleteMergedWatchCatalogue();

  // Group all episodes by seriesRootId / anilistId
  const animeGroups = new Map<
    number,
    {
      anilistId: number;
      animeTitle: string;
      episodes: WatchEpisodeRecord[];
    }
  >();

  for (const ep of allEpisodes) {
    const key = ep.seriesRootId ?? ep.anilistId;
    let group = animeGroups.get(key);
    if (!group) {
      group = {
        anilistId: key,
        animeTitle: ep.animeTitle,
        episodes: [],
      };
      animeGroups.set(key, group);
    }
    group.episodes.push(ep);
  }

  const queryTitle = (params.animeTitle || '').trim().toLowerCase();
  const queryLang = (params.language || '').trim().toLowerCase();
  const queryProvider = (params.provider || '').trim().toLowerCase();
  const querySeason =
    typeof params.seasonNumber === 'number' && Number.isFinite(params.seasonNumber)
      ? Math.floor(params.seasonNumber)
      : null;
  const queryEp =
    typeof params.episodeNumber === 'number' && Number.isFinite(params.episodeNumber)
      ? Math.floor(params.episodeNumber)
      : null;
  const lastWatched =
    typeof params.lastWatchedEpisode === 'number' && Number.isFinite(params.lastWatchedEpisode)
      ? Math.floor(params.lastWatchedEpisode)
      : null;

  const matchedGroups = Array.from(animeGroups.values()).filter((group) => {
    if (queryTitle) {
      const titleLower = group.animeTitle.toLowerCase();
      const tokens = queryTitle.split(/\s+/).filter((t) => t.length >= 2);
      const matchesTitle =
        titleLower.includes(queryTitle) ||
        (tokens.length > 0 && tokens.every((t) => titleLower.includes(t)));
      if (!matchesTitle) return false;
    }
    if (queryLang) {
      const hasLang = group.episodes.some(
        (ep) =>
          ep.language.toLowerCase().includes(queryLang) ||
          (ep.subtitles || '').toLowerCase().includes(queryLang)
      );
      if (!hasLang) return false;
    }
    if (queryProvider) {
      const hasProv = group.episodes.some(
        (ep) =>
          ep.providerName.toLowerCase().includes(queryProvider) ||
          ep.providerId.toLowerCase().includes(queryProvider)
      );
      if (!hasProv) return false;
    }
    if (querySeason !== null) {
      if (!group.episodes.some((ep) => ep.seasonNumber === querySeason)) return false;
    }
    return true;
  });

  const matchedAnime = matchedGroups.slice(0, 8).map((group) => {
    const filteredEps = group.episodes.filter((ep) => {
      if (querySeason !== null && ep.seasonNumber !== querySeason) return false;
      if (
        queryLang &&
        !ep.language.toLowerCase().includes(queryLang) &&
        !(ep.subtitles || '').toLowerCase().includes(queryLang)
      ) {
        return false;
      }
      if (
        queryProvider &&
        !ep.providerName.toLowerCase().includes(queryProvider) &&
        !ep.providerId.toLowerCase().includes(queryProvider)
      ) {
        return false;
      }
      if (queryEp !== null && ep.episodeNumber !== queryEp) return false;
      return true;
    });

    const seasonsMap = new Map<number, WatchEpisodeRecord[]>();
    for (const ep of filteredEps) {
      const list = seasonsMap.get(ep.seasonNumber) || [];
      list.push(ep);
      seasonsMap.set(ep.seasonNumber, list);
    }

    const episodesBySeason = Array.from(seasonsMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([seasonNumber, eps]) => {
        const playable = eps.filter(isEpisodePlayable).sort((a, b) => a.episodeNumber - b.episodeNumber);
        const unavailable = eps
          .filter((ep) => !isEpisodePlayable(ep))
          .map((ep) => ({
            episodeNumber: ep.episodeNumber,
            language: ep.language,
            providerName: ep.providerName,
            reason:
              ep.verificationStatus === 'embed_disabled'
                ? 'Embedding is currently disabled by the official YouTube distributor.'
                : ep.verificationStatus === 'region_restricted'
                  ? 'Region-restricted by the official distributor licensing territory.'
                  : ep.verificationStatus === 'temporarily_unavailable' ||
                      ep.verificationStatus === 'unavailable'
                    ? 'Temporarily unavailable or removed on the official YouTube channel.'
                    : 'Pending verification before playback.',
          }));

        let nextEpisodeSuggestion: {
          seasonNumber: number;
          episodeNumber: number;
          episodeTitle: string;
          language: string;
          providerName: string;
        } | null = null;

        if (playable.length > 0) {
          const target =
            lastWatched !== null
              ? playable.find((e) => e.episodeNumber > lastWatched) || null
              : playable[0];
          if (target) {
            nextEpisodeSuggestion = {
              seasonNumber: target.seasonNumber,
              episodeNumber: target.episodeNumber,
              episodeTitle: target.episodeTitle,
              language: target.language,
              providerName: target.providerName,
            };
          }
        }

        return {
          seasonNumber,
          languages: Array.from(new Set(playable.map((e) => e.language))),
          providers: Array.from(new Set(playable.map((e) => e.providerName))),
          playableEpisodeNumbers: Array.from(new Set(playable.map((e) => e.episodeNumber))).sort(
            (a, b) => a - b
          ),
          unavailableEpisodes: unavailable.slice(0, 12),
          nextEpisodeSuggestion,
        };
      });

    const allPlayableForGroup = group.episodes.filter(isEpisodePlayable);
    return {
      animeTitle: group.animeTitle,
      anilistId: group.anilistId,
      seasonsAvailable: Array.from(new Set(allPlayableForGroup.map((e) => e.seasonNumber))).sort(
        (a, b) => a - b
      ),
      languagesAvailable: Array.from(new Set(allPlayableForGroup.map((e) => e.language))),
      providersAvailable: Array.from(new Set(allPlayableForGroup.map((e) => e.providerName))),
      totalPlayableEpisodes: allPlayableForGroup.length,
      episodesBySeason,
    };
  });

  const playableAnimeIds = new Set(playableEpisodes.map((e) => e.seriesRootId ?? e.anilistId));
  const availableCatalogueSample = Array.from(animeGroups.values())
    .filter((g) => g.episodes.some(isEpisodePlayable))
    .slice(0, 20)
    .map((g) => g.animeTitle);

  return {
    totalCatalogueAnime: playableAnimeIds.size,
    totalPlayableEpisodes: playableEpisodes.length,
    matchedAnime,
    availableCatalogueSample,
    note:
      matchedAnime.length === 0
        ? 'No matching episodes were found in the current verified ANIKORA WATCH catalogue. Only officially licensed & verified episodes from distributors like Ani-One India, Muse India, Muse Asia, Ani-One Asia, and GundamInfo are playable on ANIKORA.'
        : 'All listed episodes are verified official YouTube releases currently in the ANIKORA WATCH catalogue.',
  };
}

// ============================================================================
// REAL-TIME EVENT BUS, ACTIVITY HISTORY, NOTIFICATIONS & WATCH ERROR TRACKING
// ============================================================================

function computeUrgentUnreadCount(): number {
  return managerState.notifications.filter(
    (n) => !n.read && (n.urgent === true || n.severity === 'error')
  ).length;
}

export function buildRealtimeSummaryPayload(
  type: SenpaiRealtimeEvent['type'],
  latestNotification?: SenpaiAdminNotification | null,
  latestActivity?: SenpaiActivityEntry | null
): SenpaiRealtimeEvent {
  return {
    type,
    timestamp: new Date().toISOString(),
    healthScore: computeHealthScore(managerState.issues),
    unreadNotificationCount: managerState.notifications.filter((n) => !n.read).length,
    urgentNotificationCount: computeUrgentUnreadCount(),
    needsAdminApprovalCount: managerState.issues.filter(
      (i) => i.disposition === 'needs_admin_approval'
    ).length,
    scanInProgress,
    latestNotification: latestNotification ?? null,
    latestActivity: latestActivity ?? null,
  };
}

export function broadcastSenpaiRealtimeEvent(
  type: SenpaiRealtimeEvent['type'],
  latestNotification?: SenpaiAdminNotification | null,
  latestActivity?: SenpaiActivityEntry | null
): void {
  if (realtimeListeners.size === 0) return;
  const payload = buildRealtimeSummaryPayload(type, latestNotification, latestActivity);
  for (const listener of realtimeListeners) {
    try {
      listener(payload);
    } catch {
      // Never let a single SSE client error disrupt others
    }
  }
}

export function subscribeSenpaiManagerEvents(listener: SenpaiRealtimeListener): () => void {
  realtimeListeners.add(listener);
  return () => {
    realtimeListeners.delete(listener);
  };
}

export function recordSenpaiActivity(input: {
  kind: SenpaiActivityKind;
  status: 'success' | 'warning' | 'error' | 'info';
  title: string;
  details: string;
  actor?: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  repairId?: string;
  issueId?: string;
  canUndo?: boolean;
}): SenpaiActivityEntry {
  const entry: SenpaiActivityEntry = {
    id: makeId('act'),
    timestamp: new Date().toISOString(),
    kind: input.kind,
    status: input.status,
    title: input.title.slice(0, 160),
    details: input.details.slice(0, 480),
    actor: input.actor?.slice(0, 80),
    anilistId: input.anilistId,
    animeTitle: input.animeTitle,
    seasonNumber: input.seasonNumber,
    episodeNumber: input.episodeNumber,
    repairId: input.repairId,
    issueId: input.issueId,
    canUndo: input.canUndo === true,
    undone: false,
  };
  managerState.activityHistory.unshift(entry);
  managerState.activityHistory = managerState.activityHistory.slice(0, 250);
  saveManagerStateToDisk();
  broadcastSenpaiRealtimeEvent('state_updated', null, entry);
  return entry;
}

export function getSenpaiActivityHistory(limit = 120): SenpaiActivityEntry[] {
  return managerState.activityHistory.slice(0, Math.max(1, Math.min(250, limit)));
}

export function emitSenpaiAdminNotification(input: {
  fingerprint?: string;
  kind: SenpaiNotificationKind;
  severity: 'info' | 'success' | 'warning' | 'error';
  urgent?: boolean;
  title: string;
  message: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  issueId?: string;
  repairId?: string;
  reportId?: string;
}): SenpaiAdminNotification {
  // Deduplicate unresolved alerts so SENPAI never spams repeated notifications for the same issue
  const cleanFingerprint = input.fingerprint?.trim().slice(0, 180) || undefined;
  if (cleanFingerprint) {
    const existingUnread = managerState.notifications.find(
      (n) => !n.read && n.fingerprint === cleanFingerprint
    );
    if (existingUnread) {
      return existingUnread;
    }
    // Even if read recently (< 12h), do not re-alert on the exact same unresolved issue fingerprint
    const existingRecent = managerState.notifications.find(
      (n) =>
        n.fingerprint === cleanFingerprint &&
        Date.now() - Date.parse(n.createdAt) < 12 * 60 * 60 * 1000
    );
    if (existingRecent) {
      return existingRecent;
    }
  }

  const isUrgent =
    input.urgent ??
    (input.severity === 'error' ||
      input.kind === 'broken_link' ||
      input.kind === 'sync_failed');

  const notif: SenpaiAdminNotification = {
    id: makeId('notif'),
    fingerprint: cleanFingerprint,
    kind: input.kind,
    severity: input.severity,
    urgent: isUrgent,
    title: input.title.slice(0, 140),
    message: input.message.slice(0, 420),
    createdAt: new Date().toISOString(),
    read: false,
    readAt: null,
    anilistId: input.anilistId,
    animeTitle: input.animeTitle,
    seasonNumber: input.seasonNumber,
    episodeNumber: input.episodeNumber,
    issueId: input.issueId,
    repairId: input.repairId,
    reportId: input.reportId,
  };
  managerState.notifications.unshift(notif);
  managerState.notifications = managerState.notifications.slice(0, 150);
  saveManagerStateToDisk();
  broadcastSenpaiRealtimeEvent('notification', notif, null);
  return notif;
}

export function markSenpaiNotificationsRead(notificationId?: string): {
  updated: number;
  unreadCount: number;
} {
  const now = new Date().toISOString();
  let updated = 0;
  for (const n of managerState.notifications) {
    if (!n.read && (!notificationId || n.id === notificationId)) {
      n.read = true;
      n.readAt = now;
      updated++;
    }
  }
  if (updated > 0) {
    saveManagerStateToDisk();
    broadcastSenpaiRealtimeEvent('state_updated');
  }
  const unreadCount = managerState.notifications.filter((n) => !n.read).length;
  return { updated, unreadCount };
}

export function recordWatchApplicationError(input: {
  code: string;
  message: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeId?: string;
  youtubeVideoId?: string;
  providerName?: string;
}): SenpaiWatchErrorRecord {
  const cleanCode = input.code.trim().slice(0, 40) || 'PLAYER_ERROR';
  const cleanMsg = input.message.trim().slice(0, 260) || 'Playback error reported by Watch player.';
  // Deduplicate identical open error within 15 minutes
  const recentDup = managerState.watchErrors.find(
    (e) =>
      !e.resolved &&
      e.code === cleanCode &&
      e.youtubeVideoId === input.youtubeVideoId &&
      Date.now() - Date.parse(e.timestamp) < 15 * 60 * 1000
  );
  if (recentDup) return recentDup;

  const rec: SenpaiWatchErrorRecord = {
    id: makeId('werr'),
    timestamp: new Date().toISOString(),
    code: cleanCode,
    message: cleanMsg,
    anilistId: input.anilistId,
    animeTitle: input.animeTitle?.slice(0, 140),
    seasonNumber: input.seasonNumber,
    episodeNumber: input.episodeNumber,
    episodeId: input.episodeId?.slice(0, 120),
    youtubeVideoId: input.youtubeVideoId?.slice(0, 16),
    providerName: input.providerName?.slice(0, 80),
    resolved: false,
  };
  managerState.watchErrors.unshift(rec);
  managerState.watchErrors = managerState.watchErrors.slice(0, 150);
  saveManagerStateToDisk();

  emitSenpaiAdminNotification({
    fingerprint: `watch_err:${cleanCode}:${rec.youtubeVideoId || rec.episodeId || rec.id}`,
    kind: 'broken_link',
    severity: 'error',
    urgent: true,
    title: `Broken playback detected${rec.animeTitle ? `: ${rec.animeTitle}` : ''}`,
    message: `${cleanCode}: ${cleanMsg}`,
    anilistId: rec.anilistId,
    animeTitle: rec.animeTitle,
    seasonNumber: rec.seasonNumber,
    episodeNumber: rec.episodeNumber,
  });

  recordSenpaiActivity({
    kind: 'problem_detected',
    status: 'error',
    title: `Watch playback error (${cleanCode})`,
    details: `${rec.animeTitle ? `${rec.animeTitle} ` : ''}${cleanMsg}`,
    anilistId: rec.anilistId,
    animeTitle: rec.animeTitle,
    seasonNumber: rec.seasonNumber,
    episodeNumber: rec.episodeNumber,
  });

  return rec;
}

export function setExpectedSeasonEpisodeCount(input: {
  anilistId: number;
  animeTitle: string;
  seasonNumber: number;
  expectedEpisodes: number;
  note?: string;
}): SenpaiExpectedSeasonCount {
  const anilistId = Math.floor(input.anilistId);
  const seasonNumber = Math.max(1, Math.min(50, Math.floor(input.seasonNumber)));
  const expectedEpisodes = Math.max(1, Math.min(2000, Math.floor(input.expectedEpisodes)));
  const key = `${anilistId}:s${seasonNumber}`;
  const record: SenpaiExpectedSeasonCount = {
    key,
    anilistId,
    animeTitle: input.animeTitle.trim().slice(0, 160),
    seasonNumber,
    expectedEpisodes,
    note: input.note?.trim().slice(0, 200) || undefined,
    updatedAt: new Date().toISOString(),
  };

  managerState.expectedSeasonCounts = [
    record,
    ...managerState.expectedSeasonCounts.filter((c) => c.key !== key),
  ].slice(0, 500);
  saveManagerStateToDisk();
  return record;
}

// ============================================================================
// DETERMINISTIC 14-CATEGORY CATALOGUE SCANNER
// ============================================================================

function inspectCatalogueDeterministically(): {
  issues: SenpaiIssueRecord[];
  stats: SenpaiCatalogueReport['catalogueStats'];
} {
  const now = new Date().toISOString();
  const watchState = getWatchStateForSenpaiInspection();
  const { allEpisodes, playableEpisodes, unavailableEpisodes, rawAutoEpisodes, rawManualEpisodes } =
    getCompleteMergedWatchCatalogue();

  const expectedByKey = new Map<string, SenpaiExpectedSeasonCount>(
    managerState.expectedSeasonCounts.map((c) => [c.key, c])
  );

  const issues: SenpaiIssueRecord[] = [];
  const seenFingerprints = new Set<string>();

  const pushIssue = (
    item: Omit<SenpaiIssueRecord, 'id' | 'detectedAt' | 'updatedAt' | 'resolvedAt' | 'repairRecordId'>
  ) => {
    if (seenFingerprints.has(item.fingerprint)) return;
    seenFingerprints.add(item.fingerprint);

    const existing = managerState.issues.find((i) => i.fingerprint === item.fingerprint);
    const adminDecision = managerState.fingerprintDecisions[item.fingerprint];
    const effectiveDisposition: SenpaiIssueDisposition = adminDecision
      ? adminDecision.disposition
      : item.disposition;

    issues.push({
      ...item,
      id: existing?.id || makeId('iss'),
      disposition: effectiveDisposition,
      detectedAt: existing?.detectedAt || now,
      updatedAt: now,
      resolvedAt: effectiveDisposition === 'automatically_fixed' ? now : null,
      repairRecordId: existing?.repairRecordId ?? null,
    });
  };

  // --------------------------------------------------------------------------
  // 1. DUPLICATE VIDEO IDs (across rawAutoEpisodes + rawManualEpisodes)
  // --------------------------------------------------------------------------
  const rawCombined: Array<{ bucket: 'auto' | 'manual'; ep: WatchEpisodeRecord }> = [
    ...rawAutoEpisodes.map((ep) => ({ bucket: 'auto' as const, ep })),
    ...rawManualEpisodes.map((ep) => ({ bucket: 'manual' as const, ep })),
  ];
  const byVideoIdOccurrences = new Map<
    string,
    Array<{ bucket: 'auto' | 'manual'; ep: WatchEpisodeRecord }>
  >();
  for (const item of rawCombined) {
    const list = byVideoIdOccurrences.get(item.ep.youtubeVideoId) || [];
    list.push(item);
    byVideoIdOccurrences.set(item.ep.youtubeVideoId, list);
  }
  for (const [videoId, list] of byVideoIdOccurrences.entries()) {
    if (list.length > 1) {
      const primary = list.find((x) => x.bucket === 'manual')?.ep || list[0].ep;
      pushIssue({
        fingerprint: `dup_vid:${videoId}`,
        category: 'duplicate_video_id',
        severity: 'high',
        disposition: 'needs_admin_approval',
        title: `Duplicate YouTube video ID (${videoId}) referenced ${list.length} times`,
        description: `"${primary.animeTitle}" S${primary.seasonNumber} E${primary.episodeNumber} shares YouTube video ${videoId} across ${list.length} stored records.`,
        recommendation:
          'Safe to deduplicate catalogue references while preserving the canonical/admin-locked YouTube video record.',
        anilistId: primary.seriesRootId ?? primary.anilistId,
        animeTitle: primary.animeTitle,
        seasonNumber: primary.seasonNumber,
        episodeNumber: primary.episodeNumber,
        episodeId: primary.id,
        youtubeVideoId: videoId,
        providerId: primary.providerId,
        providerName: primary.providerName,
        language: primary.language,
        safeAutoRepairable: true,
        suggestedActionType: 'deduplicate_reference',
        metadata: { duplicateCount: list.length },
      });
    }
  }

  // --------------------------------------------------------------------------
  // 2. DUPLICATE EPISODE SLOTS (different YouTube videos in exact same slot)
  // --------------------------------------------------------------------------
  const bySlot = new Map<string, WatchEpisodeRecord[]>();
  for (const ep of allEpisodes) {
    const key = buildSlotKey(ep);
    const list = bySlot.get(key) || [];
    list.push(ep);
    bySlot.set(key, list);
  }
  for (const [slotKey, list] of bySlot.entries()) {
    const distinctVideos = Array.from(new Set(list.map((e) => e.youtubeVideoId)));
    if (distinctVideos.length > 1) {
      const first = list[0];
      pushIssue({
        fingerprint: `dup_slot:${slotKey}`,
        category: 'duplicate_episode_slot',
        severity: 'medium',
        disposition: 'needs_admin_approval',
        title: `Multiple video links assigned to ${first.animeTitle} S${first.seasonNumber} E${first.episodeNumber} (${first.language})`,
        description: `${distinctVideos.length} distinct YouTube videos (${distinctVideos.join(', ')}) occupy the exact same ${first.providerName} episode slot.`,
        recommendation:
          'Review in Manage Episodes and keep the best official video. Senpai will never delete a working video URL without admin approval.',
        anilistId: first.seriesRootId ?? first.anilistId,
        animeTitle: first.animeTitle,
        seasonNumber: first.seasonNumber,
        episodeNumber: first.episodeNumber,
        episodeId: first.id,
        youtubeVideoId: first.youtubeVideoId,
        providerId: first.providerId,
        providerName: first.providerName,
        language: first.language,
        safeAutoRepairable: false,
        metadata: { videoIds: distinctVideos.join(', ') },
      });
    }
  }

  // --------------------------------------------------------------------------
  // 3. INCORRECT EPISODE NUMBERING / OUT-OF-ORDER STORAGE
  // --------------------------------------------------------------------------
  if (rawAutoEpisodes.length > 1 && !isNumericallySorted(rawAutoEpisodes)) {
    pushIssue({
      fingerprint: 'order:auto_episodes',
      category: 'incorrect_numbering',
      severity: 'low',
      disposition: 'needs_admin_approval',
      title: `Automatic episode registry is out of numerical order (${rawAutoEpisodes.length} entries)`,
      description:
        'Stored automatic episodes are not sorted in strict Anime → Season → Episode numerical order.',
      recommendation: 'Safe for Senpai to re-sort episodes in strict numerical order automatically.',
      safeAutoRepairable: true,
      suggestedActionType: 'reorder_episodes',
      metadata: { bucket: 'auto', count: rawAutoEpisodes.length },
    });
  }
  if (rawManualEpisodes.length > 1 && !isNumericallySorted(rawManualEpisodes)) {
    pushIssue({
      fingerprint: 'order:manual_episodes',
      category: 'incorrect_numbering',
      severity: 'low',
      disposition: 'needs_admin_approval',
      title: `Manual episode registry is out of numerical order (${rawManualEpisodes.length} entries)`,
      description:
        'Stored manual/playlist episodes are not sorted in strict Anime → Season → Episode numerical order.',
      recommendation: 'Safe for Senpai to re-sort episodes in strict numerical order automatically.',
      safeAutoRepairable: true,
      suggestedActionType: 'reorder_episodes',
      metadata: { bucket: 'manual', count: rawManualEpisodes.length },
    });
  }

  // --------------------------------------------------------------------------
  // 4. PER-EPISODE CHECKS: BROKEN VIDEOS, EMBED DISABLED, THUMBNAILS, WRONG SEASON, DB CONSISTENCY
  // --------------------------------------------------------------------------
  const activeDistributorIds = new Set(watchState.distributors.map((d) => d.id));
  const rawServerIds = new Set([
    ...rawAutoEpisodes.map((e) => e.youtubeVideoId),
    ...rawManualEpisodes.map((e) => e.youtubeVideoId),
  ]);

  for (const ep of allEpisodes) {
    const isServerEditable = rawServerIds.has(ep.youtubeVideoId);

    // Invalid episode numbering
    if (!Number.isInteger(ep.episodeNumber) || ep.episodeNumber < 0) {
      pushIssue({
        fingerprint: `bad_epnum:${ep.id}`,
        category: 'incorrect_numbering',
        severity: 'high',
        disposition: 'needs_admin_approval',
        title: `Invalid episode number on ${ep.animeTitle}`,
        description: `Episode "${ep.episodeTitle}" has an invalid episode number (${ep.episodeNumber}).`,
        recommendation: 'Open in Manage Episodes and assign the correct numerical episode number.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: false,
      });
    }

    // Broken / unavailable video
    if (
      ep.verificationStatus === 'unavailable' ||
      ep.verificationStatus === 'temporarily_unavailable' ||
      ep.verificationStatus === 'removed' ||
      ep.verificationStatus === 'region_restricted'
    ) {
      pushIssue({
        fingerprint: `broken_vid:${ep.youtubeVideoId}`,
        category: 'broken_video',
        severity: 'high',
        disposition: 'waiting_verification',
        title: `${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber} (${ep.language}) is ${ep.verificationStatus.replace('_', ' ')}`,
        description: `Official YouTube video ${ep.youtubeVideoId} on ${ep.providerName} is currently marked "${ep.verificationStatus}".`,
        recommendation:
          'Senpai can recheck availability automatically or you can replace the link in Manage Episodes.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: isServerEditable,
        suggestedActionType: isServerEditable ? 'recheck_unavailable' : undefined,
      });
    }

    // Embed disabled
    if (ep.embeddable === false || ep.verificationStatus === 'embed_disabled') {
      pushIssue({
        fingerprint: `embed_off:${ep.youtubeVideoId}`,
        category: 'embed_disabled',
        severity: 'high',
        disposition: 'needs_admin_approval',
        title: `Embedding disabled for ${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`,
        description: `YouTube video ${ep.youtubeVideoId} (${ep.providerName}) cannot be embedded inside ANIKORA WATCH.`,
        recommendation:
          'Open Manage Episodes to link an official embeddable upload if available, or leave marked unavailable.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: false,
      });
    }

    // Broken or missing thumbnail
    if (!isValidYouTubeThumbnail(ep.thumbnailUrl)) {
      pushIssue({
        fingerprint: `thumb:${ep.youtubeVideoId}`,
        category: 'broken_thumbnail',
        severity: 'low',
        disposition: 'needs_admin_approval',
        title: `Missing or invalid thumbnail for ${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`,
        description: `Thumbnail URL "${ep.thumbnailUrl || '(empty)'}" is not a valid YouTube thumbnail URL.`,
        recommendation:
          'Safe to repair automatically using the official YouTube video thumbnail URL.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: isServerEditable,
        suggestedActionType: isServerEditable ? 'fix_metadata' : undefined,
      });
    }

    // Confident wrong season detection (explicit "Season N" in episodeTitle or playlistTitle)
    const explicitSeason = extractExplicitSeasonFromText(
      `${ep.episodeTitle || ''} ${ep.playlistTitle || ''}`
    );
    if (explicitSeason !== null && explicitSeason !== ep.seasonNumber) {
      const canSafeFix = isServerEditable && ep.adminLocked !== true;
      pushIssue({
        fingerprint: `wrong_season:${ep.youtubeVideoId}:s${explicitSeason}`,
        category: 'wrong_season',
        severity: 'medium',
        disposition: 'needs_admin_approval',
        title: `Possible wrong season on ${ep.animeTitle} E${ep.episodeNumber} (stored S${ep.seasonNumber}, title says S${explicitSeason})`,
        description: `Episode metadata/playlist explicitly references Season ${explicitSeason}, but the episode is assigned to Season ${ep.seasonNumber}.`,
        recommendation: canSafeFix
          ? `Safe to reassign from Season ${ep.seasonNumber} to Season ${explicitSeason} (with full Undo log).`
          : 'Episode is admin-locked or bundled; review in Manage Episodes before changing season.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: canSafeFix,
        suggestedActionType: canSafeFix ? 'fix_confident_season' : undefined,
        metadata: {
          currentSeason: ep.seasonNumber,
          detectedSeason: explicitSeason,
        },
      });
    }

    // Database consistency checks (missing seriesRootId, empty subtitles, unknown provider, messy title whitespace)
    const needsMetadataCleanup =
      isServerEditable &&
      (!ep.seriesRootId ||
        !ep.subtitles?.trim() ||
        /\s{2,}/.test(ep.episodeTitle) ||
        !ep.episodeTitle.trim());
    if (needsMetadataCleanup) {
      pushIssue({
        fingerprint: `meta_clean:${ep.youtubeVideoId}`,
        category: 'db_inconsistency',
        severity: 'low',
        disposition: 'needs_admin_approval',
        title: `Incomplete metadata on ${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`,
        description:
          'Episode record is missing normalized seriesRootId, subtitle edition label, or clean title formatting.',
        recommendation: 'Safe for Senpai to normalize episode metadata automatically.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: true,
        suggestedActionType: 'fix_metadata',
      });
    }

    if (!activeDistributorIds.has(ep.providerId)) {
      pushIssue({
        fingerprint: `unknown_provider:${ep.providerId}:${ep.id}`,
        category: 'db_inconsistency',
        severity: 'medium',
        disposition: 'needs_admin_approval',
        title: `Unknown provider "${ep.providerId}" referenced by ${ep.animeTitle}`,
        description: `Episode S${ep.seasonNumber} E${ep.episodeNumber} references provider "${ep.providerId}" which is not in the active distributor registry.`,
        recommendation: 'Approve or register the official distributor in the Distributors tab.',
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeId: ep.id,
        youtubeVideoId: ep.youtubeVideoId,
        providerId: ep.providerId,
        providerName: ep.providerName,
        language: ep.language,
        safeAutoRepairable: false,
      });
    }
  }

  // Reconcile pending discovery entries whose videoId is already manually saved
  const manualVideoIds = new Set(rawManualEpisodes.map((e) => e.youtubeVideoId));
  const stalePendingManual = watchState.discoveries.filter(
    (d) => d.decision === 'pending_review' && manualVideoIds.has(d.videoId)
  );
  if (stalePendingManual.length > 0) {
    pushIssue({
      fingerprint: `reconcile_manual:${stalePendingManual.length}`,
      category: 'db_inconsistency',
      severity: 'low',
      disposition: 'needs_admin_approval',
      title: `${stalePendingManual.length} pending discovery item(s) already added manually`,
      description:
        'Discovery queue still lists video IDs that an admin has already manually added to the catalogue.',
      recommendation:
        'Safe to reconcile automatically without overwriting any admin-locked episode records.',
      safeAutoRepairable: true,
      suggestedActionType: 'reconcile_hybrid',
      metadata: { count: stalePendingManual.length },
    });
  }

  // --------------------------------------------------------------------------
  // 5. SERIES-LEVEL ANALYSIS: MISSING EPISODES, MISSING SEASONS, MISSING LANGUAGES
  // (NEVER assumes 12 or 24 episodes! Uses internal sequence gaps + admin expected counts.)
  // --------------------------------------------------------------------------
  const byAnime = new Map<
    number,
    { anilistId: number; animeTitle: string; episodes: WatchEpisodeRecord[] }
  >();
  for (const ep of allEpisodes) {
    const rootId = ep.seriesRootId ?? ep.anilistId;
    let group = byAnime.get(rootId);
    if (!group) {
      group = { anilistId: rootId, animeTitle: ep.animeTitle, episodes: [] };
      byAnime.set(rootId, group);
    }
    group.episodes.push(ep);
  }

  for (const group of byAnime.values()) {
    const seasons = Array.from(new Set(group.episodes.map((e) => e.seasonNumber))).sort(
      (a, b) => a - b
    );

    // Missing earlier season check (e.g. Season 2 exists, Season 1 doesn't)
    const maxSeason = seasons[seasons.length - 1] ?? 1;
    for (let s = 1; s < maxSeason; s++) {
      if (!seasons.includes(s)) {
        pushIssue({
          fingerprint: `missing_season:${group.anilistId}:s${s}`,
          category: 'missing_season',
          severity: 'low',
          disposition: 'not_a_problem',
          title: `${group.animeTitle}: Season ${s} not currently in WATCH (Season ${maxSeason} is live)`,
          description: `Season ${maxSeason} has verified episodes, while Season ${s} has none yet. This is often normal when an official distributor only licensed the sequel.`,
          recommendation:
            'No action required unless an official distributor has published Season ' +
            s +
            ' on YouTube — if so, import it via Manage Episodes.',
          anilistId: group.anilistId,
          animeTitle: group.animeTitle,
          seasonNumber: s,
          safeAutoRepairable: false,
        });
      }
    }

    // Language coverage comparison across seasons (only when multiple seasons exist)
    if (seasons.length > 1) {
      const langsAcrossAnime = new Set<WatchLanguageOption>(
        group.episodes.filter(isEpisodePlayable).map((e) => e.language)
      );
      for (const s of seasons) {
        const seasonLangs = new Set<WatchLanguageOption>(
          group.episodes
            .filter((e) => e.seasonNumber === s && isEpisodePlayable(e))
            .map((e) => e.language)
        );
        for (const lang of langsAcrossAnime) {
          if (!seasonLangs.has(lang)) {
            pushIssue({
              fingerprint: `missing_lang:${group.anilistId}:s${s}:${lang}`,
              category: 'missing_language',
              severity: 'low',
              disposition: 'not_a_problem',
              title: `${group.animeTitle} Season ${s}: ${lang} edition not currently published`,
              description: `${lang} is available on another season of ${group.animeTitle}, but not on Season ${s}.`,
              recommendation:
                'Marked Not a Problem by default because distributors often release dubs on a different schedule. Add via Manage Episodes if officially released.',
              anilistId: group.anilistId,
              animeTitle: group.animeTitle,
              seasonNumber: s,
              language: lang,
              safeAutoRepairable: false,
            });
          }
        }
      }
    }

    // Per-season & per-edition missing episode gap analysis
    for (const s of seasons) {
      const seasonEps = group.episodes.filter((e) => e.seasonNumber === s && isEpisodePlayable(e));
      if (seasonEps.length === 0) continue;

      const expectedRule = expectedByKey.get(`${group.anilistId}:s${s}`);
      const byLangProv = new Map<string, WatchEpisodeRecord[]>();
      for (const ep of seasonEps) {
        const key = `${ep.providerId}:${ep.language}`;
        const list = byLangProv.get(key) || [];
        list.push(ep);
        byLangProv.set(key, list);
      }

      for (const eps of byLangProv.values()) {
        const sample = eps[0];
        const nums = Array.from(
          new Set(eps.map((e) => e.episodeNumber).filter((n) => Number.isInteger(n) && n >= 1))
        ).sort((a, b) => a - b);
        if (nums.length === 0) continue;

        const minEp = nums[0];
        const maxEp = nums[nums.length - 1];
        const presentSet = new Set(nums);

        // Case A: Genuine internal sequence gaps (e.g. Ep 1, 2, 4, 5 -> Ep 3 is genuinely missing!)
        const internalGaps: number[] = [];
        const startCheck = minEp > 1 && maxEp - minEp >= 2 && minEp <= 3 ? 1 : minEp;
        for (let n = startCheck; n < maxEp; n++) {
          if (!presentSet.has(n)) internalGaps.push(n);
        }

        if (internalGaps.length > 0 && internalGaps.length <= 25) {
          pushIssue({
            fingerprint: `missing_ep_gap:${group.anilistId}:s${s}:${sample.providerId}:${sample.language}:${internalGaps.join(',')}`,
            category: 'missing_episode',
            severity: 'medium',
            disposition: 'needs_admin_approval',
            title: `${group.animeTitle} S${s} (${sample.language}): Missing Episode${internalGaps.length > 1 ? 's' : ''} ${internalGaps.slice(0, 6).join(', ')}${internalGaps.length > 6 ? '...' : ''}`,
            description: `Detected internal gap in verified ${sample.providerName} sequence (have Ep ${minEp}–${maxEp}, missing Ep ${internalGaps.join(', ')}).`,
            recommendation:
              'Open Manage Episodes to add the missing official YouTube link(s), or mark Not a Problem if the distributor skipped/removed them.',
            anilistId: group.anilistId,
            animeTitle: group.animeTitle,
            seasonNumber: s,
            episodeNumber: internalGaps[0],
            providerId: sample.providerId,
            providerName: sample.providerName,
            language: sample.language,
            safeAutoRepairable: false,
            metadata: {
              missingEpisodes: internalGaps.join(', '),
              range: `${minEp}-${maxEp}`,
            },
          });
        }

        // Case B: Admin-provided expected episode count check (NEVER hardcoded 12/24!)
        if (expectedRule && maxEp < expectedRule.expectedEpisodes) {
          const remainingMissing: number[] = [];
          for (let n = 1; n <= expectedRule.expectedEpisodes; n++) {
            if (!presentSet.has(n)) remainingMissing.push(n);
          }
          if (remainingMissing.length > 0) {
            pushIssue({
              fingerprint: `missing_ep_expected:${group.anilistId}:s${s}:${sample.providerId}:${sample.language}:${expectedRule.expectedEpisodes}`,
              category: 'missing_episode',
              severity: 'medium',
              disposition: 'needs_admin_approval',
              title: `${group.animeTitle} S${s} (${sample.language}): ${nums.length}/${expectedRule.expectedEpisodes} expected episodes live`,
              description: `Admin expected count is ${expectedRule.expectedEpisodes} episodes. Missing: Ep ${remainingMissing.slice(0, 10).join(', ')}${remainingMissing.length > 10 ? '...' : ''}.`,
              recommendation:
                'Add remaining official links in Manage Episodes or update Expected Episodes if the season is still airing.',
              anilistId: group.anilistId,
              animeTitle: group.animeTitle,
              seasonNumber: s,
              episodeNumber: remainingMissing[0],
              providerId: sample.providerId,
              providerName: sample.providerName,
              language: sample.language,
              safeAutoRepairable: false,
              metadata: {
                expectedEpisodes: expectedRule.expectedEpisodes,
                presentCount: nums.length,
              },
            });
          }
        } else if (internalGaps.length === 0 && maxEp < 12) {
          // Explicitly distinguish partial / airing / licensed-subset seasons as NOT A PROBLEM
          pushIssue({
            fingerprint: `partial_unlicensed:${group.anilistId}:s${s}:${sample.providerId}:${sample.language}`,
            category: 'missing_episode',
            severity: 'low',
            disposition: 'not_a_problem',
            title: `${group.animeTitle} S${s} (${sample.language}): ${nums.length} consecutive episode(s) verified (Ep ${minEp}–${maxEp})`,
            description: `No internal gaps found. Remaining episodes may not be officially published or licensed yet on ${sample.providerName}. Senpai does not assume 12 or 24 episodes.`,
            recommendation:
              'No action required. Set an Expected Episode Count if you know all episodes are officially published and want gap tracking.',
            anilistId: group.anilistId,
            animeTitle: group.animeTitle,
            seasonNumber: s,
            providerId: sample.providerId,
            providerName: sample.providerName,
            language: sample.language,
            safeAutoRepairable: false,
          });
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 6. INCOMPLETE PLAYLISTS / PAGINATION & FAILED SYNCS
  // --------------------------------------------------------------------------
  for (const cursor of watchState.syncCursors) {
    if (cursor.status === 'error') {
      pushIssue({
        fingerprint: `failed_sync:${cursor.providerId}`,
        category: 'failed_sync',
        severity: 'high',
        disposition: 'needs_admin_approval',
        title: `YouTube synchronization failed for ${cursor.providerName}`,
        description: cursor.message || 'Last sync run reported an error for this official channel.',
        recommendation:
          'Safe to retry incremental synchronization automatically or check server network/API quota.',
        providerId: cursor.providerId,
        providerName: cursor.providerName,
        safeAutoRepairable: true,
        suggestedActionType: 'retry_failed_sync',
      });
    } else if (cursor.status === 'quota_paused' || cursor.nextPageToken) {
      pushIssue({
        fingerprint: `incomplete_sync:${cursor.providerId}`,
        category: 'incomplete_playlist',
        severity: 'medium',
        disposition: 'waiting_verification',
        title: `${cursor.providerName} pagination has remaining pages to sync`,
        description:
          cursor.message ||
          `Fetched ${cursor.pagesFetched} page(s) so far; additional historical uploads are queued via nextPageToken.`,
        recommendation: 'Click Resume Sync in Automation & Overview once quota is available.',
        providerId: cursor.providerId,
        providerName: cursor.providerName,
        safeAutoRepairable: false,
      });
    }
  }

  const latestSync = watchState.syncLogs[0];
  if (latestSync && latestSync.status === 'failed') {
    pushIssue({
      fingerprint: `failed_job:${latestSync.id}`,
      category: 'failed_sync',
      severity: 'high',
      disposition: 'needs_admin_approval',
      title: `Latest YouTube sync job failed (${latestSync.mode})`,
      description: latestSync.errors.slice(0, 3).join(' | ') || 'Sync job failed.',
      recommendation: 'Retry synchronization or inspect distributor health.',
      safeAutoRepairable: true,
      suggestedActionType: 'retry_failed_sync',
    });
  }

  // --------------------------------------------------------------------------
  // 7. OPEN WATCH APPLICATION ERRORS
  // --------------------------------------------------------------------------
  for (const err of managerState.watchErrors.filter((e) => !e.resolved).slice(0, 20)) {
    pushIssue({
      fingerprint: `watch_err:${err.id}`,
      category: 'watch_app_error',
      severity: 'high',
      disposition: 'needs_admin_approval',
      title: `Watch playback error (${err.code})${err.animeTitle ? ` on ${err.animeTitle}` : ''}`,
      description: err.message,
      recommendation:
        'Check the episode in Manage Episodes or run availability recheck to confirm YouTube status.',
      anilistId: err.anilistId,
      animeTitle: err.animeTitle,
      seasonNumber: err.seasonNumber,
      episodeNumber: err.episodeNumber,
      episodeId: err.episodeId,
      youtubeVideoId: err.youtubeVideoId,
      providerName: err.providerName,
      safeAutoRepairable: false,
    });
  }

  const uniqueAnime = new Set(allEpisodes.map((e) => e.seriesRootId ?? e.anilistId));
  const uniqueSeasons = new Set(
    allEpisodes.map((e) => `${e.seriesRootId ?? e.anilistId}:s${e.seasonNumber}`)
  );

  return {
    issues,
    stats: {
      totalAnime: uniqueAnime.size,
      totalSeasons: uniqueSeasons.size,
      totalEpisodes: allEpisodes.length,
      playableEpisodes: playableEpisodes.length,
      unavailableEpisodes: unavailableEpisodes.length,
      manualEpisodes: rawManualEpisodes.length,
      automaticEpisodes: rawAutoEpisodes.length,
      bundledEpisodes: VERIFIED_WATCH_EPISODES.length,
    },
  };
}

// ============================================================================
// SAFE AUTOMATIC REPAIR ENGINE + LOSSLESS UNDO
// ============================================================================

export async function runSenpaiSafeAutoRepairs(options?: {
  triggeredBy?: 'auto_scan' | 'admin_auto_repair';
  includeRecheckUnavailable?: boolean;
  includeRetryFailedSync?: boolean;
  scope?: 'all' | 'duplicates' | 'ordering' | 'metadata' | 'season' | 'reconcile';
}): Promise<{
  repairsExecuted: SenpaiRepairRecord[];
  recoveredEpisodes: WatchEpisodeRecord[];
}> {
  const triggeredBy = options?.triggeredBy ?? 'admin_auto_repair';
  const scope = options?.scope ?? 'all';
  const repairsExecuted: SenpaiRepairRecord[] = [];
  const recoveredEpisodes: WatchEpisodeRecord[] = [];

  // 1. Safe Deduplication of Duplicate Video IDs across auto & manual registries
  // (NEVER deletes original YouTube video records — preserves canonical record & stores removed duplicate in beforeSnapshot for lossless Undo!)
  const watchSnap1 = getWatchStateForSenpaiInspection();
  const duplicateAutoRemovals: WatchEpisodeRecord[] = [];
  const duplicateManualRemovals: WatchEpisodeRecord[] = [];

  if (scope === 'all' || scope === 'duplicates') {
    const manualSeenIds = new Set<string>();
    const keptManual: WatchEpisodeRecord[] = [];
    for (const ep of watchSnap1.manualEpisodes) {
      if (manualSeenIds.has(ep.youtubeVideoId)) {
        duplicateManualRemovals.push({ ...ep });
    } else {
      manualSeenIds.add(ep.youtubeVideoId);
      keptManual.push(ep);
    }
  }

  const autoSeenIds = new Set<string>(manualSeenIds);
  const keptAuto: WatchEpisodeRecord[] = [];
  for (const ep of watchSnap1.autoPublishedEpisodes) {
    if (autoSeenIds.has(ep.youtubeVideoId)) {
      duplicateAutoRemovals.push({ ...ep });
    } else {
      autoSeenIds.add(ep.youtubeVideoId);
      keptAuto.push(ep);
    }
  }

  if (duplicateAutoRemovals.length > 0 || duplicateManualRemovals.length > 0) {
    const totalRemoved = duplicateAutoRemovals.length + duplicateManualRemovals.length;
    const sample = duplicateAutoRemovals[0] || duplicateManualRemovals[0];
    applySenpaiStateMutation((mutable) => {
      mutable.manualEpisodes = keptManual;
      mutable.autoPublishedEpisodes = keptAuto;
      return true;
    });

    const repair: SenpaiRepairRecord = {
      id: makeId('rep'),
      timestamp: new Date().toISOString(),
      triggeredBy,
      actionType: 'deduplicate_reference',
      anilistId: sample.seriesRootId ?? sample.anilistId,
      animeTitle: sample.animeTitle,
      seasonNumber: sample.seasonNumber,
      episodeNumber: sample.episodeNumber,
      youtubeVideoId: sample.youtubeVideoId,
      summary: `Removed ${totalRemoved} duplicate catalogue reference(s) while preserving canonical video records.`,
      beforeSummary: `${watchSnap1.autoPublishedEpisodes.length} auto + ${watchSnap1.manualEpisodes.length} manual records (${totalRemoved} duplicate videoId refs)`,
      afterSummary: `${keptAuto.length} auto + ${keptManual.length} manual unique records`,
      beforeSnapshot: {
        removedAutoEpisodes: duplicateAutoRemovals,
        removedManualEpisodes: duplicateManualRemovals,
      },
      afterSnapshot: {
        affectedEpisodeIds: [
          ...duplicateAutoRemovals.map((e) => e.id),
          ...duplicateManualRemovals.map((e) => e.id),
        ],
        affectedVideoIds: Array.from(
          new Set([
            ...duplicateAutoRemovals.map((e) => e.youtubeVideoId),
            ...duplicateManualRemovals.map((e) => e.youtubeVideoId),
          ])
        ),
      },
      canUndo: true,
      undone: false,
      undoneAt: null,
    };
      managerState.repairs.unshift(repair);
      repairsExecuted.push(repair);
    }
  }

  // 2. Safe Numerical Ordering Repair (strict Anime -> Season -> Episode sort)
  const watchSnap2 = getWatchStateForSenpaiInspection();
  const autoUnsorted =
    (scope === 'all' || scope === 'ordering') &&
    watchSnap2.autoPublishedEpisodes.length > 1 &&
    !isNumericallySorted(watchSnap2.autoPublishedEpisodes);
  const manualUnsorted =
    (scope === 'all' || scope === 'ordering') &&
    watchSnap2.manualEpisodes.length > 1 &&
    !isNumericallySorted(watchSnap2.manualEpisodes);

  if (autoUnsorted || manualUnsorted) {
    const beforeAuto = autoUnsorted
      ? watchSnap2.autoPublishedEpisodes.map((e) => ({ ...e }))
      : undefined;
    const beforeManual = manualUnsorted
      ? watchSnap2.manualEpisodes.map((e) => ({ ...e }))
      : undefined;

    applySenpaiStateMutation((mutable) => {
      if (autoUnsorted) {
        mutable.autoPublishedEpisodes = sortEpisodesNumerically(mutable.autoPublishedEpisodes);
      }
      if (manualUnsorted) {
        mutable.manualEpisodes = sortEpisodesNumerically(mutable.manualEpisodes);
      }
      return true;
    });

    const repair: SenpaiRepairRecord = {
      id: makeId('rep'),
      timestamp: new Date().toISOString(),
      triggeredBy,
      actionType: 'reorder_episodes',
      summary: `Sorted ${autoUnsorted && manualUnsorted ? 'automatic and manual' : autoUnsorted ? 'automatic' : 'manual'} episode registries into strict numerical order.`,
      beforeSummary: 'Episodes stored in non-numerical arrival order',
      afterSummary: 'All episodes strictly sorted by Anime → Season → Episode Number',
      beforeSnapshot: {
        autoEpisodes: beforeAuto,
        manualEpisodes: beforeManual,
        wasReordered: true,
      },
      afterSnapshot: {
        affectedEpisodeIds: [],
        affectedVideoIds: [],
        notes: 'Strict numerical ordering applied',
      },
      canUndo: true,
      undone: false,
      undoneAt: null,
    };
    managerState.repairs.unshift(repair);
    repairsExecuted.push(repair);
  }

  // 3. Safe Metadata Repairs (broken/missing thumbnails, missing seriesRootId, missing subtitles, whitespace titles)
  const watchSnap3 = getWatchStateForSenpaiInspection();
  const patchedAutoBefore: WatchEpisodeRecord[] = [];
  const patchedManualBefore: WatchEpisodeRecord[] = [];
  const metadataFixedIds: string[] = [];
  const metadataFixedVids: string[] = [];

  const needsSafeMetaFix = (ep: WatchEpisodeRecord): boolean =>
    !isValidYouTubeThumbnail(ep.thumbnailUrl) ||
    !ep.seriesRootId ||
    !ep.subtitles?.trim() ||
    /\s{2,}/.test(ep.episodeTitle) ||
    !ep.episodeTitle.trim();

  const applySafeMetaFix = (ep: WatchEpisodeRecord): WatchEpisodeRecord => ({
    ...ep,
    seriesRootId: ep.seriesRootId || ep.anilistId,
    thumbnailUrl: isValidYouTubeThumbnail(ep.thumbnailUrl)
      ? ep.thumbnailUrl
      : `https://i.ytimg.com/vi/${ep.youtubeVideoId}/hqdefault.jpg`,
    subtitles:
      ep.subtitles?.trim() ||
      (ep.language === 'Japanese' ? 'English Subtitles' : `${ep.language} Audio`),
    episodeTitle:
      ep.episodeTitle.replace(/\s{2,}/g, ' ').trim() || `Episode ${ep.episodeNumber}`,
  });

  if (scope === 'all' || scope === 'metadata') {
    for (const ep of watchSnap3.autoPublishedEpisodes) {
      if (needsSafeMetaFix(ep)) patchedAutoBefore.push({ ...ep });
    }
    for (const ep of watchSnap3.manualEpisodes) {
      if (needsSafeMetaFix(ep)) patchedManualBefore.push({ ...ep });
    }
  }

  if (patchedAutoBefore.length > 0 || patchedManualBefore.length > 0) {
    applySenpaiStateMutation((mutable) => {
      mutable.autoPublishedEpisodes = mutable.autoPublishedEpisodes.map((ep) => {
        if (!needsSafeMetaFix(ep)) return ep;
        metadataFixedIds.push(ep.id);
        metadataFixedVids.push(ep.youtubeVideoId);
        return applySafeMetaFix(ep);
      });
      mutable.manualEpisodes = mutable.manualEpisodes.map((ep) => {
        if (!needsSafeMetaFix(ep)) return ep;
        metadataFixedIds.push(ep.id);
        metadataFixedVids.push(ep.youtubeVideoId);
        return applySafeMetaFix(ep);
      });
      return true;
    });

    const sample = patchedAutoBefore[0] || patchedManualBefore[0];
    const totalPatched = patchedAutoBefore.length + patchedManualBefore.length;
    const repair: SenpaiRepairRecord = {
      id: makeId('rep'),
      timestamp: new Date().toISOString(),
      triggeredBy,
      actionType: 'fix_metadata',
      anilistId: sample.seriesRootId ?? sample.anilistId,
      animeTitle: sample.animeTitle,
      seasonNumber: sample.seasonNumber,
      episodeNumber: sample.episodeNumber,
      episodeId: sample.id,
      youtubeVideoId: sample.youtubeVideoId,
      summary: `Repaired missing/invalid thumbnails and normalized metadata on ${totalPatched} episode(s).`,
      beforeSummary: `${totalPatched} episode(s) had missing thumbnails, subtitles, seriesRootId, or whitespace issues`,
      afterSummary: `Normalized official YouTube thumbnails & metadata across ${totalPatched} episode(s)`,
      beforeSnapshot: {
        patchedAutoEpisodes: patchedAutoBefore,
        patchedManualEpisodes: patchedManualBefore,
      },
      afterSnapshot: {
        affectedEpisodeIds: metadataFixedIds,
        affectedVideoIds: metadataFixedVids,
      },
      canUndo: true,
      undone: false,
      undoneAt: null,
    };
    managerState.repairs.unshift(repair);
    repairsExecuted.push(repair);
  }

  // 4. Safe Confident Season Reassignment (ONLY non-adminLocked episodes with explicit "Season N" in title/playlist)
  const watchSnap4 = getWatchStateForSenpaiInspection();
  const seasonFixBefore: WatchEpisodeRecord[] = [];
  const seasonFixNotes: string[] = [];

  if (scope === 'all' || scope === 'season') {
    for (const ep of watchSnap4.autoPublishedEpisodes) {
      if (ep.adminLocked) continue;
      const explicitSeason = extractExplicitSeasonFromText(
        `${ep.episodeTitle || ''} ${ep.playlistTitle || ''}`
      );
      if (explicitSeason !== null && explicitSeason !== ep.seasonNumber) {
        seasonFixBefore.push({ ...ep });
        seasonFixNotes.push(`${ep.animeTitle} E${ep.episodeNumber}: S${ep.seasonNumber} → S${explicitSeason}`);
      }
    }
  }

  if (seasonFixBefore.length > 0) {
    const beforeIds = new Set(seasonFixBefore.map((e) => e.id));
    applySenpaiStateMutation((mutable) => {
      mutable.autoPublishedEpisodes = mutable.autoPublishedEpisodes.map((ep) => {
        if (!beforeIds.has(ep.id) || ep.adminLocked) return ep;
        const explicitSeason = extractExplicitSeasonFromText(
          `${ep.episodeTitle || ''} ${ep.playlistTitle || ''}`
        );
        if (explicitSeason === null || explicitSeason === ep.seasonNumber) return ep;
        return { ...ep, seasonNumber: explicitSeason };
      });
      return true;
    });

    const sample = seasonFixBefore[0];
    const repair: SenpaiRepairRecord = {
      id: makeId('rep'),
      timestamp: new Date().toISOString(),
      triggeredBy,
      actionType: 'fix_confident_season',
      anilistId: sample.seriesRootId ?? sample.anilistId,
      animeTitle: sample.animeTitle,
      seasonNumber: sample.seasonNumber,
      episodeNumber: sample.episodeNumber,
      episodeId: sample.id,
      youtubeVideoId: sample.youtubeVideoId,
      summary: `Corrected confident season assignment on ${seasonFixBefore.length} non-locked episode(s).`,
      beforeSummary: seasonFixNotes.slice(0, 3).join('; '),
      afterSummary: `Updated season numbers to match explicit official titles/playlists`,
      beforeSnapshot: {
        patchedAutoEpisodes: seasonFixBefore,
      },
      afterSnapshot: {
        affectedEpisodeIds: seasonFixBefore.map((e) => e.id),
        affectedVideoIds: seasonFixBefore.map((e) => e.youtubeVideoId),
      },
      canUndo: true,
      undone: false,
      undoneAt: null,
    };
    managerState.repairs.unshift(repair);
    repairsExecuted.push(repair);
  }

  // 5. Safe Reconciliation of Manual Video IDs lingering in pending discovery queue
  const watchSnap5 = getWatchStateForSenpaiInspection();
  const manualVidSet = new Set(watchSnap5.manualEpisodes.map((e) => e.youtubeVideoId));
  const pendingMatchingManual =
    scope === 'all' || scope === 'reconcile'
      ? watchSnap5.discoveries.filter(
          (d) => d.decision === 'pending_review' && manualVidSet.has(d.videoId)
        )
      : [];
  if (pendingMatchingManual.length > 0) {
    const manualByVid = new Map(watchSnap5.manualEpisodes.map((e) => [e.youtubeVideoId, e]));
    applySenpaiStateMutation((mutable) => {
      let changed = false;
      for (const d of mutable.discoveries) {
        const man = manualByVid.get(d.videoId);
        if (man && d.decision === 'pending_review') {
          d.decision = 'approved';
          d.matchedAnilistId = man.anilistId;
          d.matchedAnimeTitle = man.animeTitle;
          d.seasonNumber = man.seasonNumber;
          d.episodeNumber = man.episodeNumber;
          d.language = man.language;
          d.updatedAt = new Date().toISOString();
          changed = true;
        }
      }
      return changed;
    });

    const repair: SenpaiRepairRecord = {
      id: makeId('rep'),
      timestamp: new Date().toISOString(),
      triggeredBy,
      actionType: 'reconcile_hybrid',
      summary: `Reconciled ${pendingMatchingManual.length} discovery item(s) with existing admin-locked manual episodes.`,
      beforeSummary: `${pendingMatchingManual.length} video(s) remained pending in review queue despite manual addition`,
      afterSummary: 'Marked reconciled & preserved all admin locks',
      beforeSnapshot: {},
      afterSnapshot: {
        affectedEpisodeIds: [],
        affectedVideoIds: pendingMatchingManual.map((d) => d.videoId),
      },
      canUndo: false,
      undone: false,
      undoneAt: null,
    };
    managerState.repairs.unshift(repair);
    repairsExecuted.push(repair);
  }

  // 6. Optional Live Recheck of Previously Unavailable Episodes (notifies admin if playable again!)
  if (options?.includeRecheckUnavailable) {
    const watchSnap6 = getWatchStateForSenpaiInspection();
    const unavailableTargets = [
      ...watchSnap6.autoPublishedEpisodes,
      ...watchSnap6.manualEpisodes,
    ]
      .filter((ep) => !isEpisodePlayable(ep))
      .slice(0, 12);

    const recoveredBeforeAuto: WatchEpisodeRecord[] = [];
    const recoveredBeforeManual: WatchEpisodeRecord[] = [];

    for (const ep of unavailableTargets) {
      try {
        const res = await verifyYouTubeVideoAvailability(ep.youtubeVideoId, {
          bypassCache: true,
          expectedChannelId: ep.channelId,
        });
        if (res.reachable && res.embeddable) {
          const isManual = watchSnap6.manualEpisodes.some((m) => m.id === ep.id);
          if (isManual) recoveredBeforeManual.push({ ...ep });
          else recoveredBeforeAuto.push({ ...ep });

          applySenpaiStateMutation((mutable) => {
            const list = isManual ? mutable.manualEpisodes : mutable.autoPublishedEpisodes;
            const target = list.find((x) => x.id === ep.id);
            if (!target) return false;
            target.verificationStatus = 'verified';
            target.embeddable = true;
            target.lastVerifiedAt = res.checkedAt;
            return true;
          });

          const recoveredEp: WatchEpisodeRecord = {
            ...ep,
            verificationStatus: 'verified',
            embeddable: true,
            lastVerifiedAt: res.checkedAt,
          };
          recoveredEpisodes.push(recoveredEp);
          emitSenpaiAdminNotification({
            kind: 'episode_recovered',
            severity: 'success',
            title: `Episode playable again: ${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`,
            message: `Previously unavailable video (${ep.youtubeVideoId}) on ${ep.providerName} passed live verification and is now playable in ANIKORA WATCH.`,
            anilistId: ep.seriesRootId ?? ep.anilistId,
            animeTitle: ep.animeTitle,
            seasonNumber: ep.seasonNumber,
            episodeNumber: ep.episodeNumber,
          });
        }
      } catch {
        // Ignore single verification network error
      }
    }

    if (recoveredEpisodes.length > 0) {
      const first = recoveredEpisodes[0];
      const repair: SenpaiRepairRecord = {
        id: makeId('rep'),
        timestamp: new Date().toISOString(),
        triggeredBy,
        actionType: 'recheck_unavailable',
        anilistId: first.seriesRootId ?? first.anilistId,
        animeTitle: first.animeTitle,
        seasonNumber: first.seasonNumber,
        episodeNumber: first.episodeNumber,
        summary: `Re-verified and restored ${recoveredEpisodes.length} previously unavailable episode(s) to playable status.`,
        beforeSummary: `${recoveredEpisodes.length} episode(s) were flagged unavailable`,
        afterSummary: `${recoveredEpisodes.length} episode(s) verified playable on YouTube`,
        beforeSnapshot: {
          patchedAutoEpisodes: recoveredBeforeAuto,
          patchedManualEpisodes: recoveredBeforeManual,
        },
        afterSnapshot: {
          affectedEpisodeIds: recoveredEpisodes.map((e) => e.id),
          affectedVideoIds: recoveredEpisodes.map((e) => e.youtubeVideoId),
        },
        canUndo: true,
        undone: false,
        undoneAt: null,
      };
      managerState.repairs.unshift(repair);
      repairsExecuted.push(repair);
    }
  }

  // 7. Optional Retry of Failed Distributor Syncs
  if (options?.includeRetryFailedSync) {
    const watchSnap7 = getWatchStateForSenpaiInspection();
    const erroredCursors = watchSnap7.syncCursors.filter((c) => c.status === 'error');
    for (const c of erroredCursors.slice(0, 2)) {
      const job = await runWatchDiscoverySync({
        trigger: 'manual',
        mode: 'incremental',
        distributorId: c.providerId,
      });
      const repair: SenpaiRepairRecord = {
        id: makeId('rep'),
        timestamp: new Date().toISOString(),
        triggeredBy,
        actionType: 'retry_failed_sync',
        summary: `Retried failed YouTube sync for ${c.providerName} (result: ${job.status}, scanned ${job.videosScanned} videos).`,
        beforeSummary: `${c.providerName} sync cursor was in error state`,
        afterSummary: `Retry finished with status "${job.status}"`,
        beforeSnapshot: {},
        afterSnapshot: {
          affectedEpisodeIds: [],
          affectedVideoIds: [],
          notes: `Job ${job.id}`,
        },
        canUndo: false,
        undone: false,
        undoneAt: null,
      };
      if (job.status === 'failed') {
        recordSenpaiActivity({
          kind: 'failed_repair',
          status: 'error',
          title: `Failed sync retry for ${c.providerName}`,
          details: job.errors.slice(0, 2).join(' · ') || 'Distributor sync retry returned failed status.',
        });
      }
      managerState.repairs.unshift(repair);
      repairsExecuted.push(repair);
    }
  }

  if (repairsExecuted.length > 0) {
    managerState.repairs = managerState.repairs.slice(0, 200);
    saveManagerStateToDisk();
    for (const rep of repairsExecuted) {
      recordSenpaiActivity({
        kind: 'automatic_repair',
        status: 'success',
        title: `SENPAI repaired: ${rep.actionType.replace(/_/g, ' ')}`,
        details: rep.summary,
        anilistId: rep.anilistId,
        animeTitle: rep.animeTitle,
        seasonNumber: rep.seasonNumber,
        episodeNumber: rep.episodeNumber,
        repairId: rep.id,
        canUndo: rep.canUndo,
      });
    }
    emitSenpaiAdminNotification({
      kind: 'repair_completed',
      severity: 'success',
      title: `SENPAI completed ${repairsExecuted.length} safe automatic repair${repairsExecuted.length === 1 ? '' : 's'}`,
      message: repairsExecuted
        .slice(0, 2)
        .map((r) => r.summary)
        .join(' '),
      repairId: repairsExecuted[0].id,
      anilistId: repairsExecuted[0].anilistId,
      animeTitle: repairsExecuted[0].animeTitle,
      seasonNumber: repairsExecuted[0].seasonNumber,
    });
  }

  return { repairsExecuted, recoveredEpisodes };
}

/**
 * Losslessly restores the EXACT `beforeSnapshot` recorded by a SENPAI repair.
 */
export function undoSenpaiRepair(repairId: string): {
  repair: SenpaiRepairRecord;
  restoredCount: number;
} {
  const repair = managerState.repairs.find((r) => r.id === repairId);
  if (!repair) {
    throw new Error('Repair record not found.');
  }
  if (!repair.canUndo) {
    throw new Error('This repair action does not modify reversible episode records.');
  }
  if (repair.undone) {
    throw new Error('This repair has already been undone.');
  }

  let restoredCount = 0;

  applySenpaiStateMutation((mutable) => {
    const snap = repair.beforeSnapshot;

    // 1. Restore full pre-sort ordering if this was a reorder repair
    if (snap.wasReordered) {
      if (Array.isArray(snap.autoEpisodes) && snap.autoEpisodes.length > 0) {
        const currentById = new Map(mutable.autoPublishedEpisodes.map((e) => [e.id, e]));
        const restoredOrder: WatchEpisodeRecord[] = [];
        for (const oldEp of snap.autoEpisodes) {
          restoredOrder.push(currentById.get(oldEp.id) || { ...oldEp });
          currentById.delete(oldEp.id);
        }
        for (const leftover of currentById.values()) restoredOrder.push(leftover);
        mutable.autoPublishedEpisodes = restoredOrder;
        restoredCount += snap.autoEpisodes.length;
      }
      if (Array.isArray(snap.manualEpisodes) && snap.manualEpisodes.length > 0) {
        const currentById = new Map(mutable.manualEpisodes.map((e) => [e.id, e]));
        const restoredOrder: WatchEpisodeRecord[] = [];
        for (const oldEp of snap.manualEpisodes) {
          restoredOrder.push(currentById.get(oldEp.id) || { ...oldEp });
          currentById.delete(oldEp.id);
        }
        for (const leftover of currentById.values()) restoredOrder.push(leftover);
        mutable.manualEpisodes = restoredOrder;
        restoredCount += snap.manualEpisodes.length;
      }
    }

    // 2. Restore any removed duplicate episode references
    if (Array.isArray(snap.removedAutoEpisodes) && snap.removedAutoEpisodes.length > 0) {
      mutable.autoPublishedEpisodes.push(...snap.removedAutoEpisodes.map((e) => ({ ...e })));
      restoredCount += snap.removedAutoEpisodes.length;
    }
    if (Array.isArray(snap.removedManualEpisodes) && snap.removedManualEpisodes.length > 0) {
      mutable.manualEpisodes.push(...snap.removedManualEpisodes.map((e) => ({ ...e })));
      restoredCount += snap.removedManualEpisodes.length;
    }

    // 3. Restore any patched episode fields (metadata, season, availability)
    if (Array.isArray(snap.patchedAutoEpisodes) && snap.patchedAutoEpisodes.length > 0) {
      const oldMap = new Map(snap.patchedAutoEpisodes.map((e) => [e.id, e]));
      mutable.autoPublishedEpisodes = mutable.autoPublishedEpisodes.map((ep) => {
        const prior = oldMap.get(ep.id);
        if (prior) {
          restoredCount++;
          return { ...prior };
        }
        return ep;
      });
    }
    if (Array.isArray(snap.patchedManualEpisodes) && snap.patchedManualEpisodes.length > 0) {
      const oldMap = new Map(snap.patchedManualEpisodes.map((e) => [e.id, e]));
      mutable.manualEpisodes = mutable.manualEpisodes.map((ep) => {
        const prior = oldMap.get(ep.id);
        if (prior) {
          restoredCount++;
          return { ...prior };
        }
        return ep;
      });
    }

    return restoredCount > 0;
  });

  repair.undone = true;
  repair.undoneAt = new Date().toISOString();
  for (const act of managerState.activityHistory) {
    if (act.repairId === repair.id) {
      act.undone = true;
    }
  }
  saveManagerStateToDisk();

  recordSenpaiActivity({
    kind: 'undo_operation',
    status: 'info',
    title: `Undid repair: ${repair.actionType.replace(/_/g, ' ')}`,
    details: `Restored previous state (${restoredCount} record(s)) for "${repair.summary}".`,
    anilistId: repair.anilistId,
    animeTitle: repair.animeTitle,
    seasonNumber: repair.seasonNumber,
    episodeNumber: repair.episodeNumber,
    repairId: repair.id,
    canUndo: false,
  });

  emitSenpaiAdminNotification({
    kind: 'repair_undone',
    severity: 'info',
    title: `Undid SENPAI repair: ${repair.actionType.replace(/_/g, ' ')}`,
    message: `Restored previous state (${restoredCount} record(s)) for repair "${repair.summary}".`,
    repairId: repair.id,
    anilistId: repair.anilistId,
    animeTitle: repair.animeTitle,
    seasonNumber: repair.seasonNumber,
  });

  return { repair, restoredCount };
}

/**
 * Admin decision on a specific scanned issue (`approve`, `not_a_problem`, or `dismiss`).
 */
export async function applyAdminIssueDecision(
  issueId: string,
  decision: 'approve' | 'not_a_problem' | 'dismiss',
  note?: string
): Promise<{
  issue: SenpaiIssueRecord;
  repair?: SenpaiRepairRecord | null;
}> {
  const issue = managerState.issues.find((i) => i.id === issueId);
  if (!issue) {
    throw new Error('Issue record not found.');
  }
  const now = new Date().toISOString();

  if (decision === 'not_a_problem' || decision === 'dismiss') {
    issue.disposition = 'not_a_problem';
    issue.resolvedAt = now;
    issue.updatedAt = now;
    managerState.fingerprintDecisions[issue.fingerprint] = {
      disposition: 'not_a_problem',
      updatedAt: now,
      note: note?.trim().slice(0, 180),
    };
    // If it was a Watch error issue, mark that watch error resolved
    if (issue.category === 'watch_app_error' && issue.fingerprint.startsWith('watch_err:')) {
      const errId = issue.fingerprint.slice('watch_err:'.length);
      const errRec = managerState.watchErrors.find((e) => e.id === errId);
      if (errRec) errRec.resolved = true;
    }
    saveManagerStateToDisk();
    recordSenpaiActivity({
      kind: 'admin_approved_change',
      status: 'info',
      title: `Admin marked issue as ${decision.replace(/_/g, ' ')}`,
      details: issue.title,
      anilistId: issue.anilistId,
      animeTitle: issue.animeTitle,
      seasonNumber: issue.seasonNumber,
      episodeNumber: issue.episodeNumber,
      issueId: issue.id,
    });
    return { issue, repair: null };
  }

  // decision === 'approve': execute targeted safe repair for this issue if applicable
  let executedRepair: SenpaiRepairRecord | null = null;
  if (issue.safeAutoRepairable) {
    const res = await runSenpaiSafeAutoRepairs({
      triggeredBy: 'admin_auto_repair',
      includeRecheckUnavailable: issue.suggestedActionType === 'recheck_unavailable',
      includeRetryFailedSync: issue.suggestedActionType === 'retry_failed_sync',
    });
    executedRepair =
      res.repairsExecuted.find((r) => r.actionType === issue.suggestedActionType) ||
      res.repairsExecuted[0] ||
      null;
    if (executedRepair) {
      executedRepair.triggeredBy = 'admin_approval';
      executedRepair.issueId = issue.id;
      issue.disposition = 'automatically_fixed';
      issue.resolvedAt = now;
      issue.updatedAt = now;
      issue.repairRecordId = executedRepair.id;
    }
  } else {
    // Non-auto-repairable issue acknowledged/resolved by admin
    issue.disposition = 'automatically_fixed';
    issue.resolvedAt = now;
    issue.updatedAt = now;
    if (issue.category === 'watch_app_error' && issue.fingerprint.startsWith('watch_err:')) {
      const errId = issue.fingerprint.slice('watch_err:'.length);
      const errRec = managerState.watchErrors.find((e) => e.id === errId);
      if (errRec) errRec.resolved = true;
    }
  }

  saveManagerStateToDisk();
  recordSenpaiActivity({
    kind: 'admin_approved_change',
    status: 'success',
    title: `Admin approved fix for: ${issue.title.slice(0, 90)}`,
    details: executedRepair ? executedRepair.summary : 'Marked resolved by platform admin.',
    anilistId: issue.anilistId,
    animeTitle: issue.animeTitle,
    seasonNumber: issue.seasonNumber,
    episodeNumber: issue.episodeNumber,
    issueId: issue.id,
    repairId: executedRepair?.id,
    canUndo: executedRepair?.canUndo === true,
  });
  return { issue, repair: executedRepair };
}

// ============================================================================
// COMPACT GEMINI REPORT BRIEFING (Cost-Disciplined: NEVER sends whole catalogue!)
// ============================================================================

async function generateSenpaiReportBriefing(
  report: Omit<SenpaiCatalogueReport, 'aiBriefing' | 'aiBriefingModel'>,
  topIssues: SenpaiIssueRecord[]
): Promise<{ text: string; model: string | null }> {
  const c = report.summaryCounts;
  const fallback =
    `Catalogue scan verified ${report.catalogueStats.playableEpisodes} playable episodes across ` +
    `${report.catalogueStats.totalAnime} anime (${report.catalogueStats.totalSeasons} seasons). ` +
    `${c.automaticallyFixedCount} safe issue(s) auto-fixed, ${c.needsAdminApprovalCount} item(s) need admin review, ` +
    `${c.waitingVerificationCount} awaiting verification, and ${c.notAProblemCount} confirmed not a problem.`;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { text: fallback, model: null };
  }

  try {
    const cfg = getSenpaiRuntimeConfig();
    const model = cfg.activeModel || 'gemini-4-hydrogen';
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    // Send ONLY compact summary counts + top 5 issue titles (under 500 tokens total!)
    const compactPayload = {
      stats: report.catalogueStats,
      summary: report.summaryCounts,
      topAttentionItems: topIssues
        .filter((i) => i.disposition === 'needs_admin_approval' || i.disposition === 'waiting_verification')
        .slice(0, 5)
        .map((i) => ({ category: i.category, title: i.title })),
    };

    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                'You are SENPAI, the technical catalogue manager of ANIKORA WATCH. ' +
                'Write a concise, clear 2–3 sentence plain-English briefing for the site admin summarizing this scan report. ' +
                'Only mention facts present in the JSON. Avoid jargon.\n\n' +
                JSON.stringify(compactPayload),
            },
          ],
        },
      ],
      config: {
        temperature: 0.2,
        maxOutputTokens: 200,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const text = (response.text || '').trim();
    return text ? { text: text.slice(0, 600), model } : { text: fallback, model: null };
  } catch {
    return { text: fallback, model: null };
  }
}

// ============================================================================
// MAIN CATALOGUE SCAN ORCHESTRATOR
// ============================================================================

export async function runSenpaiCatalogueScan(options?: {
  trigger?: SenpaiCatalogueReport['trigger'];
  autoRepairSafe?: boolean;
  recheckBroken?: boolean;
  useAiBriefing?: boolean;
}): Promise<{
  report: SenpaiCatalogueReport;
  repairsExecuted: SenpaiRepairRecord[];
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  if (scanInProgress) {
    const latest = managerState.reports[0] || null;
    if (latest) {
      return {
        report: latest,
        repairsExecuted: [],
        dashboard: getSenpaiManagerDashboardSnapshot(),
      };
    }
  }

  scanInProgress = true;
  const startedMs = Date.now();
  const trigger = options?.trigger ?? 'manual';

  try {
    let repairsExecuted: SenpaiRepairRecord[] = [];
    if (options?.autoRepairSafe) {
      const repairOut = await runSenpaiSafeAutoRepairs({
        triggeredBy: trigger === 'manual' ? 'admin_auto_repair' : 'auto_scan',
        includeRecheckUnavailable: Boolean(options?.recheckBroken),
        includeRetryFailedSync: false,
      });
      repairsExecuted = repairOut.repairsExecuted;
    }

    const inspection = inspectCatalogueDeterministically();
    const { allEpisodes } = getCompleteMergedWatchCatalogue();

    // Calculate genuinely new episodes discovered since previous scan
    const prevKnown = new Set(managerState.lastKnownEpisodeIds);
    const currentVideoIds = allEpisodes.map((e) => e.youtubeVideoId);
    const newlySeenCount =
      prevKnown.size === 0
        ? 0
        : currentVideoIds.filter((vid) => !prevKnown.has(vid)).length;

    // Include auto-fixed records from this scan as visible automatically_fixed items
    const nowIso = new Date().toISOString();
    const fixedIssueRecords: SenpaiIssueRecord[] = repairsExecuted.map((rep) => ({
      id: makeId('iss_fix'),
      fingerprint: `fixed:${rep.id}`,
      category:
        rep.actionType === 'deduplicate_reference'
          ? 'duplicate_video_id'
          : rep.actionType === 'reorder_episodes'
            ? 'incorrect_numbering'
            : rep.actionType === 'fix_confident_season'
              ? 'wrong_season'
              : rep.actionType === 'fix_metadata'
                ? 'broken_thumbnail'
                : rep.actionType === 'retry_failed_sync'
                  ? 'failed_sync'
                  : rep.actionType === 'recheck_unavailable'
                    ? 'broken_video'
                    : 'db_inconsistency',
      severity: 'low',
      disposition: 'automatically_fixed',
      title: rep.summary,
      description: `${rep.beforeSummary} → ${rep.afterSummary}`,
      recommendation: rep.canUndo
        ? 'Completed safely by SENPAI. You can undo this change at any time in Repair History.'
        : 'Completed safely by SENPAI.',
      anilistId: rep.anilistId,
      animeTitle: rep.animeTitle,
      seasonNumber: rep.seasonNumber,
      episodeNumber: rep.episodeNumber,
      episodeId: rep.episodeId,
      youtubeVideoId: rep.youtubeVideoId,
      safeAutoRepairable: false,
      detectedAt: rep.timestamp,
      updatedAt: rep.timestamp,
      resolvedAt: rep.timestamp,
      repairRecordId: rep.id,
    }));

    const combinedIssues = [...fixedIssueRecords, ...inspection.issues].slice(0, 400);

    const summaryCounts = {
      newEpisodesDiscoveredSinceLastReport: newlySeenCount,
      missingEpisodesIdentified: combinedIssues.filter(
        (i) => i.category === 'missing_episode' && i.disposition !== 'not_a_problem'
      ).length,
      duplicateReferencesDetected: combinedIssues.filter(
        (i) =>
          (i.category === 'duplicate_video_id' || i.category === 'duplicate_episode_slot') &&
          i.disposition !== 'not_a_problem'
      ).length,
      incorrectSequencesCorrected: repairsExecuted.filter(
        (r) => r.actionType === 'reorder_episodes' || r.actionType === 'fix_confident_season'
      ).length,
      brokenVideosNeedingAttention: combinedIssues.filter(
        (i) =>
          (i.category === 'broken_video' || i.category === 'embed_disabled') &&
          i.disposition !== 'automatically_fixed' &&
          i.disposition !== 'not_a_problem'
      ).length,
      failedSyncs: combinedIssues.filter(
        (i) => i.category === 'failed_sync' && i.disposition !== 'automatically_fixed'
      ).length,
      watchAppErrors: combinedIssues.filter(
        (i) => i.category === 'watch_app_error' && i.disposition !== 'not_a_problem'
      ).length,
      automaticallyFixedCount: combinedIssues.filter((i) => i.disposition === 'automatically_fixed')
        .length,
      needsAdminApprovalCount: combinedIssues.filter((i) => i.disposition === 'needs_admin_approval')
        .length,
      waitingVerificationCount: combinedIssues.filter((i) => i.disposition === 'waiting_verification')
        .length,
      notAProblemCount: combinedIssues.filter((i) => i.disposition === 'not_a_problem').length,
    };

    const baseReport: Omit<SenpaiCatalogueReport, 'aiBriefing' | 'aiBriefingModel'> = {
      id: makeId('rep_scan'),
      createdAt: nowIso,
      trigger,
      durationMs: Math.max(1, Date.now() - startedMs),
      catalogueStats: inspection.stats,
      summaryCounts,
      issueIds: combinedIssues.map((i) => i.id),
      repairIds: repairsExecuted.map((r) => r.id),
    };

    const briefing =
      options?.useAiBriefing !== false
        ? await generateSenpaiReportBriefing(baseReport, combinedIssues)
        : {
            text: `Verified ${inspection.stats.playableEpisodes} playable episodes across ${inspection.stats.totalAnime} anime. ${summaryCounts.automaticallyFixedCount} auto-fixed, ${summaryCounts.needsAdminApprovalCount} need approval, ${summaryCounts.waitingVerificationCount} waiting verification.`,
            model: null,
          };

    const fullReport: SenpaiCatalogueReport = {
      ...baseReport,
      durationMs: Math.max(1, Date.now() - startedMs),
      aiBriefing: briefing.text,
      aiBriefingModel: briefing.model,
    };

    managerState.lastScanAt = nowIso;
    managerState.lastKnownEpisodeIds = currentVideoIds.slice(0, 10000);
    managerState.lastKnownAnimeIds = Array.from(
      new Set(allEpisodes.map((e) => e.seriesRootId ?? e.anilistId))
    );
    managerState.lastKnownSeasonKeys = Array.from(
      new Set(allEpisodes.map((e) => `${e.seriesRootId ?? e.anilistId}:s${e.seasonNumber}`))
    );
    managerState.issues = combinedIssues;
    managerState.reports.unshift(fullReport);
    managerState.reports = managerState.reports.slice(0, 40);
    saveManagerStateToDisk();

    recordSenpaiActivity({
      kind: 'automatic_scan',
      status: summaryCounts.brokenVideosNeedingAttention > 0 || summaryCounts.failedSyncs > 0 ? 'warning' : 'success',
      title: `Catalogue scan completed (${trigger.replace(/_/g, ' ')})`,
      details: `Scanned ${inspection.stats.totalEpisodes} episodes across ${inspection.stats.totalAnime} anime. ${summaryCounts.automaticallyFixedCount} auto-fixed, ${summaryCounts.needsAdminApprovalCount} need approval, ${summaryCounts.brokenVideosNeedingAttention} broken.`,
    });

    // Emit deduplicated, category-specific live notifications across all required triggers
    if (trigger !== 'post_manual_edit') {
      const unresolved = combinedIssues.filter(
        (i) => i.disposition === 'needs_admin_approval' || i.disposition === 'waiting_verification'
      );

      const missingIssues = unresolved.filter((i) => i.category === 'missing_episode');
      if (missingIssues.length > 0) {
        const top = missingIssues[0];
        emitSenpaiAdminNotification({
          fingerprint: `scan:missing:${top.fingerprint}`,
          kind: 'missing_episodes',
          severity: 'warning',
          title: `Missing episodes detected (${missingIssues.length} series gap${missingIssues.length === 1 ? '' : 's'})`,
          message: top.title,
          reportId: fullReport.id,
          issueId: top.id,
          anilistId: top.anilistId,
          animeTitle: top.animeTitle,
          seasonNumber: top.seasonNumber,
          episodeNumber: top.episodeNumber,
        });
      }

      const dupIssues = unresolved.filter(
        (i) => i.category === 'duplicate_video_id' || i.category === 'duplicate_episode_slot'
      );
      if (dupIssues.length > 0) {
        const top = dupIssues[0];
        emitSenpaiAdminNotification({
          fingerprint: `scan:dup:${top.fingerprint}`,
          kind: 'duplicate_detected',
          severity: 'warning',
          title: `Duplicate videos detected (${dupIssues.length})`,
          message: top.title,
          reportId: fullReport.id,
          issueId: top.id,
          anilistId: top.anilistId,
          animeTitle: top.animeTitle,
          seasonNumber: top.seasonNumber,
          episodeNumber: top.episodeNumber,
        });
      }

      const seqIssues = unresolved.filter(
        (i) => i.category === 'incorrect_numbering' || i.category === 'wrong_season'
      );
      if (seqIssues.length > 0) {
        const top = seqIssues[0];
        emitSenpaiAdminNotification({
          fingerprint: `scan:seq:${top.fingerprint}`,
          kind: 'sequence_error',
          severity: 'warning',
          title: `Episode sequence issue found (${seqIssues.length})`,
          message: top.title,
          reportId: fullReport.id,
          issueId: top.id,
          anilistId: top.anilistId,
          animeTitle: top.animeTitle,
          seasonNumber: top.seasonNumber,
          episodeNumber: top.episodeNumber,
        });
      }

      const brokenIssues = unresolved.filter(
        (i) => i.category === 'broken_video' || i.category === 'embed_disabled'
      );
      if (brokenIssues.length > 0) {
        const top = brokenIssues[0];
        emitSenpaiAdminNotification({
          fingerprint: `scan:broken:${top.fingerprint}`,
          kind: 'broken_link',
          severity: 'error',
          urgent: true,
          title: `Broken playback links detected (${brokenIssues.length})`,
          message: top.title,
          reportId: fullReport.id,
          issueId: top.id,
          anilistId: top.anilistId,
          animeTitle: top.animeTitle,
          seasonNumber: top.seasonNumber,
          episodeNumber: top.episodeNumber,
        });
      }

      const syncFailIssues = unresolved.filter((i) => i.category === 'failed_sync');
      if (syncFailIssues.length > 0) {
        const top = syncFailIssues[0];
        emitSenpaiAdminNotification({
          fingerprint: `scan:syncfail:${top.fingerprint}`,
          kind: 'sync_failed',
          severity: 'error',
          urgent: true,
          title: `Automatic YouTube sync failed`,
          message: top.title,
          reportId: fullReport.id,
          issueId: top.id,
        });
      }

      if (summaryCounts.needsAdminApprovalCount > 0) {
        const firstApproval = combinedIssues.find((i) => i.disposition === 'needs_admin_approval');
        if (firstApproval) {
          emitSenpaiAdminNotification({
            fingerprint: `scan:approval:${firstApproval.fingerprint}:${summaryCounts.needsAdminApprovalCount}`,
            kind: 'needs_approval',
            severity: 'warning',
            title: `Admin approval required (${summaryCounts.needsAdminApprovalCount} item${summaryCounts.needsAdminApprovalCount === 1 ? '' : 's'})`,
            message: firstApproval.title,
            reportId: fullReport.id,
            issueId: firstApproval.id,
            anilistId: firstApproval.anilistId,
            animeTitle: firstApproval.animeTitle,
            seasonNumber: firstApproval.seasonNumber,
          });
        }
      }

      if (unresolved.length > 0) {
        recordSenpaiActivity({
          kind: 'problem_detected',
          status: brokenIssues.length > 0 || syncFailIssues.length > 0 ? 'error' : 'warning',
          title: `Detected ${unresolved.length} unresolved catalogue item${unresolved.length === 1 ? '' : 's'}`,
          details: unresolved
            .slice(0, 2)
            .map((u) => u.title)
            .join(' · '),
          anilistId: unresolved[0].anilistId,
          animeTitle: unresolved[0].animeTitle,
          seasonNumber: unresolved[0].seasonNumber,
          issueId: unresolved[0].id,
        });
      }
    }

    broadcastSenpaiRealtimeEvent('state_updated');

    return {
      report: fullReport,
      repairsExecuted,
      dashboard: getSenpaiManagerDashboardSnapshot(),
    };
  } finally {
    scanInProgress = false;
  }
}

// ============================================================================
// DASHBOARD SNAPSHOT & ADMIN CHAT SUMMARY
// ============================================================================

function computeHealthScore(issues: SenpaiIssueRecord[]): number {
  let score = 100;
  for (const iss of issues) {
    if (iss.disposition === 'automatically_fixed' || iss.disposition === 'not_a_problem') continue;
    if (iss.severity === 'critical') score -= 18;
    else if (iss.severity === 'high') score -= 9;
    else if (iss.severity === 'medium') score -= 4;
    else score -= 1;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function getSenpaiManagerDashboardSnapshot(): SenpaiManagerDashboardSnapshot {
  const issues = managerState.issues;
  const unreadNotificationCount = managerState.notifications.filter((n) => !n.read).length;
  const urgentNotificationCount = computeUrgentUnreadCount();
  const openWatchErrors = managerState.watchErrors.filter((e) => !e.resolved).length;

  return {
    healthScore: computeHealthScore(issues),
    lastScanAt: managerState.lastScanAt,
    nextScheduledScanAt,
    scanInProgress,
    scanIntervalHours: managerState.scanIntervalHours,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    unreadNotificationCount,
    urgentNotificationCount,
    counts: {
      automaticallyFixed: issues.filter((i) => i.disposition === 'automatically_fixed').length,
      needsAdminApproval: issues.filter((i) => i.disposition === 'needs_admin_approval').length,
      waitingVerification: issues.filter((i) => i.disposition === 'waiting_verification').length,
      notAProblem: issues.filter((i) => i.disposition === 'not_a_problem').length,
      totalRepairs: managerState.repairs.length,
      undoableRepairs: managerState.repairs.filter((r) => r.canUndo && !r.undone).length,
      openWatchErrors,
    },
    latestReport: managerState.reports[0] || null,
    reports: managerState.reports.slice(0, 15),
    issues: issues.slice(0, 250),
    repairs: managerState.repairs.slice(0, 80),
    notifications: managerState.notifications.slice(0, 80),
    activityHistory: managerState.activityHistory.slice(0, 120),
    expectedSeasonCounts: managerState.expectedSeasonCounts,
    watchErrors: managerState.watchErrors.slice(0, 50),
  };
}

/**
 * Compact admin-only summary exposed ONLY when `input.isAdmin === true` in SENPAI chat.
 */
export function getSenpaiAdminHealthSummaryForChat(): Record<string, unknown> {
  const dash = getSenpaiManagerDashboardSnapshot();
  return {
    healthScore: dash.healthScore,
    lastScanAt: dash.lastScanAt,
    unreadNotificationCount: dash.unreadNotificationCount,
    counts: dash.counts,
    latestReport: dash.latestReport
      ? {
          createdAt: dash.latestReport.createdAt,
          catalogueStats: dash.latestReport.catalogueStats,
          summaryCounts: dash.latestReport.summaryCounts,
          aiBriefing: dash.latestReport.aiBriefing,
        }
      : null,
    topItemsNeedingAdminApproval: dash.issues
      .filter((i) => i.disposition === 'needs_admin_approval')
      .slice(0, 8)
      .map((i) => ({
        category: i.category,
        title: i.title,
        animeTitle: i.animeTitle,
        seasonNumber: i.seasonNumber,
        episodeNumber: i.episodeNumber,
        recommendation: i.recommendation,
      })),
    recentNotifications: dash.notifications.slice(0, 5).map((n) => ({
      kind: n.kind,
      title: n.title,
      read: n.read,
      createdAt: n.createdAt,
    })),
  };
}

// ============================================================================
// LIFECYCLE EVENT LISTENERS & SCHEDULED BACKGROUND SCANNER
// ============================================================================

export function startSenpaiManagerAutomation(): void {
  if (initialized) return;
  initialized = true;

  // Hook into real Watch events (sync jobs, manual edits, playlist imports, recovered videos)
  registerWatchLifecycleListener((event) => {
    if (event.type === 'sync_completed') {
      const { job, newlyPublishedEpisodes } = event;
      if (job.status === 'failed' || job.errors.length > 0) {
        emitSenpaiAdminNotification({
          kind: 'sync_failed',
          severity: 'error',
          title: `YouTube sync ${job.status} (${job.mode})`,
          message: job.errors.slice(0, 2).join(' · ') || 'Check distributor health in Admin Dashboard.',
        });
      }

      if (newlyPublishedEpisodes.length > 0) {
        const knownAnime = new Set(managerState.lastKnownAnimeIds);
        const knownSeasons = new Set(managerState.lastKnownSeasonKeys);
        const newAnimeTitles = new Set<string>();
        const newSeasonLabels = new Set<string>();

        for (const ep of newlyPublishedEpisodes) {
          const rootId = ep.seriesRootId ?? ep.anilistId;
          const sKey = `${rootId}:s${ep.seasonNumber}`;
          if (knownAnime.size > 0 && !knownAnime.has(rootId)) {
            newAnimeTitles.add(ep.animeTitle);
          } else if (knownSeasons.size > 0 && !knownSeasons.has(sKey)) {
            newSeasonLabels.add(`${ep.animeTitle} Season ${ep.seasonNumber}`);
          }
        }

        if (newAnimeTitles.size > 0) {
          emitSenpaiAdminNotification({
            kind: 'new_anime',
            severity: 'success',
            title: `New anime discovered: ${Array.from(newAnimeTitles).slice(0, 2).join(', ')}`,
            message: `${newlyPublishedEpisodes.length} new verified episode(s) published automatically.`,
            anilistId: newlyPublishedEpisodes[0].seriesRootId ?? newlyPublishedEpisodes[0].anilistId,
            animeTitle: newlyPublishedEpisodes[0].animeTitle,
            seasonNumber: newlyPublishedEpisodes[0].seasonNumber,
          });
        }
        if (newSeasonLabels.size > 0) {
          emitSenpaiAdminNotification({
            kind: 'new_season',
            severity: 'success',
            title: `New season detected: ${Array.from(newSeasonLabels).slice(0, 2).join(', ')}`,
            message: `Verified episodes are now live in ANIKORA WATCH.`,
            anilistId: newlyPublishedEpisodes[0].seriesRootId ?? newlyPublishedEpisodes[0].anilistId,
            animeTitle: newlyPublishedEpisodes[0].animeTitle,
            seasonNumber: newlyPublishedEpisodes[0].seasonNumber,
          });
        }
        emitSenpaiAdminNotification({
          kind: 'new_episodes',
          severity: 'info',
          title: `${newlyPublishedEpisodes.length} new official episode(s) became available`,
          message: newlyPublishedEpisodes
            .slice(0, 3)
            .map((e) => `${e.animeTitle} S${e.seasonNumber} E${e.episodeNumber} (${e.language})`)
            .join(', '),
          anilistId: newlyPublishedEpisodes[0].seriesRootId ?? newlyPublishedEpisodes[0].anilistId,
          animeTitle: newlyPublishedEpisodes[0].animeTitle,
          seasonNumber: newlyPublishedEpisodes[0].seasonNumber,
        });
      }

      // Trigger a lightweight post-sync scan (without burning Gemini tokens unless needed)
      void runSenpaiCatalogueScan({
        trigger: 'post_sync',
        autoRepairSafe: true,
        recheckBroken: false,
        useAiBriefing: false,
      }).catch(() => {
        // Non-fatal
      });
    } else if (event.type === 'episode_recovered') {
      const ep = event.episode;
      emitSenpaiAdminNotification({
        kind: 'episode_recovered',
        severity: 'success',
        title: `Previously unavailable episode is playable again: ${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`,
        message: `${ep.providerName} (${ep.language}) passed live verification and is now watchable.`,
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
      });
    } else if (event.type === 'manual_episode_saved' && event.isNew) {
      const ep = event.episode;
      emitSenpaiAdminNotification({
        kind: 'new_upload',
        severity: 'info',
        title: `Manual episode added: ${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`,
        message: `Locked ${ep.language} edition on ${ep.providerName} (${ep.youtubeVideoId}).`,
        anilistId: ep.seriesRootId ?? ep.anilistId,
        animeTitle: ep.animeTitle,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
      });
    } else if (event.type === 'playlist_batch_imported' && event.result.importedCount > 0) {
      const first = event.result.episodes[0];
      emitSenpaiAdminNotification({
        kind: 'new_episodes',
        severity: 'success',
        title: `Playlist imported: ${event.result.importedCount} episode(s) added`,
        message: first
          ? `${first.animeTitle} Season ${first.seasonNumber} (${event.result.skippedDuplicateCount} duplicates skipped).`
          : `${event.result.importedCount} episodes added.`,
        anilistId: first?.seriesRootId ?? first?.anilistId,
        animeTitle: first?.animeTitle,
        seasonNumber: first?.seasonNumber,
      });
    }
  });

  // Run an initial deterministic baseline scan on boot if no report exists yet (zero Gemini tokens on boot!)
  if (managerState.reports.length === 0) {
    void runSenpaiCatalogueScan({
      trigger: 'scheduled',
      autoRepairSafe: false,
      recheckBroken: false,
      useAiBriefing: false,
    }).catch(() => {
      // Ignore boot scan failure
    });
  }

  // Schedule periodic background catalogue scans
  const intervalMs = managerState.scanIntervalHours * 60 * 60 * 1000;
  nextScheduledScanAt = new Date(Date.now() + intervalMs).toISOString();
  if (scanTimer) clearInterval(scanTimer);
  scanTimer = setInterval(() => {
    nextScheduledScanAt = new Date(Date.now() + intervalMs).toISOString();
    void runSenpaiCatalogueScan({
      trigger: 'scheduled',
      autoRepairSafe: true,
      recheckBroken: true,
      useAiBriefing: true,
    }).catch(() => {
      // Keep scheduler alive
    });
  }, intervalMs);
  scanTimer.unref?.();

  console.log(
    `[SENPAI AI Manager] Ready (interval=${managerState.scanIntervalHours}h, storage=${storageMode}, reports=${managerState.reports.length}, repairs=${managerState.repairs.length}, unreadNotifications=${managerState.notifications.filter((n) => !n.read).length})`
  );
}
