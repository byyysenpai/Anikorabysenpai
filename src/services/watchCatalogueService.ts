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
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  VERIFIED_WATCH_EPISODES,
  VERIFIED_WATCH_PROVIDERS,
} from '../data/verifiedWatchCatalogue';
import { auth, db, logFirestoreError, OperationType } from '../lib/firebase';
import { trackFirestoreRead, trackFirestoreWrite } from './resourceMonitor';
import {
  AnimeWatchSummary,
  DiscoveredVideoRecord,
  DistributorHealthStatus,
  DistributorVerificationLevel,
  EpisodeEntryOrigin,
  EpisodeMatchConfidence,
  EpisodeVerificationStatus,
  episodeMatchesLanguage,
  episodeMatchesRegion,
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  isEpisodePlayableRecord,
  isProviderApproved,
  isValidYouTubeChannelId,
  isValidYouTubeVideoId,
  ManualBatchImportResult,
  PlaylistImportPreviewResponse,
  ProviderSyncCursor,
  ResolvedYouTubeVideoMetadata,
  WatchAccessType,
  WatchAdminDashboardData,
  WatchBadgeInfo,
  WatchEpisodeDiscussion,
  WatchEpisodeRecord,
  WatchEpisodeReport,
  WatchFilterState,
  WatchLanguageOption,
  WatchProvider,
  WatchSchedulerConfig,
  WatchSyncJobRecord,
  YouTubeVerificationResult,
} from '../types/watch';

const CATALOGUE_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes
const VERIFY_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

interface CatalogueCache {
  providers: WatchProvider[];
  episodes: WatchEpisodeRecord[];
  syncCursors: ProviderSyncCursor[];
  youtubeDataApiConfigured: boolean;
  lastSyncAt: string | null;
  nextScheduledSyncAt: string | null;
  loadedFromFirestore: boolean;
  expiresAt: number;
}

let catalogueCache: CatalogueCache | null = null;
const clientVerifyCache = new Map<string, { expiresAt: number; data: YouTubeVerificationResult }>();

function mergeProviders(
  serverProviders: WatchProvider[],
  firestoreProviders: WatchProvider[]
): WatchProvider[] {
  const map = new Map<string, WatchProvider>();
  for (const p of VERIFIED_WATCH_PROVIDERS) {
    map.set(p.id, p);
  }
  for (const p of serverProviders) {
    map.set(p.id, p);
  }
  for (const p of firestoreProviders) {
    map.set(p.id, p);
  }
  return Array.from(map.values());
}

function mergeEpisodes(
  serverEpisodes: WatchEpisodeRecord[],
  firestoreEpisodes: WatchEpisodeRecord[]
): WatchEpisodeRecord[] {
  const byId = new Map<string, WatchEpisodeRecord>();
  const videoIdToRecordId = new Map<string, string>();

  const applyRecord = (ep: WatchEpisodeRecord, defaultOrigin: EpisodeEntryOrigin) => {
    const normalized: WatchEpisodeRecord = {
      ...ep,
      entryOrigin: ep.entryOrigin || defaultOrigin,
      adminLocked: ep.adminLocked ?? defaultOrigin !== 'automatic',
    };
    const existingForVideo = videoIdToRecordId.get(normalized.youtubeVideoId);
    if (existingForVideo && existingForVideo !== normalized.id) {
      byId.delete(existingForVideo);
    }
    byId.set(normalized.id, normalized);
    videoIdToRecordId.set(normalized.youtubeVideoId, normalized.id);
  };

  for (const ep of VERIFIED_WATCH_EPISODES) applyRecord(ep, 'automatic');
  for (const ep of serverEpisodes) applyRecord(ep, ep.entryOrigin || 'automatic');
  for (const ep of firestoreEpisodes) applyRecord(ep, ep.entryOrigin || 'manual');

  // Always sort numerically by season -> episode (never alphabetically!)
  return Array.from(byId.values()).sort((a, b) => {
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId;
    if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
    if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
    if (a.language !== b.language) return a.language.localeCompare(b.language);
    return a.providerName.localeCompare(b.providerName);
  });
}

export function getBundledCatalogueSnapshot(): {
  providers: WatchProvider[];
  episodes: WatchEpisodeRecord[];
} {
  return {
    providers: VERIFIED_WATCH_PROVIDERS,
    episodes: VERIFIED_WATCH_EPISODES,
  };
}

/**
 * Loads the merged 3-layer ANIKORA WATCH catalogue:
 * 1. Version-controlled bundled baseline
 * 2. Server automated discovery & auto-published episodes (`/api/watch/catalogue`)
 * 3. Admin-managed Firestore overrides (`/watch_providers` & `/watch_episodes`)
 * Uses bounded one-time reads and a 3-minute cache — zero persistent Firestore listeners.
 */
