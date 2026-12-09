import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Globe,
  Languages,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tv,
  X,
} from 'lucide-react';
import { AnimeArtwork } from '../components/AnimeArtwork';
import { AnimeCard } from '../components/AnimeCard';
import {
  CATEGORY_COLOR_MAP,
  CategoryGenreDropdown,
  SelectedGenreChips,
} from '../components/CategoryGenreSelector';
import { PaginationControls } from '../components/PaginationControls';
import { EmptyState, ErrorState, PosterGridSkeleton } from '../components/StateViews';
import { DEFAULT_DISCOVER_FILTERS, useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import { useWatch } from '../context/WatchContext';
import { dedupeMedia, searchAndFilterAnime } from '../services/anilistApi';
import { adminFetchSenpaiManagerDashboard } from '../services/senpaiManagerService';
import {
  FuzzySearchMatch,
  getHighlightSegments,
  intelligentAnimeSearch,
} from '../services/fuzzySearchService';
import {
  AniListFormat,
  AniListSeason,
  AniListSort,
  AniListStatus,
  AnimeMedia,
  formatMediaFormat,
  formatScoreOutOfTen,
  getDisplayTitle,
  PageInfo,
  SEARCH_CATEGORIES,
} from '../types/anime';
import {
  DEFAULT_WATCH_FILTERS,
  WatchAccessFilter,
  WatchLanguageFilter,
  WatchRegionFilter,
} from '../types/watch';
import { WatchHubSection } from '../components/watch/WatchHubSection';

const PER_PAGE = 24;
const YEAR_OPTIONS = Array.from({ length: 47 }, (_, i) => 2026 - i); // 2026 down to 1980

function buildCatalogueHeading(genres: string[], search: string): string {
  const trimmed = search.trim();
  if (genres.length === 1) {
    return `Explore ${genres[0]} Anime`;
  }
  if (genres.length === 2) {
    return `Explore ${genres[0]} & ${genres[1]} Anime`;
  }
  if (genres.length > 2) {
    return `Explore ${genres[0]}, ${genres[1]} & +${genres.length - 2} More`;
  }
  if (trimmed) {
    return `Search Results for “${trimmed}”`;
  }
  return 'Explore Anime Catalogue';
}

export const DiscoverPage: React.FC = () => {
  const {
    discoverFilters,
    setDiscoverFilters,
    discoverPage,
    setDiscoverPage,
    contentFilter,
    setContentFilter,
    openAnimeDetail,
    openAnimeWatch,
  } = useAniverse();
  const { isPlatformAdmin } = useAuth();
  const {
    episodes,
    watchHistory,
    getMatchingAnimeIds,
    getAllPlayableAnimeIds,
    adminModalOpen,
    setAdminModalOpen,
  } = useWatch();

  const [senpaiUnreadAlerts, setSenpaiUnreadAlerts] = useState(0);

  useEffect(() => {
    if (!isPlatformAdmin) {
      setSenpaiUnreadAlerts(0);
      return;
    }
    let cancelled = false;
    adminFetchSenpaiManagerDashboard()
      .then((snap) => {
        if (!cancelled) setSenpaiUnreadAlerts(snap.unreadNotificationCount);
      })
      .catch(() => {
        // Non-blocking badge fetch
      });
    return () => {
      cancelled = true;
    };
  }, [isPlatformAdmin, adminModalOpen]);

  const watchFilters = discoverFilters.watch ?? DEFAULT_WATCH_FILTERS;

  const updateWatchFilters = useCallback(
    (patch: Partial<typeof DEFAULT_WATCH_FILTERS>) => {
      setDiscoverFilters((prev) => ({
        ...prev,
        watch: {
          ...(prev.watch ?? DEFAULT_WATCH_FILTERS),
          ...patch,
        },
      }));
    },
    [setDiscoverFilters]
  );

  const playableCountInRegion = useMemo(
    () => getAllPlayableAnimeIds(watchFilters.region).length,
    [getAllPlayableAnimeIds, watchFilters.region]
  );

  const whereToWatchSelectValue = useMemo(() => {
    if (watchFilters.availability === 'unavailable') return 'unavailable';
    if (watchFilters.provider !== 'all') return watchFilters.provider;
    if (watchFilters.availability === 'available') return 'available';
    return 'all';
  }, [watchFilters.availability, watchFilters.provider]);

  const handleWhereToWatchChange = (val: string) => {
    if (val === 'all') {
      updateWatchFilters({ availability: 'all', provider: 'all' });
    } else if (val === 'available') {
      updateWatchFilters({ availability: 'available', provider: 'all' });
    } else if (val === 'unavailable') {
      updateWatchFilters({
        availability: 'unavailable',
        provider: 'all',
        language: 'all',
        accessType: 'all',
      });
    } else if (
      val === 'muse-india' ||
      val === 'ani-one-india' ||
      val === 'muse-asia' ||
      val === 'ani-one-asia' ||
      val === 'other'
    ) {
      updateWatchFilters({ availability: 'available', provider: val });
    }
  };

  const [discoverMode, setDiscoverMode] = useState<'catalogue' | 'watch-hub'>('catalogue');
  const [searchInput, setSearchInput] = useState(discoverFilters.search);
  const [items, setItems] = useState<AnimeMedia[]>([]);
  const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fuzzy correction & "Did you mean...?" state for main results
  const [usedFuzzyFallback, setUsedFuzzyFallback] = useState(false);
  const [didYouMean, setDidYouMean] = useState<AnimeMedia[]>([]);

  // Live Autocomplete Suggestions state
  const [suggestions, setSuggestions] = useState<FuzzySearchMatch[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [autocompleteOpen, setAutocompleteOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const resultsTopRef = useRef<HTMLDivElement>(null);

  // Keep input synced when navigated via preset (e.g. from Global Search or Home genre click)
  useEffect(() => {
    setSearchInput(discoverFilters.search);
  }, [discoverFilters.search]);

  // Close autocomplete on outside click
  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setAutocompleteOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Debounce search text into discoverFilters.search (320ms) — automatically resets page to 1 via context
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDiscoverFilters((prev) =>
        prev.search === searchInput ? prev : { ...prev, search: searchInput }
      );
    }, 320);
    return () => window.clearTimeout(timer);
  }, [searchInput, setDiscoverFilters]);

  // Live debounced autocomplete suggestions while typing (220ms)
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed || !autocompleteOpen) {
      setSuggestions([]);
      setSuggestionsLoading(false);
      setActiveSuggestionIdx(-1);
      return;
    }

    if (autocompleteAbortRef.current) autocompleteAbortRef.current.abort();
    const controller = new AbortController();
    autocompleteAbortRef.current = controller;
    setSuggestionsLoading(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await intelligentAnimeSearch({
          query: trimmed,
          contentFilter,
          filters: {
            genres: discoverFilters.genres,
            year: discoverFilters.year,
            season: discoverFilters.season,
            status: discoverFilters.status,
            format: discoverFilters.format,
            minScore: discoverFilters.minScore,
          },
          limit: 6,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setSuggestions(res.matches);
        setActiveSuggestionIdx(-1);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setSuggestions([]);
      } finally {
        if (!controller.signal.aborted) {
          setSuggestionsLoading(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    searchInput,
    autocompleteOpen,
    contentFilter,
    discoverFilters.genres,
    discoverFilters.year,
    discoverFilters.season,
    discoverFilters.status,
    discoverFilters.format,
    discoverFilters.minScore,
  ]);

  const wantsOnlyAvailable =
    watchFilters.availability === 'available' ||
    watchFilters.provider !== 'all' ||
    watchFilters.language !== 'all' ||
    watchFilters.accessType !== 'all';
  const wantsOnlyUnavailable =
    !wantsOnlyAvailable && watchFilters.availability === 'unavailable';

  const watchIdFilter = useMemo(() => {
    if (wantsOnlyAvailable) {
      return {
        idIn: getMatchingAnimeIds({
          provider: watchFilters.provider,
          language: watchFilters.language,
          region: watchFilters.region,
          accessType: watchFilters.accessType,
        }),
      };
    }
    if (wantsOnlyUnavailable) {
      const playableIds = getAllPlayableAnimeIds(watchFilters.region);
      return playableIds.length > 0 ? { idNotIn: playableIds } : undefined;
    }
    return undefined;
  }, [
    wantsOnlyAvailable,
    wantsOnlyUnavailable,
    getMatchingAnimeIds,
    getAllPlayableAnimeIds,
    watchFilters.provider,
    watchFilters.language,
    watchFilters.region,
    watchFilters.accessType,
  ]);

  const querySignature = useMemo(
    () =>
      JSON.stringify({
        ...discoverFilters,
        contentFilter,
        page: discoverPage,
        episodesCount: episodes.length,
        watchIdFilter,
      }),
    [discoverFilters, contentFilter, discoverPage, episodes.length, watchIdFilter]
  );

  const fetchCurrentPage = useCallback(async () => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestSeqRef.current;

    setLoading(true);
    setError(null);
    setUsedFuzzyFallback(false);
    setDidYouMean([]);

    // If user narrowed to a Watch combination that has zero verified playable anime, return cleanly
    if (watchIdFilter?.idIn && watchIdFilter.idIn.length === 0) {
      setItems([]);
      setPageInfo({
        total: 0,
        currentPage: 1,
        lastPage: 1,
        hasNextPage: false,
        perPage: PER_PAGE,
      });
      setLoading(false);
      return;
    }

    const activeFilters = { ...discoverFilters, contentFilter };
    const trimmedSearch = activeFilters.search.trim();
    const isWatchFiltered = Boolean(watchIdFilter?.idIn || watchIdFilter?.idNotIn);

    try {
      const res = await searchAndFilterAnime(
        activeFilters,
        discoverPage,
        PER_PAGE,
        controller.signal,
        watchIdFilter
      );
      if (controller.signal.aborted || reqId !== requestSeqRef.current) return;

      // On page 1 with a text query (and no strict Watch availability filter), if exact AniList
      // search returns <3 hits, run the typo-tolerant fuzzy layer respecting active filters.
      if (!isWatchFiltered && discoverPage === 1 && trimmedSearch && res.items.length < 3) {
        const fuzzyRes = await intelligentAnimeSearch({
          query: trimmedSearch,
          contentFilter,
          filters: activeFilters,
          limit: PER_PAGE,
          signal: controller.signal,
        });
        if (controller.signal.aborted || reqId !== requestSeqRef.current) return;

        if (res.items.length === 0) {
          const fuzzyItems = fuzzyRes.matches.map((m) => m.anime);
          setItems(fuzzyItems);
          setPageInfo({
            total: fuzzyItems.length,
            currentPage: 1,
            lastPage: 1,
            hasNextPage: false,
            perPage: PER_PAGE,
          });
          setUsedFuzzyFallback(fuzzyItems.length > 0);
          setDidYouMean(fuzzyRes.didYouMean);
          setError(null);
          return;
        } else if (fuzzyRes.matches.length > res.items.length) {
          const merged = dedupeMedia([...res.items, ...fuzzyRes.matches.map((m) => m.anime)]);
          setItems(merged);
          setPageInfo({
            ...res.pageInfo,
            total: res.pageInfo.total !== null ? Math.max(res.pageInfo.total, merged.length) : null,
          });
          setUsedFuzzyFallback(false);
          setDidYouMean(fuzzyRes.didYouMean);
          setError(null);
          return;
        }
      }

      setItems(res.items);
      setPageInfo(res.pageInfo);
      setError(null);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || reqId !== requestSeqRef.current) return;
      setError(
        (err as Error)?.message ||
          'Failed to load anime catalogue from AniList. Please try again.'
      );
    } finally {
      if (!controller.signal.aborted && reqId === requestSeqRef.current) {
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [querySignature]);

  useEffect(() => {
    fetchCurrentPage();
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [fetchCurrentPage]);

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage === discoverPage) return;
    setDiscoverPage(nextPage);
    if (resultsTopRef.current) {
      resultsTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const toggleGenre = (genre: string) => {
    setDiscoverFilters((prev) => {
      const exists = prev.genres.includes(genre);
      const nextGenres = exists ? prev.genres.filter((g) => g !== genre) : [...prev.genres, genre];
      return {
        ...prev,
        genres: nextGenres,
      };
    });
  };

  const applySuggestedQuery = (suggestedTitle: string, clearOtherFilters = false) => {
    setSearchInput(suggestedTitle);
    setAutocompleteOpen(false);
    setDiscoverFilters((prev) =>
      clearOtherFilters
        ? { ...DEFAULT_DISCOVER_FILTERS, contentFilter, search: suggestedTitle }
        : { ...prev, search: suggestedTitle }
    );
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!autocompleteOpen || suggestions.length === 0) {
      if (e.key === 'Escape') setAutocompleteOpen(false);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter') {
      if (activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]) {
        e.preventDefault();
        setAutocompleteOpen(false);
        openAnimeDetail(suggestions[activeSuggestionIdx].anime.id);
      } else {
        setAutocompleteOpen(false);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setAutocompleteOpen(false);
    }
  };

  const hasActiveWatchFilters =
    watchFilters.availability !== 'all' ||
    watchFilters.provider !== 'all' ||
    watchFilters.language !== 'all' ||
    watchFilters.region !== 'IN' ||
    watchFilters.accessType !== 'all';

  const hasActiveFilters =
    discoverFilters.search.trim() !== '' ||
    discoverFilters.genres.length > 0 ||
    discoverFilters.year !== null ||
    discoverFilters.season !== null ||
    discoverFilters.status !== null ||
    discoverFilters.format !== null ||
    discoverFilters.minScore !== null ||
    discoverFilters.sort !== 'POPULARITY_DESC' ||
    hasActiveWatchFilters;

  const resetFilters = () => {
    setSearchInput('');
    setAutocompleteOpen(false);
    setDiscoverFilters({
      ...DEFAULT_DISCOVER_FILTERS,
      watch: { ...DEFAULT_WATCH_FILTERS },
      contentFilter,
    });
    setDiscoverPage(1);
  };

  const heading = buildCatalogueHeading(discoverFilters.genres, discoverFilters.search);

  // Format truthful result count without inventing unavailable totals
  const resultSummaryLabel = useMemo(() => {
    if (loading || !pageInfo) return null;
    if (usedFuzzyFallback) {
      return `${items.length} closest ${items.length === 1 ? 'match' : 'matches'}`;
    }
    const startIdx = items.length > 0 ? (pageInfo.currentPage - 1) * pageInfo.perPage + 1 : 0;
    const endIdx = startIdx > 0 ? startIdx + items.length - 1 : 0;
    if (pageInfo.total !== null && pageInfo.total > 0) {
      const totalLabel =
        pageInfo.total >= 5000 ? '5,000+' : pageInfo.total.toLocaleString();
      return items.length > 0
        ? `Showing ${startIdx.toLocaleString()}–${endIdx.toLocaleString()} of ${totalLabel} results`
        : `${totalLabel} results`;
    }
    return items.length > 0
      ? `Showing ${items.length} anime on Page ${pageInfo.currentPage}`
      : '0 results';
  }, [loading, pageInfo, usedFuzzyFallback, items.length]);

  return (
    <div className="space-y-8">
      {/* Header — Contextual Heading + Result Count + Safe Mode */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-teal-300 via-emerald-300 to-cyan-200 bg-clip-text text-transparent">
            {heading}
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Browse the full paginated AniList catalogue with popularity-first sorting, typo-tolerant search, and combinable filters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Switch between Full AniList Catalogue and ANIKORA WATCH Streaming Hub */}
          <div className="inline-flex items-center rounded-xl border border-white/12 bg-[#0E1626] p-1">
            <button
              type="button"
              onClick={() => setDiscoverMode('catalogue')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                discoverMode === 'catalogue'
                  ? 'bg-teal-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Full Catalogue
            </button>
            <button
              type="button"
              onClick={() => setDiscoverMode('watch-hub')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                discoverMode === 'watch-hub'
                  ? 'bg-[#FF6B00] text-[#121216]'
                  : 'text-orange-200 hover:text-white'
              }`}
            >
              <Tv className="w-3.5 h-3.5" />
              Watch Hub ({playableCountInRegion})
            </button>
          </div>

          {isPlatformAdmin && (
            <button
              type="button"
              onClick={() => setAdminModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#FF6B00]/45 bg-[#FF6B00]/12 hover:bg-[#FF6B00]/22 text-xs font-bold text-[#FF9B4D] transition-colors whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Admin &amp; SENPAI Manager
              {senpaiUnreadAlerts > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-extrabold leading-none">
                  {senpaiUnreadAlerts}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setContentFilter(contentFilter === 'safe' ? 'standard' : 'safe')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
              contentFilter === 'safe'
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-[#141E33] border-slate-400/20 text-slate-300 hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {contentFilter === 'safe' ? 'Safe Mode: On' : 'Standard (No 18+)'}
          </button>

          {discoverMode === 'catalogue' && resultSummaryLabel && (
            <div className="text-xs font-mono font-semibold text-teal-300 tabular-nums">
              {resultSummaryLabel}
            </div>
          )}
        </div>
      </div>

      {/* Dedicated ANIKORA WATCH Discovery Hub Mode */}
      {discoverMode === 'watch-hub' && (
        <WatchHubSection
          region={watchFilters.region}
          onJumpToFilteredCatalogue={(patch) => {
            setDiscoverMode('catalogue');
            setDiscoverFilters((prev) => ({
              ...prev,
              genres: patch.genre ? [patch.genre] : prev.genres,
              watch: {
                ...(prev.watch ?? DEFAULT_WATCH_FILTERS),
                availability: 'available',
                provider: patch.provider ?? 'all',
                language: patch.language ?? 'all',
              },
            }));
          }}
        />
      )}

      {/* Continue Watching Strip (ANIKORA WATCH) */}
      {watchHistory.length > 0 && (
        <section className="rounded-2xl border border-[#FF6B00]/30 bg-gradient-to-r from-[#1A161F] via-[#171721] to-[#131926] p-4 sm:p-5 space-y-3 shadow-lg shadow-black/25">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-[#FF6B00]/20 border border-[#FF6B00]/45 flex items-center justify-center text-[#FF8533]">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold tracking-tight text-white">
                  Continue Watching on ANIKORA WATCH
                </h2>
                <p className="text-[11px] text-slate-400">
                  Pick up right where you left off across official YouTube channels.
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {watchHistory.length} {watchHistory.length === 1 ? 'series' : 'series'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {watchHistory.slice(0, 6).map((item) => {
              const pct =
                item.durationSeconds > 0
                  ? Math.min(100, Math.round((item.progressSeconds / item.durationSeconds) * 100))
                  : item.completedEpisodeIds.includes(item.lastEpisodeId)
                    ? 100
                    : 0;
              return (
                <button
                  key={item.anilistId}
                  type="button"
                  onClick={() => openAnimeWatch(item.anilistId, item.lastEpisodeId)}
                  className="group rounded-xl border border-white/10 hover:border-[#FF6B00]/55 bg-[#121218]/90 p-3 flex items-center gap-3 text-left transition-all"
                >
                  <div className="w-12 h-16 rounded-lg overflow-hidden shrink-0 border border-white/12 relative">
                    <AnimeArtwork
                      src={item.coverImageUrl}
                      alt={item.animeTitle}
                      title={item.animeTitle}
                      accentHex="#FF6B00"
                      className="w-full h-full"
                    />
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-85 group-hover:opacity-100 transition-opacity">
                      <Play className="w-4 h-4 text-[#FF8533] fill-[#FF8533]" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-bold text-white group-hover:text-[#FF8533] transition-colors truncate">
                      {item.animeTitle}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate tabular-nums">
                      S{item.lastSeasonNumber} E{item.lastEpisodeNumber} · {item.lastProviderName} ·{' '}
                      <span className="text-[#22D3EE]">{item.lastLanguage}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#FF6B00] to-[#FACC15]"
                        style={{ width: `${Math.max(pct, 8)}%` }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Multi-Filter Control Deck */}
      <section className="rounded-2xl border border-teal-400/25 bg-gradient-to-br from-[#10232C] via-[#121D2E] to-[#11192A] p-4 sm:p-5 space-y-4 shadow-xl shadow-black/25">
        {/* Row 1: Search Bar (with Live Autocomplete) + Visible Category/Genre Dropdown + Core Selects */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          {/* Search Input + Autocomplete Dropdown */}
          <div ref={searchBoxRef} className="sm:col-span-2 lg:col-span-4 relative">
            {loading && searchInput.trim() ? (
              <Loader2 className="w-4 h-4 text-teal-300 animate-spin absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
            ) : (
              <Search className="w-4 h-4 text-teal-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10" />
            )}
            <input
              type="text"
              value={searchInput}
              onFocus={() => {
                if (searchInput.trim()) setAutocompleteOpen(true);
              }}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setAutocompleteOpen(e.target.value.trim().length > 0);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search title, alias, or typo (e.g. Tensura, Overlrd)..."
              aria-label="Search anime catalogue"
              aria-autocomplete="list"
              aria-expanded={autocompleteOpen && searchInput.trim().length > 0}
              className="w-full h-10 pl-10 pr-8 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setAutocompleteOpen(false);
                  setDiscoverFilters((prev) => ({ ...prev, search: '' }));
                }}
                aria-label="Clear search text"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Live Autocomplete Suggestions Popover */}
            {autocompleteOpen && searchInput.trim().length > 0 && (
              <div
                role="listbox"
                aria-label="Live anime suggestions"
                className="absolute left-0 right-0 top-full mt-2 z-40 rounded-2xl border border-teal-400/35 bg-[#0D1628] shadow-2xl shadow-black/75 overflow-hidden"
              >
                <div className="px-3 py-1.5 border-b border-slate-400/12 bg-[#09101E] flex items-center justify-between text-[11px] text-slate-400">
                  <span>Live suggestions</span>
                  {suggestionsLoading && (
                    <span className="inline-flex items-center gap-1 text-teal-300">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Matching...
                    </span>
                  )}
                </div>

                {suggestionsLoading && suggestions.length === 0 ? (
                  <div className="p-2.5 space-y-2">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-12 rounded-xl bg-[#162238] animate-pulse border border-slate-400/10"
                      />
                    ))}
                  </div>
                ) : suggestions.length === 0 ? (
                  <div className="px-3.5 py-4 text-xs text-slate-400">
                    No instant matches for “{searchInput.trim()}”
                    {discoverFilters.genres.length > 0 ? ' with current category filters.' : '.'}
                  </div>
                ) : (
                  <div className="p-1.5 max-h-80 overflow-y-auto space-y-0.5">
                    {suggestions.map((match, idx) => {
                      const title = getDisplayTitle(match.anime.title);
                      const segments = getHighlightSegments(title, searchInput);
                      const isActive = idx === activeSuggestionIdx;
                      return (
                        <button
                          key={match.anime.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveSuggestionIdx(idx)}
                          onClick={() => {
                            setAutocompleteOpen(false);
                            openAnimeDetail(match.anime.id);
                          }}
                          className={`w-full p-2 rounded-xl flex items-center gap-3 text-left transition-colors ${
                            isActive
                              ? 'bg-teal-500/20 border border-teal-400/35'
                              : 'hover:bg-[#16233B] border border-transparent'
                          }`}
                        >
                          <div className="w-9 h-12 rounded-lg overflow-hidden shrink-0 border border-white/10">
                            <AnimeArtwork
                              src={match.anime.coverImage.medium || match.anime.coverImage.large}
                              alt={title}
                              title={title}
                              accentHex={match.anime.coverImage.color}
                              className="w-full h-full"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs sm:text-sm font-bold text-white truncate">
                              {segments.map((seg, sIdx) =>
                                seg.highlight ? (
                                  <mark
                                    key={sIdx}
                                    className="bg-teal-400/30 text-teal-200 rounded px-0.5"
                                  >
                                    {seg.text}
                                  </mark>
                                ) : (
                                  <React.Fragment key={sIdx}>{seg.text}</React.Fragment>
                                )
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate mt-0.5">
                              {match.matchedLabel ? (
                                <span className="text-cyan-300/90">
                                  Matched: {match.matchedLabel} ·{' '}
                                </span>
                              ) : match.matchType === 'fuzzy' ? (
                                <span className="text-amber-300/90">Closest match · </span>
                              ) : null}
                              {formatMediaFormat(match.anime.format)} ·{' '}
                              {match.anime.seasonYear ?? 'TBA'}
                            </div>
                          </div>
                          <div className="shrink-0 inline-flex items-center gap-1 font-mono text-xs font-bold text-amber-300 tabular-nums">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {formatScoreOutOfTen(match.anime.averageScore)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="px-3 py-1.5 border-t border-slate-400/12 bg-[#09101E] text-[10px] text-slate-500 flex items-center justify-between">
                  <span>Use ↑↓ arrows &amp; Enter to open</span>
                  <span>Esc to close</span>
                </div>
              </div>
            )}
          </div>

          {/* Clearly Visible Searchable Category / Genre Dropdown */}
          <div className="sm:col-span-2 lg:col-span-2">
            <CategoryGenreDropdown
              selected={discoverFilters.genres}
              onToggle={toggleGenre}
              onClear={() => setDiscoverFilters((prev) => ({ ...prev, genres: [] }))}
            />
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filter by release year"
              value={discoverFilters.year ?? ''}
              onChange={(e) =>
                setDiscoverFilters((prev) => ({
                  ...prev,
                  year: e.target.value ? Number(e.target.value) : null,
                }))
              }
              className="w-full h-10 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 tabular-nums focus:border-teal-400"
            >
              <option value="">All Years</option>
              {YEAR_OPTIONS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filter by season"
              value={discoverFilters.season ?? ''}
              onChange={(e) =>
                setDiscoverFilters((prev) => ({
                  ...prev,
                  season: (e.target.value || null) as AniListSeason | null,
                }))
              }
              className="w-full h-10 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 focus:border-teal-400"
            >
              <option value="">All Seasons</option>
              <option value="WINTER">Winter</option>
              <option value="SPRING">Spring</option>
              <option value="SUMMER">Summer</option>
              <option value="FALL">Fall</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filter by airing status"
              value={discoverFilters.status ?? ''}
              onChange={(e) =>
                setDiscoverFilters((prev) => ({
                  ...prev,
                  status: (e.target.value || null) as AniListStatus | null,
                }))
              }
              className="w-full h-10 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 focus:border-teal-400"
            >
              <option value="">All Statuses</option>
              <option value="RELEASING">Airing</option>
              <option value="FINISHED">Completed</option>
              <option value="NOT_YET_RELEASED">Upcoming</option>
            </select>
          </div>
        </div>

        {/* Row 2: Format + Minimum Score + API-Level Sort + Clear All Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-400/12">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter by format"
              value={discoverFilters.format ?? ''}
              onChange={(e) =>
                setDiscoverFilters((prev) => ({
                  ...prev,
                  format: (e.target.value || null) as AniListFormat | null,
                }))
              }
              className="h-9 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs font-semibold text-slate-100 focus:border-teal-400"
            >
              <option value="">All Formats</option>
              <option value="TV">TV</option>
              <option value="MOVIE">Movie</option>
              <option value="OVA">OVA</option>
              <option value="ONA">ONA</option>
              <option value="SPECIAL">Special</option>
            </select>

            <select
              aria-label="Filter by minimum rating"
              value={discoverFilters.minScore ?? ''}
              onChange={(e) =>
                setDiscoverFilters((prev) => ({
                  ...prev,
                  minScore: e.target.value ? Number(e.target.value) : null,
                }))
              }
              className="h-9 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs font-semibold text-amber-200 tabular-nums focus:border-amber-400"
            >
              <option value="">Any Rating</option>
              <option value="60">6.0+ Score</option>
              <option value="70">7.0+ Score</option>
              <option value="75">7.5+ Score</option>
              <option value="80">8.0+ Score</option>
              <option value="85">8.5+ Score</option>
            </select>

            <select
              aria-label="Sort results"
              value={discoverFilters.sort}
              onChange={(e) =>
                setDiscoverFilters((prev) => ({
                  ...prev,
                  sort: e.target.value as AniListSort,
                }))
              }
              className="h-9 px-3 rounded-xl bg-[#0B1220] border border-teal-400/35 text-xs font-semibold text-teal-100 focus:border-teal-400"
            >
              <option value="POPULARITY_DESC">Sort: Most Popular</option>
              <option value="SCORE_DESC">Sort: Highest Rated</option>
              <option value="START_DATE_DESC">Sort: Recently Released</option>
              <option value="ID_DESC">Sort: Newest Added</option>
              <option value="TITLE_ENGLISH">Sort: Alphabetical A–Z</option>
              <option value="TRENDING_DESC">Sort: Trending Now</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-200 hover:text-white bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear All Filters
            </button>
          )}
        </div>

        {/* Row 2B: ANIKORA WATCH Legal Streaming Filters (Combinable with all Discover filters) */}
        <div className="pt-3 border-t border-slate-400/15 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-xs font-extrabold tracking-wide text-[#FF8533]">
              <Tv className="w-3.5 h-3.5" />
              ANIKORA WATCH · VERIFIED OFFICIAL YOUTUBE STREAMS
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  updateWatchFilters({
                    availability: watchFilters.availability === 'available' ? 'all' : 'available',
                    provider: 'all',
                  })
                }
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all border ${
                  wantsOnlyAvailable
                    ? 'bg-[#FF6B00] text-[#121216] border-orange-200/70 shadow-sm shadow-orange-500/30'
                    : 'bg-[#1A1A24] text-orange-200 border-[#FF6B00]/35 hover:bg-[#FF6B00]/18'
                }`}
              >
                {wantsOnlyAvailable
                  ? `Showing Playable (${playableCountInRegion} in ${watchFilters.region === 'IN' ? 'India' : 'Other Regions'})`
                  : `Playable Now (${playableCountInRegion})`}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {/* WHERE TO WATCH */}
            <div className="space-y-1">
              <label
                htmlFor="watch-where-filter"
                className="block text-[10px] font-bold uppercase tracking-wider text-slate-400"
              >
                Where to Watch
              </label>
              <select
                id="watch-where-filter"
                aria-label="Filter by where to watch"
                value={whereToWatchSelectValue}
                onChange={(e) => handleWhereToWatchChange(e.target.value)}
                className="w-full h-9 px-3 rounded-xl bg-[#0B1220] border border-[#FF6B00]/35 text-xs font-semibold text-slate-100 focus:border-[#FF6B00]"
              >
                <option value="all">All anime</option>
                <option value="available">Available to watch</option>
                <option value="unavailable">Not currently available</option>
                <option value="muse-india">Muse India (Official)</option>
                <option value="ani-one-india">Ani-One India (Official)</option>
                <option value="muse-asia">Muse Asia (Official)</option>
                <option value="ani-one-asia">Ani-One Asia (Official)</option>
                <option value="other">Other verified YouTube sources</option>
              </select>
            </div>

            {/* LANGUAGE */}
            <div className="space-y-1">
              <label
                htmlFor="watch-language-filter"
                className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400"
              >
                <Languages className="w-3 h-3 text-[#22D3EE]" />
                Language
              </label>
              <select
                id="watch-language-filter"
                aria-label="Filter by streaming language"
                value={watchFilters.language}
                onChange={(e) => {
                  const val = e.target.value as WatchLanguageFilter;
                  updateWatchFilters({
                    language: val,
                    availability:
                      val !== 'all' && watchFilters.availability === 'unavailable'
                        ? 'available'
                        : watchFilters.availability,
                  });
                }}
                className="w-full h-9 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs font-semibold text-slate-100 focus:border-[#22D3EE]"
              >
                <option value="all">All languages</option>
                <option value="Hindi">Hindi Dub</option>
                <option value="Japanese">Japanese (Sub)</option>
                <option value="Tamil">Tamil Dub</option>
                <option value="Telugu">Telugu Dub</option>
                <option value="English">English Dub</option>
                <option value="Other">Other languages</option>
              </select>
            </div>

            {/* REGION */}
            <div className="space-y-1">
              <label
                htmlFor="watch-region-filter"
                className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400"
              >
                <Globe className="w-3 h-3 text-[#8B5CF6]" />
                Region
              </label>
              <select
                id="watch-region-filter"
                aria-label="Filter by streaming region"
                value={watchFilters.region}
                onChange={(e) =>
                  updateWatchFilters({ region: e.target.value as WatchRegionFilter })
                }
                className="w-full h-9 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs font-semibold text-slate-100 focus:border-[#8B5CF6]"
              >
                <option value="IN">India</option>
                <option value="OTHER">Other supported regions</option>
              </select>
            </div>

            {/* AVAILABILITY TYPE */}
            <div className="space-y-1">
              <label
                htmlFor="watch-access-filter"
                className="block text-[10px] font-bold uppercase tracking-wider text-slate-400"
              >
                Availability Type
              </label>
              <select
                id="watch-access-filter"
                aria-label="Filter by free or paid availability"
                value={watchFilters.accessType}
                onChange={(e) => {
                  const val = e.target.value as WatchAccessFilter;
                  updateWatchFilters({
                    accessType: val,
                    availability:
                      val !== 'all' && watchFilters.availability === 'unavailable'
                        ? 'available'
                        : watchFilters.availability,
                  });
                }}
                className="w-full h-9 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs font-semibold text-slate-100 focus:border-[#FF6B00]"
              >
                <option value="all">All (Free &amp; Paid)</option>
                <option value="free">Free</option>
                <option value="paid">Paid</option>
              </select>
            </div>
          </div>
        </div>

        {/* Selected Category Chips (removable) */}
        {discoverFilters.genres.length > 0 && (
          <div className="pt-2 border-t border-slate-400/12 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-400">Active Categories:</span>
            <SelectedGenreChips
              selected={discoverFilters.genres}
              onRemove={toggleGenre}
              onClearAll={() => setDiscoverFilters((prev) => ({ ...prev, genres: [] }))}
            />
          </div>
        )}

        {/* Row 3: Quick Multi-Select Genres & Categories (including real AniList Isekai tag) */}
        <div className="pt-2 border-t border-slate-400/12 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-teal-300">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Quick Categories &amp; Genres{' '}
              {discoverFilters.genres.length > 0
                ? `(${discoverFilters.genres.length} active)`
                : '(select multiple)'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SEARCH_CATEGORIES.map((category) => {
              const active = discoverFilters.genres.includes(category);
              const activeStyle =
                CATEGORY_COLOR_MAP[category]?.activeBtn ??
                'bg-gradient-to-r from-teal-400 to-emerald-400 text-slate-950';
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => toggleGenre(category)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? activeStyle
                      : 'bg-[#172338] text-slate-200 hover:bg-[#1F2F4A] hover:text-white border border-slate-400/12'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Scroll anchor for page transitions */}
      <div ref={resultsTopRef} className="scroll-mt-24 space-y-6">
        {/* "Did you mean...?" Banner when exact search missed and fuzzy correction rescued the query */}
        {!loading && !error && usedFuzzyFallback && didYouMean.length > 0 && (
          <div className="rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/12 via-cyan-500/10 to-teal-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold text-amber-200">
                <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                Showing closest matches for “{discoverFilters.search.trim()}”
              </div>
              <p className="text-xs text-slate-300">
                No exact spelling match was found. Did you mean one of these titles?
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {didYouMean.slice(0, 3).map((anime) => {
                const label = getDisplayTitle(anime.title);
                return (
                  <button
                    key={anime.id}
                    type="button"
                    onClick={() => applySuggestedQuery(label)}
                    className="px-3 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-300/35 text-xs font-bold text-amber-100 transition-colors"
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Catalogue Results Grid + Server-Side Numbered Pagination */}
        {loading ? (
          <PosterGridSkeleton count={12} />
        ) : error ? (
          <ErrorState message={error} onRetry={fetchCurrentPage} />
        ) : items.length === 0 ? (
          <div className="space-y-6">
            <EmptyState
              title={
                discoverFilters.search.trim()
                  ? `No matching anime found for “${discoverFilters.search.trim()}”`
                  : 'No matching anime found'
              }
              description={
                didYouMean.length > 0
                  ? 'No titles matched with your current filter combination, but here are the closest real anime titles from AniList.'
                  : 'Try broadening your search terms, removing one of the combined categories, or lowering the minimum score.'
              }
              actionLabel="Clear All Filters"
              onAction={resetFilters}
            />

            {didYouMean.length > 0 && (
              <section className="rounded-2xl border border-cyan-400/25 bg-[#101A2D] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-2 text-sm font-bold text-cyan-200">
                    <Sparkles className="w-4 h-4 text-cyan-300" />
                    Did you mean one of these?
                  </div>
                  <button
                    type="button"
                    onClick={() => applySuggestedQuery(getDisplayTitle(didYouMean[0].title), true)}
                    className="px-3 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-xs font-bold text-cyan-100 transition-colors"
                  >
                    Search “{getDisplayTitle(didYouMean[0].title)}” (all categories)
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                  {didYouMean.map((anime) => (
                    <AnimeCard key={anime.id} anime={anime} />
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="space-y-8">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-5">
              {items.map((anime) => (
                <AnimeCard key={anime.id} anime={anime} />
              ))}
            </div>

            {/* Numbered Server-Side Pagination Controls */}
            {pageInfo && !usedFuzzyFallback && (
              <PaginationControls
                currentPage={pageInfo.currentPage}
                lastPage={pageInfo.lastPage}
                hasNextPage={pageInfo.hasNextPage}
                loading={loading}
                onPageChange={handlePageChange}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};
