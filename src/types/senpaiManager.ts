import type { WatchEpisodeRecord, WatchLanguageOption } from './watch.ts';

export type SenpaiIssueCategory =
  | 'missing_episode'
  | 'duplicate_video_id'
  | 'duplicate_episode_slot'
  | 'incorrect_numbering'
  | 'wrong_season'
  | 'missing_season'
  | 'missing_language'
  | 'broken_video'
  | 'embed_disabled'
  | 'broken_thumbnail'
  | 'incomplete_playlist'
  | 'failed_sync'
  | 'db_inconsistency'
  | 'watch_app_error';

export type SenpaiIssueSeverity = 'low' | 'medium' | 'high' | 'critical';

/**
 * Every scanned issue is placed in one of four explicit buckets so admins
 * immediately see what Senpai fixed, what needs their decision, what is
 * pending live re-verification, and what is genuinely NOT a problem
 * (e.g., episodes not yet licensed or officially published).
 */
export type SenpaiIssueDisposition =
  | 'automatically_fixed'
  | 'needs_admin_approval'
  | 'waiting_verification'
  | 'not_a_problem';

export type SenpaiRepairActionType =
  | 'reorder_episodes'
  | 'fix_metadata'
  | 'deduplicate_reference'
  | 'fix_confident_season'
  | 'reconcile_hybrid'
  | 'recheck_unavailable'
  | 'retry_failed_sync'
  | 'approve_suggested_fix';

export interface SenpaiIssueRecord {
  id: string;
  fingerprint: string;
  category: SenpaiIssueCategory;
  severity: SenpaiIssueSeverity;
  disposition: SenpaiIssueDisposition;
  title: string;
  description: string;
  recommendation: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeId?: string;
  youtubeVideoId?: string;
  providerId?: string;
  providerName?: string;
  language?: WatchLanguageOption;
  /** Whether Senpai is allowed to repair this automatically without admin approval. */
  safeAutoRepairable: boolean;
  suggestedActionType?: SenpaiRepairActionType;
  /** Structured details for inspection / approval UI (never arbitrary code). */
  metadata?: Record<string, string | number | boolean | null>;
  detectedAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  repairRecordId?: string | null;
}

export interface SenpaiEpisodeSnapshot {
  bucket: 'auto' | 'manual';
  episodes: WatchEpisodeRecord[];
}

export interface SenpaiRepairRecord {
  id: string;
  timestamp: string;
  triggeredBy: 'auto_scan' | 'admin_auto_repair' | 'admin_approval';
  actionType: SenpaiRepairActionType;
  issueId?: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeId?: string;
  youtubeVideoId?: string;
  summary: string;
  beforeSummary: string;
  afterSummary: string;
  /** Exact snapshots used for lossless 1-click Undo. */
  beforeSnapshot: {
    autoEpisodes?: WatchEpisodeRecord[];
    manualEpisodes?: WatchEpisodeRecord[];
    removedAutoEpisodes?: WatchEpisodeRecord[];
    removedManualEpisodes?: WatchEpisodeRecord[];
    patchedAutoEpisodes?: WatchEpisodeRecord[];
    patchedManualEpisodes?: WatchEpisodeRecord[];
    wasReordered?: boolean;
  };
  afterSnapshot: {
    affectedEpisodeIds: string[];
    affectedVideoIds: string[];
    notes?: string;
  };
  canUndo: boolean;
  undone: boolean;
  undoneAt?: string | null;
}

export interface SenpaiCatalogueReport {
  id: string;
  createdAt: string;
  trigger: 'scheduled' | 'manual' | 'post_sync' | 'post_manual_edit';
  durationMs: number;
  catalogueStats: {
    totalAnime: number;
    totalSeasons: number;
    totalEpisodes: number;
    playableEpisodes: number;
    unavailableEpisodes: number;
    manualEpisodes: number;
    automaticEpisodes: number;
    bundledEpisodes: number;
  };
  summaryCounts: {
    newEpisodesDiscoveredSinceLastReport: number;
    missingEpisodesIdentified: number;
    duplicateReferencesDetected: number;
    incorrectSequencesCorrected: number;
    brokenVideosNeedingAttention: number;
    failedSyncs: number;
    watchAppErrors: number;
    automaticallyFixedCount: number;
    needsAdminApprovalCount: number;
    waitingVerificationCount: number;
    notAProblemCount: number;
  };
  /** Concise executive summary (generated via Gemini on compact report stats, or deterministic fallback). */
  aiBriefing: string;
  aiBriefingModel?: string | null;
  issueIds: string[];
  repairIds: string[];
}