export async function loadWatchCatalogue(forceRefresh = false): Promise<{
  providers: WatchProvider[];
  episodes: WatchEpisodeRecord[];
  syncCursors: ProviderSyncCursor[];
  youtubeDataApiConfigured: boolean;
  lastSyncAt: string | null;
  nextScheduledSyncAt: string | null;
}> {
  const now = Date.now();
  if (!forceRefresh && catalogueCache && catalogueCache.expiresAt > now) {
    return {
      providers: catalogueCache.providers,
      episodes: catalogueCache.episodes,
      syncCursors: catalogueCache.syncCursors,
      youtubeDataApiConfigured: catalogueCache.youtubeDataApiConfigured,
      lastSyncAt: catalogueCache.lastSyncAt,
      nextScheduledSyncAt: catalogueCache.nextScheduledSyncAt,
    };
  }

  let serverProviders: WatchProvider[] = [];
  let serverEpisodes: WatchEpisodeRecord[] = [];
  let syncCursors: ProviderSyncCursor[] = [];
  let youtubeDataApiConfigured = false;
  let lastSyncAt: string | null = null;
  let nextScheduledSyncAt: string | null = null;

  let fsProviders: WatchProvider[] = [];
  let fsEpisodes: WatchEpisodeRecord[] = [];
  let loadedFromFirestore = false;

  const [serverRes, firestoreRes] = await Promise.allSettled([
    fetch('/api/watch/catalogue').then(async (r) => {
      if (!r.ok) return null;
      return (await r.json()) as {
        distributors?: WatchProvider[];
        episodes?: WatchEpisodeRecord[];
        syncCursors?: ProviderSyncCursor[];
        youtubeDataApiConfigured?: boolean;
        lastSyncAt?: string | null;
        nextScheduledSyncAt?: string | null;
      };
    }),
    Promise.all([
      getDocs(query(collection(db, 'watch_providers'), limit(100))),
      getDocs(query(collection(db, 'watch_episodes'), limit(1000))),
    ]),
  ]);

  if (serverRes.status === 'fulfilled' && serverRes.value) {
    serverProviders = Array.isArray(serverRes.value.distributors)
      ? serverRes.value.distributors
      : [];
    serverEpisodes = Array.isArray(serverRes.value.episodes) ? serverRes.value.episodes : [];
    syncCursors = Array.isArray(serverRes.value.syncCursors) ? serverRes.value.syncCursors : [];
    youtubeDataApiConfigured = Boolean(serverRes.value.youtubeDataApiConfigured);
    lastSyncAt = serverRes.value.lastSyncAt ?? null;
    nextScheduledSyncAt = serverRes.value.nextScheduledSyncAt ?? null;
  }

  if (firestoreRes.status === 'fulfilled') {
    const [provSnap, epSnap] = firestoreRes.value;
    trackFirestoreRead('watch:catalogueLoad', Math.max(1, provSnap.size + epSnap.size));
    loadedFromFirestore = true;

    fsProviders = provSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const cat = data.category;
      return {
        id: String(data.id ?? d.id),
        name: String(data.name ?? 'Official Source'),
        channelId: String(data.channelId ?? ''),
        channelHandle: String(data.channelHandle ?? ''),
        channelUrl: String(data.channelUrl ?? ''),
        officialWebsite:
          typeof data.officialWebsite === 'string' ? data.officialWebsite : undefined,
        category:
          cat === 'muse-india' ||
          cat === 'ani-one-india' ||
          cat === 'muse-asia' ||
          cat === 'ani-one-asia'
            ? cat
            : 'other',
        supportedRegions: Array.isArray(data.supportedRegions)
          ? data.supportedRegions.map(String)
          : ['IN'],
        supportedLanguages: Array.isArray(data.supportedLanguages)
          ? (data.supportedLanguages.map(String) as WatchLanguageOption[])
          : undefined,
        verifiedOfficial: Boolean(data.verifiedOfficial),
        verificationLevel:
          (data.verificationLevel as DistributorVerificationLevel | undefined) ??
          (Boolean(data.verifiedOfficial) ? 'approved' : 'discovered'),
        rightsVerified:
          typeof data.rightsVerified === 'boolean'
            ? data.rightsVerified
            : Boolean(data.verifiedOfficial),
        healthStatus: (data.healthStatus as DistributorHealthStatus | undefined) ?? 'healthy',
        enabled: typeof data.enabled === 'boolean' ? data.enabled : true,
        lastCheckedAt: typeof data.lastCheckedAt === 'string' ? data.lastCheckedAt : undefined,
        verifiedAt: String(data.verifiedAt ?? new Date().toISOString()),
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        source: 'firestore',
      };
    });

    fsEpisodes = epSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const originRaw = data.entryOrigin;
      const entryOrigin: EpisodeEntryOrigin =
        originRaw === 'automatic' || originRaw === 'playlist_import' ? originRaw : 'manual';
      return {
        id: String(data.id ?? d.id),
        anilistId: Number(data.anilistId ?? 0),
        seriesRootId:
          typeof data.seriesRootId === 'number' && data.seriesRootId > 0
            ? data.seriesRootId
            : undefined,
        animeTitle: String(data.animeTitle ?? ''),
        providerId: String(data.providerId ?? ''),
        providerName: String(data.providerName ?? ''),
        channelId: String(data.channelId ?? ''),
        youtubeVideoId: String(data.youtubeVideoId ?? ''),
        seasonNumber: Number(data.seasonNumber ?? 1),
        episodeNumber: Number(data.episodeNumber ?? 1),
        episodeTitle: String(data.episodeTitle ?? 'Episode'),
        description: typeof data.description === 'string' ? data.description : undefined,
        thumbnailUrl: typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : undefined,
        publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
        durationSeconds:
          typeof data.durationSeconds === 'number' ? data.durationSeconds : null,
        viewCount: typeof data.viewCount === 'number' ? data.viewCount : null,
        playlistId: typeof data.playlistId === 'string' ? data.playlistId : undefined,
        playlistTitle: typeof data.playlistTitle === 'string' ? data.playlistTitle : undefined,
        language: (data.language as WatchLanguageOption) || 'Japanese',
        subtitles: typeof data.subtitles === 'string' ? data.subtitles : undefined,
        regions: Array.isArray(data.regions) ? data.regions.map(String) : ['IN'],
        availabilityType: data.availabilityType === 'paid' ? 'paid' : 'free',
        verificationStatus:
          (data.verificationStatus as EpisodeVerificationStatus) || 'unverified',
        lastVerifiedAt: String(data.lastVerifiedAt ?? new Date().toISOString()),
        embeddable: Boolean(data.embeddable),
        published: typeof data.published === 'boolean' ? data.published : true,
        matchConfidence: (data.matchConfidence as EpisodeMatchConfidence | undefined) ?? 'manual',
        matchReasoning:
          typeof data.matchReasoning === 'string' ? data.matchReasoning : undefined,
        providerType: data.providerType === 'external_sdk' ? 'external_sdk' : 'youtube',
        entryOrigin,
        adminLocked: typeof data.adminLocked === 'boolean' ? data.adminLocked : true,
        source: 'firestore',
      };
    });
  } else {
    logFirestoreError(firestoreRes.reason, OperationType.LIST, 'watch_episodes');
  }

  const providers = mergeProviders(serverProviders, fsProviders);
  const episodes = mergeEpisodes(serverEpisodes, fsEpisodes);

  catalogueCache = {
    providers,
    episodes,
    syncCursors,
    youtubeDataApiConfigured,
    lastSyncAt,
    nextScheduledSyncAt,
    loadedFromFirestore,
    expiresAt: now + CATALOGUE_CACHE_TTL_MS,
  };

  return {
    providers,
    episodes,
    syncCursors,
    youtubeDataApiConfigured,
    lastSyncAt,
    nextScheduledSyncAt,
  };
}

