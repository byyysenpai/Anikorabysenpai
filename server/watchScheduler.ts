import fs from 'node:fs';
import path from 'node:path';
import type {
  DiscoveredVideoRecord,
  DistributorHealthStatus,
  DistributorVerificationLevel,
  EpisodeEntryOrigin,
  ManualBatchImportResult,
  PlaylistImportPreviewItem,
  PlaylistImportPreviewResponse,
  ProviderSyncCursor,
  ResolvedYouTubeVideoMetadata,
  WatchAdminDashboardData,
  WatchEpisodeRecord,
  WatchLanguageOption,
  WatchProvider,
  WatchSchedulerConfig,
  WatchSyncJobRecord,
} from '../src/types/watch.ts';
import {
  classifyYouTubeUploadContent,
  discoverChannelUploads,
  extractYouTubeVideoIdFromInput,
  fetchYouTubePlaylistPaginated,
  hasExplicitLanguageTag,
  isValidChannelId,
  isValidPlaylistId,
  matchChannelToDistributor,
  resolveSingleYouTubeVideo,
} from './watchDiscovery.ts';
import {
  isGeminiMatcherConfigured,
  matchDiscoveredVideoToAnime,
  parseDistributorVideoTitle,
} from './watchMatcher.ts';
import {
  isYouTubeDataApiConfigured,
  verifyYouTubeVideoAvailability,
} from './watchVerification.ts';

const DATA_DIR = path.resolve(process.cwd(), '.anikora-watch-data');
const STATE_FILE = path.resolve(DATA_DIR, 'watch-state.json');

const SEED_VERIFIED_AT = '2026-12-09T10:30:00Z';

// Pre-seeded live-verified official distributors (kept in sync with bundled catalogue)
const DEFAULT_DISTRIBUTORS: WatchProvider[] = [
  {
    id: 'muse-india',
    name: 'Muse India',
    channelId: 'UCYYhAzgWuxPauRXdPpLAX3Q',
    channelHandle: '@MuseIndiaChannel',
    channelUrl: 'https://www.youtube.com/@MuseIndiaChannel',
    officialWebsite: 'https://www.e-muse.com.tw/',
    category: 'muse-india',
    supportedRegions: ['IN'],
    supportedLanguages: ['Hindi', 'Japanese', 'Tamil', 'Telugu', 'English'],
    knownPlaylistIds: [
      'PLpm1VVK4UL17x8mbfPIYWRjkCTlrqEWW5', // [Hindi Dub] Classroom of the Elite (S1 & S2)
      'PLpm1VVK4UL16i-EZjQaCvu70OTtrOLkog', // [Hindi Dub] Re:ZERO -Starting Life in Another World-
    ],
    verifiedOfficial: true,
    verificationLevel: 'approved',
    rightsVerified: true,
    healthStatus: 'healthy',
    enabled: true,
    lastCheckedAt: SEED_VERIFIED_AT,
    verifiedAt: SEED_VERIFIED_AT,
    notes: 'Official Muse Communication India channel publishing licensed anime episodes for India.',
    source: 'server',
  },
  {
    id: 'ani-one-india',
    name: 'Ani-One India',
    channelId: 'UC67pLBZ_z4Gd46t6mW7uHjA',
    channelHandle: '@AniOneIN',
    channelUrl: 'https://www.youtube.com/@AniOneIN',
    officialWebsite: 'https://www.medialink.com.hk/',
    category: 'ani-one-india',
    supportedRegions: ['IN', 'BD', 'BT', 'LK', 'MV', 'NP', 'PK'],
    supportedLanguages: ['Hindi', 'Japanese', 'Tamil', 'Telugu', 'English'],
    knownPlaylistIds: [],
    verifiedOfficial: true,
    verificationLevel: 'approved',
    rightsVerified: true,
    healthStatus: 'healthy',
    enabled: true,
    lastCheckedAt: SEED_VERIFIED_AT,
    verifiedAt: SEED_VERIFIED_AT,
    notes: 'Official Medialink Ani-One India channel publishing licensed anime episodes for India and South Asia.',
    source: 'server',
  },
  {
    id: 'muse-asia',
    name: 'Muse Asia',
    channelId: 'UCGbshtvS9t-8CW11W7TooQg',
    channelHandle: '@MuseAsia',
    channelUrl: 'https://www.youtube.com/@MuseAsia',
    officialWebsite: 'https://www.e-muse.com.tw/',
    category: 'muse-asia',
    supportedRegions: ['SG', 'MY', 'PH', 'TH', 'ID', 'VN', 'BN', 'KH', 'LA', 'MM', 'IN'],
    supportedLanguages: ['Japanese', 'English'],
    knownPlaylistIds: [
      'PLwLSw1_eDZl2qyiTb5d4rLdPpMLM8gEGP', // The Detective Is Already Dead Season 2
      'PLwLSw1_eDZl3-9-2FJKBOwpaNg_K1oUoA', // Sasaki and Peeps
      'PLwLSw1_eDZl2e2Wj7kDCZ2D5DdGceUsj7', // A Certain Magical Index II
      'PLwLSw1_eDZl2VQRIahDF73hnkdPjNRYnu', // Fairy Tail (English Dub)
    ],
    verifiedOfficial: true,
    verificationLevel: 'approved',
    rightsVerified: true,
    healthStatus: 'healthy',
    enabled: true,
    lastCheckedAt: SEED_VERIFIED_AT,
    verifiedAt: SEED_VERIFIED_AT,
    notes: 'Official Muse Communication Asia channel publishing licensed simulcast and library anime.',
    source: 'server',
  },
  {
    id: 'ani-one-asia',
    name: 'Ani-One Asia',
    channelId: 'UC0wNSTMWIL3qaorLx0jie6A',
    channelHandle: '@AniOneAsia',
    channelUrl: 'https://www.youtube.com/@AniOneAsia',
    officialWebsite: 'https://www.medialink.com.hk/',
    category: 'ani-one-asia',
    supportedRegions: ['SG', 'MY', 'PH', 'TH', 'ID', 'VN', 'HK', 'TW', 'IN'],
    supportedLanguages: ['Japanese', 'English'],
    knownPlaylistIds: [
      'PLxSscENEp7Ji52rlnhyo-0mwaSDAKb69P', // Reincarnated as a Sword (Season 1 + Season 2)
    ],
    verifiedOfficial: true,
    verificationLevel: 'approved',
    rightsVerified: true,
    healthStatus: 'healthy',
    enabled: true,
    lastCheckedAt: SEED_VERIFIED_AT,
    verifiedAt: SEED_VERIFIED_AT,
    notes: 'Official Medialink Ani-One Asia channel publishing licensed anime episodes across Asia.',
    source: 'server',
  },
  {
    id: 'gundam-info',
    name: 'GundamInfo (Official)',
    channelId: 'UCejtUitnpnf8Be-v5NuDSLw',
    channelHandle: '@GundamInfo',
    channelUrl: 'https://www.youtube.com/@GundamInfo',
    officialWebsite: 'https://en.gundam.info/',
    category: 'other',
    supportedRegions: ['GLOBAL', 'IN', 'US', 'GB', 'SG', 'JP'],
    supportedLanguages: ['English', 'Japanese'],
    knownPlaylistIds: [],
    verifiedOfficial: true,
    verificationLevel: 'approved',
    rightsVerified: true,
    healthStatus: 'healthy',
    enabled: true,
    lastCheckedAt: SEED_VERIFIED_AT,
    verifiedAt: SEED_VERIFIED_AT,
    notes: 'Official Bandai Namco Filmworks / Sunrise channel publishing authorised Gundam episodes.',
    source: 'server',
  },
];

// Bundled baseline video IDs to avoid redundant re-matching of already-bundled starter episodes
const BUNDLED_VIDEO_IDS = new Set([
  'gCvm8yAf4mo', 'ncDF3dF3LwY', 'wFByv9Wb8FA', 'UMz63EusTjA', 'Ekrb5St9kn8',
  'djJCq2JmGUc', 'Ty2PUYe5sqM', 'MGzyVVF5cqU', 'So8ayDJzK4k', '6QRtcWWekx0',
  'ypmaJmzh9dw', '89wFQnwmzDM', 'r_IbVbI-h8I', '5VBtNYomTAw', 'RCNbPyOdywM',
  'NG3zQjyQaO8', 'O-DQfEgZBGo', 'XEBYI_7FcCc', 'DDMVs9ujweE', 'Uoizmqh9HXs',
  'NPsLDZoQ-CY', 'CVTdhl4aDTc', 'MTfrLrWQl88', 'ECk5X3fhWa8', 'KWxcqkVMOx4',
  'bZ8kSRlKANg', 'l7Cc66TYVjk', 'LLLxfKg6kPA', 'X46qs6wuHhE',
  // Live-verified Reincarnated as a Sword Season 2 (Ani-One India) baseline IDs
  'myeW75xMK5k', 'VX9-qr4tsp4', 'P59lgquY5rs', 'mIbEV2esrt4', 'Lq1oi31hwA4',
]);

interface PersistedWatchState {
  config: WatchSchedulerConfig;
  lastSyncAt: string | null;
  lastRecheckAt: string | null;
  syncCursors: Record<string, ProviderSyncCursor>;
  distributors: WatchProvider[];
  autoPublishedEpisodes: WatchEpisodeRecord[];
  manualEpisodes: WatchEpisodeRecord[];
  discoveries: DiscoveredVideoRecord[];
  syncLogs: WatchSyncJobRecord[];
}

const DEFAULT_CONFIG: WatchSchedulerConfig = {
  enabled: true,
  intervalHours: 6,
  autoPublishHighConfidence: true,
  maxVideosPerChannel: 50,
  maxPagesPerSync: 20, // 20 pages x 50 items = 1,000 videos per resumable batch (NO total catalogue cap!)
};

function createInitialCursor(d: WatchProvider): ProviderSyncCursor {
  const apiReady = isYouTubeDataApiConfigured();
  return {
    providerId: d.id,
    providerName: d.name,
    channelId: d.channelId,
    uploadsPlaylistId: null,
    status: apiReady ? 'idle' : 'rss_limited',
    method: apiReady ? 'youtube-data-api' : 'youtube-rss',
    nextPageToken: null,
    pagesFetched: 0,
    totalVideosAvailable: null,
    videosScannedTotal: 0,
    playlistsScanned: 0,
    lastSyncedAt: null,
    lastFullSyncCompletedAt: null,
    message: apiReady
      ? 'Ready for paginated YouTube Data API v3 sync.'
      : 'Using official YouTube Channel & Series Playlist RSS feeds. Configure YOUTUBE_DATA_API_KEY for full historical channel pagination.',
  };
}

