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
} from 'firebase/firestore';
import {
  VERIFIED_WATCH_EPISODES,
  VERIFIED_WATCH_PROVIDERS,
} from '../data/verifiedWatchCatalogue';
import { auth, db, logFirestoreError, OperationType } from '../lib/firebase';
import { trackFirestoreRead, trackFirestoreWrite } from './resourceMonitor';
import {
  AnimeWatchSummary,
  EpisodeVerificationStatus,
  episodeMatchesLanguage,
  episodeMatchesRegion,
  isEpisodePlayableRecord,
  isValidYouTubeChannelId,
  isValidYouTubeVideoId,
  WatchAccessType,
  WatchBadgeInfo,
  WatchEpisodeRecord,
  WatchEpisodeReport,
  WatchFilterState,
  WatchLanguageOption,
  WatchProvider,
  YouTubeVerificationResult,
} from '../types/watch';

const CATALOGUE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const VERIFY_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

interface CatalogueCache {
  providers: WatchProvider[];
  episodes: WatchEpisodeRecord[];
  loadedFromFirestore: boolean;
  expiresAt: number;
}

let catalogueCache: CatalogueCache | null = null;
const clientVerifyCache = new Map<string, { expiresAt: number; data: YouTubeVerificationResult }>();

function mergeProviders(firestoreProviders: WatchProvider[]): WatchProvider[] {
  const map = new Map<string, WatchProvider>();
  for (const p of VERIFIED_WATCH_PROVIDERS) {
    map.set(p.id, p);
  }
  for (const p of firestoreProviders) {
    map.set(p.id, p);
  }
  return Array.from(map.values());
}

function mergeEpisodes(firestoreEpisodes: WatchEpisodeRecord[]): WatchEpisodeRecord[] {
  const map = new Map<string, WatchEpisodeRecord>();
  for (const ep of VERIFIED_WATCH_EPISODES) {
    map.set(ep.id, ep);
  }
  for (const ep of firestoreEpisodes) {
    map.set(ep.id, ep);
  }
  return Array.from(map.values());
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
 * Loads the merged verified watch catalogue (version-controlled baseline + any admin-managed
 * Firestore records). Uses bounded one-time reads (`limit(300)`) and a 5-minute memory cache
 * — zero persistent Firestore listeners.
 */
export async function loadWatchCatalogue(forceRefresh = false): Promise<{
  providers: WatchProvider[];
  episodes: WatchEpisodeRecord[];
}> {
  const now = Date.now();
  if (!forceRefresh && catalogueCache && catalogueCache.expiresAt > now) {
    return {
      providers: catalogueCache.providers,
      episodes: catalogueCache.episodes,
    };
  }

  let fsProviders: WatchProvider[] = [];
  let fsEpisodes: WatchEpisodeRecord[] = [];
  let loadedFromFirestore = false;

  try {
    const [provSnap, epSnap] = await Promise.all([
      getDocs(query(collection(db, 'watch_providers'), limit(50))),
      getDocs(query(collection(db, 'watch_episodes'), limit(300))),
    ]);
    trackFirestoreRead('watch:catalogueLoad', Math.max(1, provSnap.size + epSnap.size));
    loadedFromFirestore = true;

    fsProviders = provSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id ?? d.id),
        name: String(data.name ?? 'Official Source'),
        channelId: String(data.channelId ?? ''),
        channelHandle: String(data.channelHandle ?? ''),
        channelUrl: String(data.channelUrl ?? ''),
        category:
          data.category === 'muse-india' || data.category === 'ani-one-india'
            ? data.category
            : 'other',
        supportedRegions: Array.isArray(data.supportedRegions)
          ? data.supportedRegions.map(String)
          : ['IN'],
        verifiedOfficial: Boolean(data.verifiedOfficial),
        verifiedAt: String(data.verifiedAt ?? new Date().toISOString()),
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        source: 'firestore',
      };
    });

    fsEpisodes = epSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id ?? d.id),
        anilistId: Number(data.anilistId ?? 0),
        animeTitle: String(data.animeTitle ?? ''),
        providerId: String(data.providerId ?? ''),
        providerName: String(data.providerName ?? ''),
        channelId: String(data.channelId ?? ''),
        youtubeVideoId: String(data.youtubeVideoId ?? ''),
        seasonNumber: Number(data.seasonNumber ?? 1),
        episodeNumber: Number(data.episodeNumber ?? 1),
        episodeTitle: String(data.episodeTitle ?? 'Episode'),
        language: (data.language as WatchLanguageOption) || 'Japanese',
        subtitles: typeof data.subtitles === 'string' ? data.subtitles : undefined,
        regions: Array.isArray(data.regions) ? data.regions.map(String) : ['IN'],
        availabilityType: data.availabilityType === 'paid' ? 'paid' : 'free',
        verificationStatus:
          (data.verificationStatus as EpisodeVerificationStatus) || 'unverified',
        lastVerifiedAt: String(data.lastVerifiedAt ?? new Date().toISOString()),
        embeddable: Boolean(data.embeddable),
        source: 'firestore',
      };
    });
  } catch (err) {
    // Gracefully fall back to bundled verified catalogue if offline or transient error
    logFirestoreError(err, OperationType.LIST, 'watch_episodes');
  }

  const providers = mergeProviders(fsProviders);
  const episodes = mergeEpisodes(fsEpisodes);

  catalogueCache = {
    providers,
    episodes,
    loadedFromFirestore,
    expiresAt: now + CATALOGUE_CACHE_TTL_MS,
  };

  return { providers, episodes };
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

  if (!episodeMatchesRegion(ep.regions, filters.region)) return false;
  if (!episodeMatchesLanguage(ep.language, filters.language)) return false;

  if (filters.accessType !== 'all' && ep.availabilityType !== filters.accessType) {
    return false;
  }

  if (filters.provider !== 'all') {
    const provider = providersById.get(ep.providerId);
    const category = provider?.category ?? (ep.providerId === 'muse-india'
      ? 'muse-india'
      : ep.providerId === 'ani-one-india'
        ? 'ani-one-india'
        : 'other');
    if (category !== filters.provider) return false;
  }

  return true;
}