export function invalidateWatchCatalogueCache(): void {
  catalogueCache = null;
}

export function episodeMatchesWatchFilters(
  ep: WatchEpisodeRecord,
  providersById: Map<string, WatchProvider>,
  filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>
): boolean {
  if (!isEpisodePlayableRecord(ep)) return false;

  const provider = providersById.get(ep.providerId);
  if (provider && !isProviderApproved(provider)) return false;

  if (!episodeMatchesRegion(ep.regions, filters.region)) return false;
  if (!episodeMatchesLanguage(ep.language, filters.language)) return false;

  if (filters.accessType !== 'all' && ep.availabilityType !== filters.accessType) {
    return false;
  }

  if (filters.provider !== 'all') {
    const category =
      provider?.category ??
      (ep.providerId === 'muse-india'
        ? 'muse-india'
        : ep.providerId === 'ani-one-india'
          ? 'ani-one-india'
          : ep.providerId === 'muse-asia'
            ? 'muse-asia'
            : ep.providerId === 'ani-one-asia'
              ? 'ani-one-asia'
              : 'other');
    if (category !== filters.provider) return false;
  }

  return true;
}

export function getMatchingWatchAnimeIds(
  episodes: WatchEpisodeRecord[],
  providers: WatchProvider[],
  filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>
): number[] {
  const providersById = new Map(providers.map((p) => [p.id, p]));
  const ids = new Set<number>();

  for (const ep of episodes) {
    if (episodeMatchesWatchFilters(ep, providersById, filters)) {
      // Index canonical franchise root (Season 1) when known so Season 1 & Season 2 don't create duplicate anime entries
      ids.add(ep.seriesRootId ?? ep.anilistId);
    }
  }
  return Array.from(ids);
}

/**
 * Resolves all verified episodes belonging to a franchise (exact AniList ID + linked Season 1 /
 * Season 2+ entries sharing `seriesRootId` or AniList SEQUEL/PREQUEL relation IDs).
 * Deduplicates strictly by `youtubeVideoId` while preserving separate seasons, languages & providers.
 */
export function resolveFranchiseEpisodes(
  anilistId: number,
  episodes: WatchEpisodeRecord[],
  relatedAnilistIds: number[] = []
): WatchEpisodeRecord[] {
  const direct = episodes.filter((ep) => ep.anilistId === anilistId || ep.seriesRootId === anilistId);
  const rootIds = new Set<number>([anilistId, ...relatedAnilistIds]);
  for (const ep of direct) {
    rootIds.add(ep.anilistId);
    if (ep.seriesRootId) rootIds.add(ep.seriesRootId);
  }
  // Second pass: catch any sibling season whose seriesRootId matches a discovered root
  for (const ep of episodes) {
    if (rootIds.has(ep.anilistId) && ep.seriesRootId) {
      rootIds.add(ep.seriesRootId);
    }
  }

  const seenVideo = new Set<string>();
  const matched: WatchEpisodeRecord[] = [];
  for (const ep of episodes) {
    const belongs =
      rootIds.has(ep.anilistId) || (ep.seriesRootId !== undefined && rootIds.has(ep.seriesRootId));
    if (!belongs) continue;
    if (seenVideo.has(ep.youtubeVideoId)) continue;
    seenVideo.add(ep.youtubeVideoId);
    matched.push(ep);
  }
  return matched;
}