let storageMode: 'file-persisted' | 'memory-fallback' = 'memory-fallback';
let state: PersistedWatchState = {
  config: { ...DEFAULT_CONFIG },
  lastSyncAt: null,
  lastRecheckAt: null,
  syncCursors: Object.fromEntries(DEFAULT_DISTRIBUTORS.map((d) => [d.id, createInitialCursor(d)])),
  distributors: DEFAULT_DISTRIBUTORS.map((d) => ({ ...d })),
  autoPublishedEpisodes: [],
  manualEpisodes: [],
  discoveries: [],
  syncLogs: [],
};

let syncInProgress = false;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let nextScheduledSyncAt: string | null = null;

function loadStateFromDisk(): void {
  try {
    if (!STATE_FILE.startsWith(DATA_DIR)) return;
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedWatchState>;
      if (parsed && typeof parsed === 'object') {
        const mergedDistributors = new Map<string, WatchProvider>();
        for (const d of DEFAULT_DISTRIBUTORS) mergedDistributors.set(d.id, { ...d });
        if (Array.isArray(parsed.distributors)) {
          for (const d of parsed.distributors) {
            if (d?.id && d?.channelId) {
              const seed = mergedDistributors.get(d.id);
              const mergedPlaylists = Array.from(
                new Set([...(seed?.knownPlaylistIds || []), ...(d.knownPlaylistIds || [])])
              );
              mergedDistributors.set(d.id, {
                ...seed,
                ...d,
                knownPlaylistIds: mergedPlaylists,
              });
            }
          }
        }

        const distributors = Array.from(mergedDistributors.values());
        const mergedCursors: Record<string, ProviderSyncCursor> = {};
        for (const d of distributors) {
          const saved = parsed.syncCursors?.[d.id];
          mergedCursors[d.id] = saved ? { ...createInitialCursor(d), ...saved } : createInitialCursor(d);
        }

        state = {
          config: { ...DEFAULT_CONFIG, ...(parsed.config || {}) },
          lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
          lastRecheckAt: typeof parsed.lastRecheckAt === 'string' ? parsed.lastRecheckAt : null,
          syncCursors: mergedCursors,
          distributors,
          // NO arbitrary 500 or 807 episode cap — keep full verified catalogue
          autoPublishedEpisodes: Array.isArray(parsed.autoPublishedEpisodes)
            ? parsed.autoPublishedEpisodes.map((ep) => ({
                ...ep,
                entryOrigin: ep.entryOrigin || 'automatic',
                adminLocked: ep.adminLocked === true,
              }))
            : [],
          manualEpisodes: Array.isArray(parsed.manualEpisodes)
            ? parsed.manualEpisodes.map((ep) => ({
                ...ep,
                entryOrigin: ep.entryOrigin || 'manual',
                adminLocked: ep.adminLocked !== false,
              }))
            : [],
          discoveries: Array.isArray(parsed.discoveries) ? parsed.discoveries.slice(0, 5000) : [],
          syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs.slice(0, 100) : [],
        };
      }
      storageMode = 'file-persisted';
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
      storageMode = 'file-persisted';
    }
  } catch {
    storageMode = 'memory-fallback';
  }
}

function saveStateToDisk(): void {
  if (storageMode !== 'file-persisted') return;
  try {
    if (!STATE_FILE.startsWith(DATA_DIR)) return;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    storageMode = 'memory-fallback';
  }
}

// Initialize state once on module import
loadStateFromDisk();

