export type WatchAvailabilityFilter = 'all' | 'available' | 'unavailable';

export type WatchProviderFilter =
  | 'all'
  | 'muse-india'
  | 'ani-one-india'
  | 'muse-asia'
  | 'ani-one-asia'
  | 'other';

export type WatchLanguageOption =
  | 'Hindi'
  | 'English'
  | 'Japanese'
  | 'Tamil'
  | 'Telugu'
  | 'Other';

export type WatchLanguageFilter =
  | 'all'
  | 'Hindi'
  | 'English'
  | 'Japanese'
  | 'Tamil'
  | 'Telugu'
  | 'Other';

export type WatchRegionFilter = 'IN' | 'OTHER';

export type WatchAccessType = 'free' | 'paid';

export type WatchAccessFilter = 'all' | WatchAccessType;

export type DistributorVerificationLevel =
  | 'discovered'
  | 'channel_verified'
  | 'rights_verified'
  | 'approved';

export type DistributorHealthStatus = 'healthy' | 'degraded' | 'error' | 'disabled';

export type EpisodeVerificationStatus =
  | 'verified'
  | 'available'
  | 'unverified'
  | 'unavailable'
  | 'temporarily_unavailable'
  | 'removed'
  | 'embed_disabled'
  | 'region_restricted'
  | 'pending_review';

export type EpisodeMatchConfidence = 'high' | 'medium' | 'low' | 'manual';

export type EpisodeEntryOrigin = 'automatic' | 'manual' | 'playlist_import';

export type DiscoveredVideoContentType =
  | 'full_episode'
  | 'trailer'
  | 'pv'
  | 'clip'
  | 'recap'
  | 'opening_ending'
  | 'shorts'
  | 'livestream'
  | 'other';

export type DiscoveryDecisionStatus =
  | 'auto_published'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'ignored_non_episode'
  | 'duplicate';

export type ProviderSyncStatusState =
  | 'idle'
  | 'in_progress'
  | 'completed'
  | 'quota_paused'
  | 'rss_limited'
  | 'error';

export interface ProviderSyncCursor {
  providerId: string;
  providerName: string;
  channelId: string;
  uploadsPlaylistId?: string | null;
  status: ProviderSyncStatusState;
  method: 'youtube-data-api' | 'youtube-rss';
  nextPageToken: string | null;
  pagesFetched: number;
  totalVideosAvailable: number | null;
  videosScannedTotal: number;
  playlistsScanned: number;
  lastSyncedAt: string | null;
  lastFullSyncCompletedAt: string | null;
  message: string;
}

export interface WatchFilterState {
  availability: WatchAvailabilityFilter;
  provider: WatchProviderFilter;
  language: WatchLanguageFilter;
  region: WatchRegionFilter;
  accessType: WatchAccessFilter;
}

export interface WatchProvider {
  id: string;
  name: string;
  channelId: string; // Official YouTube channel ID (UC...)
  channelHandle: string; // e.g. @MuseIndiaChannel
  channelUrl: string;
  officialWebsite?: string;
  category: 'muse-india' | 'ani-one-india' | 'muse-asia' | 'ani-one-asia' | 'other';
  supportedRegions: string[]; // ISO-3166 alpha-2 codes or 'GLOBAL'
  supportedLanguages?: WatchLanguageOption[];
  knownPlaylistIds?: string[]; // Verified official YouTube series playlists (PL...)
  verifiedOfficial: boolean;
  verificationLevel?: DistributorVerificationLevel;
  rightsVerified?: boolean;
  healthStatus?: DistributorHealthStatus;
  enabled?: boolean;
  lastCheckedAt?: string;
  verifiedAt: string;
  notes?: string;
  source: 'bundled' | 'server' | 'firestore';
}

export interface WatchEpisodeRecord {
  id: string;
  anilistId: number;
  seriesRootId?: number; // Canonical Season 1 / Franchise root AniList ID for multi-season grouping
  animeTitle: string;
  providerId: string;
  providerName: string;
  channelId: string;
  youtubeVideoId: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  description?: string;
  thumbnailUrl?: string;
  publishedAt?: string;
  durationSeconds?: number | null;
  viewCount?: number | null;
  likeCount?: number | null;
  playlistId?: string;
  playlistTitle?: string;
  language: WatchLanguageOption;
  subtitles?: string; // e.g. 'English Subtitles', 'None (Hindi Dub)'
  regions: string[]; // e.g. ['IN'], ['IN', 'BD', 'NP'], ['GLOBAL']
  availabilityType: WatchAccessType;
  verificationStatus: EpisodeVerificationStatus;
  lastVerifiedAt: string;
  embeddable: boolean;
  published?: boolean;
  matchConfidence?: EpisodeMatchConfidence;
  matchReasoning?: string;
  contentType?: DiscoveredVideoContentType;
  providerType?: 'youtube' | 'external_sdk';
  entryOrigin?: EpisodeEntryOrigin;
  adminLocked?: boolean;
  source: 'bundled' | 'server' | 'firestore';
}