export function buildAnimeWatchSummary(
  anilistId: number,
  episodes: WatchEpisodeRecord[],
  providers: WatchProvider[],
  regionFilter: WatchFilterState['region'] = 'IN'
): AnimeWatchSummary {
  const providersById = new Map(providers.map((p) => [p.id, p]));
  const franchiseEps = resolveFranchiseEpisodes(anilistId, episodes);
  const matching = franchiseEps.filter((ep) => {
    if (!isEpisodePlayableRecord(ep)) return false;
    const prov = providersById.get(ep.providerId);
    if (prov && !isProviderApproved(prov)) return false;
    return episodeMatchesRegion(ep.regions, regionFilter);
  });

  if (matching.length === 0) {
    return {
      anilistId,
      isPlayable: false,
      episodeCount: 0,
      seasons: [],
      providers: [],
      languages: [],
      regions: [],
      hasFree: false,
      hasPaid: false,
      hasHindi: false,
      hasMultipleSources: false,
      badges: [],
    };
  }

  const seasonSet = new Set<number>();
  const langSet = new Set<WatchLanguageOption>();
  const regionSet = new Set<string>();
  const providerMap = new Map<
    string,
    { id: string; name: string; category: WatchProvider['category'] }
  >();
  let hasFree = false;
  let hasPaid = false;

  for (const ep of matching) {
    seasonSet.add(ep.seasonNumber);
    langSet.add(ep.language);
    for (const r of ep.regions) regionSet.add(r.toUpperCase());
    if (ep.availabilityType === 'free') hasFree = true;
    if (ep.availabilityType === 'paid') hasPaid = true;

    if (!providerMap.has(ep.providerId)) {
      const prov = providersById.get(ep.providerId);
      providerMap.set(ep.providerId, {
        id: ep.providerId,
        name: prov?.name ?? ep.providerName,
        category: prov?.category ?? 'other',
      });
    }
  }

  const hasHindi = langSet.has('Hindi');
  const hasMultipleSources = providerMap.size > 1;

  const badges: WatchBadgeInfo[] = [];
  if (hasFree) {
    badges.push({ label: 'FREE TO WATCH', tone: 'orange' });
  } else {
    badges.push({ label: 'WATCH AVAILABLE', tone: 'orange' });
  }

  if (hasHindi) {
    badges.push({ label: 'HINDI AVAILABLE', tone: 'cyan' });
  } else if (hasMultipleSources) {
    badges.push({ label: 'MULTIPLE SOURCES', tone: 'violet' });
  }

  return {
    anilistId,
    isPlayable: true,
    episodeCount: matching.length,
    seasons: Array.from(seasonSet).sort((a, b) => a - b),
    providers: Array.from(providerMap.values()),
    languages: Array.from(langSet),
    regions: Array.from(regionSet),
    hasFree,
    hasPaid,
    hasHindi,
    hasMultipleSources,
    badges,
  };
}

export async function verifyEpisodeAvailability(
  videoId: string
): Promise<YouTubeVerificationResult | null> {
  const clean = videoId.trim();
  if (!isValidYouTubeVideoId(clean)) return null;

  const now = Date.now();
  const cached = clientVerifyCache.get(clean);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  try {
    const res = await fetch(`/api/watch/verify/${encodeURIComponent(clean)}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { verification?: YouTubeVerificationResult };
    if (json.verification) {
      clientVerifyCache.set(clean, {
        expiresAt: now + VERIFY_CACHE_TTL_MS,
        data: json.verification,
      });
      return json.verification;
    }
    return null;
  } catch {
    return null;
  }
}

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in as a platform administrator to perform this action.');
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function adminVerifyYouTubeVideos(
  videoIds: string[],
  options: { expectedChannelId?: string; bypassCache?: boolean } = {}
): Promise<{ results: YouTubeVerificationResult[]; youtubeDataApiConfigured: boolean }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/verify-batch', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      videoIds,
      expectedChannelId: options.expectedChannelId,
      bypassCache: options.bypassCache ?? true,
    }),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Verification failed (HTTP ${res.status}).`);
  }

  return (await res.json()) as {
    results: YouTubeVerificationResult[];
    youtubeDataApiConfigured: boolean;
  };
}

// =========================================================================
// Server Automation & Operations Dashboard APIs (Admin-Only)
// =========================================================================

export async function adminFetchWatchDashboard(): Promise<WatchAdminDashboardData> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/dashboard', { headers });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to load dashboard (HTTP ${res.status}).`);
  }
  return (await res.json()) as WatchAdminDashboardData;
}

export async function adminTriggerWatchSync(options?: {
  distributorId?: string;
  maxPerChannel?: number;
  mode?: 'incremental' | 'full_backfill' | 'resume';
  maxPages?: number;
}): Promise<{ job: WatchSyncJobRecord; dashboard: WatchAdminDashboardData }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify(options || {}),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Sync failed (HTTP ${res.status}).`);
  }
  invalidateWatchCatalogueCache();
  return (await res.json()) as { job: WatchSyncJobRecord; dashboard: WatchAdminDashboardData };
}

export async function adminRecheckWatchEpisodes(): Promise<{
  summary: { checked: number; healthy: number; flagged: number; checkedAt: string };
  dashboard: WatchAdminDashboardData;
}> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/recheck-episodes', {
    method: 'POST',
    headers,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Availability recheck failed (HTTP ${res.status}).`);
  }
  invalidateWatchCatalogueCache();
  return (await res.json()) as {
    summary: { checked: number; healthy: number; flagged: number; checkedAt: string };
    dashboard: WatchAdminDashboardData;
  };
}