function isApprovedActiveDistributor(d: WatchProvider): boolean {
  return (
    d.enabled !== false &&
    d.healthStatus !== 'disabled' &&
    (d.verificationLevel === 'approved' || (!d.verificationLevel && d.verifiedOfficial))
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildAutoEpisodeId(
  providerId: string,
  anilistId: number,
  seasonNumber: number,
  episodeNumber: number,
  language: WatchLanguageOption,
  videoId: string
): string {
  const base = `${providerId}-${anilistId}-s${seasonNumber}e${episodeNumber}-${language.toLowerCase()}`
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 96);
  return `${base}-${videoId.slice(0, 4)}`;
}

function buildEpisodeDedupKey(
  providerId: string,
  anilistId: number,
  seasonNumber: number,
  episodeNumber: number,
  language: WatchLanguageOption,
  episodeTitle: string
): string {
  // Preserve split-part episodes (e.g. 01A vs 01B) as distinct while blocking true duplicates
  const partMatch = episodeTitle.match(/\b(?:episode|ep\.?)\s*[-:#]?\s*\d+([AB])\b/i);
  const part = partMatch?.[1]?.toUpperCase() || '';
  return `${providerId}:${anilistId}:s${seasonNumber}e${episodeNumber}${part}:${language}`;
}

function sortEpisodesNumerically(episodes: WatchEpisodeRecord[]): WatchEpisodeRecord[] {
  return [...episodes].sort((a, b) => {
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId;
    if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
    if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
    if (a.language !== b.language) return a.language.localeCompare(b.language);
    return a.providerName.localeCompare(b.providerName);
  });
}

/**
 * Merges `manualEpisodes` (admin-locked manual & playlist imports) and `autoPublishedEpisodes`
 * into a single globally deduplicated list keyed by `youtubeVideoId`.
 * Manual / admin-locked records ALWAYS take precedence over automatic records.
 */
function getMergedServerEpisodes(): WatchEpisodeRecord[] {
  const byVideoId = new Map<string, WatchEpisodeRecord>();
  for (const ep of state.autoPublishedEpisodes) {
    byVideoId.set(ep.youtubeVideoId, {
      ...ep,
      entryOrigin: ep.entryOrigin || 'automatic',
      adminLocked: ep.adminLocked === true,
    });
  }
  for (const ep of state.manualEpisodes) {
    byVideoId.set(ep.youtubeVideoId, {
      ...ep,
      entryOrigin: ep.entryOrigin || 'manual',
      adminLocked: ep.adminLocked !== false,
    });
  }
  return sortEpisodesNumerically(Array.from(byVideoId.values()));
}

/**
 * Runs a full automated discovery + AI matching + YouTube availability verification cycle
 * across approved official distributors (or a single distributor if specified).
 *
 * Modes:
 * - `incremental`: checks latest uploads + verified official series playlists; stops early when known videos reached.
 * - `full_backfill`: paginates from page 1 using `nextPageToken` (up to `maxPages` per batch, resumable).
 * - `resume`: continues pagination from the saved `nextPageToken` cursor for any incomplete/quota-paused provider.
 */
export async function runWatchDiscoverySync(options: {
  trigger: 'scheduled' | 'manual' | 'cron';
  mode?: 'incremental' | 'full_backfill' | 'resume';
  distributorId?: string;
  maxPerChannel?: number;
  maxPages?: number;
}): Promise<WatchSyncJobRecord> {
  const mode = options.mode ?? 'incremental';

  if (syncInProgress) {
    const now = new Date().toISOString();
    return {
      id: `sync_busy_${Date.now()}`,
      trigger: options.trigger,
      mode,
      startedAt: now,
      finishedAt: now,
      status: 'partial',
      discoveryMethod: isYouTubeDataApiConfigured() ? 'youtube-data-api' : 'youtube-rss',
      channelsChecked: 0,
      pagesFetched: 0,
      playlistsScanned: 0,
      videosScanned: 0,
      newVideosFound: 0,
      autoPublishedCount: 0,
      queuedForReviewCount: 0,
      ignoredNonEpisodeCount: 0,
      lowConfidenceCount: 0,
      duplicateSkippedCount: 0,
      hasMorePages: false,
      errors: ['A discovery sync job is already running. Please wait for it to finish.'],
    };
  }

  syncInProgress = true;
  const startedAt = new Date().toISOString();
  const jobId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const errors: string[] = [];
  const methodsUsed = new Set<'youtube-data-api' | 'youtube-rss'>();

  let channelsChecked = 0;
  let totalPagesFetched = 0;
  let totalPlaylistsScanned = 0;
  let videosScanned = 0;
  let newVideosFound = 0;
  let autoPublishedCount = 0;
  let queuedForReviewCount = 0;
  let ignoredNonEpisodeCount = 0;
  let lowConfidenceCount = 0;
  let duplicateSkippedCount = 0;
  let anyHasMorePages = false;
  let anyQuotaPaused = false;
  const newlyPublishedEpisodes: WatchEpisodeRecord[] = [];

  try {
    const targetDistributors = state.distributors.filter((d) => {
      if (options.distributorId && d.id !== options.distributorId) return false;
      return isApprovedActiveDistributor(d);
    });

    const existingVideoIds = new Set<string>([
      ...BUNDLED_VIDEO_IDS,
      ...state.manualEpisodes.map((e) => e.youtubeVideoId),
      ...state.autoPublishedEpisodes.map((e) => e.youtubeVideoId),
      ...state.discoveries.map((d) => d.videoId),
    ]);

    const manualByVideoId = new Map<string, WatchEpisodeRecord>(
      state.manualEpisodes.map((e) => [e.youtubeVideoId, e])
    );

    const slotOwnerMap = new Map<
      string,
      { videoId: string; episodeId: string; providerName: string; entryOrigin: EpisodeEntryOrigin }
    >();
    for (const e of state.autoPublishedEpisodes) {
      slotOwnerMap.set(
        buildEpisodeDedupKey(
          e.providerId,
          e.anilistId,
          e.seasonNumber,
          e.episodeNumber,
          e.language,
          e.episodeTitle
        ),
        {
          videoId: e.youtubeVideoId,
          episodeId: e.id,
          providerName: e.providerName,
          entryOrigin: e.entryOrigin || 'automatic',
        }
      );
    }
    for (const e of state.manualEpisodes) {
      slotOwnerMap.set(
        buildEpisodeDedupKey(
          e.providerId,
          e.anilistId,
          e.seasonNumber,
          e.episodeNumber,
          e.language,
          e.episodeTitle
        ),
        {
          videoId: e.youtubeVideoId,
          episodeId: e.id,
          providerName: e.providerName,
          entryOrigin: e.entryOrigin || 'manual',
        }
      );
    }

    const maxPages =
      typeof options.maxPages === 'number' && options.maxPages > 0
        ? options.maxPages
        : state.config.maxPagesPerSync ?? 20;

    for (const dist of targetDistributors) {
      channelsChecked++;

      const prevCursor = state.syncCursors[dist.id] ?? createInitialCursor(dist);
      const startPageToken = mode === 'resume' ? prevCursor.nextPageToken : null;

      if (mode === 'resume' && !startPageToken && prevCursor.status === 'completed') {
        continue;
      }

      prevCursor.status = 'in_progress';
      state.syncCursors[dist.id] = prevCursor;

      const discoveryOpts = {
        mode,
        pageToken: startPageToken,
        maxPages: mode === 'incremental' ? Math.min(4, maxPages) : maxPages,
        maxResults:
          typeof options.maxPerChannel === 'number' && options.maxPerChannel > 0
            ? options.maxPerChannel
            : undefined,
        knownVideoIds: existingVideoIds,
        knownPlaylistIds: dist.knownPlaylistIds || [],
        discoverReferencedPlaylists: true,
      };

      // Retry once on transient network hiccup (do NOT retry on quotaExceeded)
      let fetchResult = await discoverChannelUploads(dist.channelId, discoveryOpts);
      if (fetchResult.error && !fetchResult.quotaExceeded && fetchResult.videos.length === 0) {
        await delay(800);
        fetchResult = await discoverChannelUploads(dist.channelId, discoveryOpts);
      }

      methodsUsed.add(fetchResult.method);
      const checkedNow = new Date().toISOString();
      dist.lastCheckedAt = checkedNow;

      // Remember any newly discovered official series playlist IDs on this distributor
      if (fetchResult.discoveredPlaylistIds.length > 0) {
        const mergedPls = new Set(dist.knownPlaylistIds || []);
        for (const pl of fetchResult.discoveredPlaylistIds) {
          if (isValidPlaylistId(pl)) mergedPls.add(pl);
        }
        dist.knownPlaylistIds = Array.from(mergedPls).slice(0, 60);
      }

      totalPagesFetched += fetchResult.pagesFetched;
      totalPlaylistsScanned += fetchResult.playlistsScanned;
      if (fetchResult.hasMorePages) anyHasMorePages = true;
      if (fetchResult.quotaExceeded) anyQuotaPaused = true;

      // Update per-provider sync cursor transparently
      const updatedCursor: ProviderSyncCursor = {
        providerId: dist.id,
        providerName: dist.name,
        channelId: dist.channelId,
        uploadsPlaylistId: fetchResult.uploadsPlaylistId ?? prevCursor.uploadsPlaylistId ?? null,
        method: fetchResult.method,
        nextPageToken: fetchResult.nextPageToken,
        pagesFetched:
          mode === 'resume'
            ? prevCursor.pagesFetched + fetchResult.pagesFetched
            : fetchResult.pagesFetched,
        totalVideosAvailable: fetchResult.totalResultsAvailable ?? prevCursor.totalVideosAvailable,
        videosScannedTotal:
          mode === 'resume'
            ? prevCursor.videosScannedTotal + fetchResult.videos.length
            : Math.max(prevCursor.videosScannedTotal, fetchResult.videos.length),
        playlistsScanned: fetchResult.playlistsScanned,
        lastSyncedAt: checkedNow,
        lastFullSyncCompletedAt:
          fetchResult.method === 'youtube-data-api' && !fetchResult.hasMorePages && !fetchResult.quotaExceeded && !fetchResult.error
            ? checkedNow
            : prevCursor.lastFullSyncCompletedAt,
        status: fetchResult.quotaExceeded
          ? 'quota_paused'
          : fetchResult.error && fetchResult.videos.length === 0
            ? 'error'
            : fetchResult.method === 'youtube-rss'
              ? 'rss_limited'
              : fetchResult.hasMorePages
                ? 'in_progress'
                : 'completed',
        message: fetchResult.quotaExceeded
          ? fetchResult.error || 'Paused due to YouTube API quota limit. Resume later.'
          : fetchResult.error && fetchResult.videos.length === 0
            ? fetchResult.error
            : fetchResult.method === 'youtube-rss'
              ? `Synced ${fetchResult.videos.length} videos via official Channel + ${fetchResult.playlistsScanned} Series Playlist RSS feeds. Add YOUTUBE_DATA_API_KEY to paginate full channel archive.`
              : fetchResult.hasMorePages
                ? `Synced ${fetchResult.pagesFetched} pages (${fetchResult.videos.length} videos). More pages available — click Resume Sync to continue.`
                : `Full paginated sync complete (${fetchResult.pagesFetched} pages, ${fetchResult.videos.length} videos checked).`,
      };
      state.syncCursors[dist.id] = updatedCursor;

      if (fetchResult.error && fetchResult.videos.length === 0) {
        dist.healthStatus = fetchResult.quotaExceeded ? 'degraded' : 'error';
        errors.push(`${dist.name}: ${fetchResult.error}`);
        continue;
      }

      if (fetchResult.error) {
        errors.push(`${dist.name}: ${fetchResult.error}`);
      }

      dist.healthStatus = fetchResult.quotaExceeded ? 'degraded' : 'healthy';
      videosScanned += fetchResult.videos.length;

      for (const vid of fetchResult.videos) {
        if (existingVideoIds.has(vid.videoId)) {
          // Recognize manually added / playlist-imported episodes WITHOUT overwriting admin fields!
          const manualEp = manualByVideoId.get(vid.videoId);
          if (manualEp) {
            if ((manualEp.viewCount == null || manualEp.viewCount <= 0) && typeof vid.viewCount === 'number' && vid.viewCount > 0) {
              manualEp.viewCount = vid.viewCount;
            }
            if ((manualEp.durationSeconds == null || manualEp.durationSeconds <= 0) && typeof vid.durationSeconds === 'number' && vid.durationSeconds > 0) {
              manualEp.durationSeconds = vid.durationSeconds;
            }
            if (!manualEp.playlistId && vid.playlistId) manualEp.playlistId = vid.playlistId;
            if (!manualEp.playlistTitle && vid.playlistTitle) manualEp.playlistTitle = vid.playlistTitle;
            duplicateSkippedCount++;
            continue;
          }

          // Refresh viewCount / duration on already-published automatic episode if newly obtained
          const existingEp = state.autoPublishedEpisodes.find((e) => e.youtubeVideoId === vid.videoId);
          if (existingEp && !existingEp.adminLocked) {
            if (typeof vid.viewCount === 'number' && vid.viewCount > 0) existingEp.viewCount = vid.viewCount;
            if (typeof vid.likeCount === 'number' && vid.likeCount >= 0) existingEp.likeCount = vid.likeCount;
            if (typeof vid.durationSeconds === 'number' && vid.durationSeconds > 0) {
              existingEp.durationSeconds = vid.durationSeconds;
            }
            if (!existingEp.playlistId && vid.playlistId) existingEp.playlistId = vid.playlistId;
            if (!existingEp.playlistTitle && vid.playlistTitle) existingEp.playlistTitle = vid.playlistTitle;
          }
          duplicateSkippedCount++;
          continue;
        }

        existingVideoIds.add(vid.videoId);
        newVideosFound++;

        // Step 1: Content-Type Classification (strictly exclude trailers, PVs, clips, recaps, shorts, OP/ED)
        const classification = classifyYouTubeUploadContent(
          vid.title,
          vid.description,
          vid.durationSeconds
        );

        const nowIso = new Date().toISOString();

        if (!classification.isEpisodeCandidate) {
          ignoredNonEpisodeCount++;
          state.discoveries.unshift({
            id: `disc_${vid.videoId}`,
            videoId: vid.videoId,
            channelId: dist.channelId,
            distributorId: dist.id,
            distributorName: dist.name,
            title: vid.title,
            description: vid.description.slice(0, 500),
            publishedAt: vid.publishedAt,
            thumbnailUrl: vid.thumbnailUrl,
            durationSeconds: vid.durationSeconds ?? null,
            viewCount: vid.viewCount ?? null,
            likeCount: vid.likeCount ?? null,
            playlistId: vid.playlistId,
            playlistTitle: vid.playlistTitle,
            discoveryMethod: vid.discoveryMethod,
            contentType: classification.contentType,
            isEpisodeCandidate: false,
            parsedAnimeQuery: null,
            matchedAnilistId: null,
            matchedSeriesRootId: null,
            matchedAnimeTitle: null,
            seasonNumber: null,
            episodeNumber: null,
            episodeTitle: null,
            language: 'Japanese',
            subtitles: '',
            regions: dist.supportedRegions,
            confidence: 'low',
            reasoning: classification.reason,
            verificationStatus: 'unverified',
            embeddable: false,
            autoPublishEligible: false,
            autoPublishBlockReasons: [classification.reason],
            decision: 'ignored_non_episode',
            discoveredAt: nowIso,
            updatedAt: nowIso,
          });
          continue;
        }

        // Step 2: AI + Deterministic AniList Anime & Episode Matching (with playlist context!)
        const match = await matchDiscoveredVideoToAnime({
          videoId: vid.videoId,
          distributorName: dist.name,
          title: vid.title,
          description: vid.description,
          publishedAt: vid.publishedAt,
          playlistTitle: vid.playlistTitle,
        });

        if (!match.isFullEpisode) {
          ignoredNonEpisodeCount++;
          state.discoveries.unshift({
            id: `disc_${vid.videoId}`,
            videoId: vid.videoId,
            channelId: dist.channelId,
            distributorId: dist.id,
            distributorName: dist.name,
            title: vid.title,
            description: vid.description.slice(0, 500),
            publishedAt: vid.publishedAt,
            thumbnailUrl: vid.thumbnailUrl,
            durationSeconds: vid.durationSeconds ?? null,
            viewCount: vid.viewCount ?? null,
            likeCount: vid.likeCount ?? null,
            playlistId: vid.playlistId,
            playlistTitle: vid.playlistTitle,
            discoveryMethod: vid.discoveryMethod,
            contentType: match.contentType,
            isEpisodeCandidate: false,
            parsedAnimeQuery: match.parsedAnimeQuery,
            matchedAnilistId: match.matchedAnilistId,
            matchedSeriesRootId: match.matchedSeriesRootId,
            matchedAnimeTitle: match.matchedAnimeTitle,
            seasonNumber: match.seasonNumber,
            episodeNumber: match.episodeNumber,
            episodeTitle: match.episodeTitle,
            language: match.language,
            subtitles: match.subtitles,
            regions: dist.supportedRegions,
            confidence: 'low',
            reasoning: match.reasoning,
            verificationStatus: 'unverified',
            embeddable: false,
            autoPublishEligible: false,
            autoPublishBlockReasons: ['Classifier/AI identified upload as non-episode content.'],
            decision: 'ignored_non_episode',
            discoveredAt: nowIso,
            updatedAt: nowIso,
          });
          continue;
        }

        // Step 3: Live YouTube Availability & Embeddability Check
        // If Data API v3 already returned privacyStatus + embeddable in the batched videos.list call, reuse it!
        let verification;
        if (
          vid.discoveryMethod === 'youtube-data-api' &&
          vid.privacyStatus !== undefined &&
          vid.privacyStatus !== null &&
          typeof vid.embeddable === 'boolean'
        ) {
          const isPublic = vid.privacyStatus === 'public';
          verification = {
            videoId: vid.videoId,
            reachable: isPublic,
            embeddable: isPublic && vid.embeddable,
            status: !isPublic
              ? ('unavailable' as const)
              : !vid.embeddable
                ? ('embed_disabled' as const)
                : ('verified' as const),
            allowedRegions: vid.allowedRegions ?? null,
            blockedRegions: vid.blockedRegions ?? null,
            checkedAt: nowIso,
            message: !isPublic
              ? 'Video is not public on YouTube.'
              : !vid.embeddable
                ? 'Embedding disabled by publisher.'
                : 'Verified public & embeddable via YouTube Data API v3.',
          };
        } else {
          verification = await verifyYouTubeVideoAvailability(vid.videoId, {
            expectedChannelId: dist.channelId,
          });
        }

        // Step 4: Evaluate all 7 Automatic Publishing Safety Rules
        const blockReasons: string[] = [];
        if (!state.config.autoPublishHighConfidence) {
          blockReasons.push('Auto-publish is paused in scheduler settings.');
        }
        if (dist.verificationLevel !== 'approved' || dist.enabled === false) {
          blockReasons.push('Distributor is not at Approved verification level.');
        }
        if (dist.rightsVerified !== true || dist.supportedRegions.length === 0) {
          blockReasons.push('Distribution rights for target territory are not confirmed.');
        }
        if (match.confidence !== 'high' || !match.matchedAnilistId || !match.matchedAnimeTitle) {
          blockReasons.push(`Match confidence is "${match.confidence}" (requires "high").`);
        }
        if (match.seasonNumber === null || match.episodeNumber === null) {
          blockReasons.push('Season or episode number could not be confirmed.');
        }
        if (!verification.reachable || !verification.embeddable) {
          blockReasons.push(`Video verification failed: ${verification.message}`);
        }
        if (verification.status === 'region_restricted') {
          blockReasons.push('Video is region restricted for target territory.');
        }

        const effectiveRegions =
          verification.allowedRegions && verification.allowedRegions.length > 0
            ? verification.allowedRegions.slice(0, 25)
            : dist.supportedRegions;

        const safeEpTitle = match.episodeTitle || `Episode ${match.episodeNumber}`;
        const dupKey =
          match.matchedAnilistId !== null &&
          match.seasonNumber !== null &&
          match.episodeNumber !== null
            ? buildEpisodeDedupKey(
                dist.id,
                match.matchedAnilistId,
                match.seasonNumber,
                match.episodeNumber,
                match.language,
                safeEpTitle
              )
            : null;

        const existingSlotOwner = dupKey ? slotOwnerMap.get(dupKey) : undefined;
        if (existingSlotOwner) {
          blockReasons.push(
            `Possible duplicate episode slot: video ${existingSlotOwner.videoId} (${existingSlotOwner.entryOrigin}) is already assigned to S${match.seasonNumber} E${match.episodeNumber} (${match.language}) on ${existingSlotOwner.providerName}. Review before approving.`
          );
        }

        const autoPublishEligible = blockReasons.length === 0;

        let decision: DiscoveredVideoRecord['decision'] = 'rejected';
        if (existingSlotOwner) {
          // Different video ID colliding on an existing episode slot -> flag for admin review instead of overwriting!
          decision = 'pending_review';
          queuedForReviewCount++;
        } else if (autoPublishEligible) {
          decision = 'auto_published';
          autoPublishedCount++;
          if (dupKey) {
            slotOwnerMap.set(dupKey, {
              videoId: vid.videoId,
              episodeId: buildAutoEpisodeId(
                dist.id,
                match.matchedAnilistId!,
                match.seasonNumber!,
                match.episodeNumber!,
                match.language,
                vid.videoId
              ),
              providerName: dist.name,
              entryOrigin: 'automatic',
            });
          }

          const epRecord: WatchEpisodeRecord = {
            id: buildAutoEpisodeId(
              dist.id,
              match.matchedAnilistId!,
              match.seasonNumber!,
              match.episodeNumber!,
              match.language,
              vid.videoId
            ),
            anilistId: match.matchedAnilistId!,
            seriesRootId: match.matchedSeriesRootId ?? match.matchedAnilistId!,
            animeTitle: match.matchedAnimeTitle!,
            providerId: dist.id,
            providerName: dist.name,
            channelId: dist.channelId,
            youtubeVideoId: vid.videoId,
            seasonNumber: match.seasonNumber!,
            episodeNumber: match.episodeNumber!,
            episodeTitle: safeEpTitle,
            description: vid.description.slice(0, 500),
            thumbnailUrl: vid.thumbnailUrl,
            publishedAt: vid.publishedAt,
            durationSeconds: vid.durationSeconds ?? null,
            viewCount: vid.viewCount ?? null,
            likeCount: vid.likeCount ?? null,
            playlistId: vid.playlistId,
            playlistTitle: vid.playlistTitle,
            language: match.language,
            subtitles: match.subtitles,
            regions: effectiveRegions,
            availabilityType: 'free',
            verificationStatus: 'verified',
            lastVerifiedAt: verification.checkedAt,
            embeddable: true,
            published: true,
            matchConfidence: 'high',
            matchReasoning: match.reasoning,
            contentType: 'full_episode',
            providerType: 'youtube',
            entryOrigin: 'automatic',
            adminLocked: false,
            source: 'server',
          };

          state.autoPublishedEpisodes.unshift(epRecord);
          newlyPublishedEpisodes.push({ ...epRecord });
        } else if (match.confidence === 'medium' || match.confidence === 'high') {
          decision = 'pending_review';
          queuedForReviewCount++;
        } else {
          decision = 'rejected';
          lowConfidenceCount++;
        }

        state.discoveries.unshift({
          id: `disc_${vid.videoId}`,
          videoId: vid.videoId,
          channelId: dist.channelId,
          distributorId: dist.id,
          distributorName: dist.name,
          title: vid.title,
          description: vid.description.slice(0, 500),
          publishedAt: vid.publishedAt,
          thumbnailUrl: vid.thumbnailUrl,
          durationSeconds: vid.durationSeconds ?? null,
          viewCount: vid.viewCount ?? null,
          likeCount: vid.likeCount ?? null,
          playlistId: vid.playlistId,
          playlistTitle: vid.playlistTitle,
          discoveryMethod: vid.discoveryMethod,
          contentType: match.contentType,
          isEpisodeCandidate: true,
          parsedAnimeQuery: match.parsedAnimeQuery,
          matchedAnilistId: match.matchedAnilistId,
          matchedSeriesRootId: match.matchedSeriesRootId,
          matchedAnimeTitle: match.matchedAnimeTitle,
          seasonNumber: match.seasonNumber,
          episodeNumber: match.episodeNumber,
          episodeTitle: match.episodeTitle,
          language: match.language,
          subtitles: match.subtitles,
          regions: effectiveRegions,
          confidence: match.confidence,
          reasoning: match.reasoning,
          verificationStatus:
            verification.status === 'verified' ? 'available' : verification.status,
          embeddable: verification.embeddable,
          autoPublishEligible,
          autoPublishBlockReasons: blockReasons,
          decision,
          discoveredAt: nowIso,
          updatedAt: nowIso,
        });

        // Gentle pacing to avoid hammering AniList / Gemini
        await delay(140);
      }

      await delay(250);
    }

    // Keep discovery audit bounded at 5000 while keeping autoPublishedEpisodes UNCAPPED (no 807/1000 ceiling)
    state.discoveries = state.discoveries.slice(0, 5000);
    state.lastSyncAt = new Date().toISOString();

    const discoveryMethod: WatchSyncJobRecord['discoveryMethod'] =
      methodsUsed.size > 1
        ? 'mixed'
        : methodsUsed.has('youtube-data-api')
          ? 'youtube-data-api'
          : 'youtube-rss';

    const jobRecord: WatchSyncJobRecord = {
      id: jobId,
      trigger: options.trigger,
      mode,
      startedAt,
      finishedAt: new Date().toISOString(),
      status: anyQuotaPaused
        ? 'quota_paused'
        : errors.length === 0
          ? 'success'
          : channelsChecked > errors.length
            ? 'partial'
            : 'failed',
      discoveryMethod,
      channelsChecked,
      pagesFetched: totalPagesFetched,
      playlistsScanned: totalPlaylistsScanned,
      videosScanned,
      newVideosFound,
      autoPublishedCount,
      queuedForReviewCount,
      ignoredNonEpisodeCount,
      lowConfidenceCount,
      duplicateSkippedCount,
      hasMorePages: anyHasMorePages,
      errors,
    };

    state.syncLogs.unshift(jobRecord);
    state.syncLogs = state.syncLogs.slice(0, 100);
    saveStateToDisk();

    emitWatchLifecycleEvent({
      type: 'sync_completed',
      job: jobRecord,
      newlyPublishedEpisodes,
    });

    return jobRecord;
  } catch (err) {
    const failedJob: WatchSyncJobRecord = {
      id: jobId,
      trigger: options.trigger,
      mode,
      startedAt,
      finishedAt: new Date().toISOString(),
      status: 'failed',
      discoveryMethod: isYouTubeDataApiConfigured() ? 'youtube-data-api' : 'youtube-rss',
      channelsChecked,
      pagesFetched: totalPagesFetched,
      playlistsScanned: totalPlaylistsScanned,
      videosScanned,
      newVideosFound,
      autoPublishedCount,
      queuedForReviewCount,
      ignoredNonEpisodeCount,
      lowConfidenceCount,
      duplicateSkippedCount,
      hasMorePages: anyHasMorePages,
      errors: [...errors, err instanceof Error ? err.message : 'Unexpected sync failure.'],
    };
    state.syncLogs.unshift(failedJob);
    state.syncLogs = state.syncLogs.slice(0, 100);
    saveStateToDisk();
    emitWatchLifecycleEvent({
      type: 'sync_completed',
      job: failedJob,
      newlyPublishedEpisodes,
    });
    return failedJob;
  } finally {
    syncInProgress = false;
  }
}

/**
 * Periodically re-verifies availability & embeddability of auto-published episodes.
 * Marks broken/removed/embed-disabled videos appropriately without deleting the anime.
 */
export async function recheckPublishedWatchEpisodes(maxCount = 40): Promise<{
  checked: number;
  healthy: number;
  flagged: number;
  checkedAt: string;
}> {
  const targets = state.autoPublishedEpisodes.slice(0, Math.max(1, Math.min(100, maxCount)));
  let healthy = 0;
  let flagged = 0;
  const checkedAt = new Date().toISOString();

  for (const ep of targets) {
    const res = await verifyYouTubeVideoAvailability(ep.youtubeVideoId, {
      bypassCache: true,
      expectedChannelId: ep.channelId,
    });
    const wasUnavailable =
      !ep.embeddable ||
      (ep.verificationStatus !== 'verified' && ep.verificationStatus !== 'available');
    ep.lastVerifiedAt = res.checkedAt;
    ep.embeddable = res.embeddable;
    if (res.reachable && res.embeddable) {
      ep.verificationStatus = 'verified';
      healthy++;
      if (wasUnavailable) {
        emitWatchLifecycleEvent({ type: 'episode_recovered', episode: { ...ep } });
      }
    } else {
      ep.verificationStatus =
        res.status === 'unavailable' ? 'temporarily_unavailable' : res.status;
      flagged++;
    }
    await delay(100);
  }

  state.lastRecheckAt = checkedAt;
  saveStateToDisk();

  return {
    checked: targets.length,
    healthy,
    flagged,
    checkedAt,
  };
}

export function getPublicWatchCatalogueSnapshot(pagination?: {
  page?: number;
  perPage?: number;
}): {
  distributors: WatchProvider[];
  episodes: WatchEpisodeRecord[];
  totalEpisodes: number;
  page: number;
  perPage: number | null;
  hasNextPage: boolean;
  syncCursors: ProviderSyncCursor[];
  youtubeDataApiConfigured: boolean;
  lastSyncAt: string | null;
  nextScheduledSyncAt: string | null;
} {
  const approvedDistributors = state.distributors.filter(isApprovedActiveDistributor);
  const approvedIds = new Set(approvedDistributors.map((d) => d.id));
  const mergedEpisodes = getMergedServerEpisodes();
  const playableEpisodes = mergedEpisodes.filter(
    (ep) =>
      approvedIds.has(ep.providerId) &&
      ep.published !== false &&
      ep.embeddable === true &&
      (ep.verificationStatus === 'verified' || ep.verificationStatus === 'available')
  );

  const totalEpisodes = playableEpisodes.length;
  let episodesOut = playableEpisodes;
  let page = 1;
  let perPage: number | null = null;
  let hasNextPage = false;

  if (pagination?.perPage && pagination.perPage > 0) {
    perPage = Math.max(1, Math.min(500, Math.floor(pagination.perPage)));
    page = Math.max(1, Math.floor(pagination.page ?? 1));
    const start = (page - 1) * perPage;
    episodesOut = playableEpisodes.slice(start, start + perPage);
    hasNextPage = start + perPage < totalEpisodes;
  }

  return {
    distributors: approvedDistributors,
    episodes: episodesOut,
    totalEpisodes,
    page,
    perPage,
    hasNextPage,
    syncCursors: Object.values(state.syncCursors),
    youtubeDataApiConfigured: isYouTubeDataApiConfigured(),
    lastSyncAt: state.lastSyncAt,
    nextScheduledSyncAt,
  };
}

export function getWatchAdminDashboardSnapshot(): WatchAdminDashboardData {
  const approvedDistributors = state.distributors.filter(isApprovedActiveDistributor);
  const mergedEpisodes = getMergedServerEpisodes();
  const playableEpisodes = mergedEpisodes.filter(
    (ep) =>
      ep.published !== false &&
      ep.embeddable &&
      (ep.verificationStatus === 'verified' || ep.verificationStatus === 'available')
  );
  const unavailableEpisodes = mergedEpisodes.filter(
    (ep) =>
      !ep.embeddable ||
      (ep.verificationStatus !== 'verified' && ep.verificationStatus !== 'available')
  );

  const uniqueAnilistIds = new Set(playableEpisodes.map((e) => e.anilistId));
  const pendingApproval = state.discoveries.filter((d) => d.decision === 'pending_review').length;
  const unmatchedOrLow = state.discoveries.filter((d) => d.decision === 'rejected').length;
  const ignoredNonEpisodes = state.discoveries.filter(
    (d) => d.decision === 'ignored_non_episode'
  ).length;
  const recentFailures = state.syncLogs.filter(
    (l) => l.status === 'failed' || l.errors.length > 0
  ).length;
  const manualCount = state.manualEpisodes.filter(
    (e) => (e.entryOrigin || 'manual') === 'manual'
  ).length;
  const playlistCount = state.manualEpisodes.filter(
    (e) => e.entryOrigin === 'playlist_import'
  ).length;

  return {
    kpis: {
      totalPlayableAnime: uniqueAnilistIds.size,
      approvedDistributors: approvedDistributors.length,
      totalDistributors: state.distributors.length,
      discoveredVideos: state.discoveries.length,
      verifiedAutoEpisodes: playableEpisodes.length,
      pendingApproval,
      unmatchedOrLowConfidence: unmatchedOrLow,
      ignoredNonEpisodes,
      unavailableEpisodes: unavailableEpisodes.length,
      recentFailures,
      manualEpisodes: manualCount,
      playlistImportedEpisodes: playlistCount,
    },
    scheduler: {
      config: { ...state.config },
      isRunning: syncInProgress,
      lastSyncAt: state.lastSyncAt,
      nextScheduledSyncAt,
      lastRecheckAt: state.lastRecheckAt,
    },
    integrations: {
      youtubeDataApiConfigured: isYouTubeDataApiConfigured(),
      geminiMatchingConfigured: isGeminiMatcherConfigured(),
      cronSecretConfigured: Boolean(process.env.WATCH_CRON_SECRET?.trim()),
      discoveryMode: isYouTubeDataApiConfigured() ? 'youtube-data-api' : 'youtube-rss-fallback',
      storageMode,
    },
    syncCursors: Object.values(state.syncCursors),
    distributors: state.distributors,
    autoPublishedEpisodes: mergedEpisodes,
    manualEpisodes: sortEpisodesNumerically(state.manualEpisodes),
    discoveries: state.discoveries.slice(0, 200),
    syncLogs: state.syncLogs.slice(0, 30),
  };
}

export function adminUpsertServerDistributor(input: {
  id: string;
  name: string;
  channelId: string;
  channelHandle: string;
  channelUrl: string;
  officialWebsite?: string;
  category?: WatchProvider['category'];
  supportedRegions: string[];
  supportedLanguages?: WatchLanguageOption[];
  knownPlaylistIds?: string[];
  verificationLevel?: DistributorVerificationLevel;
  rightsVerified?: boolean;
  healthStatus?: DistributorHealthStatus;
  enabled?: boolean;
  notes?: string;
}): WatchProvider {
  const safeId = input.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  if (!safeId) throw new Error('Distributor ID is required.');
  if (!isValidChannelId(input.channelId)) {
    throw new Error('Channel ID must be a valid 24-character YouTube channel ID starting with UC.');
  }

  const level: DistributorVerificationLevel = input.verificationLevel || 'discovered';
  const existingIdx = state.distributors.findIndex((d) => d.id === safeId);
  const now = new Date().toISOString();

  const existingPlaylists =
    existingIdx >= 0 ? state.distributors[existingIdx].knownPlaylistIds || [] : [];
  const mergedPlaylists = Array.from(
    new Set([...existingPlaylists, ...(input.knownPlaylistIds || []).filter(isValidPlaylistId)])
  );

  const record: WatchProvider = {
    id: safeId,
    name: input.name.trim().slice(0, 80),
    channelId: input.channelId.trim(),
    channelHandle: input.channelHandle.trim().slice(0, 64),
    channelUrl: input.channelUrl.trim().slice(0, 200),
    officialWebsite: input.officialWebsite?.trim().slice(0, 200) || undefined,
    category: input.category || 'other',
    supportedRegions: input.supportedRegions
      .map((r) => r.trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 30),
    supportedLanguages: input.supportedLanguages?.slice(0, 10) || ['Japanese', 'English'],
    knownPlaylistIds: mergedPlaylists,
    verifiedOfficial:
      level === 'approved' || level === 'rights_verified' || level === 'channel_verified',
    verificationLevel: level,
    rightsVerified:
      typeof input.rightsVerified === 'boolean'
        ? input.rightsVerified
        : level === 'rights_verified' || level === 'approved',
    healthStatus: input.enabled === false ? 'disabled' : input.healthStatus || 'healthy',
    enabled: input.enabled !== false,
    lastCheckedAt: existingIdx >= 0 ? state.distributors[existingIdx].lastCheckedAt : undefined,
    verifiedAt: now,
    notes: input.notes?.trim().slice(0, 300) || undefined,
    source: 'server',
  };

  if (existingIdx >= 0) {
    state.distributors[existingIdx] = record;
  } else {
    state.distributors.push(record);
  }
  if (!state.syncCursors[safeId]) {
    state.syncCursors[safeId] = createInitialCursor(record);
  }
  saveStateToDisk();
  return record;
}

export function adminDecideDiscovery(
  discoveryId: string,
  input: {
    action: 'approve' | 'reject';
    anilistId?: number;
    animeTitle?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeTitle?: string;
    language?: WatchLanguageOption;
    subtitles?: string;
    regions?: string[];
  }
): { discovery: DiscoveredVideoRecord; episode?: WatchEpisodeRecord } {
  const rec = state.discoveries.find((d) => d.id === discoveryId);
  if (!rec) {
    throw new Error('Discovery record not found.');
  }

  const now = new Date().toISOString();
  rec.updatedAt = now;

  if (input.action === 'reject') {
    rec.decision = 'rejected';
    saveStateToDisk();
    return { discovery: rec };
  }

  const anilistId = input.anilistId ?? rec.matchedAnilistId;
  const animeTitle = (input.animeTitle ?? rec.matchedAnimeTitle ?? '').trim();
  const seasonNumber = input.seasonNumber ?? rec.seasonNumber ?? 1;
  const episodeNumber = input.episodeNumber ?? rec.episodeNumber ?? 1;
  const language = input.language ?? rec.language ?? 'Japanese';
  const subtitles = input.subtitles ?? rec.subtitles ?? '';
  const regions = input.regions && input.regions.length > 0 ? input.regions : rec.regions;

  if (!anilistId || anilistId < 1 || !animeTitle) {
    throw new Error('Valid AniList ID and Anime Title are required to approve and publish.');
  }

  rec.matchedAnilistId = anilistId;
  rec.matchedAnimeTitle = animeTitle;
  rec.seasonNumber = seasonNumber;
  rec.episodeNumber = episodeNumber;
  rec.episodeTitle = (input.episodeTitle ?? rec.episodeTitle ?? `Episode ${episodeNumber}`).trim();
  rec.language = language;
  rec.subtitles = subtitles;
  rec.regions = regions;
  rec.decision = 'approved';

  const episode: WatchEpisodeRecord = {
    id: buildAutoEpisodeId(
      rec.distributorId,
      anilistId,
      seasonNumber,
      episodeNumber,
      language,
      rec.videoId
    ),
    anilistId,
    seriesRootId: rec.matchedSeriesRootId ?? anilistId,
    animeTitle,
    providerId: rec.distributorId,
    providerName: rec.distributorName,
    channelId: rec.channelId,
    youtubeVideoId: rec.videoId,
    seasonNumber,
    episodeNumber,
    episodeTitle: rec.episodeTitle,
    description: rec.description,
    thumbnailUrl: rec.thumbnailUrl,
    publishedAt: rec.publishedAt,
    durationSeconds: rec.durationSeconds ?? null,
    viewCount: rec.viewCount ?? null,
    likeCount: rec.likeCount ?? null,
    playlistId: rec.playlistId,
    playlistTitle: rec.playlistTitle,
    language,
    subtitles,
    regions,
    availabilityType: 'free',
    verificationStatus: 'verified',
    lastVerifiedAt: now,
    embeddable: true,
    published: true,
    matchConfidence: 'manual',
    matchReasoning: 'Approved by ANIKORA platform administrator.',
    contentType: 'full_episode',
    providerType: 'youtube',
    source: 'server',
  };

  state.autoPublishedEpisodes = [
    episode,
    ...state.autoPublishedEpisodes.filter((e) => e.youtubeVideoId !== rec.videoId),
  ];
  saveStateToDisk();

  return { discovery: rec, episode };
}

export function adminUpdateWatchSchedulerConfig(
  patch: Partial<WatchSchedulerConfig>
): WatchSchedulerConfig {
  if (typeof patch.enabled === 'boolean') {
    state.config.enabled = patch.enabled;
  }
  if (typeof patch.intervalHours === 'number' && Number.isFinite(patch.intervalHours)) {
    state.config.intervalHours = Math.max(1, Math.min(24, Math.round(patch.intervalHours)));
  }
  if (typeof patch.autoPublishHighConfidence === 'boolean') {
    state.config.autoPublishHighConfidence = patch.autoPublishHighConfidence;
  }
  if (typeof patch.maxVideosPerChannel === 'number' && Number.isFinite(patch.maxVideosPerChannel)) {
    state.config.maxVideosPerChannel = Math.max(10, Math.min(500, Math.round(patch.maxVideosPerChannel)));
  }
  if (typeof patch.maxPagesPerSync === 'number' && Number.isFinite(patch.maxPagesPerSync)) {
    state.config.maxPagesPerSync = Math.max(1, Math.min(100, Math.round(patch.maxPagesPerSync)));
  }

  saveStateToDisk();
  restartWatchBackgroundScheduler();
  return { ...state.config };
}

export function restartWatchBackgroundScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }

  if (!state.config.enabled) {
    nextScheduledSyncAt = null;
    return;
  }

  const intervalMs = state.config.intervalHours * 60 * 60 * 1000;
  nextScheduledSyncAt = new Date(Date.now() + intervalMs).toISOString();

  schedulerTimer = setInterval(() => {
    nextScheduledSyncAt = new Date(Date.now() + intervalMs).toISOString();
    void runWatchDiscoverySync({ trigger: 'scheduled', mode: 'incremental' }).then((job) => {
      console.log(
        `[ANIKORA WATCH Scheduler] Sync ${job.status}: pages=${job.pagesFetched ?? 1} playlists=${job.playlistsScanned ?? 0} scanned=${job.videosScanned} new=${job.newVideosFound} published=${job.autoPublishedCount} review=${job.queuedForReviewCount}`
      );
      if (state.autoPublishedEpisodes.length > 0) {
        void recheckPublishedWatchEpisodes(20);
      }
    });
  }, intervalMs);

  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

export class DuplicateVideoError extends Error {
  statusCode = 409;
  existingEpisode?: WatchEpisodeRecord;
  constructor(message: string, existingEpisode?: WatchEpisodeRecord) {
    super(message);
    this.name = 'DuplicateVideoError';
    this.existingEpisode = existingEpisode;
  }
}

/**
 * Resolves a single YouTube video URL/ID for the Manage Episodes admin modal,
 * checking playback availability, metadata, provider, language, AND global duplicate status.
 */
export async function adminResolveYouTubeVideoUrl(
  videoInput: string
): Promise<ResolvedYouTubeVideoMetadata> {
  const videoId = extractYouTubeVideoIdFromInput(videoInput);
  if (!videoId) {
    throw new Error('Please paste a valid official YouTube video URL or 11-character video ID.');
  }

  const merged = getMergedServerEpisodes();
  const existingEpisode = merged.find((e) => e.youtubeVideoId === videoId);
  const existingDisc = state.discoveries.find((d) => d.videoId === videoId);

  const resolved = await resolveSingleYouTubeVideo(videoId, state.distributors, {
    durationSeconds: existingEpisode?.durationSeconds ?? existingDisc?.durationSeconds ?? null,
    viewCount: existingEpisode?.viewCount ?? existingDisc?.viewCount ?? null,
    publishedAt: existingEpisode?.publishedAt ?? existingDisc?.publishedAt ?? null,
    channelId: existingEpisode?.channelId ?? existingDisc?.channelId ?? null,
    description: existingEpisode?.description ?? existingDisc?.description ?? null,
  });

  const bundledMatch = !existingEpisode && BUNDLED_VIDEO_IDS.has(videoId);

  return {
    ...resolved,
    duplicateCheck: existingEpisode
      ? {
          videoIdExists: true,
          existingEpisodeId: existingEpisode.id,
          existingAnimeTitle: existingEpisode.animeTitle,
          existingSeasonNumber: existingEpisode.seasonNumber,
          existingEpisodeNumber: existingEpisode.episodeNumber,
          existingLanguage: existingEpisode.language,
          existingProviderName: existingEpisode.providerName,
          existingOrigin: existingEpisode.entryOrigin || 'automatic',
        }
      : bundledMatch
        ? {
            videoIdExists: true,
            existingOrigin: 'automatic',
          }
        : {
            videoIdExists: false,
          },
  };
}

export interface AdminManualEpisodeInput {
  id?: string;
  anilistId: number;
  seriesRootId?: number;
  animeTitle: string;
  providerId: string;
  providerName?: string;
  channelId?: string;
  youtubeVideoId: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle?: string;
  description?: string;
  thumbnailUrl?: string;
  publishedAt?: string;
  durationSeconds?: number | null;
  viewCount?: number | null;
  playlistId?: string;
  playlistTitle?: string;
  language: WatchLanguageOption;
  subtitles?: string;
  regions?: string[];
  availabilityType?: 'free' | 'paid';
  verificationStatus?: WatchEpisodeRecord['verificationStatus'];
  embeddable?: boolean;
  published?: boolean;
  entryOrigin?: EpisodeEntryOrigin;
  allowReplaceExistingVideoId?: boolean;
}

/**
 * Adds or updates a manual / playlist-imported episode in the server hybrid registry.
 * - Enforces global `youtubeVideoId` uniqueness across automatic, manual, and playlist entries.
 * - Marks the record `adminLocked: true` so automated syncs NEVER overwrite admin edits.
 * - Removes any stale automatic copy with the same videoId or id so zero duplicates exist.
 */
export function adminUpsertManualEpisode(input: AdminManualEpisodeInput): WatchEpisodeRecord {
  const videoId = extractYouTubeVideoIdFromInput(input.youtubeVideoId);
  if (!videoId) {
    throw new Error('Valid YouTube video URL or 11-character video ID is required.');
  }
  const anilistId = Math.floor(Number(input.anilistId));
  if (!Number.isFinite(anilistId) || anilistId < 1) {
    throw new Error('Valid AniList anime ID is required.');
  }
  const animeTitle = (input.animeTitle || '').trim().slice(0, 180);
  if (!animeTitle) {
    throw new Error('Anime title is required.');
  }
  const seasonNumber = Math.max(1, Math.min(100, Math.floor(Number(input.seasonNumber) || 1)));
  const episodeNumber = Math.max(0, Math.min(5000, Math.floor(Number(input.episodeNumber) || 1)));
  const language: WatchLanguageOption = input.language || 'Japanese';

  const distributor =
    state.distributors.find((d) => d.id === input.providerId) ||
    state.distributors.find((d) => d.channelId === input.channelId);

  const providerId = (distributor?.id || input.providerId || 'ani-one-india')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 64);
  const providerName = (distributor?.name || input.providerName || providerId).trim().slice(0, 80);
  const channelId = (distributor?.channelId || input.channelId || '').trim();
  if (channelId && !isValidChannelId(channelId)) {
    throw new Error('Invalid YouTube channel ID.');
  }

  const targetId =
    (input.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120) ||
    buildAutoEpisodeId(providerId, anilistId, seasonNumber, episodeNumber, language, videoId);

  // Global YouTube video ID uniqueness guard across manual + automatic records
  const merged = getMergedServerEpisodes();
  const sameVideoOwner = merged.find(
    (ep) => ep.youtubeVideoId === videoId && ep.id !== targetId
  );
  if (sameVideoOwner && !input.allowReplaceExistingVideoId) {
    throw new DuplicateVideoError(
      `Duplicate YouTube video ID (${videoId}): already assigned to "${sameVideoOwner.animeTitle}" S${sameVideoOwner.seasonNumber} E${sameVideoOwner.episodeNumber} (${sameVideoOwner.language}, ${sameVideoOwner.providerName}).`,
      sameVideoOwner
    );
  }

  const now = new Date().toISOString();
  const safeEpTitle = (input.episodeTitle || `Episode ${episodeNumber}`).trim().slice(0, 160);
  const regions =
    Array.isArray(input.regions) && input.regions.length > 0
      ? input.regions.map((r) => r.trim().toUpperCase()).filter(Boolean).slice(0, 25)
      : distributor?.supportedRegions || ['IN'];

  const entryOrigin: EpisodeEntryOrigin = input.entryOrigin || 'manual';

  const record: WatchEpisodeRecord = {
    id: targetId,
    anilistId,
    seriesRootId:
      typeof input.seriesRootId === 'number' && input.seriesRootId > 0
        ? Math.floor(input.seriesRootId)
        : anilistId,
    animeTitle,
    providerId,
    providerName,
    channelId: channelId || distributor?.channelId || 'UC67pLBZ_z4Gd46t6mW7uHjA',
    youtubeVideoId: videoId,
    seasonNumber,
    episodeNumber,
    episodeTitle: safeEpTitle,
    description: (input.description || '').trim().slice(0, 500) || undefined,
    thumbnailUrl:
      (input.thumbnailUrl || '').trim() || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    publishedAt: input.publishedAt || now,
    durationSeconds:
      typeof input.durationSeconds === 'number' && Number.isFinite(input.durationSeconds)
        ? Math.max(0, Math.floor(input.durationSeconds))
        : null,
    viewCount:
      typeof input.viewCount === 'number' && Number.isFinite(input.viewCount)
        ? Math.max(0, Math.floor(input.viewCount))
        : null,
    playlistId: input.playlistId && isValidPlaylistId(input.playlistId) ? input.playlistId : undefined,
    playlistTitle: input.playlistTitle?.trim().slice(0, 160) || undefined,
    language,
    subtitles:
      (input.subtitles || '').trim().slice(0, 80) ||
      (language === 'Japanese' ? 'English Subtitles' : `${language} Audio`),
    regions,
    availabilityType: input.availabilityType === 'paid' ? 'paid' : 'free',
    verificationStatus: input.verificationStatus || 'verified',
    lastVerifiedAt: now,
    embeddable: input.embeddable !== false,
    published: input.published !== false,
    matchConfidence: 'manual',
    matchReasoning:
      entryOrigin === 'playlist_import'
        ? 'Imported via verified YouTube playlist by ANIKORA admin.'
        : 'Added/edited via Manage Episodes by ANIKORA admin.',
    contentType: 'full_episode',
    providerType: 'youtube',
    entryOrigin,
    adminLocked: true,
    source: 'firestore',
  };

  const existedBefore =
    state.manualEpisodes.some((e) => e.id === targetId || e.youtubeVideoId === videoId) ||
    state.autoPublishedEpisodes.some((e) => e.id === targetId || e.youtubeVideoId === videoId);

  // Remove any previous entry with the same ID or videoId from manual & auto lists so zero duplicates ever exist
  state.manualEpisodes = [
    record,
    ...state.manualEpisodes.filter((e) => e.id !== targetId && e.youtubeVideoId !== videoId),
  ];
  state.autoPublishedEpisodes = state.autoPublishedEpisodes.filter(
    (e) => e.id !== targetId && e.youtubeVideoId !== videoId
  );

  // If this video was in discoveries queue, mark it approved so it doesn't linger in review
  const disc = state.discoveries.find((d) => d.videoId === videoId);
  if (disc) {
    disc.decision = 'approved';
    disc.matchedAnilistId = anilistId;
    disc.matchedAnimeTitle = animeTitle;
    disc.seasonNumber = seasonNumber;
    disc.episodeNumber = episodeNumber;
    disc.language = language;
    disc.updatedAt = now;
  }

  saveStateToDisk();
  emitWatchLifecycleEvent({
    type: 'manual_episode_saved',
    episode: { ...record },
    isNew: !existedBefore,
  });
  return record;
}

/**
 * Batch-imports approved playlist episodes with strict global YouTube video ID deduplication
 * and numerical sorting. Repeated imports of the same playlist safely skip already-indexed IDs.
 */
export function adminBatchUpsertManualEpisodes(
  items: AdminManualEpisodeInput[]
): ManualBatchImportResult {
  const sortedItems = [...items].sort((a, b) => {
    if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
    return a.episodeNumber - b.episodeNumber;
  });

  const existingVideoIds = new Set<string>([
    ...BUNDLED_VIDEO_IDS,
    ...state.manualEpisodes.map((e) => e.youtubeVideoId),
    ...state.autoPublishedEpisodes.map((e) => e.youtubeVideoId),
  ]);

  const saved: WatchEpisodeRecord[] = [];
  const skippedVideoIds: string[] = [];
  const conflictMessages: string[] = [];

  for (const raw of sortedItems) {
    const videoId = extractYouTubeVideoIdFromInput(raw.youtubeVideoId);
    if (!videoId) continue;

    if (existingVideoIds.has(videoId) && !raw.allowReplaceExistingVideoId) {
      skippedVideoIds.push(videoId);
      continue;
    }

    try {
      const savedEp = adminUpsertManualEpisode({
        ...raw,
        youtubeVideoId: videoId,
        entryOrigin: raw.entryOrigin || 'playlist_import',
      });
      existingVideoIds.add(videoId);
      saved.push(savedEp);
    } catch (err) {
      if (err instanceof DuplicateVideoError) {
        skippedVideoIds.push(videoId);
        conflictMessages.push(err.message);
      } else {
        conflictMessages.push(
          `${videoId}: ${err instanceof Error ? err.message : 'Failed to save episode.'}`
        );
      }
    }
  }

  const batchResult: ManualBatchImportResult = {
    importedCount: saved.length,
    skippedDuplicateCount: skippedVideoIds.length,
    flaggedConflictCount: conflictMessages.length,
    episodes: sortEpisodesNumerically(saved),
    skippedVideoIds,
    conflictMessages,
  };
  if (saved.length > 0) {
    emitWatchLifecycleEvent({ type: 'playlist_batch_imported', result: batchResult });
  }
  return batchResult;
}

/**
 * Removes an episode from the server hybrid registry (both manual and auto-published lists).
 */
export function adminDeleteManualEpisode(episodeId: string): { deleted: boolean; episodeId: string } {
  const cleanId = episodeId.trim();
  const beforeManual = state.manualEpisodes.length;
  const beforeAuto = state.autoPublishedEpisodes.length;

  state.manualEpisodes = state.manualEpisodes.filter(
    (e) => e.id !== cleanId && e.youtubeVideoId !== cleanId
  );
  state.autoPublishedEpisodes = state.autoPublishedEpisodes.filter(
    (e) => e.id !== cleanId && e.youtubeVideoId !== cleanId
  );

  const deleted =
    state.manualEpisodes.length < beforeManual || state.autoPublishedEpisodes.length < beforeAuto;
  if (deleted) {
    saveStateToDisk();
  }
  return { deleted, episodeId: cleanId };
}

/**
 * Previews an official YouTube playlist for the Manage Episodes -> Playlist Import workflow:
 * - Paginates all accessible playlist items (YouTube Data API v3 or official Playlist RSS fallback).
 * - Parses episode numbers, titles, language, provider, and playback availability.
 * - Flags already-existing YouTube video IDs, possible duplicate episode slots, non-episodes, and unavailable videos.
 * - Optionally supplements missing episodes from verified channel uploads already discovered for that anime/season.
 * - Always returns items sorted NUMERICALLY by episode number (never alphabetically).
 */
export async function adminPreviewPlaylistImport(input: {
  playlistUrlOrId: string;
  anilistId: number;
  seriesRootId?: number;
  animeTitle: string;
  seasonNumber: number;
  defaultProviderId?: string;
  defaultLanguage?: WatchLanguageOption;
  supplementFromChannelUploads?: boolean;
}): Promise<PlaylistImportPreviewResponse> {
  const fetched = await fetchYouTubePlaylistPaginated(input.playlistUrlOrId, { maxPages: 25 });
  if (fetched.error && fetched.videos.length === 0) {
    throw new Error(fetched.error);
  }

  const matchedPlaylistProvider = matchChannelToDistributor(
    {
      channelId: fetched.playlistChannelId,
      channelTitle: fetched.playlistChannelTitle,
    },
    state.distributors
  );

  const fallbackProvider =
    matchedPlaylistProvider ||
    state.distributors.find((d) => d.id === input.defaultProviderId) ||
    state.distributors[0];

  const mergedEpisodes = getMergedServerEpisodes();
  const byVideoId = new Map<string, WatchEpisodeRecord>(
    mergedEpisodes.map((ep) => [ep.youtubeVideoId, ep])
  );
  const bySlotKey = new Map<string, WatchEpisodeRecord>();
  for (const ep of mergedEpisodes) {
    bySlotKey.set(
      buildEpisodeDedupKey(
        ep.providerId,
        ep.anilistId,
        ep.seasonNumber,
        ep.episodeNumber,
        ep.language,
        ep.episodeTitle
      ),
      ep
    );
  }

  // Verify availability for RSS-fetched videos in bounded concurrency batches of 6
  const verifiedMap = new Map<
    string,
    { reachable: boolean; embeddable: boolean; status: WatchEpisodeRecord['verificationStatus'] }
  >();

  const toVerify = fetched.videos.filter(
    (v) => v.discoveryMethod !== 'youtube-data-api' || typeof v.embeddable !== 'boolean'
  );
  const CONCURRENCY = 6;
  for (let i = 0; i < toVerify.length; i += CONCURRENCY) {
    const batch = toVerify.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map((v) =>
        verifyYouTubeVideoAvailability(v.videoId).catch(() => ({
          videoId: v.videoId,
          reachable: false,
          embeddable: false,
          status: 'unavailable' as const,
        }))
      )
    );
    for (const r of results) {
      verifiedMap.set(r.videoId, {
        reachable: r.reachable,
        embeddable: r.embeddable,
        status: r.status,
      });
    }
  }

  const previewItems: PlaylistImportPreviewItem[] = [];
  const seenPlaylistVideoIds = new Set<string>();
  const seenEpisodeNumbers = new Set<number>();

  for (const vid of fetched.videos) {
    if (seenPlaylistVideoIds.has(vid.videoId)) continue;
    seenPlaylistVideoIds.add(vid.videoId);

    const videoProvider =
      matchChannelToDistributor(
        { channelId: vid.channelId, channelTitle: vid.channelTitle },
        state.distributors
      ) || fallbackProvider;

    const parsed = parseDistributorVideoTitle(vid.title, vid.description);
    const classified = classifyYouTubeUploadContent(vid.title, vid.description, vid.durationSeconds);
    const explicitLang = hasExplicitLanguageTag(
      `${vid.title} ${fetched.playlistTitle}`,
      vid.description
    );
    const language: WatchLanguageOption = explicitLang
      ? parsed.language
      : input.defaultLanguage || parsed.language;
    const subtitles =
      parsed.subtitles || (language === 'Japanese' ? 'English Subtitles' : `${language} Audio`);

    let reachable = true;
    let embeddable = true;
    let verificationStatus: WatchEpisodeRecord['verificationStatus'] = 'verified';

    if (vid.discoveryMethod === 'youtube-data-api' && typeof vid.embeddable === 'boolean') {
      const isPublic = vid.privacyStatus === 'public';
      reachable = isPublic;
      embeddable = isPublic && vid.embeddable;
      verificationStatus = !isPublic
        ? 'unavailable'
        : !vid.embeddable
          ? 'embed_disabled'
          : 'verified';
    } else {
      const vRes = verifiedMap.get(vid.videoId);
      if (vRes) {
        reachable = vRes.reachable;
        embeddable = vRes.embeddable;
        verificationStatus = vRes.status;
      }
    }

    const epNum = parsed.episodeNumber;
    if (typeof epNum === 'number') seenEpisodeNumbers.add(epNum);
    const epTitle =
      parsed.episodeSubtitle || (epNum !== null ? `Episode ${epNum}` : vid.title.slice(0, 120));

    const existingSameVideo = byVideoId.get(vid.videoId);
    const bundledSameVideo = !existingSameVideo && BUNDLED_VIDEO_IDS.has(vid.videoId);
    const slotKey =
      epNum !== null
        ? buildEpisodeDedupKey(
            videoProvider.id,
            input.anilistId,
            input.seasonNumber,
            epNum,
            language,
            epTitle
          )
        : null;
    const slotConflict = slotKey ? bySlotKey.get(slotKey) : undefined;

    let status: PlaylistImportPreviewItem['status'] = 'ready';
    let statusReason = 'Verified episode ready to import.';
    let selectedByDefault = true;
    let existingConflict: PlaylistImportPreviewItem['existingConflict'];

    if (existingSameVideo || bundledSameVideo) {
      status = 'already_exists';
      statusReason = existingSameVideo
        ? `Already in catalogue as ${existingSameVideo.animeTitle} S${existingSameVideo.seasonNumber} E${existingSameVideo.episodeNumber} (${existingSameVideo.entryOrigin || 'automatic'}). Skipped to prevent duplicates.`
        : 'Already in ANIKORA starter catalogue. Skipped to prevent duplicates.';
      selectedByDefault = false;
      if (existingSameVideo) {
        existingConflict = {
          episodeId: existingSameVideo.id,
          videoId: existingSameVideo.youtubeVideoId,
          animeTitle: existingSameVideo.animeTitle,
          seasonNumber: existingSameVideo.seasonNumber,
          episodeNumber: existingSameVideo.episodeNumber,
          language: existingSameVideo.language,
          providerName: existingSameVideo.providerName,
          entryOrigin: existingSameVideo.entryOrigin || 'automatic',
        };
      }
    } else if (!reachable || !embeddable) {
      status = 'unavailable';
      statusReason =
        verificationStatus === 'embed_disabled'
          ? 'Embedding disabled on YouTube — cannot play inside ANIKORA.'
          : 'Video is private, removed, or unavailable on YouTube.';
      selectedByDefault = false;
    } else if (!classified.isEpisodeCandidate) {
      status = 'non_episode';
      statusReason = classified.reason;
      selectedByDefault = false;
    } else if (slotConflict && slotConflict.youtubeVideoId !== vid.videoId) {
      status = 'possible_duplicate';
      statusReason = `Slot S${input.seasonNumber} E${epNum} (${language}) already has video ${slotConflict.youtubeVideoId} (${slotConflict.entryOrigin || 'automatic'}). Review before importing.`;
      selectedByDefault = false;
      existingConflict = {
        episodeId: slotConflict.id,
        videoId: slotConflict.youtubeVideoId,
        animeTitle: slotConflict.animeTitle,
        seasonNumber: slotConflict.seasonNumber,
        episodeNumber: slotConflict.episodeNumber,
        language: slotConflict.language,
        providerName: slotConflict.providerName,
        entryOrigin: slotConflict.entryOrigin || 'automatic',
      };
    }

    previewItems.push({
      videoId: vid.videoId,
      title: vid.title,
      thumbnailUrl: vid.thumbnailUrl,
      publishedAt: vid.publishedAt,
      durationSeconds: vid.durationSeconds ?? null,
      viewCount: vid.viewCount ?? null,
      channelId: vid.channelId || videoProvider.channelId,
      channelTitle: vid.channelTitle || videoProvider.name,
      providerId: videoProvider.id,
      providerName: videoProvider.name,
      seasonNumber: input.seasonNumber,
      episodeNumber: epNum,
      episodeTitle: epTitle,
      language,
      subtitles,
      needsLanguageConfirmation: !explicitLang,
      reachable,
      embeddable,
      verificationStatus,
      contentType: classified.contentType,
      status,
      statusReason,
      selectedByDefault,
      existingConflict,
    });
  }

  // Optional: supplement missing episodes from verified channel uploads already discovered for this anime + season
  let supplementedCount = 0;
  if (input.supplementFromChannelUploads) {
    const matchingChannelEpisodes = state.autoPublishedEpisodes.filter((ep) => {
      const animeMatches =
        ep.anilistId === input.anilistId ||
        (input.seriesRootId && ep.seriesRootId === input.seriesRootId);
      return (
        animeMatches &&
        ep.seasonNumber === input.seasonNumber &&
        ep.embeddable &&
        (ep.verificationStatus === 'verified' || ep.verificationStatus === 'available') &&
        !seenPlaylistVideoIds.has(ep.youtubeVideoId) &&
        !seenEpisodeNumbers.has(ep.episodeNumber)
      );
    });

    for (const ep of matchingChannelEpisodes) {
      seenPlaylistVideoIds.add(ep.youtubeVideoId);
      seenEpisodeNumbers.add(ep.episodeNumber);
      supplementedCount++;
      previewItems.push({
        videoId: ep.youtubeVideoId,
        title: `${ep.animeTitle} - ${ep.episodeTitle}`,
        thumbnailUrl: ep.thumbnailUrl || `https://i.ytimg.com/vi/${ep.youtubeVideoId}/hqdefault.jpg`,
        publishedAt: ep.publishedAt || ep.lastVerifiedAt,
        durationSeconds: ep.durationSeconds ?? null,
        viewCount: ep.viewCount ?? null,
        channelId: ep.channelId,
        channelTitle: ep.providerName,
        providerId: ep.providerId,
        providerName: ep.providerName,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeTitle: ep.episodeTitle,
        language: ep.language,
        subtitles: ep.subtitles || '',
        needsLanguageConfirmation: false,
        reachable: true,
        embeddable: true,
        verificationStatus: 'verified',
        contentType: 'full_episode',
        status: 'channel_supplement',
        statusReason: `Supplemented from verified ${ep.providerName} channel uploads (already live in catalogue).`,
        selectedByDefault: false,
        fromChannelSupplement: true,
      });
    }
  }

  // Always sort NUMERICALLY by episode number (never alphabetically!), putting unnumbered items at the end
  previewItems.sort((a, b) => {
    const aNum = a.episodeNumber ?? Number.MAX_SAFE_INTEGER;
    const bNum = b.episodeNumber ?? Number.MAX_SAFE_INTEGER;
    if (aNum !== bNum) return aNum - bNum;
    return a.title.localeCompare(b.title);
  });

  const warning =
    fetched.method === 'youtube-rss' && fetched.videos.length >= 15
      ? 'YouTube Playlist RSS returns up to 15 items per playlist. Configure YOUTUBE_DATA_API_KEY on the server to paginate full 50+ episode playlists automatically.'
      : fetched.error;

  return {
    playlistId: fetched.playlistId,
    playlistTitle: fetched.playlistTitle || `Playlist ${fetched.playlistId}`,
    method: fetched.method,
    pagesFetched: fetched.pagesFetched,
    totalItemsFetched: fetched.videos.length,
    hasMorePages: fetched.hasMorePages,
    quotaExceeded: fetched.quotaExceeded,
    detectedProviderId: matchedPlaylistProvider?.id ?? null,
    detectedProviderName: matchedPlaylistProvider?.name ?? null,
    supplementedCount,
    items: previewItems,
    warning,
  };
}