export type SenpaiNotificationKind =
  | 'new_upload'
  | 'new_anime'
  | 'new_season'
  | 'new_episodes'
  | 'episode_recovered'
  | 'missing_episodes'
  | 'duplicate_detected'
  | 'sequence_error'
  | 'broken_link'
  | 'sync_failed'
  | 'repair_completed'
  | 'repair_undone'
  | 'needs_approval';

export interface SenpaiAdminNotification {
  id: string;
  /** Deduplication key so unresolved issues do not spam repeated alerts. */
  fingerprint?: string;
  kind: SenpaiNotificationKind;
  severity: 'info' | 'success' | 'warning' | 'error';
  /** True for critical/urgent alerts (broken links, failed syncs, playback errors, high-severity blockers). */
  urgent?: boolean;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  readAt?: string | null;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  issueId?: string;
  repairId?: string;
  reportId?: string;
}

export type SenpaiActivityKind =
  | 'admin_command'
  | 'automatic_scan'
  | 'problem_detected'
  | 'automatic_repair'
  | 'admin_approved_change'
  | 'failed_repair'
  | 'undo_operation';

export interface SenpaiActivityEntry {
  id: string;
  timestamp: string;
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
  undone?: boolean;
}

export interface SenpaiAdminCommandAction {
  tool: string;
  label: string;
  status: 'executed' | 'needs_confirmation' | 'error';
  summary: string;
  repairId?: string;
  canUndo?: boolean;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  affectedCount?: number;
}

export interface SenpaiPendingConfirmation {
  id: string;
  actionType:
    | 'delete_episode'
    | 'replace_video_url'
    | 'override_admin_locked'
    | 'full_backfill_sync'
    | 'undo_repair'
    | 'bulk_destructive';
  title: string;
  description: string;
  riskLevel: 'medium' | 'high';
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeId?: string;
  repairId?: string;
  providerId?: string;
  createdAt: string;
  expiresAt: string;
}

export interface SenpaiAdminCommandResponse {
  reply: string;
  model: string | null;
  actionsExecuted: SenpaiAdminCommandAction[];
  pendingConfirmation: SenpaiPendingConfirmation | null;
  dashboard: SenpaiManagerDashboardSnapshot;
}

export interface SenpaiRealtimeEvent {
  type: 'connected' | 'state_updated' | 'notification';
  timestamp: string;
  healthScore: number;
  unreadNotificationCount: number;
  urgentNotificationCount: number;
  needsAdminApprovalCount: number;
  scanInProgress: boolean;
  latestNotification?: SenpaiAdminNotification | null;
  latestActivity?: SenpaiActivityEntry | null;
}

export interface SenpaiExpectedSeasonCount {
  key: string; // `${anilistId}:s${seasonNumber}`
  anilistId: number;
  animeTitle: string;
  seasonNumber: number;
  expectedEpisodes: number;
  note?: string;
  updatedAt: string;
}

export interface SenpaiWatchErrorRecord {
  id: string;
  timestamp: string;
  code: string;
  message: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeId?: string;
  youtubeVideoId?: string;
  providerName?: string;
  resolved: boolean;
}

export interface SenpaiManagerDashboardSnapshot {
  healthScore: number; // 0-100 deterministic health score
  lastScanAt: string | null;
  nextScheduledScanAt: string | null;
  scanInProgress: boolean;
  scanIntervalHours: number;
  geminiConfigured: boolean;
  unreadNotificationCount: number;
  urgentNotificationCount: number;
  counts: {
    automaticallyFixed: number;
    needsAdminApproval: number;
    waitingVerification: number;
    notAProblem: number;
    totalRepairs: number;
    undoableRepairs: number;
    openWatchErrors: number;
  };
  latestReport: SenpaiCatalogueReport | null;
  reports: SenpaiCatalogueReport[];
  issues: SenpaiIssueRecord[];
  repairs: SenpaiRepairRecord[];
  notifications: SenpaiAdminNotification[];
  activityHistory: SenpaiActivityEntry[];
  expectedSeasonCounts: SenpaiExpectedSeasonCount[];
  watchErrors: SenpaiWatchErrorRecord[];
}