export async function adminUpdateSchedulerConfig(
  patch: Partial<WatchSchedulerConfig>
): Promise<{ config: WatchSchedulerConfig; dashboard: WatchAdminDashboardData }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/scheduler', {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to update scheduler settings (HTTP ${res.status}).`);
  }
  return (await res.json()) as { config: WatchSchedulerConfig; dashboard: WatchAdminDashboardData };
}

export async function adminSyncServerDistributor(input: {
  id: string;
  name: string;
  channelId: string;
  channelHandle: string;
  channelUrl: string;
  officialWebsite?: string;
  category: WatchProvider['category'];
  supportedRegions: string[];
  supportedLanguages?: WatchLanguageOption[];
  verificationLevel: DistributorVerificationLevel;
  rightsVerified: boolean;
  enabled: boolean;
  notes?: string;
}): Promise<{ distributor: WatchProvider; dashboard: WatchAdminDashboardData }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/distributors', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to sync distributor (HTTP ${res.status}).`);
  }
  invalidateWatchCatalogueCache();
  return (await res.json()) as {
    distributor: WatchProvider;
    dashboard: WatchAdminDashboardData;
  };
}

export async function adminDecideDiscoveryRecord(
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
): Promise<{
  discovery: DiscoveredVideoRecord;
  episode?: WatchEpisodeRecord;
  dashboard: WatchAdminDashboardData;
}> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(`/api/watch/admin/discoveries/${encodeURIComponent(discoveryId)}/decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to process discovery decision (HTTP ${res.status}).`);
  }
  invalidateWatchCatalogueCache();
  return (await res.json()) as {
    discovery: DiscoveredVideoRecord;
    episode?: WatchEpisodeRecord;
    dashboard: WatchAdminDashboardData;
  };
}

// =========================================================================
// Admin Catalogue Management (Firestore — Protected by isPlatformAdmin())
// =========================================================================

export async function adminSaveWatchProvider(input: {
  id: string;
  name: string;
  channelId: string;
  channelHandle: string;
  channelUrl: string;
  officialWebsite?: string;
  category: WatchProvider['category'];
  supportedRegions: string[];
  supportedLanguages?: WatchLanguageOption[];
  verifiedOfficial: boolean;
  verificationLevel?: DistributorVerificationLevel;
  rightsVerified?: boolean;
  healthStatus?: DistributorHealthStatus;
  enabled?: boolean;
  notes?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const safeId = input.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  if (!safeId) throw new Error('Provider ID is required.');
  if (!isValidYouTubeChannelId(input.channelId)) {
    throw new Error('Channel ID must be a valid 24-character YouTube channel ID starting with UC.');
  }

  const regions = input.supportedRegions
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 30);
  if (regions.length === 0) throw new Error('At least one supported region code is required.');

  const level: DistributorVerificationLevel =
    input.verificationLevel ?? (input.verifiedOfficial ? 'approved' : 'discovered');

  const payload: Record<string, unknown> = {
    id: safeId,
    name: input.name.trim().slice(0, 80),
    channelId: input.channelId.trim(),
    channelHandle: input.channelHandle.trim().slice(0, 64),
    channelUrl: input.channelUrl.trim().slice(0, 200),
    category: input.category,
    supportedRegions: regions,
    verifiedOfficial: Boolean(input.verifiedOfficial),
    verificationLevel: level,
    rightsVerified:
      typeof input.rightsVerified === 'boolean'
        ? input.rightsVerified
        : level === 'rights_verified' || level === 'approved',
    healthStatus: input.enabled === false ? 'disabled' : input.healthStatus ?? 'healthy',
    enabled: input.enabled !== false,
    verifiedAt: new Date().toISOString(),
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  };
  if (input.officialWebsite && input.officialWebsite.trim()) {
    payload.officialWebsite = input.officialWebsite.trim().slice(0, 200);
  }
  if (input.supportedLanguages && input.supportedLanguages.length > 0) {
    payload.supportedLanguages = input.supportedLanguages.slice(0, 10);
  }
  if (input.notes && input.notes.trim()) {
    payload.notes = input.notes.trim().slice(0, 300);
  }

  const path = `watch_providers/${safeId}`;
  try {
    await setDoc(doc(db, 'watch_providers', safeId), payload);
    trackFirestoreWrite('watch:adminSaveProvider', 1);
    // Also mirror to server discovery engine so automated checks use it immediately
    await adminSyncServerDistributor({
      id: safeId,
      name: input.name.trim(),
      channelId: input.channelId.trim(),
      channelHandle: input.channelHandle.trim(),
      channelUrl: input.channelUrl.trim(),
      officialWebsite: input.officialWebsite?.trim(),
      category: input.category,
      supportedRegions: regions,
      supportedLanguages: input.supportedLanguages,
      verificationLevel: level,
      rightsVerified: Boolean(payload.rightsVerified),
      enabled: Boolean(payload.enabled),
      notes: input.notes?.trim(),
    }).catch(() => undefined);
    invalidateWatchCatalogueCache();
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, path);
    throw err;
  }
}