// ============================================================================
// SENPAI AI MANAGER INTEGRATION HOOKS (Inspection, Safe Repair, Lossless Undo)
// ============================================================================

export type WatchLifecycleEvent =
  | {
      type: 'sync_completed';
      job: WatchSyncJobRecord;
      newlyPublishedEpisodes: WatchEpisodeRecord[];
    }
  | {
      type: 'manual_episode_saved';
      episode: WatchEpisodeRecord;
      isNew: boolean;
    }
  | {
      type: 'playlist_batch_imported';
      result: ManualBatchImportResult;
    }
  | {
      type: 'episode_recovered';
      episode: WatchEpisodeRecord;
    };

type WatchLifecycleListener = (event: WatchLifecycleEvent) => void;
const lifecycleListeners: WatchLifecycleListener[] = [];

export function registerWatchLifecycleListener(listener: WatchLifecycleListener): () => void {
  lifecycleListeners.push(listener);
  return () => {
    const idx = lifecycleListeners.indexOf(listener);
    if (idx >= 0) lifecycleListeners.splice(idx, 1);
  };
}

function emitWatchLifecycleEvent(event: WatchLifecycleEvent): void {
  for (const listener of lifecycleListeners) {
    try {
      listener(event);
    } catch {
      // Never let a listener break Watch operations
    }
  }
}