export interface DiscoveredVideoRecord {
  id: string;
  videoId: string;
  channelId: string;
  distributorId: string;
  distributorName: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnailUrl: string;
  durationSeconds?: number | null;
  viewCount?: number | null;
  likeCount?: number | null;
  playlistId?: string;
  playlistTitle?: string;
  discoveryMethod: 'youtube-data-api' | 'youtube-rss';
  contentType: DiscoveredVideoContentType;
  isEpisodeCandidate: boolean;
  parsedAnimeQuery: string | null;
  matchedAnilistId: number | null;
  matchedSeriesRootId?: number | null;
  matchedAnimeTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  language: WatchLanguageOption;
  subtitles: string;
  regions: string[];
  confidence: EpisodeMatchConfidence;
  reasoning: string;
  verificationStatus: EpisodeVerificationStatus;
  embeddable: boolean;
  autoPublishEligible: boolean;
  autoPublishBlockReasons: string[];
  decision: DiscoveryDecisionStatus;
  discoveredAt: string;
  updatedAt: string;
}

export interface WatchSyncJobRecord {
  id: string;
  trigger: 'scheduled' | 'manual' | 'cron';
  mode?: 'incremental' | 'full_backfill' | 'resume';
  startedAt: string;
  finishedAt: string;
  status: 'success' | 'partial' | 'quota_paused' | 'failed';
  discoveryMethod: 'youtube-data-api' | 'youtube-rss' | 'mixed';
  channelsChecked: number;
  pagesFetched?: number;
  playlistsScanned?: number;
  videosScanned: number;
  newVideosFound: number;
  autoPublishedCount: number;
  queuedForReviewCount: number;
  ignoredNonEpisodeCount: number;
  lowConfidenceCount: number;
  duplicateSkippedCount: number;
  hasMorePages?: boolean;
  errors: string[];
}

export interface WatchSchedulerConfig {
  enabled: boolean;
  intervalHours: number; // 6–12h recommended
  autoPublishHighConfidence: boolean;
  maxVideosPerChannel: number;
  maxPagesPerSync?: number; // Pagination batch size for YouTube Data API v3 (default 10 pages = 500/run, resumable)
}

export interface WatchAdminDashboardData {
  kpis: {
    totalPlayableAnime: number;
    approvedDistributors: number;
    totalDistributors: number;
    discoveredVideos: number;
    verifiedAutoEpisodes: number;
    pendingApproval: number;
    unmatchedOrLowConfidence: number;
    ignoredNonEpisodes: number;
    unavailableEpisodes: number;
    recentFailures: number;
    manualEpisodes?: number;
    playlistImportedEpisodes?: number;
  };
  scheduler: {
    config: WatchSchedulerConfig;
    isRunning: boolean;
    lastSyncAt: string | null;
    nextScheduledSyncAt: string | null;
    lastRecheckAt: string | null;
  };
  integrations: {
    youtubeDataApiConfigured: boolean;
    geminiMatchingConfigured: boolean;
    cronSecretConfigured: boolean;
    discoveryMode: 'youtube-data-api' | 'youtube-rss-fallback';
    storageMode: 'file-persisted' | 'memory-fallback';
  };
  syncCursors: ProviderSyncCursor[];
  distributors: WatchProvider[];
  autoPublishedEpisodes: WatchEpisodeRecord[];
  manualEpisodes?: WatchEpisodeRecord[];
  discoveries: DiscoveredVideoRecord[];
  syncLogs: WatchSyncJobRecord[];
}

export interface ResolvedYouTubeVideoMetadata {
  videoId: string;
  watchUrl: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  publishedAt: string | null;
  durationSeconds: number | null;
  viewCount: number | null;
  channelId: string | null;
  channelTitle: string | null;
  authorUrl: string | null;
  reachable: boolean;
  embeddable: boolean;
  verificationStatus: EpisodeVerificationStatus;
  verificationMessage: string;
  method: 'youtube-data-api' | 'youtube-oembed';
  detectedProviderId: string | null;
  detectedProviderName: string | null;
  detectedLanguage: WatchLanguageOption;
  detectedSubtitles: string;
  detectedSeasonNumber: number | null;
  detectedEpisodeNumber: number | null;
  detectedEpisodeTitle: string | null;
  needsLanguageConfirmation: boolean;
  needsProviderConfirmation: boolean;
  contentType: DiscoveredVideoContentType;
  isEpisodeCandidate: boolean;
  contentWarning: string | null;
  duplicateCheck: {
    videoIdExists: boolean;
    existingEpisodeId?: string;
    existingAnimeTitle?: string;
    existingSeasonNumber?: number;
    existingEpisodeNumber?: number;
    existingLanguage?: WatchLanguageOption;
    existingProviderName?: string;
    existingOrigin?: EpisodeEntryOrigin;
  };
}