export async function adminResolveYouTubeVideo(
  urlOrId: string
): Promise<ResolvedYouTubeVideoMetadata> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/resolve-video', {
    method: 'POST',
    headers,
    body: JSON.stringify({ urlOrId }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Could not resolve YouTube video (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as { video: ResolvedYouTubeVideoMetadata };
  return json.video;
}

export async function adminPreviewYouTubePlaylist(input: {
  playlistUrlOrId: string;
  anilistId: number;
  seriesRootId?: number;
  animeTitle: string;
  seasonNumber: number;
  defaultProviderId?: string;
  defaultLanguage?: WatchLanguageOption;
  supplementFromChannelUploads?: boolean;
}): Promise<PlaylistImportPreviewResponse> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/watch/admin/playlist/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Could not load YouTube playlist (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as { preview: PlaylistImportPreviewResponse };
  return json.preview;
}

export interface AdminSaveEpisodePayload {
  id?: string;
  anilistId: number;
  seriesRootId?: number;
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
  playlistId?: string;
  playlistTitle?: string;
  language: WatchLanguageOption;
  subtitles?: string;
  regions: string[];
  availabilityType: WatchAccessType;
  verificationStatus: EpisodeVerificationStatus;
  embeddable: boolean;
  published?: boolean;
  matchConfidence?: EpisodeMatchConfidence;
  entryOrigin?: EpisodeEntryOrigin;
  adminLocked?: boolean;
  allowReplaceExistingVideoId?: boolean;
}

function buildFirestoreEpisodeDoc(
  userUid: string,
  safeId: string,
  extractedVideoId: string,
  regions: string[],
  input: AdminSaveEpisodePayload
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: safeId,
    anilistId: Math.floor(input.anilistId),
    animeTitle: input.animeTitle.trim().slice(0, 160),
    providerId: input.providerId.trim().slice(0, 64),
    providerName: input.providerName.trim().slice(0, 80),
    channelId: input.channelId.trim(),
    youtubeVideoId: extractedVideoId,
    seasonNumber: Math.max(0, Math.min(99, Math.floor(input.seasonNumber))),
    episodeNumber: Math.max(0, Math.min(9999, Math.floor(input.episodeNumber))),
    episodeTitle: input.episodeTitle.trim().slice(0, 160),
    thumbnailUrl: (input.thumbnailUrl?.trim() || getYouTubeThumbnailUrl(extractedVideoId)).slice(
      0,
      300
    ),
    publishedAt: (input.publishedAt?.trim() || new Date().toISOString()).slice(0, 40),
    language: input.language,
    regions,
    availabilityType: input.availabilityType,
    verificationStatus: input.verificationStatus,
    lastVerifiedAt: new Date().toISOString(),
    embeddable: Boolean(input.embeddable),
    published: input.published !== false,
    matchConfidence: input.matchConfidence ?? 'manual',
    contentType: 'full_episode',
    providerType: 'youtube',
    entryOrigin: input.entryOrigin ?? 'manual',
    adminLocked: input.adminLocked !== false,
    updatedBy: userUid,
    updatedAt: serverTimestamp(),
  };

  if (typeof input.seriesRootId === 'number' && input.seriesRootId > 0) {
    payload.seriesRootId = Math.floor(input.seriesRootId);
  }
  if (typeof input.durationSeconds === 'number' && Number.isFinite(input.durationSeconds) && input.durationSeconds >= 0) {
    payload.durationSeconds = Math.floor(input.durationSeconds);
  }
  if (typeof input.viewCount === 'number' && Number.isFinite(input.viewCount) && input.viewCount >= 0) {
    payload.viewCount = Math.floor(input.viewCount);
  }
  if (input.playlistId && input.playlistId.trim()) {
    payload.playlistId = input.playlistId.trim().slice(0, 64);
  }
  if (input.playlistTitle && input.playlistTitle.trim()) {
    payload.playlistTitle = input.playlistTitle.trim().slice(0, 160);
  }
  if (input.subtitles && input.subtitles.trim()) {
    payload.subtitles = input.subtitles.trim().slice(0, 80);
  }
  if (input.description && input.description.trim()) {
    payload.description = input.description.trim().slice(0, 600);
  }
  return payload;
}