export function getWatchStateForSenpaiInspection(): {
  autoPublishedEpisodes: WatchEpisodeRecord[];
  manualEpisodes: WatchEpisodeRecord[];
  distributors: WatchProvider[];
  discoveries: DiscoveredVideoRecord[];
  syncLogs: WatchSyncJobRecord[];
  syncCursors: ProviderSyncCursor[];
  lastSyncAt: string | null;
  lastRecheckAt: string | null;
  bundledVideoIds: string[];
} {
  return {
    autoPublishedEpisodes: state.autoPublishedEpisodes.map((e) => ({ ...e })),
    manualEpisodes: state.manualEpisodes.map((e) => ({ ...e })),
    distributors: state.distributors.map((d) => ({ ...d })),
    discoveries: state.discoveries.slice(0, 500).map((d) => ({ ...d })),
    syncLogs: state.syncLogs.slice(0, 50).map((l) => ({ ...l })),
    syncCursors: Object.values(state.syncCursors).map((c) => ({ ...c })),
    lastSyncAt: state.lastSyncAt,
    lastRecheckAt: state.lastRecheckAt,
    bundledVideoIds: Array.from(BUNDLED_VIDEO_IDS),
  };
}

/**
 * Safely mutates stored episode arrays for deterministic Senpai auto-repairs
 * and lossless undo restoration. Always persists to disk immediately.
 */
export function applySenpaiStateMutation(
  mutator: (mutable: {
    autoPublishedEpisodes: WatchEpisodeRecord[];
    manualEpisodes: WatchEpisodeRecord[];
    discoveries: DiscoveredVideoRecord[];
  }) => boolean
): boolean {
  const changed = mutator(state);
  if (changed) {
    saveStateToDisk();
  }
  return changed;
}

export function startWatchBackgroundScheduler(): void {
  restartWatchBackgroundScheduler();
  console.log(
    `[ANIKORA WATCH Scheduler] Ready (enabled=${state.config.enabled}, interval=${state.config.intervalHours}h, mode=${isYouTubeDataApiConfigured() ? 'youtube-data-api' : 'youtube-rss'}, storage=${storageMode}, autoEpisodes=${state.autoPublishedEpisodes.length}, manualEpisodes=${state.manualEpisodes.length})`
  );
}
