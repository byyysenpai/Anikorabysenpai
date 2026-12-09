import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  FileText,
  Heart,
  Loader2,
  Minus,
  Play,
  Plus,
  Search,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { AnimeArtwork } from '../components/AnimeArtwork';
import { EmptyState } from '../components/StateViews';
import { useAniverse } from '../context/AniverseContext';
import { useWatch } from '../context/WatchContext';
import { intelligentAnimeSearch } from '../services/fuzzySearchService';
import {
  AnimeMedia,
  formatScoreOutOfTen,
  getDisplayTitle,
} from '../types/anime';
import { WatchStatus } from '../types/user';

const STATUS_TABS: ('All' | WatchStatus)[] = [
  'All',
  'Currently Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
];

const STATUS_OPTIONS: WatchStatus[] = [
  'Currently Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
];

const STATUS_TAB_ACTIVE: Record<'All' | WatchStatus, string> = {
  All: 'bg-gradient-to-r from-amber-400 to-yellow-400 text-slate-950 shadow-md shadow-amber-500/25',
  'Currently Watching':
    'bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 shadow-md shadow-cyan-500/25',
  Completed:
    'bg-gradient-to-r from-emerald-400 to-green-500 text-slate-950 shadow-md shadow-emerald-500/25',
  'Plan to Watch':
    'bg-gradient-to-r from-sky-400 to-teal-400 text-slate-950 shadow-md shadow-sky-500/25',
  'On Hold':
    'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-amber-500/25',
  Dropped: 'bg-gradient-to-r from-rose-500 to-red-500 text-white shadow-md shadow-rose-500/25',
};

const STATUS_BAR_GRADIENT: Record<WatchStatus, string> = {
  'Currently Watching': 'from-cyan-400 to-blue-500',
  Completed: 'from-emerald-400 to-teal-400',
  'Plan to Watch': 'from-sky-400 to-cyan-300',
  'On Hold': 'from-amber-400 to-orange-500',
  Dropped: 'from-rose-500 to-red-500',
};