export async function adminSaveWatchEpisode(input: AdminSaveEpisodePayload): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');

  const extractedVideoId = extractYouTubeVideoId(input.youtubeVideoId);
  if (!extractedVideoId) {
    throw new Error('Provide a valid 11-character YouTube Video ID or official YouTube URL.');
  }
  if (!isValidYouTubeChannelId(input.channelId)) {
    throw new Error('Official Channel ID must be a valid 24-character YouTube channel ID (UC...).');
  }
  if (!Number.isInteger(input.anilistId) || input.anilistId < 1) {
    throw new Error('AniList ID must be a positive integer.');
  }

  const safeId = (
    input.id?.trim() ||
    `${input.providerId}-${input.anilistId}-s${input.seasonNumber}e${input.episodeNumber}-${input.language.toLowerCase()}-${extractedVideoId.slice(0, 4)}`
  )
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);

  const regions = input.regions
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 30);
  if (regions.length === 0) throw new Error('At least one region code (e.g. IN) is required.');

  // 1. Register in server hybrid registry FIRST so global youtubeVideoId uniqueness & adminLock
  //    are enforced authoritatively across automatic + manual episodes.
  const headers = await getAdminAuthHeaders();
  const serverRes = await fetch('/api/watch/admin/manual-episode', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...input,
      id: safeId,
      youtubeVideoId: extractedVideoId,
      regions,
      entryOrigin: input.entryOrigin ?? 'manual',
    }),
  });
  if (!serverRes.ok) {
    const errJson = (await serverRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Could not register episode on server (HTTP ${serverRes.status}).`);
  }

  // 2. Persist in Firestore watch_episodes (protected by isPlatformAdmin() in firestore.rules)
  const payload = buildFirestoreEpisodeDoc(user.uid, safeId, extractedVideoId, regions, input);
  const path = `watch_episodes/${safeId}`;
  try {
    await setDoc(doc(db, 'watch_episodes', safeId), payload);
    trackFirestoreWrite('watch:adminSaveEpisode', 1);
    invalidateWatchCatalogueCache();
    return safeId;
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, path);
    throw err;
  }
}

export async function adminCommitPlaylistImport(
  items: AdminSaveEpisodePayload[]
): Promise<ManualBatchImportResult> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  if (items.length === 0) {
    throw new Error('Select at least one verified episode to import.');
  }

  // 1. Commit deduplicated batch on server hybrid registry (numerically sorted & admin-locked)
  const headers = await getAdminAuthHeaders();
  const serverRes = await fetch('/api/watch/admin/manual-episode/batch', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      items: items.map((item) => ({
        ...item,
        entryOrigin: 'playlist_import',
      })),
    }),
  });
  if (!serverRes.ok) {
    const errJson = (await serverRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Playlist import failed (HTTP ${serverRes.status}).`);
  }

  const { result } = (await serverRes.json()) as { result: ManualBatchImportResult };

  // 2. Mirror every newly imported episode into Firestore watch_episodes for durable persistence
  for (const ep of result.episodes) {
    const payload = buildFirestoreEpisodeDoc(user.uid, ep.id, ep.youtubeVideoId, ep.regions, {
      id: ep.id,
      anilistId: ep.anilistId,
      seriesRootId: ep.seriesRootId,
      animeTitle: ep.animeTitle,
      providerId: ep.providerId,
      providerName: ep.providerName,
      channelId: ep.channelId,
      youtubeVideoId: ep.youtubeVideoId,
      seasonNumber: ep.seasonNumber,
      episodeNumber: ep.episodeNumber,
      episodeTitle: ep.episodeTitle,
      description: ep.description,
      thumbnailUrl: ep.thumbnailUrl,
      publishedAt: ep.publishedAt,
      durationSeconds: ep.durationSeconds,
      viewCount: ep.viewCount,
      playlistId: ep.playlistId,
      playlistTitle: ep.playlistTitle,
      language: ep.language,
      subtitles: ep.subtitles,
      regions: ep.regions,
      availabilityType: ep.availabilityType,
      verificationStatus: ep.verificationStatus,
      embeddable: ep.embeddable,
      published: ep.published,
      matchConfidence: 'manual',
      entryOrigin: 'playlist_import',
      adminLocked: true,
    });
    try {
      await setDoc(doc(db, 'watch_episodes', ep.id), payload);
      trackFirestoreWrite('watch:adminPlaylistImport', 1);
    } catch (err) {
      logFirestoreError(err, OperationType.WRITE, `watch_episodes/${ep.id}`);
    }
  }

  invalidateWatchCatalogueCache();
  return result;
}

export async function adminDeleteWatchEpisode(episodeId: string): Promise<void> {
  const safeId = episodeId.trim();
  const path = `watch_episodes/${safeId}`;
  const headers = await getAdminAuthHeaders();

  // Delete from server hybrid registry AND Firestore
  const [serverDel, fsDel] = await Promise.allSettled([
    fetch(`/api/watch/admin/manual-episode/${encodeURIComponent(safeId)}`, {
      method: 'DELETE',
      headers,
    }),
    deleteDoc(doc(db, 'watch_episodes', safeId)),
  ]);

  if (fsDel.status === 'fulfilled') {
    trackFirestoreWrite('watch:adminDeleteEpisode', 1);
  } else {
    logFirestoreError(fsDel.reason, OperationType.DELETE, path);
  }

  if (serverDel.status === 'rejected' && fsDel.status === 'rejected') {
    throw fsDel.reason;
  }

  invalidateWatchCatalogueCache();
}

// =========================================================================
// User Broken / Unavailable Episode Reports
// =========================================================================

