import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import {
  buildAnimeWatchSummary,
  episodeMatchesWatchFilters,
  getBundledCatalogueSnapshot,
  getMatchingWatchAnimeIds,
  loadWatchCatalogue,
  resolveFranchiseEpisodes,
} from '../services/watchCatalogueService';
import {
  fetchWatchHistory,
  removeWatchHistoryEntry,
  saveWatchHistoryEntry,
} from '../services/watchHistoryService';
import type {
  AnimeWatchSummary,
  ProviderSyncCursor,
  WatchEpisodeRecord,
  WatchFilterState,
  WatchHistoryEntry,
  WatchLanguageOption,
  WatchProvider as WatchProviderRecord,
} from '../types/watch';
import { isEpisodePlayableRecord, isProviderApproved } from '../types/watch';

const PREF_LANG_STORAGE_KEY = 'anikora_watch_pref_lang';

function readStoredPreferredLanguage(): WatchLanguageOption | null {
  try {
    const raw = window.localStorage.getItem(PREF_LANG_STORAGE_KEY);
    if (
      raw === 'Hindi' ||
      raw === 'English' ||
      raw === 'Japanese' ||
      raw === 'Tamil' ||
      raw === 'Telugu' ||
      raw === 'Other'
    ) {
      return raw;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export interface SeriesCatalogueMetric {
  canonicalAnilistId: number;
  episodeCount: number;
  seasons: number[];
  totalViews: number;
  latestPublishedMs: number;
  trendingScore: number;
  providers: string[];
  languages: WatchLanguageOption[];
}

interface WatchContextValue {
  providers: WatchProviderRecord[];
  approvedProviders: WatchProviderRecord[];
  episodes: WatchEpisodeRecord[];
  recentlyAddedEpisodes: WatchEpisodeRecord[];
  syncCursors: ProviderSyncCursor[];
  youtubeDataApiConfigured: boolean;
  catalogueLoading: boolean;
  lastSyncAt: string | null;
  nextScheduledSyncAt: string | null;
  refreshCatalogue: () => Promise<void>;

  // User streaming preferences
  preferredLanguage: WatchLanguageOption | null;
  setPreferredLanguage: (lang: WatchLanguageOption | null) => void;

  // Lookups & summaries (franchise-aware across Season 1 / Season 2+)
  getAnimeSummary: (anilistId: number, region?: WatchFilterState['region']) => AnimeWatchSummary;
  getEpisodesForAnime: (
    anilistId: number,
    includeUnavailable?: boolean,
    relatedAnilistIds?: number[]
  ) => WatchEpisodeRecord[];
  getMatchingAnimeIds: (
    filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>
  ) => number[];
  getAllPlayableAnimeIds: (region: WatchFilterState['region']) => number[];
  getSeriesMetrics: (
    filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>
  ) => Map<number, SeriesCatalogueMetric>;

  // Watch history & Continue Watching (Firestore for signed-in users, local for guests)
  watchHistory: WatchHistoryEntry[];
  historyLoading: boolean;
  getHistoryForAnime: (anilistId: number) => WatchHistoryEntry | undefined;
  recordWatchProgress: (input: {
    anilistId: number;
    animeTitle: string;
    coverImageUrl: string;
    episode: WatchEpisodeRecord;
    progressSeconds?: number;
    durationSeconds?: number;
    markCompleted?: boolean;
  }) => Promise<void>;
  toggleEpisodeCompleted: (input: {
    anilistId: number;
    animeTitle: string;
    coverImageUrl: string;
    episode: WatchEpisodeRecord;
  }) => Promise<void>;
  removeHistoryItem: (anilistId: number) => Promise<void>;

  // Admin modal toggle + optional anime/season/tab target for Manage Episodes & SENPAI Manager
  adminModalOpen: boolean;
  setAdminModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  adminTargetAnime: {
    anilistId: number;
    title: string;
    coverImage?: string;
    seasonYear?: number | null;
    episodesCount?: number | null;
  } | null;
  adminTargetSeason: number | null;
  adminRequestedTab: 'senpai_manager' | 'manage' | 'reports' | 'overview' | null;
  openAdminForAnime: (
    anime?: {
      anilistId: number;
      title: string;
      coverImage?: string;
      seasonYear?: number | null;
      episodesCount?: number | null;
    } | null,
    options?: {
      seasonNumber?: number | null;
      tab?: 'senpai_manager' | 'manage' | 'reports' | 'overview';
    }
  ) => void;
}

const WatchContext = createContext<WatchContextValue | null>(null);

export const WatchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady } = useAuth();
  const bundled = useMemo(() => getBundledCatalogueSnapshot(), []);

  const [providers, setProviders] = useState<WatchProviderRecord[]>(bundled.providers);
  const [episodes, setEpisodes] = useState<WatchEpisodeRecord[]>(bundled.episodes);
  const [syncCursors, setSyncCursors] = useState<ProviderSyncCursor[]>([]);
  const [youtubeDataApiConfigured, setYoutubeDataApiConfigured] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [nextScheduledSyncAt, setNextScheduledSyncAt] = useState<string | null>(null);
  const [catalogueLoading, setCatalogueLoading] = useState(false);

  const [preferredLanguage, setPreferredLanguageState] = useState<WatchLanguageOption | null>(() =>
    readStoredPreferredLanguage()
  );

  const [watchHistory, setWatchHistory] = useState<WatchHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminTargetAnime, setAdminTargetAnime] = useState<{
    anilistId: number;
    title: string;
    coverImage?: string;
    seasonYear?: number | null;
    episodesCount?: number | null;
  } | null>(null);
  const [adminTargetSeason, setAdminTargetSeason] = useState<number | null>(null);
  const [adminRequestedTab, setAdminRequestedTab] = useState<
    'senpai_manager' | 'manage' | 'reports' | 'overview' | null
  >(null);

  const openAdminForAnime = useCallback(
    (
      anime?: {
        anilistId: number;
        title: string;
        coverImage?: string;
        seasonYear?: number | null;
        episodesCount?: number | null;
      } | null,
      options?: {
        seasonNumber?: number | null;
        tab?: 'senpai_manager' | 'manage' | 'reports' | 'overview';
      }
    ) => {
      setAdminTargetAnime(anime ?? null);
      setAdminTargetSeason(options?.seasonNumber ?? null);
      setAdminRequestedTab(options?.tab ?? (anime ? 'manage' : null));
      setAdminModalOpen(true);
    },
    []
  );

  const setPreferredLanguage = useCallback((lang: WatchLanguageOption | null) => {
    setPreferredLanguageState(lang);
    try {
      if (lang) {
        window.localStorage.setItem(PREF_LANG_STORAGE_KEY, lang);
      } else {
        window.localStorage.removeItem(PREF_LANG_STORAGE_KEY);
      }
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const refreshCatalogue = useCallback(async (force = true) => {
    setCatalogueLoading(true);
    try {
      const data = await loadWatchCatalogue(force);
      setProviders(data.providers);
      setEpisodes(data.episodes);
      setSyncCursors(data.syncCursors);
      setYoutubeDataApiConfigured(data.youtubeDataApiConfigured);
      setLastSyncAt(data.lastSyncAt);
      setNextScheduledSyncAt(data.nextScheduledSyncAt);
    } finally {
      setCatalogueLoading(false);
    }
  }, []);

  // Load merged 3-layer catalogue once on startup (cached 3m, zero persistent listeners)
  useEffect(() => {
    void refreshCatalogue(false);
  }, [refreshCatalogue]);

  // Load user watch history whenever auth state settles (guests use local session history)
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    setHistoryLoading(true);
    fetchWatchHistory(user?.uid ?? null)
      .then((list) => {
        if (!cancelled) setWatchHistory(list);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid]);

  const approvedProviders = useMemo(
    () => providers.filter(isProviderApproved),
    [providers]
  );

  const approvedProviderIds = useMemo(
    () => new Set(approvedProviders.map((p) => p.id)),
    [approvedProviders]
  );

  const recentlyAddedEpisodes = useMemo(() => {
    return episodes
      .filter((ep) => isEpisodePlayableRecord(ep) && approvedProviderIds.has(ep.providerId))
      .sort((a, b) => {
        const aTime = Date.parse(a.publishedAt || a.lastVerifiedAt || '') || 0;
        const bTime = Date.parse(b.publishedAt || b.lastVerifiedAt || '') || 0;
        if (bTime !== aTime) return bTime - aTime;
        return b.episodeNumber - a.episodeNumber;
      })
      .slice(0, 36);
  }, [episodes, approvedProviderIds]);

  const getAnimeSummary = useCallback(
    (anilistId: number, region: WatchFilterState['region'] = 'IN') =>
      buildAnimeWatchSummary(anilistId, episodes, providers, region),
    [episodes, providers]
  );

  const getEpisodesForAnime = useCallback(
    (anilistId: number, includeUnavailable = false, relatedAnilistIds: number[] = []) => {
      const franchiseEps = resolveFranchiseEpisodes(anilistId, episodes, relatedAnilistIds);
      return franchiseEps
        .filter((ep) => {
          if (includeUnavailable) return true;
          return isEpisodePlayableRecord(ep) && approvedProviderIds.has(ep.providerId);
        })
        .sort((a, b) => {
          if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
          if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
          if (a.episodeTitle !== b.episodeTitle) return a.episodeTitle.localeCompare(b.episodeTitle);
          if (a.language !== b.language) return a.language.localeCompare(b.language);
          return a.providerName.localeCompare(b.providerName);
        });
    },
    [episodes, approvedProviderIds]
  );

  const getMatchingAnimeIds = useCallback(
    (filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>) =>
      getMatchingWatchAnimeIds(episodes, providers, filters),
    [episodes, providers]
  );

  const getAllPlayableAnimeIds = useCallback(
    (region: WatchFilterState['region']) =>
      getMatchingWatchAnimeIds(episodes, providers, {
        provider: 'all',
        language: 'all',
        region,
        accessType: 'all',
      }),
    [episodes, providers]
  );

  const getSeriesMetrics = useCallback(
    (filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>) => {
      const providersById = new Map(providers.map((p) => [p.id, p]));
      const acc = new Map<
        number,
        {
          episodeCount: number;
          seasons: Set<number>;
          totalViews: number;
          latestPublishedMs: number;
          recentBonus: number;
          providers: Set<string>;
          languages: Set<WatchLanguageOption>;
        }
      >();
      const now = Date.now();

      for (const ep of episodes) {
        if (!episodeMatchesWatchFilters(ep, providersById, filters)) continue;
        const key = ep.seriesRootId ?? ep.anilistId;
        let bucket = acc.get(key);
        if (!bucket) {
          bucket = {
            episodeCount: 0,
            seasons: new Set(),
            totalViews: 0,
            latestPublishedMs: 0,
            recentBonus: 0,
            providers: new Set(),
            languages: new Set(),
          };
          acc.set(key, bucket);
        }
        bucket.episodeCount++;
        bucket.seasons.add(ep.seasonNumber);
        const views = typeof ep.viewCount === 'number' && ep.viewCount > 0 ? ep.viewCount : 0;
        bucket.totalViews += views;
        const pubMs = Date.parse(ep.publishedAt || ep.lastVerifiedAt || '') || 0;
        if (pubMs > bucket.latestPublishedMs) bucket.latestPublishedMs = pubMs;
        // Weight uploads from the last 14 days strongly for Trending score
        const ageDays = pubMs > 0 ? Math.max(0, (now - pubMs) / 86_400_000) : 60;
        if (ageDays <= 14) {
          bucket.recentBonus += (15 - ageDays) * 2500 + views * 0.25;
        }
        bucket.providers.add(ep.providerName);
        bucket.languages.add(ep.language);
      }

      const result = new Map<number, SeriesCatalogueMetric>();
      for (const [id, b] of acc.entries()) {
        result.set(id, {
          canonicalAnilistId: id,
          episodeCount: b.episodeCount,
          seasons: Array.from(b.seasons).sort((x, y) => x - y),
          totalViews: b.totalViews,
          latestPublishedMs: b.latestPublishedMs,
          trendingScore: b.recentBonus + Math.log10(Math.max(10, b.totalViews)) * 4000 + b.episodeCount * 600,
          providers: Array.from(b.providers),
          languages: Array.from(b.languages),
        });
      }
      return result;
    },
    [episodes, providers]
  );

  const getHistoryForAnime = useCallback(
    (anilistId: number) => watchHistory.find((h) => h.anilistId === anilistId),
    [watchHistory]
  );

  const recordWatchProgress = useCallback(
    async (input: {
      anilistId: number;
      animeTitle: string;
      coverImageUrl: string;
      episode: WatchEpisodeRecord;
      progressSeconds?: number;
      durationSeconds?: number;
      markCompleted?: boolean;
    }) => {
      const existing = watchHistory.find((h) => h.anilistId === input.anilistId);
      const completed = new Set(existing?.completedEpisodeIds ?? []);
      if (input.markCompleted) {
        completed.add(input.episode.id);
      }

      const saved = await saveWatchHistoryEntry(user?.uid ?? null, {
        anilistId: input.anilistId,
        animeTitle: input.animeTitle,
        coverImageUrl: input.coverImageUrl,
        episode: input.episode,
        progressSeconds: input.progressSeconds ?? existing?.progressSeconds ?? 0,
        durationSeconds: input.durationSeconds ?? existing?.durationSeconds ?? 0,
        completedEpisodeIds: Array.from(completed),
      });

      setWatchHistory((prev) => [saved, ...prev.filter((h) => h.anilistId !== saved.anilistId)]);
    },
    [user?.uid, watchHistory]
  );

  const toggleEpisodeCompleted = useCallback(
    async (input: {
      anilistId: number;
      animeTitle: string;
      coverImageUrl: string;
      episode: WatchEpisodeRecord;
    }) => {
      const existing = watchHistory.find((h) => h.anilistId === input.anilistId);
      const completed = new Set(existing?.completedEpisodeIds ?? []);
      if (completed.has(input.episode.id)) {
        completed.delete(input.episode.id);
      } else {
        completed.add(input.episode.id);
      }

      const saved = await saveWatchHistoryEntry(user?.uid ?? null, {
        anilistId: input.anilistId,
        animeTitle: input.animeTitle,
        coverImageUrl: input.coverImageUrl,
        episode: input.episode,
        progressSeconds: existing?.lastEpisodeId === input.episode.id ? existing.progressSeconds : 0,
        durationSeconds: existing?.lastEpisodeId === input.episode.id ? existing.durationSeconds : 0,
        completedEpisodeIds: Array.from(completed),
      });

      setWatchHistory((prev) => [saved, ...prev.filter((h) => h.anilistId !== saved.anilistId)]);
    },
    [user?.uid, watchHistory]
  );

  const removeHistoryItem = useCallback(
    async (anilistId: number) => {
      await removeWatchHistoryEntry(user?.uid ?? null, anilistId);
      setWatchHistory((prev) => prev.filter((h) => h.anilistId !== anilistId));
    },
    [user?.uid]
  );

  return (
    <WatchContext.Provider
      value={{
        providers,
        approvedProviders,
        episodes,
        recentlyAddedEpisodes,
        syncCursors,
        youtubeDataApiConfigured,
        catalogueLoading,
        lastSyncAt,
        nextScheduledSyncAt,
        refreshCatalogue: () => refreshCatalogue(true),
        preferredLanguage,
        setPreferredLanguage,
        getAnimeSummary,
        getEpisodesForAnime,
        getMatchingAnimeIds,
        getAllPlayableAnimeIds,
        getSeriesMetrics,
        watchHistory,
        historyLoading,
        getHistoryForAnime,
        recordWatchProgress,
        toggleEpisodeCompleted,
        removeHistoryItem,
        adminModalOpen,
        setAdminModalOpen,
        adminTargetAnime,
        adminTargetSeason,
        adminRequestedTab,
        openAdminForAnime,
      }}
    >
      {children}
    </WatchContext.Provider>
  );
};

export function useWatch(): WatchContextValue {
  const ctx = useContext(WatchContext);
  if (!ctx) {
    throw new Error('useWatch must be used inside WatchProvider');
  }
  return ctx;
}