export type PlaylistPreviewItemStatus =
  | 'ready'
  | 'already_exists'
  | 'possible_duplicate'
  | 'non_episode'
  | 'unavailable'
  | 'channel_supplement';

export interface PlaylistImportPreviewItem {
  videoId: string;
  title: string;
  thumbnailUrl: string;
  publishedAt: string;
  durationSeconds: number | null;
  viewCount: number | null;
  channelId: string;
  channelTitle: string;
  providerId: string;
  providerName: string;
  seasonNumber: number;
  episodeNumber: number | null;
  episodeTitle: string;
  language: WatchLanguageOption;
  subtitles: string;
  needsLanguageConfirmation: boolean;
  reachable: boolean;
  embeddable: boolean;
  verificationStatus: EpisodeVerificationStatus;
  contentType: DiscoveredVideoContentType;
  status: PlaylistPreviewItemStatus;
  statusReason: string;
  selectedByDefault: boolean;
  fromChannelSupplement?: boolean;
  existingConflict?: {
    episodeId: string;
    videoId: string;
    animeTitle: string;
    seasonNumber: number;
    episodeNumber: number;
    language: WatchLanguageOption;
    providerName: string;
    entryOrigin: EpisodeEntryOrigin;
  };
}

export interface PlaylistImportPreviewResponse {
  playlistId: string;
  playlistTitle: string;
  method: 'youtube-data-api' | 'youtube-rss';
  pagesFetched: number;
  totalItemsFetched: number;
  hasMorePages: boolean;
  quotaExceeded: boolean;
  detectedProviderId: string | null;
  detectedProviderName: string | null;
  supplementedCount: number;
  items: PlaylistImportPreviewItem[];
  warning?: string;
}

export interface ManualBatchImportResult {
  importedCount: number;
  skippedDuplicateCount: number;
  flaggedConflictCount: number;
  episodes: WatchEpisodeRecord[];
  skippedVideoIds: string[];
  conflictMessages: string[];
}

export interface WatchBadgeInfo {
  label: string;
  tone: 'orange' | 'cyan' | 'violet' | 'emerald';
}

export interface AnimeWatchSummary {
  anilistId: number;
  isPlayable: boolean;
  episodeCount: number;
  seasons: number[];
  providers: { id: string; name: string; category: WatchProvider['category'] }[];
  languages: WatchLanguageOption[];
  regions: string[];
  hasFree: boolean;
  hasPaid: boolean;
  hasHindi: boolean;
  hasMultipleSources: boolean;
  badges: WatchBadgeInfo[];
}

export interface WatchHistoryEntry {
  anilistId: number;
  animeTitle: string;
  coverImageUrl: string;
  lastEpisodeId: string;
  lastSeasonNumber: number;
  lastEpisodeNumber: number;
  lastEpisodeTitle: string;
  lastProviderId: string;
  lastProviderName: string;
  lastLanguage: WatchLanguageOption;
  progressSeconds: number;
  durationSeconds: number;
  completedEpisodeIds: string[];
  updatedAtMs: number;
}

export interface WatchEpisodeReport {
  id: string;
  episodeId: string;
  anilistId: number;
  animeTitle: string;
  youtubeVideoId: string;
  providerName: string;
  reporterId: string;
  reason: 'unavailable' | 'embed_disabled' | 'region_blocked' | 'wrong_episode' | 'wrong_language';
  details: string;
  status: 'open' | 'reviewed' | 'resolved';
  createdAtMs: number;
}

export interface WatchEpisodeDiscussion {
  id: string;
  anilistId: number;
  episodeId: string;
  seasonNumber: number;
  episodeNumber: number;
  authorId: string;
  authorUsername: string;
  authorHandle: string;
  authorAvatarId: string;
  authorPhotoURL?: string;
  text: string;
  containsSpoiler: boolean;
  createdAtMs: number;
}