/**
 * Returns the exact set of AniList anime IDs that have at least one verified, playable episode
 * matching ALL active watch filters (region + language + provider + access type).
 */
export function getMatchingWatchAnimeIds(
  episodes: WatchEpisodeRecord[],
  providers: WatchProvider[],
  filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>
): number[] {
  const providersById = new Map(providers.map((p) => [p.id, p]));
  const ids = new Set<number>();

  for (const ep of episodes) {
    if (episodeMatchesWatchFilters(ep, providersById, filters)) {
      ids.add(ep.anilistId);
    }
  }
  return Array.from(ids);
}

/**
 * Computes verified availability summary and clean (max 2) Watch Badges for a given AniList anime ID.
 * Never claims an anime is watchable unless at least one verified embeddable episode exists for
 * the selected region.
 */
export function buildAnimeWatchSummary(
  anilistId: number,
  episodes: WatchEpisodeRecord[],
  providers: WatchProvider[],
  regionFilter: WatchFilterState['region'] = 'IN'
): AnimeWatchSummary {
  const providersById = new Map(providers.map((p) => [p.id, p]));
  const matching = episodes.filter(
    (ep) =>
      ep.anilistId === anilistId &&
      isEpisodePlayableRecord(ep) &&
      episodeMatchesRegion(ep.regions, regionFilter)
  );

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
  const providerMap = new Map<string, { id: string; name: string; category: WatchProvider['category'] }>();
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

  // Keep cards crisp and uncluttered: maximum 2 high-signal verified badges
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

/**
 * Calls our cached server-side YouTube availability verifier (`/api/watch/verify/:videoId`).
 */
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

/**
 * Admin-only batch verification against official YouTube APIs (requires verified admin Firebase ID token).
 */
export async function adminVerifyYouTubeVideos(
  videoIds: string[],
  options: { expectedChannelId?: string; bypassCache?: boolean } = {}
): Promise<{ results: YouTubeVerificationResult[]; youtubeDataApiConfigured: boolean }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in as a platform administrator to verify videos.');
  const token = await user.getIdToken();

  const res = await fetch('/api/watch/admin/verify-batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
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
// Admin Catalogue Management (Firestore — Protected by isPlatformAdmin())
// =========================================================================

export async function adminSaveWatchProvider(input: {
  id: string;
  name: string;
  channelId: string;
  channelHandle: string;
  channelUrl: string;
  category: WatchProvider['category'];
  supportedRegions: string[];
  verifiedOfficial: boolean;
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

  const payload: Record<string, unknown> = {
    id: safeId,
    name: input.name.trim().slice(0, 80),
    channelId: input.channelId.trim(),
    channelHandle: input.channelHandle.trim().slice(0, 64),
    channelUrl: input.channelUrl.trim().slice(0, 200),
    category: input.category,
    supportedRegions: regions,
    verifiedOfficial: Boolean(input.verifiedOfficial),
    verifiedAt: new Date().toISOString(),
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  };
  if (input.notes && input.notes.trim()) {
    payload.notes = input.notes.trim().slice(0, 300);
  }

  const path = `watch_providers/${safeId}`;
  try {
    await setDoc(doc(db, 'watch_providers', safeId), payload);
    trackFirestoreWrite('watch:adminSaveProvider', 1);
    invalidateWatchCatalogueCache();
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, path);
    throw err;
  }
}

export async function adminSaveWatchEpisode(input: {
  id?: string;
  anilistId: number;
  animeTitle: string;
  providerId: string;
  providerName: string;
  channelId: string;
  youtubeVideoId: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  language: WatchLanguageOption;
  subtitles?: string;
  regions: string[];
  availabilityType: WatchAccessType;
  verificationStatus: EpisodeVerificationStatus;
  embeddable: boolean;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  if (!isValidYouTubeVideoId(input.youtubeVideoId)) {
    throw new Error('YouTube Video ID must be a valid 11-character ID.');
  }
  if (!isValidYouTubeChannelId(input.channelId)) {
    throw new Error('Official Channel ID must be a valid 24-character YouTube channel ID (UC...).');
  }
  if (!Number.isInteger(input.anilistId) || input.anilistId < 1) {
    throw new Error('AniList ID must be a positive integer.');
  }

  const safeId = (
    input.id?.trim() ||
    `${input.providerId}-${input.anilistId}-s${input.seasonNumber}e${input.episodeNumber}-${input.language.toLowerCase()}`
  )
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);

  const regions = input.regions
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 30);
  if (regions.length === 0) throw new Error('At least one region code (e.g. IN) is required.');

  const payload: Record<string, unknown> = {
    id: safeId,
    anilistId: Math.floor(input.anilistId),
    animeTitle: input.animeTitle.trim().slice(0, 160),
    providerId: input.providerId.trim().slice(0, 64),
    providerName: input.providerName.trim().slice(0, 80),
    channelId: input.channelId.trim(),
    youtubeVideoId: input.youtubeVideoId.trim(),
    seasonNumber: Math.max(0, Math.min(99, Math.floor(input.seasonNumber))),
    episodeNumber: Math.max(0, Math.min(9999, Math.floor(input.episodeNumber))),
    episodeTitle: input.episodeTitle.trim().slice(0, 160),
    language: input.language,
    regions,
    availabilityType: input.availabilityType,
    verificationStatus: input.verificationStatus,
    lastVerifiedAt: new Date().toISOString(),
    embeddable: Boolean(input.embeddable),
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  };

  if (input.subtitles && input.subtitles.trim()) {
    payload.subtitles = input.subtitles.trim().slice(0, 80);
  }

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

export async function adminDeleteWatchEpisode(episodeId: string): Promise<void> {
  const safeId = episodeId.trim();
  const path = `watch_episodes/${safeId}`;
  try {
    await deleteDoc(doc(db, 'watch_episodes', safeId));
    trackFirestoreWrite('watch:adminDeleteEpisode', 1);
    invalidateWatchCatalogueCache();
  } catch (err) {
    logFirestoreError(err, OperationType.DELETE, path);
    throw err;
  }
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
