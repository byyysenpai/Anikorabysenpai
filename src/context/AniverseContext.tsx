import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { aniverseRepository } from '../services/storageService';
import {
  AnimeCharacterSummary,
  AnimeMedia,
  ContentFilterMode,
  DiscoverFilterState,
  getDisplayTitle,
} from '../types/anime';
import {
  ArenaBattle,
  BattleComment,
  CommunityPost,
  CommunityPostType,
  PersistedUserState,
  UserProfile,
  WatchStatus,
  WatchlistEntry,
} from '../types/user';
import { DEFAULT_WATCH_FILTERS } from '../types/watch';

export type NavTab =
  | 'feed'
  | 'home'
  | 'discover'
  | 'arena'
  | 'my-anime'
  | 'community'
  | 'chats'
  | 'senpai'
  | 'profile';

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'default' | 'success' | 'error';
}

export const DEFAULT_DISCOVER_FILTERS: DiscoverFilterState = {
  search: '',
  genres: [],
  year: null,
  season: null,
  status: null,
  format: null,
  minScore: null,
  sort: 'POPULARITY_DESC',
  contentFilter: 'standard',
  watch: { ...DEFAULT_WATCH_FILTERS },
};

interface AniverseContextValue {
  // Navigation & Global Search
  activeTab: NavTab;
  selectedAnimeId: number | null;
  selectedWatchEpisodeId: string | null;
  viewingProfileUid: string | null;
  discoverFilters: DiscoverFilterState;
  setDiscoverFilters: React.Dispatch<React.SetStateAction<DiscoverFilterState>>;
  discoverPage: number;
  setDiscoverPage: React.Dispatch<React.SetStateAction<number>>;
  isSearchOpen: boolean;
  setIsSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  navigateTo: (tab: NavTab) => void;
  openUserProfile: (uid: string | null) => void;
  navigateToDiscover: (preset?: Partial<DiscoverFilterState>) => void;
  openAnimeDetail: (animeId: number) => void;
  openAnimeWatch: (animeId: number, episodeId?: string | null) => void;
  closeAnimeDetail: () => void;

  // Content Filter Mode (Safe / Standard — always excludes adult 18+)
  contentFilter: ContentFilterMode;
  setContentFilter: (mode: ContentFilterMode) => void;

  // State & Toasts
  state: PersistedUserState;
  toasts: ToastMessage[];
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;

  // Watchlist actions (real AniList AnimeMedia snapshots)
  upsertWatchlist: (
    anime: AnimeMedia,
    patch: Partial<Omit<WatchlistEntry, 'animeId' | 'anime' | 'updatedAt'>>
  ) => void;
  updateWatchlistById: (
    animeId: number,
    patch: Partial<Omit<WatchlistEntry, 'animeId' | 'anime' | 'updatedAt'>>
  ) => void;
  removeFromWatchlist: (animeId: number) => void;
  incrementEpisode: (animeId: number, delta: number, animeFallback?: AnimeMedia) => void;
  toggleFavorite: (anime: AnimeMedia) => void;

  // Arena actions (real AniList characters)
  voteInBattle: (
    battle: Pick<ArenaBattle, 'id' | 'title' | 'characterA' | 'characterB'>,
    characterId: number
  ) => void;
  createBattle: (input: {
    title: string;
    scenario: string;
    category: ArenaBattle['category'];
    characterA: AnimeCharacterSummary;
    characterB: AnimeCharacterSummary;
  }) => void;
  addBattleComment: (battleId: string, content: string, stance: BattleComment['stance']) => void;
  toggleLikeBattleComment: (commentId: string) => void;
  voteInPoll: (pollId: string, optionId: string) => void;

  // Community actions
  createPost: (input: {
    type: CommunityPostType;
    title: string;
    content: string;
    animeId?: number;
    animeTitle?: string;
    rating?: number;
    debateSides?: [string, string];
  }) => void;
  toggleLikePost: (postId: string) => void;
  addCommentToPost: (postId: string, content: string) => void;
  toggleLikeComment: (postId: string, commentId: string) => void;

  // Profile actions
  updateProfile: (
    patch: Partial<
      Pick<UserProfile, 'username' | 'handle' | 'bio' | 'avatarId' | 'favoriteGenre' | 'contentFilter'>
    >
  ) => void;
  syncUnifiedAccountIdentity: (identity: {
    uid: string;
    username: string;
    handle: string;
    bio: string;
    avatarId: string;
  }) => void;
  resetAllData: () => void;