export const MyAnimePage: React.FC = () => {
  const {
    state,
    stats,
    contentFilter,
    openAnimeDetail,
    openAnimeWatch,
    navigateTo,
    upsertWatchlist,
    updateWatchlistById,
    removeFromWatchlist,
    incrementEpisode,
    toggleFavorite,
    createPost,
    pushToast,
  } = useAniverse();
  const { watchHistory, removeHistoryItem } = useWatch();

  const [activeStatus, setActiveStatus] = useState<'All' | WatchStatus>('All');
  const [searchText, setSearchText] = useState('');
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [addResults, setAddResults] = useState<AnimeMedia[]>([]);
  const [searchingAdd, setSearchingAdd] = useState(false);
  const [editingReviewId, setEditingReviewId] = useState<number | null>(null);
  const [reviewDraft, setReviewDraft] = useState('');

  // Debounced live AniList search inside "+ Add Anime" picker
  useEffect(() => {
    if (!showAddPicker) return;
    const trimmed = addSearch.trim();
    if (!trimmed) {
      setAddResults([]);
      setSearchingAdd(false);
      return;
    }

    const controller = new AbortController();
    setSearchingAdd(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await intelligentAnimeSearch({
          query: trimmed,
          contentFilter,
          limit: 8,
          signal: controller.signal,
        });
        setAddResults(res.matches.map((m) => m.anime));
      } catch {
        // Ignore abort/transient errors
      } finally {
        if (!controller.signal.aborted) setSearchingAdd(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [addSearch, showAddPicker, contentFilter]);

  const allEntries = useMemo(() => {
    return Object.values(state.watchlist).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [state.watchlist]);

  const filteredEntries = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return allEntries.filter((entry) => {
      if (activeStatus !== 'All' && entry.status !== activeStatus) return false;
      if (q) {
        const title = getDisplayTitle(entry.anime.title).toLowerCase();
        const romaji = entry.anime.title.romaji.toLowerCase();
        if (!title.includes(q) && !romaji.includes(q)) return false;
      }
      return true;
    });
  }, [allEntries, activeStatus, searchText]);

  const getTabCount = (tab: 'All' | WatchStatus) => {
    if (tab === 'All') return stats.totalTracked;
    if (tab === 'Currently Watching') return stats.watching;
    if (tab === 'Completed') return stats.completed;
    if (tab === 'Plan to Watch') return stats.planToWatch;
    if (tab === 'On Hold') return stats.onHold;
    return stats.dropped;
  };

  const openReviewEditor = (animeId: number, existingReview: string) => {
    setEditingReviewId(animeId);
    setReviewDraft(existingReview);
  };

  const handleSaveReview = (animeId: number, publishPublic: boolean) => {
    const entry = state.watchlist[String(animeId)];
    if (!entry) return;
    const title = getDisplayTitle(entry.anime.title);

    updateWatchlistById(animeId, { personalReview: reviewDraft.trim() });

    if (publishPublic && reviewDraft.trim()) {
      createPost({
        type: 'Review',
        title: `My thoughts on ${title}`,
        content: reviewDraft.trim(),
        animeId: entry.anime.id,
        animeTitle: title,
        rating: entry.rating ?? 8,
      });
    } else {
      pushToast(`Saved review for ${title}.`, 'success');
    }

    setEditingReviewId(null);
    setReviewDraft('');
  };

  const statCards = [
    {
      label: 'Tracked Titles',
      value: String(stats.totalTracked),
      sub: `${stats.completed} completed`,
      border: 'border-sky-400/25',
      bg: 'from-sky-500/12 to-[#121A2B]',
      valueColor: 'text-sky-300',
    },
    {
      label: 'Episodes Watched',
      value: String(stats.totalEpisodesWatched),
      sub: `${stats.watching} active series`,
      border: 'border-cyan-400/25',
      bg: 'from-cyan-500/12 to-[#121A2B]',
      valueColor: 'text-cyan-300',
    },
    {
      label: 'Estimated Watch Time',
      value: `${stats.estimatedHours}h`,
      sub: 'Based on runtime',
      border: 'border-emerald-400/25',
      bg: 'from-emerald-500/12 to-[#121A2B]',
      valueColor: 'text-emerald-300',
    },
    {
      label: 'Mean Score',
      value: stats.meanScore !== null ? stats.meanScore.toFixed(1) : '—',
      sub: 'Out of 10',
      border: 'border-amber-400/25',
      bg: 'from-amber-500/12 to-[#121A2B]',
      valueColor: 'text-amber-300',
    },
    {
      label: 'Favorites & Notes',
      value: String(stats.favoritesCount),
      sub: `${stats.reviewsWritten} reviews written`,
      border: 'border-pink-400/25',
      bg: 'from-pink-500/12 to-[#121A2B]',
      valueColor: 'text-pink-300',
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-amber-300 via-yellow-200 to-emerald-300 bg-clip-text text-transparent">
            My Anime
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Organize your real anime watchlist, log episode progress, score titles out of 10, and record personal reviews.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddPicker((prev) => !prev)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-orange-400 to-yellow-400 hover:from-amber-300 hover:via-orange-300 hover:to-yellow-300 text-sm font-bold text-slate-950 transition-all shadow-lg shadow-amber-500/20 whitespace-nowrap shrink-0"
        >
          {showAddPicker ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
          {showAddPicker ? 'Close Quick Add' : 'Add Anime'}
        </button>
      </div>

      {/* Personal Anime Statistics Strip */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {statCards.map((metric) => (
          <div
            key={metric.label}
            className={`rounded-2xl border ${metric.border} bg-gradient-to-br ${metric.bg} px-4 py-4 space-y-1 shadow-lg shadow-black/20`}
          >
            <div className="text-xs font-medium text-slate-300">{metric.label}</div>
            <div className={`font-mono text-2xl font-extrabold tabular-nums ${metric.valueColor}`}>
              {metric.value}
            </div>
            <div className="text-[11px] text-slate-400">{metric.sub}</div>
          </div>
        ))}
      </section>

      {/* ANIKORA WATCH: Continue Watching & Recently Watched */}
      {watchHistory.length > 0 && (
        <section className="rounded-2xl border border-[#FF6B00]/30 bg-gradient-to-br from-[#1A161F] via-[#141723] to-[#121A2B] p-5 space-y-4 shadow-lg shadow-black/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#FF6B00]/20 border border-[#FF6B00]/45 flex items-center justify-center text-[#FF8533]">
                <Tv className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-white">
                  Continue Watching &amp; Recently Watched
                </h2>
                <p className="text-xs text-slate-400">
                  Your ANIKORA WATCH playback history across verified official YouTube channels.
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#FF9B4D] tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              {watchHistory.length} {watchHistory.length === 1 ? 'title' : 'titles'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {watchHistory.map((item) => {
              const pct =
                item.durationSeconds > 0
                  ? Math.min(100, Math.round((item.progressSeconds / item.durationSeconds) * 100))
                  : item.completedEpisodeIds.includes(item.lastEpisodeId)
                    ? 100
                    : 0;
              return (
                <div
                  key={item.anilistId}
                  className="rounded-xl border border-white/10 bg-[#11121A] p-3 flex items-center gap-3"
                >
                  <button
                    type="button"
                    onClick={() => openAnimeWatch(item.anilistId, item.lastEpisodeId)}
                    className="w-12 h-16 rounded-lg overflow-hidden shrink-0 border border-white/15 relative group"
                  >
                    <AnimeArtwork
                      src={item.coverImageUrl}
                      alt={item.animeTitle}
                      title={item.animeTitle}
                      accentHex="#FF6B00"
                      className="w-full h-full"
                    />
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                      <Play className="w-4 h-4 text-[#FF8533] fill-[#FF8533]" />
                    </div>
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <button
                      type="button"
                      onClick={() => openAnimeDetail(item.anilistId)}
                      className="text-xs font-bold text-white hover:text-[#FF8533] truncate block text-left w-full"
                    >
                      {item.animeTitle}
                    </button>
                    <div className="text-[11px] text-slate-300 truncate tabular-nums">
                      S{item.lastSeasonNumber} E{item.lastEpisodeNumber} · {item.lastProviderName} ·{' '}
                      <span className="text-[#22D3EE]">{item.lastLanguage}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-[#FF6B00] to-[#FACC15]"
                          style={{ width: `${Math.max(pct, 8)}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                        {item.completedEpisodeIds.length} done
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openAnimeWatch(item.anilistId, item.lastEpisodeId)}
                      className="px-2.5 py-1 rounded-lg bg-[#FF6B00] hover:bg-[#FF8533] text-[11px] font-extrabold text-[#121216] transition-colors"
                    >
                      Resume
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void removeHistoryItem(item.anilistId);
                        pushToast(`Removed ${item.animeTitle} from watch history.`);
                      }}
                      aria-label={`Remove ${item.animeTitle} from watch history`}
                      className="p-1 rounded-lg text-slate-500 hover:text-rose-300 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Quick Add Anime via Live AniList Search */}
      {showAddPicker && (
        <section className="rounded-2xl border border-amber-400/35 bg-gradient-to-br from-[#201C26] via-[#131C2F] to-[#11222A] p-5 space-y-4 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-white">Search AniList to Add</h2>
              <p className="text-xs text-slate-300">
                Type any English, Romaji, or Japanese anime title to add directly to My Anime.
              </p>
            </div>
            <div className="relative w-full sm:w-80">
              {searchingAdd ? (
                <Loader2 className="w-4 h-4 text-amber-300 animate-spin absolute left-3 top-1/2 -translate-y-1/2" />
              ) : (
                <Search className="w-4 h-4 text-amber-300 absolute left-3 top-1/2 -translate-y-1/2" />
              )}
              <input
                type="search"
                value={addSearch}
                onChange={(e) => setAddSearch(e.target.value)}
                placeholder="e.g. Frieren, Jujutsu Kaisen, Demon Slayer..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400"
              />
            </div>
          </div>

          {!addSearch.trim() ? (
            <p className="text-xs text-slate-400 py-1">
              Start typing above to search the full AniList catalog, or browse Discover to add series.
            </p>
          ) : addResults.length === 0 && !searchingAdd ? (
            <p className="text-xs text-slate-400 py-1">No anime matched “{addSearch.trim()}”.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {addResults.map((anime) => {
                const title = getDisplayTitle(anime.title);
                const alreadyAdded = Boolean(state.watchlist[String(anime.id)]);
                return (
                  <div
                    key={anime.id}
                    className="rounded-xl border border-slate-400/15 bg-[#121A2B] p-3 flex items-center gap-3"
                  >
                    <div className="w-10 h-14 rounded-lg overflow-hidden shrink-0 border border-white/15">
                      <AnimeArtwork
                        src={anime.coverImage.medium || anime.coverImage.large}
                        alt={title}
                        title={title}
                        accentHex={anime.coverImage.color}
                        className="w-full h-full"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-white truncate">{title}</div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {anime.seasonYear ?? 'TBA'} · {anime.episodes ?? '?'} ep ·{' '}
                        {formatScoreOutOfTen(anime.averageScore)} ★
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => {
                        upsertWatchlist(anime, {
                          status: activeStatus === 'All' ? 'Plan to Watch' : activeStatus,
                          episodesWatched: 0,
                        });
                        pushToast(`Added ${title} to My Anime.`, 'success');
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                        alreadyAdded
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                          : 'bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950'
                      }`}
                    >
                      {alreadyAdded ? 'Added' : 'Add'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Status Filter Bar & List Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121A2B] border border-slate-400/15 overflow-x-auto">
          {STATUS_TABS.map((status) => {
            const active = activeStatus === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() => setActiveStatus(status)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 tabular-nums ${
                  active ? STATUS_TAB_ACTIVE[status] : 'text-slate-300 hover:text-white'
                }`}
              >
                {status} ({getTabCount(status)})
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-64 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Filter your list..."
            aria-label="Filter your watchlist"
            className="w-full h-10 pl-10 pr-3.5 rounded-xl bg-[#121A2B] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-400"
          />
        </div>
      </div>

      {/* Watchlist Rows */}
      {filteredEntries.length === 0 ? (
        <EmptyState
          title={
            activeStatus === 'All'
              ? 'Your watchlist is ready for real anime'
              : `No anime in ${activeStatus}`
          }
          description="Explore Trending and Popular series on Home or Discover, or click Add Anime above to search AniList."
          actionLabel="Browse Discover Catalog"
          onAction={() => navigateTo('discover')}
        />
      ) : (
        <div className="space-y-3">
          {filteredEntries.map((entry) => {
            const { anime } = entry;
            const title = getDisplayTitle(anime.title);
            const totalEps = anime.episodes ?? null;
            const pct = totalEps
              ? Math.min(100, Math.round((entry.episodesWatched / totalEps) * 100))
              : entry.episodesWatched > 0
                ? 40
                : 0;
            const isEditingReview = editingReviewId === anime.id;

            return (
              <article
                key={anime.id}
                className="rounded-2xl border border-slate-400/15 bg-[#121A2B] hover:border-slate-300/25 transition-colors p-4 space-y-4 shadow-lg shadow-black/20"
              >
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_180px_190px_115px_auto] gap-4 items-center">
                  {/* Poster & Title */}
                  <div className="flex items-center gap-3.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => openAnimeDetail(anime.id)}
                      className="w-14 h-20 rounded-xl overflow-hidden shrink-0 border border-white/15 hover:border-cyan-400 transition-colors shadow-md"
                    >
                      <AnimeArtwork
                        src={anime.coverImage.large || anime.coverImage.medium}
                        alt={title}
                        title={title}
                        accentHex={anime.coverImage.color}
                        className="w-full h-full"
                      />
                    </button>
                    <div className="min-w-0 space-y-1">
                      <button
                        type="button"
                        onClick={() => openAnimeDetail(anime.id)}
                        className="font-display text-base font-bold text-white hover:text-cyan-300 transition-colors truncate block text-left"
                      >
                        {title}
                      </button>
                      <div className="text-xs text-slate-400 truncate tabular-nums">
                        {anime.genres.slice(0, 2).join(' · ')} · {anime.seasonYear ?? 'TBA'} · Avg{' '}
                        <span className="text-amber-300 font-semibold">
                          {formatScoreOutOfTen(anime.averageScore)}
                        </span>
                      </div>
                      {entry.personalReview && !isEditingReview && (
                        <p className="text-xs text-slate-300 line-clamp-1 italic">
                          “{entry.personalReview}”
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Status Selector */}
                  <div>
                    <label className="sr-only" htmlFor={`status-${anime.id}`}>
                      Watch status for {title}
                    </label>
                    <select
                      id={`status-${anime.id}`}
                      value={entry.status}
                      onChange={(e) => {
                        const next = e.target.value as WatchStatus;
                        updateWatchlistById(anime.id, { status: next });
                        pushToast(`${title} moved to ${next}.`);
                      }}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#0C1322] border border-slate-400/20 text-xs font-semibold text-slate-100 focus:border-cyan-400"
                    >
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Episode Progress Stepper */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => incrementEpisode(anime.id, -1)}
                        disabled={entry.episodesWatched <= 0}
                        aria-label={`Decrease episodes for ${title}`}
                        className="w-7 h-7 rounded-lg bg-[#0C1322] border border-slate-400/20 flex items-center justify-center text-slate-200 hover:border-cyan-400/50 disabled:opacity-35"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono text-xs font-bold text-white tabular-nums">
                        {entry.episodesWatched} / {totalEps ?? '?'} ep
                      </span>
                      <button
                        type="button"
                        onClick={() => incrementEpisode(anime.id, 1)}
                        disabled={totalEps !== null && entry.episodesWatched >= totalEps}
                        aria-label={`Increase episodes for ${title}`}
                        className="w-7 h-7 rounded-lg bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 disabled:opacity-35 flex items-center justify-center text-slate-950"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                      </button>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#0A101E] overflow-hidden">
                      <div
                        className={`h-full bg-gradient-to-r ${STATUS_BAR_GRADIENT[entry.status]} transition-all duration-200`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Rating 1-10 */}
                  <div>
                    <label className="sr-only" htmlFor={`score-${anime.id}`}>
                      Score for {title}
                    </label>
                    <div className="relative">
                      <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <select
                        id={`score-${anime.id}`}
                        value={entry.rating ?? ''}
                        onChange={(e) => {
                          const val = e.target.value ? Number(e.target.value) : null;
                          updateWatchlistById(anime.id, { rating: val });
                        }}
                        className="w-full h-9 pl-8 pr-2 rounded-xl bg-[#0C1322] border border-slate-400/20 font-mono text-xs font-bold text-amber-200 tabular-nums focus:border-amber-400"
                      >
                        <option value="">Rate</option>
                        {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((s) => (
                          <option key={s} value={s}>
                            {s} / 10
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleFavorite(anime)}
                      aria-label={entry.isFavorite ? 'Unfavorite anime' : 'Favorite anime'}
                      title={entry.isFavorite ? 'Remove favorite' : 'Add to favorites'}
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
                        entry.isFavorite
                          ? 'bg-rose-500/20 border-rose-400/60 text-rose-300 shadow-sm shadow-rose-500/20'
                          : 'bg-[#0C1322] border-slate-400/20 text-slate-400 hover:text-rose-300 hover:border-rose-400/40'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${entry.isFavorite ? 'fill-rose-400' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        isEditingReview
                          ? setEditingReviewId(null)
                          : openReviewEditor(anime.id, entry.personalReview)
                      }
                      aria-label={`Write or edit personal review for ${title}`}
                      title="Personal review"
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                        isEditingReview || entry.personalReview
                          ? 'bg-cyan-500/18 border-cyan-400/50 text-cyan-300'
                          : 'bg-[#0C1322] border-slate-400/20 text-slate-400 hover:text-cyan-300 hover:border-cyan-400/40'
                      }`}
                    >
                      <FileText className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFromWatchlist(anime.id)}
                      aria-label={`Remove ${title} from watchlist`}
                      title="Remove from list"
                      className="w-9 h-9 rounded-xl border border-slate-400/20 bg-[#0C1322] flex items-center justify-center text-slate-400 hover:text-rose-300 hover:border-rose-400/50 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Expandable Personal Review Editor */}
                {isEditingReview && (
                  <div className="pt-3 border-t border-slate-400/15 space-y-3">
                    <textarea
                      rows={3}
                      value={reviewDraft}
                      onChange={(e) => setReviewDraft(e.target.value)}
                      placeholder={`Write your personal review for ${title}...`}
                      className="w-full rounded-xl bg-[#0B1120] border border-slate-400/20 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400"
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingReviewId(null)}
                        className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveReview(anime.id, false)}
                        className="px-3.5 py-1.5 rounded-xl bg-[#1A2842] hover:bg-[#223456] border border-cyan-400/30 text-xs font-semibold text-cyan-100 transition-colors"
                      >
                        Save Private Review
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveReview(anime.id, true)}
                        disabled={!reviewDraft.trim()}
                        className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 hover:from-pink-400 hover:to-rose-400 disabled:opacity-40 text-xs font-bold text-white transition-all"
                      >
                        Save & Share to Community
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