export async function submitWatchEpisodeReport(input: {
  episode: WatchEpisodeRecord;
  reason: WatchEpisodeReport['reason'];
  details: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with your ANIKORA account to report an episode link.');

  const reportId = `wrep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `watch_reports/${reportId}`;
  try {
    await setDoc(doc(db, 'watch_reports', reportId), {
      id: reportId,
      episodeId: input.episode.id,
      anilistId: input.episode.anilistId,
      animeTitle: input.episode.animeTitle.slice(0, 160),
      youtubeVideoId: input.episode.youtubeVideoId,
      providerName: input.episode.providerName.slice(0, 80),
      reporterId: user.uid,
      reason: input.reason,
      details: input.details.trim().slice(0, 400),
      status: 'open',
      createdAt: serverTimestamp(),
    });
    trackFirestoreWrite('watch:submitReport', 1);
  } catch (err) {
    logFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

export async function adminFetchWatchReports(): Promise<WatchEpisodeReport[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'watch_reports'), orderBy('createdAt', 'desc'), limit(50))
    );
    trackFirestoreRead('watch:adminFetchReports', Math.max(1, snap.size));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const ts = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
      return {
        id: String(data.id ?? d.id),
        episodeId: String(data.episodeId ?? ''),
        anilistId: Number(data.anilistId ?? 0),
        animeTitle: String(data.animeTitle ?? ''),
        youtubeVideoId: String(data.youtubeVideoId ?? ''),
        providerName: String(data.providerName ?? ''),
        reporterId: String(data.reporterId ?? ''),
        reason: (data.reason as WatchEpisodeReport['reason']) || 'unavailable',
        details: String(data.details ?? ''),
        status: (data.status as WatchEpisodeReport['status']) || 'open',
        createdAtMs: ts,
      };
    });
  } catch (err) {
    logFirestoreError(err, OperationType.LIST, 'watch_reports');
    return [];
  }
}

export async function adminUpdateWatchReportStatus(
  reportId: string,
  status: WatchEpisodeReport['status']
): Promise<void> {
  const path = `watch_reports/${reportId}`;
  try {
    await updateDoc(doc(db, 'watch_reports', reportId), { status });
    trackFirestoreWrite('watch:adminUpdateReport', 1);
  } catch (err) {
    logFirestoreError(err, OperationType.UPDATE, path);
    throw err;
  }
}

// =========================================================================
// Spoiler-Protected Episode Discussions (Firestore)
// =========================================================================

export async function fetchEpisodeDiscussions(
  episodeId: string
): Promise<WatchEpisodeDiscussion[]> {
  const cleanId = episodeId.trim();
  if (!cleanId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'watch_episode_discussions'),
        where('episodeId', '==', cleanId),
        limit(40)
      )
    );
    trackFirestoreRead('watch:episodeDiscussions', Math.max(1, snap.size));
    const items: WatchEpisodeDiscussion[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const ts = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
      return {
        id: String(data.id ?? d.id),
        anilistId: Number(data.anilistId ?? 0),
        episodeId: String(data.episodeId ?? cleanId),
        seasonNumber: Number(data.seasonNumber ?? 1),
        episodeNumber: Number(data.episodeNumber ?? 1),
        authorId: String(data.authorId ?? ''),
        authorUsername: String(data.authorUsername ?? 'Member'),
        authorHandle: String(data.authorHandle ?? '@member'),
        authorAvatarId: String(data.authorAvatarId ?? 'sakura'),
        authorPhotoURL:
          typeof data.authorPhotoURL === 'string' ? data.authorPhotoURL : undefined,
        text: String(data.text ?? ''),
        containsSpoiler: Boolean(data.containsSpoiler),
        createdAtMs: ts,
      };
    });
    return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    logFirestoreError(err, OperationType.LIST, 'watch_episode_discussions');
    return [];
  }
}

export async function postEpisodeDiscussion(input: {
  episode: WatchEpisodeRecord;
  authorUsername: string;
  authorHandle: string;
  authorAvatarId: string;
  authorPhotoURL?: string;
  text: string;
  containsSpoiler: boolean;
}): Promise<WatchEpisodeDiscussion> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with your ANIKORA account to join episode discussions.');

  const cleanText = input.text.trim().slice(0, 800);
  if (!cleanText) throw new Error('Comment cannot be empty.');

  const discussionId = `wdisc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const safeHandle = input.authorHandle.startsWith('@')
    ? input.authorHandle.slice(0, 32)
    : `@${input.authorHandle.replace(/[^a-z0-9_]/gi, '').toLowerCase() || 'member'}`.slice(0, 32);

  const payload: Record<string, unknown> = {
    id: discussionId,
    anilistId: input.episode.anilistId,
    episodeId: input.episode.id,
    seasonNumber: input.episode.seasonNumber,
    episodeNumber: input.episode.episodeNumber,
    authorId: user.uid,
    authorUsername: input.authorUsername.trim().slice(0, 40) || 'Member',
    authorHandle: safeHandle,
    authorAvatarId: input.authorAvatarId.trim().slice(0, 40) || 'sakura',
    text: cleanText,
    containsSpoiler: Boolean(input.containsSpoiler),
    createdAt: serverTimestamp(),
  };

  if (input.authorPhotoURL && input.authorPhotoURL.trim()) {
    payload.authorPhotoURL = input.authorPhotoURL.trim().slice(0, 500);
  }

  const path = `watch_episode_discussions/${discussionId}`;
  try {
    await setDoc(doc(db, 'watch_episode_discussions', discussionId), payload);
    trackFirestoreWrite('watch:postDiscussion', 1);
    return {
      id: discussionId,
      anilistId: input.episode.anilistId,
      episodeId: input.episode.id,
      seasonNumber: input.episode.seasonNumber,
      episodeNumber: input.episode.episodeNumber,
      authorId: user.uid,
      authorUsername: String(payload.authorUsername),
      authorHandle: String(payload.authorHandle),
      authorAvatarId: String(payload.authorAvatarId),
      authorPhotoURL:
        typeof payload.authorPhotoURL === 'string' ? payload.authorPhotoURL : undefined,
      text: cleanText,
      containsSpoiler: Boolean(input.containsSpoiler),
      createdAtMs: Date.now(),
    };
  } catch (err) {
    logFirestoreError(err, OperationType.CREATE, path);
    throw err;
  }
}

export async function deleteEpisodeDiscussion(discussionId: string): Promise<void> {
  const cleanId = discussionId.trim();
  const path = `watch_episode_discussions/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'watch_episode_discussions', cleanId));
    trackFirestoreWrite('watch:deleteDiscussion', 1);
  } catch (err) {
    logFirestoreError(err, OperationType.DELETE, path);
    throw err;
  }
}
