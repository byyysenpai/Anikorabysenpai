import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import {
  buildAnimeWatchSummary,
  getBundledCatalogueSnapshot,
  getMatchingWatchAnimeIds,
  loadWatchCatalogue,
} from '../services/watchCatalogueService';
import {
  fetchWatchHistory,
  removeWatchHistoryEntry,
  saveWatchHistoryEntry,
} from '../services/watchHistoryService';
import type {
  AnimeWatchSummary,
  WatchEpisodeRecord,
  WatchFilterState,
  WatchHistoryEntry,
  WatchProvider as WatchProviderRecord,
} from '../types/watch';
import { isEpisodePlayableRecord } from '../types/watch';

interface WatchContextValue {
  providers: WatchProviderRecord[];
  episodes: WatchEpisodeRecord[];
  catalogueLoading: boolean;
  refreshCatalogue: () => Promise<void>;

  // Lookups & summaries
  getAnimeSummary: (anilistId: number, region?: WatchFilterState['region']) => AnimeWatchSummary;
  getEpisodesForAnime: (anilistId: number, includeUnavailable?: boolean) => WatchEpisodeRecord[];
  getMatchingAnimeIds: (
    filters: Pick<WatchFilterState, 'provider' | 'language' | 'region' | 'accessType'>
  ) => number[];
  getAllPlayableAnimeIds: (region: WatchFilterState['region']) => number[];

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

  // Admin modal toggle
  adminModalOpen: boolean;
  setAdminModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const WatchContext = createContext<WatchContextValue | null>(null);

export const WatchProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady } = useAuth();
  const bundled = useMemo(() => getBundledCatalogueSnapshot(), []);

  const [providers, setProviders] = useState<WatchProviderRecord[]>(bundled.providers);
  const [episodes, setEpisodes] = useState<WatchEpisodeRecord[]>(bundled.episodes);
  const [catalogueLoading, setCatalogueLoading] = useState(false);

  const [watchHistory, setWatchHistory] = useState<WatchHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);

  const refreshCatalogue = useCallback(async (force = true) => {
    setCatalogueLoading(true);
    try {
      const data = await loadWatchCatalogue(force);
      setProviders(data.providers);
      setEpisodes(data.episodes);
    } finally {
      setCatalogueLoading(false);
    }
  }, []);

  // Load merged Firestore + bundled catalogue once on startup (cached 5m, no live listener)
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

  const getAnimeSummary = useCallback(
    (anilistId: number, region: WatchFilterState['region'] = 'IN') =>
      buildAnimeWatchSummary(anilistId, episodes, providers, region),
    [episodes, providers]
  );

  const getEpisodesForAnime = useCallback(
    (anilistId: number, includeUnavailable = false) => {
      return episodes
        .filter((ep) => {
          if (ep.anilistId !== anilistId) return false;
          return includeUnavailable ? true : isEpisodePlayableRecord(ep);
        })
        .sort((a, b) => {
          if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
          if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
          return a.language.localeCompare(b.language);
        });
    },
    [episodes]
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
        episodes,
        catalogueLoading,
        refreshCatalogue: () => refreshCatalogue(true),
        getAnimeSummary,
        getEpisodesForAnime,
        getMatchingAnimeIds,
        getAllPlayableAnimeIds,
        watchHistory,
        historyLoading,
        getHistoryForAnime,
        recordWatchProgress,
        toggleEpisodeCompleted,
        removeHistoryItem,
        adminModalOpen,
        setAdminModalOpen,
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