export interface YouTubeVerificationResult {
  videoId: string;
  reachable: boolean;
  embeddable: boolean;
  status: EpisodeVerificationStatus;
  authorName: string | null;
  authorUrl: string | null;
  title: string | null;
  thumbnailUrl: string | null;
  allowedRegions: string[] | null;
  blockedRegions: string[] | null;
  checkedAt: string;
  method: 'youtube-data-api' | 'youtube-oembed';
  message: string;
}

export const DEFAULT_WATCH_FILTERS: WatchFilterState = {
  availability: 'all',
  provider: 'all',
  language: 'all',
  region: 'IN',
  accessType: 'all',
};

export const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
export const YOUTUBE_CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;
export const YOUTUBE_PLAYLIST_ID_REGEX = /^(?:PL|UU)[a-zA-Z0-9_-]{14,48}$/;

export function isValidYouTubeVideoId(id: string): boolean {
  return YOUTUBE_VIDEO_ID_REGEX.test(id.trim());
}

export function isValidYouTubeChannelId(id: string): boolean {
  return YOUTUBE_CHANNEL_ID_REGEX.test(id.trim());
}

export function isValidYouTubePlaylistId(id: string): boolean {
  return YOUTUBE_PLAYLIST_ID_REGEX.test(id.trim());
}

/**
 * Extracts a validated YouTube playlist ID (`PL...` or `UU...`) from either a raw ID
 * or an official YouTube playlist/watch URL (`youtube.com/playlist?list=...`).
 */
export function extractYouTubePlaylistId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_PLAYLIST_ID_REGEX.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'www.youtu.be'
    ) {
      const listParam = parsed.searchParams.get('list')?.trim() || '';
      if (YOUTUBE_PLAYLIST_ID_REGEX.test(listParam)) return listParam;
    }
  } catch {
    // Fall through
  }
  return null;
}

/**
 * Extracts a validated 11-character YouTube video ID from either a raw ID or an official
 * YouTube URL (`watch?v=...`, `youtu.be/...`, `embed/...`, `shorts/...`).
 */
export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_VIDEO_ID_REGEX.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return YOUTUBE_VIDEO_ID_REGEX.test(seg) ? seg : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'www.youtube-nocookie.com'
    ) {
      const vParam = parsed.searchParams.get('v')?.trim() || '';
      if (YOUTUBE_VIDEO_ID_REGEX.test(vParam)) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
        return YOUTUBE_VIDEO_ID_REGEX.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // Fall through
  }
  return null;
}

export function getSafeYouTubeWatchUrl(videoId: string): string | null {
  const trimmed = videoId.trim();
  if (!isValidYouTubeVideoId(trimmed)) return null;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(trimmed)}`;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  const trimmed = videoId.trim();
  if (!isValidYouTubeVideoId(trimmed)) return '';
  return `https://i.ytimg.com/vi/${encodeURIComponent(trimmed)}/hqdefault.jpg`;
}

export function isProviderApproved(provider: WatchProvider): boolean {
  if (provider.enabled === false) return false;
  if (provider.healthStatus === 'disabled') return false;
  if (provider.verificationLevel) {
    return provider.verificationLevel === 'approved';
  }
  return provider.verifiedOfficial === true;
}

export function episodeMatchesRegion(regions: string[], regionFilter: WatchRegionFilter): boolean {
  const normalized = regions.map((r) => r.toUpperCase());
  if (regionFilter === 'IN') {
    return normalized.includes('IN') || normalized.includes('GLOBAL');
  }
  // 'OTHER': available in at least one supported region outside India (or GLOBAL)
  return normalized.includes('GLOBAL') || normalized.some((r) => r !== 'IN');
}

export function episodeMatchesLanguage(
  language: WatchLanguageOption,
  languageFilter: WatchLanguageFilter
): boolean {
  if (languageFilter === 'all') return true;
  if (languageFilter === 'Other') {
    return (
      language !== 'Hindi' &&
      language !== 'English' &&
      language !== 'Japanese' &&
      language !== 'Tamil' &&
      language !== 'Telugu'
    );
  }
  return language === languageFilter;
}

export function formatEpisodeDuration(seconds?: number | null): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatCompactViews(views?: number | null): string | null {
  if (typeof views !== 'number' || !Number.isFinite(views) || views <= 0) return null;
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M`;
  if (views >= 1_000) return `${(views / 1_000).toFixed(1)}K`;
  return String(Math.floor(views));
}

export function isEpisodePlayableRecord(ep: WatchEpisodeRecord): boolean {
  const statusOk = ep.verificationStatus === 'verified' || ep.verificationStatus === 'available';
  const isPublished = ep.published !== false;
  return statusOk && isPublished && ep.embeddable === true && isValidYouTubeVideoId(ep.youtubeVideoId);
}