  // Derived user statistics
  stats: {
    totalTracked: number;
    watching: number;
    completed: number;
    planToWatch: number;
    onHold: number;
    dropped: number;
    totalEpisodesWatched: number;
    estimatedHours: number;
    meanScore: number | null;
    favoritesCount: number;
    votesCast: number;
    reviewsWritten: number;
    preferredGenres: string[];
  };
}

const AniverseContext = createContext<AniverseContextValue | null>(null);

export const AniverseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [selectedAnimeId, setSelectedAnimeId] = useState<number | null>(null);
  const [selectedWatchEpisodeId, setSelectedWatchEpisodeId] = useState<string | null>(null);
  const [viewingProfileUid, setViewingProfileUid] = useState<string | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [state, setState] = useState<PersistedUserState>(() => aniverseRepository.loadState());
  const [discoverFilters, setDiscoverFiltersState] = useState<DiscoverFilterState>(() => ({
    ...DEFAULT_DISCOVER_FILTERS,
    contentFilter: aniverseRepository.loadState().profile.contentFilter ?? 'standard',
  }));
  const [discoverPage, setDiscoverPage] = useState<number>(1);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Reset to page 1 automatically whenever any Discover filter changes
  const setDiscoverFilters: React.Dispatch<React.SetStateAction<DiscoverFilterState>> = useCallback(
    (updater) => {
      setDiscoverFiltersState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (JSON.stringify(prev) !== JSON.stringify(next)) {
          setDiscoverPage(1);
        }
        return next;
      });
    },
    []
  );

  // Persist on every state change
  useEffect(() => {
    aniverseRepository.saveState(state);
  }, [state]);

  // Global keyboard shortcut: Cmd/Ctrl+K opens Global Search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'default') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const navigateTo = useCallback((tab: NavTab) => {
    setSelectedAnimeId(null);
    setSelectedWatchEpisodeId(null);
    if (tab === 'profile') {
      setViewingProfileUid(null);
    }
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openUserProfile = useCallback((uid: string | null) => {
    setIsSearchOpen(false);
    setSelectedAnimeId(null);
    setSelectedWatchEpisodeId(null);
    setViewingProfileUid(uid);
    setActiveTab('profile');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navigateToDiscover = useCallback(
    (preset?: Partial<DiscoverFilterState>) => {
      setDiscoverFiltersState({
        ...DEFAULT_DISCOVER_FILTERS,
        watch: { ...DEFAULT_WATCH_FILTERS },
        contentFilter: state.profile.contentFilter,
        ...preset,
      });
      setDiscoverPage(1);
      setSelectedAnimeId(null);
      setSelectedWatchEpisodeId(null);
      setActiveTab('discover');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [state.profile.contentFilter]
  );

  const openAnimeDetail = useCallback((animeId: number) => {
    setIsSearchOpen(false);
    setSelectedWatchEpisodeId(null);
    setSelectedAnimeId(animeId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openAnimeWatch = useCallback((animeId: number, episodeId?: string | null) => {
    setIsSearchOpen(false);
    setSelectedAnimeId(animeId);
    setSelectedWatchEpisodeId(episodeId ?? '__AUTO__');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closeAnimeDetail = useCallback(() => {
    setSelectedAnimeId(null);
    setSelectedWatchEpisodeId(null);
  }, []);

  const setContentFilter = useCallback(
    (mode: ContentFilterMode) => {
      setState((prev) => ({
        ...prev,
        profile: { ...prev.profile, contentFilter: mode },
      }));
      setDiscoverFilters((prev) => ({ ...prev, contentFilter: mode }));
      pushToast(
        mode === 'safe'
          ? 'Content filter set to Safe Mode (excludes mature & adult genres).'
          : 'Content filter set to Standard (excludes 18+ adult content).'
      );
    },
    [pushToast]
  );

  const upsertWatchlist = useCallback(
    (
      anime: AnimeMedia,
      patch: Partial<Omit<WatchlistEntry, 'animeId' | 'anime' | 'updatedAt'>>
    ) => {
      const key = String(anime.id);
      const maxEps = anime.episodes ?? 9999;

      setState((prev) => {
        const existing = prev.watchlist[key];
        const nextStatus: WatchStatus = patch.status ?? existing?.status ?? 'Plan to Watch';
        let nextEpisodes = patch.episodesWatched ?? existing?.episodesWatched ?? 0;

        if (patch.status === 'Completed' && patch.episodesWatched === undefined && anime.episodes) {
          nextEpisodes = anime.episodes;
        }
        nextEpisodes = Math.max(0, Math.min(maxEps, nextEpisodes));

        const updatedEntry: WatchlistEntry = {
          animeId: anime.id,
          anime,
          status: nextStatus,
          episodesWatched: nextEpisodes,
          rating: patch.rating !== undefined ? patch.rating : (existing?.rating ?? null),
          personalReview:
            patch.personalReview !== undefined
              ? patch.personalReview
              : (existing?.personalReview ?? ''),
          isFavorite:
            patch.isFavorite !== undefined ? patch.isFavorite : (existing?.isFavorite ?? false),
          updatedAt: new Date().toISOString(),
        };

        return {
          ...prev,
          watchlist: {
            ...prev.watchlist,
            [key]: updatedEntry,
          },
        };
      });
    },
    []
  );

  const updateWatchlistById = useCallback(
    (
      animeId: number,
      patch: Partial<Omit<WatchlistEntry, 'animeId' | 'anime' | 'updatedAt'>>
    ) => {
      const key = String(animeId);
      setState((prev) => {
        const existing = prev.watchlist[key];
        if (!existing) return prev;
        const maxEps = existing.anime.episodes ?? 9999;
        const nextStatus = patch.status ?? existing.status;
        let nextEpisodes = patch.episodesWatched ?? existing.episodesWatched;
        if (
          patch.status === 'Completed' &&
          patch.episodesWatched === undefined &&
          existing.anime.episodes
        ) {
          nextEpisodes = existing.anime.episodes;
        }
        nextEpisodes = Math.max(0, Math.min(maxEps, nextEpisodes));

        return {
          ...prev,
          watchlist: {
            ...prev.watchlist,
            [key]: {
              ...existing,
              status: nextStatus,
              episodesWatched: nextEpisodes,
              rating: patch.rating !== undefined ? patch.rating : existing.rating,
              personalReview:
                patch.personalReview !== undefined ? patch.personalReview : existing.personalReview,
              isFavorite:
                patch.isFavorite !== undefined ? patch.isFavorite : existing.isFavorite,
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
    },
    []
  );

  const removeFromWatchlist = useCallback(
    (animeId: number) => {
      const key = String(animeId);
      const title = state.watchlist[key] ? getDisplayTitle(state.watchlist[key].anime.title) : null;
      setState((prev) => {
        const next = { ...prev.watchlist };
        delete next[key];
        return { ...prev, watchlist: next };
      });
      if (title) {
        pushToast(`Removed ${title} from My Anime.`);
      }
    },
    [pushToast, state.watchlist]
  );

  const incrementEpisode = useCallback(
    (animeId: number, delta: number, animeFallback?: AnimeMedia) => {
      const key = String(animeId);
      setState((prev) => {
        const existing = prev.watchlist[key];
        const anime = existing?.anime ?? animeFallback;
        if (!anime) return prev;

        const maxEps = anime.episodes ?? 9999;
        const base: WatchlistEntry = existing ?? {
          animeId: anime.id,
          anime,
          status: 'Currently Watching',
          episodesWatched: 0,
          rating: null,
          personalReview: '',
          isFavorite: false,
          updatedAt: new Date().toISOString(),
        };

        const nextEp = Math.max(0, Math.min(maxEps, base.episodesWatched + delta));
        let nextStatus = base.status;
        if (anime.episodes && nextEp >= anime.episodes && base.status !== 'Completed') {
          nextStatus = 'Completed';
        } else if (nextEp > 0 && base.status === 'Plan to Watch') {
          nextStatus = 'Currently Watching';
        }

        return {
          ...prev,
          watchlist: {
            ...prev.watchlist,
            [key]: {
              ...base,
              episodesWatched: nextEp,
              status: nextStatus,
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
    },
    []
  );

  const toggleFavorite = useCallback((anime: AnimeMedia) => {
    const key = String(anime.id);
    setState((prev) => {
      const existing = prev.watchlist[key];
      const nextFav = !(existing?.isFavorite ?? false);
      const entry: WatchlistEntry = existing
        ? { ...existing, anime, isFavorite: nextFav, updatedAt: new Date().toISOString() }
        : {
            animeId: anime.id,
            anime,
            status: 'Plan to Watch',
            episodesWatched: 0,
            rating: null,
            personalReview: '',
            isFavorite: true,
            updatedAt: new Date().toISOString(),
          };
      return {
        ...prev,
        watchlist: {
          ...prev.watchlist,
          [key]: entry,
        },
      };
    });
  }, []);

  const voteInBattle = useCallback(
    (
      battle: Pick<ArenaBattle, 'id' | 'title' | 'characterA' | 'characterB'>,
      characterId: number
    ) => {
      setState((prev) => {
        const existingVote = prev.battleVotes[battle.id];
        if (existingVote?.votedForCharacterId === characterId) {
          return prev;
        }

        const prevDelta = prev.battleExtraVotes[battle.id] ?? { a: 0, b: 0 };
        let a = prevDelta.a;
        let b = prevDelta.b;

        if (existingVote) {
          if (existingVote.votedForCharacterId === battle.characterA.id) a -= 1;
          if (existingVote.votedForCharacterId === battle.characterB.id) b -= 1;
        }

        if (characterId === battle.characterA.id) a += 1;
        if (characterId === battle.characterB.id) b += 1;

        const pickedName =
          characterId === battle.characterA.id
            ? battle.characterA.name.full
            : battle.characterB.name.full;

        return {
          ...prev,
          battleExtraVotes: {
            ...prev.battleExtraVotes,
            [battle.id]: { a, b },
          },
          battleVotes: {
            ...prev.battleVotes,
            [battle.id]: {
              battleId: battle.id,
              votedForCharacterId: characterId,
              votedForCharacterName: pickedName,
              battleTitle: battle.title,
              votedAt: new Date().toISOString(),
            },
          },
        };
      });
      pushToast('Arena vote recorded.', 'success');
    },
    [pushToast]
  );

  const createBattle = useCallback(
    (input: {
      title: string;
      scenario: string;
      category: ArenaBattle['category'];
      characterA: AnimeCharacterSummary;
      characterB: AnimeCharacterSummary;
    }) => {
      const battleId = `user-battle-${Date.now()}`;
      const newBattle: ArenaBattle = {
        id: battleId,
        title: input.title.trim(),
        scenario: input.scenario.trim(),
        category: input.category,
        characterA: input.characterA,
        characterB: input.characterB,
        votesA: 1,
        votesB: 0,
        status: 'Active',
        createdBy: state.profile.handle,
        createdAt: 'Just now',
        endsAtLabel: 'Closes in 7d',
      };

      setState((prev) => ({
        ...prev,
        userBattles: [newBattle, ...prev.userBattles],
        battleVotes: {
          ...prev.battleVotes,
          [battleId]: {
            battleId,
            votedForCharacterId: input.characterA.id,
            votedForCharacterName: input.characterA.name.full,
            battleTitle: newBattle.title,
            votedAt: new Date().toISOString(),
          },
        },
      }));
      pushToast('Matchup published to Anime Arena.', 'success');
    },
    [pushToast, state.profile.handle]
  );

  const addBattleComment = useCallback(
    (battleId: string, content: string, stance: BattleComment['stance']) => {
      const trimmed = content.trim();
      if (!trimmed) return;

      setState((prev) => ({
        ...prev,
        battleComments: [
          {
            id: `bc-${Date.now()}`,
            battleId,
            authorName: prev.profile.username,
            authorHandle: prev.profile.handle,
            authorAvatarId: prev.profile.avatarId,
            content: trimmed,
            createdAt: 'Just now',
            likes: 1,
            likedByMe: true,
            stance,
          },
          ...prev.battleComments,
        ],
      }));
      pushToast('Comment posted to battle thread.', 'success');
    },
    [pushToast]
  );

  const toggleLikeBattleComment = useCallback((commentId: string) => {
    setState((prev) => ({
      ...prev,
      battleComments: prev.battleComments.map((c) => {
        if (c.id !== commentId) return c;
        const liked = !c.likedByMe;
        return { ...c, likedByMe: liked, likes: liked ? c.likes + 1 : Math.max(0, c.likes - 1) };
      }),
    }));
  }, []);

  const voteInPoll = useCallback(
    (pollId: string, optionId: string) => {
      setState((prev) => {
        const existingChoice = prev.pollVotes[pollId];
        if (existingChoice === optionId) return prev;

        const pollDeltas = { ...(prev.pollExtraVotes[pollId] ?? {}) };
        if (existingChoice) {
          pollDeltas[existingChoice] = (pollDeltas[existingChoice] ?? 0) - 1;
        }
        pollDeltas[optionId] = (pollDeltas[optionId] ?? 0) + 1;

        return {
          ...prev,
          pollVotes: { ...prev.pollVotes, [pollId]: optionId },
          pollExtraVotes: { ...prev.pollExtraVotes, [pollId]: pollDeltas },
        };
      });
      pushToast('Poll vote saved.', 'success');
    },
    [pushToast]
  );

  const createPost = useCallback(
    (input: {
      type: CommunityPostType;
      title: string;
      content: string;
      animeId?: number;
      animeTitle?: string;
      rating?: number;
      debateSides?: [string, string];
    }) => {
      setState((prev) => ({
        ...prev,
        posts: [
          {
            id: `post-${Date.now()}`,
            type: input.type,
            title: input.title.trim(),
            content: input.content.trim(),
            animeId: input.animeId,
            animeTitle: input.animeTitle,
            rating: input.type === 'Review' ? input.rating : undefined,
            debateSides: input.type === 'Debate' ? input.debateSides : undefined,
            authorName: prev.profile.username,
            authorHandle: prev.profile.handle,
            authorAvatarId: prev.profile.avatarId,
            createdAt: 'Just now',
            likes: 1,
            likedByMe: true,
            comments: [],
            isUserAuthored: true,
          },
          ...prev.posts,
        ],
      }));
      pushToast(`Published ${input.type.toLowerCase()} to Community.`, 'success');
    },
    [pushToast]
  );

  const toggleLikePost = useCallback((postId: string) => {
    setState((prev) => ({
      ...prev,
      posts: prev.posts.map((post) => {
        if (post.id !== postId) return post;
        const nextLiked = !post.likedByMe;
        return {
          ...post,
          likedByMe: nextLiked,
          likes: nextLiked ? post.likes + 1 : Math.max(0, post.likes - 1),
        };
      }),
    }));
  }, []);

  const addCommentToPost = useCallback(
    (postId: string, content: string) => {
      const trimmed = content.trim();
      if (!trimmed) return;
      setState((prev) => ({
        ...prev,
        posts: prev.posts.map((post) => {
          if (post.id !== postId) return post;
          return {
            ...post,
            comments: [
              ...post.comments,
              {
                id: `comment-${Date.now()}`,
                authorName: prev.profile.username,
                authorHandle: prev.profile.handle,
                authorAvatarId: prev.profile.avatarId,
                content: trimmed,
                createdAt: 'Just now',
                likes: 1,
                likedByMe: true,
              },
            ],
          };
        }),
      }));
      pushToast('Reply posted.', 'success');
    },
    [pushToast]
  );

  const toggleLikeComment = useCallback((postId: string, commentId: string) => {
    setState((prev) => ({
      ...prev,
      posts: prev.posts.map((post) => {
        if (post.id !== postId) return post;
        return {
          ...post,
          comments: post.comments.map((c) => {
            if (c.id !== commentId) return c;
            const nextLiked = !c.likedByMe;
            return {
              ...c,
              likedByMe: nextLiked,
              likes: nextLiked ? c.likes + 1 : Math.max(0, c.likes - 1),
            };
          }),
        };
      }),
    }));
  }, []);

  const updateProfile = useCallback(
    (
      patch: Partial<
        Pick<
          UserProfile,
          'username' | 'handle' | 'bio' | 'avatarId' | 'favoriteGenre' | 'contentFilter'
        >
      >
    ) => {
      setState((prev) => ({
        ...prev,
        profile: { ...prev.profile, ...patch },
      }));
      if (patch.contentFilter) {
        setDiscoverFilters((prev) => ({ ...prev, contentFilter: patch.contentFilter! }));
      }
      pushToast('Profile updated.', 'success');
    },
    [pushToast]
  );

  const syncUnifiedAccountIdentity = useCallback(
    (identity: { uid: string; username: string; handle: string; bio: string; avatarId: string }) => {
      setState((prev) => {
        if (
          prev.profile.uid === identity.uid &&
          prev.profile.username === identity.username &&
          prev.profile.handle === identity.handle &&
          prev.profile.bio === identity.bio &&
          prev.profile.avatarId === identity.avatarId
        ) {
          return prev;
        }
        return {
          ...prev,
          profile: {
            ...prev.profile,
            uid: identity.uid,
            username: identity.username,
            handle: identity.handle,
            bio: identity.bio,
            avatarId: identity.avatarId,
          },
        };
      });
    },
    []
  );

  const resetAllData = useCallback(() => {
    const fresh = aniverseRepository.resetState();
    setState(fresh);
    setDiscoverFilters({ ...DEFAULT_DISCOVER_FILTERS, contentFilter: fresh.profile.contentFilter });
    pushToast('Local user data reset.');
  }, [pushToast]);

  const stats = useMemo(() => {
    const entries = Object.values(state.watchlist);
    const watching = entries.filter((e) => e.status === 'Currently Watching').length;
    const completed = entries.filter((e) => e.status === 'Completed').length;
    const planToWatch = entries.filter((e) => e.status === 'Plan to Watch').length;
    const onHold = entries.filter((e) => e.status === 'On Hold').length;
    const dropped = entries.filter((e) => e.status === 'Dropped').length;

    let totalEpisodesWatched = 0;
    let totalMinutes = 0;
    const ratedScores: number[] = [];
    const genreCounts = new Map<string, number>();

    for (const entry of entries) {
      totalEpisodesWatched += entry.episodesWatched;
      totalMinutes += entry.episodesWatched * (entry.anime.duration ?? 24);
      if (entry.rating !== null) {
        ratedScores.push(entry.rating);
      }
      const weight = entry.isFavorite ? 3 : (entry.rating ?? 7) >= 8 ? 2 : 1;
      for (const g of entry.anime.genres ?? []) {
        genreCounts.set(g, (genreCounts.get(g) ?? 0) + weight);
      }
    }

    const preferredGenres = Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([g]) => g)
      .slice(0, 3);

    const meanScore =
      ratedScores.length > 0
        ? Number((ratedScores.reduce((sum, s) => sum + s, 0) / ratedScores.length).toFixed(1))
        : null;

    const favoritesCount = entries.filter((e) => e.isFavorite).length;
    const votesCast = Object.keys(state.battleVotes).length + Object.keys(state.pollVotes).length;
    const personalReviews = entries.filter((e) => e.personalReview.trim().length > 0).length;
    const communityReviews = state.posts.filter((p) => p.type === 'Review' && p.isUserAuthored).length;

    return {
      totalTracked: entries.length,
      watching,
      completed,
      planToWatch,
      onHold,
      dropped,
      totalEpisodesWatched,
      estimatedHours: Math.round(totalMinutes / 60),
      meanScore,
      favoritesCount,
      votesCast,
      reviewsWritten: personalReviews + communityReviews,
      preferredGenres,
    };
  }, [state.watchlist, state.battleVotes, state.pollVotes, state.posts]);

  const value: AniverseContextValue = {
    activeTab,
    selectedAnimeId,
    selectedWatchEpisodeId,
    viewingProfileUid,
    discoverFilters,
    setDiscoverFilters,
    discoverPage,
    setDiscoverPage,
    isSearchOpen,
    setIsSearchOpen,
    navigateTo,
    openUserProfile,
    navigateToDiscover,
    openAnimeDetail,
    openAnimeWatch,
    closeAnimeDetail,
    contentFilter: state.profile.contentFilter,
    setContentFilter,
    state,
    toasts,
    pushToast,
    dismissToast,
    upsertWatchlist,
    updateWatchlistById,
    removeFromWatchlist,
    incrementEpisode,
    toggleFavorite,
    voteInBattle,
    createBattle,
    addBattleComment,
    toggleLikeBattleComment,
    voteInPoll,
    createPost,
    toggleLikePost,
    addCommentToPost,
    toggleLikeComment,
    updateProfile,
    syncUnifiedAccountIdentity,
    resetAllData,
    stats,
  };

  return <AniverseContext.Provider value={value}>{children}</AniverseContext.Provider>;
};

export function useAniverse(): AniverseContextValue {
  const ctx = useContext(AniverseContext);
  if (!ctx) {
    throw new Error('useAniverse must be used inside AniverseProvider');
  }
  return ctx;
}
