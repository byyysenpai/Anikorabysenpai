import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  Flame,
  History,
  Languages,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Tv,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useWatch } from '../../context/WatchContext';
import { searchAndFilterAnime } from '../../services/anilistApi';
import { AnimeMedia, getDisplayTitle } from '../../types/anime';
import {
  episodeMatchesLanguage,
  formatCompactViews,
  formatEpisodeDuration,
  getYouTubeThumbnailUrl,
  WatchLanguageFilter,
  WatchProviderFilter,
  WatchRegionFilter,
} from '../../types/watch';
import { AnimeCard } from '../AnimeCard';

interface WatchHubSectionProps {
  region: WatchRegionFilter;
  onJumpToFilteredCatalogue: (patch: {
    provider?: WatchProviderFilter;
    language?: WatchLanguageFilter;
    genre?: string;
  }) => void;
}

const HUB_CATALOGUE_PAGE_SIZE = 12;

function formatUploadDate(iso?: string): string {
  if (!iso) return 'Verified';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return 'Verified';
  const diffHours = Math.floor((Date.now() - parsed) / 3600000);
  if (diffHours < 1) return 'Just added';
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 7) return `${diffDays}d ago`;
  return new Date(parsed).toLocaleDateString();
}

export const WatchHubSection: React.FC<WatchHubSectionProps> = ({
  region,
  onJumpToFilteredCatalogue,
}) => {
  const { contentFilter, openAnimeWatch, openAnimeDetail } = useAniverse();
  const { user } = useAuth();
  const {
    approvedProviders,
    episodes,
    recentlyAddedEpisodes,
    watchHistory,
    syncCursors,
    youtubeDataApiConfigured,
    getAllPlayableAnimeIds,
    getMatchingAnimeIds,
    getSeriesMetrics,
    lastSyncAt,
  } = useWatch();

  const [hubProvider, setHubProvider] = useState<WatchProviderFilter>('all');
  const [hubLanguage, setHubLanguage] = useState<WatchLanguageFilter>('all');
  const [cataloguePage, setCataloguePage] = useState(1);

  const allPlayableIds = useMemo(
    () => getAllPlayableAnimeIds(region),
    [getAllPlayableAnimeIds, region]
  );

  const filteredPlayableIds = useMemo(
    () =>
      getMatchingAnimeIds({
        provider: hubProvider,
        language: hubLanguage,
        region,
        accessType: 'all',
      }),
    [getMatchingAnimeIds, hubProvider, hubLanguage, region]
  );

  const seriesMetricsMap = useMemo(
    () =>
      getSeriesMetrics({
        provider: hubProvider,
        language: hubLanguage,
        region,
        accessType: 'all',
      }),
    [getSeriesMetrics, hubProvider, hubLanguage, region]
  );

  const languageCounts = useMemo(() => {
    const languages: { key: WatchLanguageFilter; label: string }[] = [
      { key: 'Hindi', label: 'Hindi Dub' },
      { key: 'Japanese', label: 'Japanese Sub' },
      { key: 'Tamil', label: 'Tamil Dub' },
      { key: 'Telugu', label: 'Telugu Dub' },
      { key: 'English', label: 'English Dub' },
    ];
    return languages.map((item) => ({
      ...item,
      count: getMatchingAnimeIds({
        provider: hubProvider,
        language: item.key,
        region,
        accessType: 'all',
      }).length,
    }));
  }, [getMatchingAnimeIds, hubProvider, region]);

  const [playableSeries, setPlayableSeries] = useState<AnimeMedia[]>([]);
  const [loadingSeries, setLoadingSeries] = useState(false);

  const idsKey = filteredPlayableIds.join(',');

  useEffect(() => {
    setCataloguePage(1);
  }, [hubProvider, hubLanguage, region]);

  // Batch-fetch AniList metadata in chunks of 50 so catalogues beyond 48 series never truncate
  useEffect(() => {
    if (filteredPlayableIds.length === 0) {
      setPlayableSeries([]);
      setLoadingSeries(false);
      return;
    }
    const controller = new AbortController();
    setLoadingSeries(true);

    const chunks: number[][] = [];
    for (let i = 0; i < filteredPlayableIds.length; i += 50) {
      chunks.push(filteredPlayableIds.slice(i, i + 50));
    }

    Promise.all(
      chunks.map((chunk) =>
        searchAndFilterAnime(
          {
            search: '',
            genres: [],
            year: null,
            season: null,
            status: null,
            format: null,
            minScore: null,
            sort: 'POPULARITY_DESC',
            contentFilter,
          },
          1,
          chunk.length,
          controller.signal,
          { idIn: chunk }
        ).then((res) => res.items)
      )
    )
      .then((batches) => {
        if (controller.signal.aborted) return;
        const deduped = new Map<number, AnimeMedia>();
        for (const batch of batches) {
          for (const anime of batch) {
            if (!deduped.has(anime.id)) deduped.set(anime.id, anime);
          }
        }
        setPlayableSeries(Array.from(deduped.values()));
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPlayableSeries([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingSeries(false);
        }
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, contentFilter]);

  // Dynamically rank Popular Playable Anime using real verified views + episode depth + AniList popularity
  const popularPlayableSeries = useMemo(() => {
    return [...playableSeries].sort((a, b) => {
      const mA = seriesMetricsMap.get(a.id);
      const mB = seriesMetricsMap.get(b.id);
      const scoreA =
        (mA?.totalViews ?? 0) * 0.002 +
        (mA?.episodeCount ?? 0) * 180 +
        (mA?.seasons.length ?? 1) * 250 +
        (a.popularity ?? 0) * 0.01;
      const scoreB =
        (mB?.totalViews ?? 0) * 0.002 +
        (mB?.episodeCount ?? 0) * 180 +
        (mB?.seasons.length ?? 1) * 250 +
        (b.popularity ?? 0) * 0.01;
      return scoreB - scoreA;
    });
  }, [playableSeries, seriesMetricsMap]);

  // Dynamically rank Trending Playable Anime using recent YouTube upload velocity & real views
  const trendingPlayableSeries = useMemo(() => {
    return [...playableSeries].sort((a, b) => {
      const mA = seriesMetricsMap.get(a.id);
      const mB = seriesMetricsMap.get(b.id);
      const diff = (mB?.trendingScore ?? 0) - (mA?.trendingScore ?? 0);
      if (diff !== 0) return diff;
      return (b.popularity ?? 0) - (a.popularity ?? 0);
    });
  }, [playableSeries, seriesMetricsMap]);

  // Filter recently added episodes to match active Watch Hub provider & language filters
  const filteredRecentEpisodes = useMemo(() => {
    const providerMap = new Map(approvedProviders.map((p) => [p.id, p]));
    return recentlyAddedEpisodes.filter((ep) => {
      const prov = providerMap.get(ep.providerId);
      if (hubProvider !== 'all' && prov?.category !== hubProvider) return false;
      if (!episodeMatchesLanguage(ep.language, hubLanguage)) return false;
      if (region === 'IN' && !ep.regions.includes('IN') && !ep.regions.includes('GLOBAL')) {
        return false;
      }
      return true;
    });
  }, [recentlyAddedEpisodes, approvedProviders, hubProvider, hubLanguage, region]);

  // Continue Watching & Recently Watched items that still have playable episodes
  const continueWatchingItems = useMemo(() => {
    const playableSet = new Set(allPlayableIds);
    return Object.values(watchHistory)
      .filter((h) => playableSet.has(h.anilistId))
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, 6);
  }, [watchHistory, allPlayableIds]);

  // Per-provider verified episode stats
  const providerEpisodeStats = useMemo(() => {
    const stats = new Map<string, { episodes: number; seriesIds: Set<number> }>();
    for (const ep of episodes) {
      if (
        ep.published === false ||
        !ep.embeddable ||
        (ep.verificationStatus !== 'verified' && ep.verificationStatus !== 'available')
      ) {
        continue;
      }
      const existing = stats.get(ep.providerId) ?? { episodes: 0, seriesIds: new Set<number>() };
      existing.episodes += 1;
      existing.seriesIds.add(ep.seriesRootId ?? ep.anilistId);
      stats.set(ep.providerId, existing);
    }
    return stats;
  }, [episodes]);

  const totalVerifiedPlayableEpisodes = useMemo(
    () =>
      episodes.filter(
        (ep) =>
          ep.published !== false &&
          ep.embeddable &&
          (ep.verificationStatus === 'verified' || ep.verificationStatus === 'available')
      ).length,
    [episodes]
  );

  const featuredAnime = trendingPlayableSeries[0] ?? popularPlayableSeries[0] ?? null;
  const featuredMetrics = featuredAnime ? seriesMetricsMap.get(featuredAnime.id) : null;

  const totalCataloguePages = Math.max(
    1,
    Math.ceil(popularPlayableSeries.length / HUB_CATALOGUE_PAGE_SIZE)
  );
  const clampedPage = Math.min(cataloguePage, totalCataloguePages);
  const paginatedSeries = useMemo(() => {
    const start = (clampedPage - 1) * HUB_CATALOGUE_PAGE_SIZE;
    return popularPlayableSeries.slice(start, start + HUB_CATALOGUE_PAGE_SIZE);
  }, [popularPlayableSeries, clampedPage]);

  const hasHubFilters = hubProvider !== 'all' || hubLanguage !== 'all';

  return (
    <div className="space-y-8">
      {/* Watch Hub Hero Banner */}
      <section className="rounded-2xl border border-[#FF6B00]/35 bg-gradient-to-br from-[#1C141F] via-[#131724] to-[#0E1726] p-5 sm:p-7 space-y-5 shadow-2xl shadow-black/40">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider text-[#FF8533]">
              <Tv className="w-4 h-4" />
              ANIKORA WATCH · OFFICIAL MULTI-PROVIDER STREAMING HUB
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Watch Verified Official Anime Episodes Free on YouTube
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Unified official catalogue across{' '}
              {approvedProviders.map((p) => p.name).join(', ')} — with automatic season grouping,
              language edition switching (Hindi, Tamil, Telugu, English &amp; Japanese Sub), and
              official YouTube IFrame playback.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/12 border border-emerald-400/35 font-bold text-emerald-200 tabular-nums">
                <ShieldCheck className="w-3.5 h-3.5" />
                {approvedProviders.length} Official Providers
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#FF6B00]/15 border border-[#FF6B00]/40 font-bold text-[#FF9B4D] tabular-nums">
                <Play className="w-3.5 h-3.5 fill-current" />
                {allPlayableIds.length} Playable Series · {totalVerifiedPlayableEpisodes} Verified
                Episodes
              </span>
              {lastSyncAt && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/5 border border-white/10 font-mono text-[11px] text-slate-300">
                  <Clock className="w-3 h-3 text-[#22D3EE]" />
                  Synced: {formatUploadDate(lastSyncAt)} (
                  {youtubeDataApiConfigured ? 'YouTube Data API' : 'Official Feeds'})
                </span>
              )}
            </div>
          </div>

          {featuredAnime && (
            <div className="rounded-2xl border border-white/12 bg-[#10131F]/90 p-4 flex items-center gap-4 lg:w-[370px] shrink-0">
              <img
                src={
                  featuredAnime.coverImage.large ||
                  featuredAnime.coverImage.medium ||
                  ''
                }
                alt={getDisplayTitle(featuredAnime.title)}
                className="w-16 h-24 rounded-xl object-cover border border-white/15 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300 inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  Trending Official Pick
                </div>
                <div className="text-sm font-extrabold text-white line-clamp-2">
                  {getDisplayTitle(featuredAnime.title)}
                </div>
                {featuredMetrics && (
                  <div className="text-[11px] text-slate-400 truncate">
                    {featuredMetrics.seasons.length}{' '}
                    {featuredMetrics.seasons.length === 1 ? 'Season' : 'Seasons'} ·{' '}
                    {featuredMetrics.episodeCount} verified eps
                    {featuredMetrics.totalViews > 0
                      ? ` · ${formatCompactViews(featuredMetrics.totalViews)}`
                      : ''}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openAnimeWatch(featuredAnime.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-extrabold text-[#121216] transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Watch Now
                  </button>
                  <button
                    type="button"
                    onClick={() => openAnimeDetail(featuredAnime.id)}
                    className="px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-semibold text-slate-200"
                  >
                    Seasons
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Inline Provider & Language Filter Deck */}
        <div className="pt-4 border-t border-white/10 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-400 inline-flex items-center gap-1 mr-1">
              <Filter className="w-3.5 h-3.5 text-[#FF8533]" />
              Provider:
            </span>
            {(
              [
                { value: 'all', label: 'All Providers' },
                { value: 'ani-one-india', label: 'Ani-One India' },
                { value: 'muse-india', label: 'Muse India' },
                { value: 'muse-asia', label: 'Muse Asia' },
                { value: 'ani-one-asia', label: 'Ani-One Asia' },
                { value: 'other', label: 'Other Official' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setHubProvider(opt.value)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                  hubProvider === opt.value
                    ? 'bg-[#FF6B00] text-[#121216] border-orange-300/70'
                    : 'bg-[#181B29] hover:bg-[#FF6B00]/18 border-white/10 text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-400 inline-flex items-center gap-1 mr-1">
              <Languages className="w-3.5 h-3.5 text-[#22D3EE]" />
              Language:
            </span>
            <button
              type="button"
              onClick={() => setHubLanguage('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                hubLanguage === 'all'
                  ? 'bg-[#22D3EE] text-slate-950 border-cyan-200/70'
                  : 'bg-[#182133] hover:bg-[#22D3EE]/18 border-white/10 text-slate-200'
              }`}
            >
              All Editions ({filteredPlayableIds.length})
            </button>
            {languageCounts
              .filter((item) => item.count > 0)
              .map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setHubLanguage(item.key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors tabular-nums ${
                    hubLanguage === item.key
                      ? 'bg-[#22D3EE] text-slate-950 border-cyan-200/70'
                      : 'bg-[#182133] hover:bg-[#22D3EE]/18 border-white/10 text-slate-200'
                  }`}
                >
                  {item.label} ({item.count})
                </button>
              ))}
            {hasHubFilters && (
              <button
                type="button"
                onClick={() => {
                  setHubProvider('all');
                  setHubLanguage('all');
                }}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-rose-300 hover:text-white bg-rose-500/12 border border-rose-400/30"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Continue Watching & Recently Watched */}
      {continueWatchingItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                <History className="w-5 h-5 text-[#22D3EE]" />
                Continue Watching
              </h3>
              <p className="text-xs text-slate-400">
                {user
                  ? 'Synced with your ANIKORA account across devices.'
                  : 'Saved locally on this device — sign in to sync progress across devices.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {continueWatchingItems.map((item) => {
              const pct =
                item.durationSeconds > 0
                  ? Math.min(100, Math.round((item.progressSeconds / item.durationSeconds) * 100))
                  : 0;
              return (
                <button
                  key={item.anilistId}
                  type="button"
                  onClick={() => openAnimeWatch(item.anilistId, item.lastEpisodeId)}
                  className="group rounded-2xl border border-white/10 hover:border-[#22D3EE]/55 bg-[#121624] p-3.5 flex items-center gap-3.5 text-left transition-all"
                >
                  {item.coverImageUrl ? (
                    <img
                      src={item.coverImageUrl}
                      alt={item.animeTitle}
                      className="w-14 h-20 rounded-xl object-cover border border-white/15 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-20 rounded-xl bg-[#1A2033] border border-white/10 flex items-center justify-center shrink-0">
                      <Tv className="w-5 h-5 text-slate-400" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="text-sm font-extrabold text-white group-hover:text-[#22D3EE] transition-colors truncate">
                      {item.animeTitle}
                    </div>
                    <div className="text-xs text-slate-300 truncate">
                      S{item.lastSeasonNumber} E{item.lastEpisodeNumber} · {item.lastEpisodeTitle}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {item.lastProviderName} · {item.lastLanguage} ·{' '}
                      {item.completedEpisodeIds.length} completed
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#FF6B00] to-[#22D3EE]"
                        style={{ width: `${Math.max(8, pct)}%` }}
                      />
                    </div>
                  </div>
                  <span className="w-9 h-9 rounded-xl bg-[#FF6B00] text-[#121216] flex items-center justify-center shrink-0">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Recently Added Verified Official Episodes */}
      {filteredRecentEpisodes.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                <Flame className="w-5 h-5 text-[#FF8533]" />
                Recently Added Official Episodes
              </h3>
              <p className="text-xs text-slate-400">
                Latest verified full episodes across your selected official channels.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {filteredRecentEpisodes.length} verified uploads
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredRecentEpisodes.slice(0, 8).map((ep) => {
              const thumb = ep.thumbnailUrl || getYouTubeThumbnailUrl(ep.youtubeVideoId);
              const durationLabel = formatEpisodeDuration(ep.durationSeconds);
              const viewsLabel = formatCompactViews(ep.viewCount);
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => openAnimeWatch(ep.seriesRootId ?? ep.anilistId, ep.id)}
                  className="group rounded-2xl border border-white/10 hover:border-[#FF6B00]/55 bg-[#121624] overflow-hidden text-left transition-all shadow-lg shadow-black/25 flex flex-col"
                >
                  <div className="relative aspect-video w-full bg-black overflow-hidden">
                    <img
                      src={thumb}
                      alt={`${ep.animeTitle} S${ep.seasonNumber} E${ep.episodeNumber}`}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                    <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 border border-white/15 font-mono text-[10px] font-bold text-white tabular-nums">
                      S{ep.seasonNumber} · E{ep.episodeNumber}
                    </div>
                    <div className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-[#22D3EE]/90 text-[10px] font-extrabold text-slate-950">
                      {ep.language}
                    </div>
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 truncate">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        {ep.providerName}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {durationLabel && (
                          <span className="px-1.5 py-0.5 rounded bg-black/80 font-mono text-[10px] font-bold text-slate-100">
                            {durationLabel}
                          </span>
                        )}
                        <span className="w-7 h-7 rounded-full bg-[#FF6B00] text-[#121216] flex items-center justify-center shadow-md">
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="text-xs font-extrabold text-white group-hover:text-[#FF9B4D] transition-colors line-clamp-1">
                        {ep.animeTitle}
                      </div>
                      <div className="text-[11px] text-slate-300 line-clamp-1 mt-0.5">
                        {ep.episodeTitle}
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                      <span className="truncate">
                        {viewsLabel ? (
                          <span className="inline-flex items-center gap-1 text-slate-300">
                            <Eye className="w-3 h-3" />
                            {viewsLabel}
                          </span>
                        ) : (
                          ep.subtitles || 'Official Stream'
                        )}
                      </span>
                      <span className="shrink-0">{formatUploadDate(ep.publishedAt || ep.lastVerifiedAt)}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Playable Series Collections — Only Verified Playable Anime */}
      {loadingSeries ? (
        <div className="rounded-2xl border border-white/10 bg-[#121827] p-8 flex items-center justify-center gap-3 text-sm text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-[#FF8533]" />
          Loading verified AniList metadata for playable series...
        </div>
      ) : playableSeries.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#121827] p-7 text-center space-y-3">
          <p className="text-base font-extrabold text-white">
            No verified playable episodes match this provider/language filter yet.
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            ANIKORA WATCH strictly hides unplayable or unverified titles. Try switching provider or
            language filter to explore all verified official episodes.
          </p>
          {hasHubFilters && (
            <button
              type="button"
              onClick={() => {
                setHubProvider('all');
                setHubLanguage('all');
              }}
              className="px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-extrabold text-[#121216]"
            >
              Show All Verified Playable Anime
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {/* Trending on ANIKORA WATCH (Ranked by recent official uploads + YouTube views) */}
          {trendingPlayableSeries.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-[#22D3EE]" />
                    Trending on ANIKORA WATCH
                  </h3>
                  <p className="text-xs text-slate-400">
                    Ranked dynamically from official YouTube view activity and fresh episode releases.
                  </p>
                </div>
                {playableSeries.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onJumpToFilteredCatalogue({
                        provider: hubProvider !== 'all' ? hubProvider : undefined,
                        language: hubLanguage !== 'all' ? hubLanguage : undefined,
                      })
                    }
                    className="text-xs font-bold text-[#FF8533] hover:text-[#FF9B4D] whitespace-nowrap"
                  >
                    View All Playable ({playableSeries.length}) →
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {trendingPlayableSeries.slice(0, 6).map((anime) => (
                  <AnimeCard key={anime.id} anime={anime} />
                ))}
              </div>
            </section>
          )}

          {/* Complete Paginated Verified Playable Catalogue */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-white">
                  Popular Playable Anime Catalogue ({popularPlayableSeries.length})
                </h3>
                <p className="text-xs text-slate-400">
                  Every card below has verified embeddable YouTube episodes with season &amp; language
                  selection.
                </p>
              </div>
              {totalCataloguePages > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    disabled={clampedPage <= 1}
                    onClick={() => setCataloguePage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#181E2E] hover:bg-[#242D44] border border-white/10 text-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <span className="font-mono text-slate-300 tabular-nums">
                    Page {clampedPage} / {totalCataloguePages}
                  </span>
                  <button
                    type="button"
                    disabled={clampedPage >= totalCataloguePages}
                    onClick={() => setCataloguePage((p) => Math.min(totalCataloguePages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#181E2E] hover:bg-[#242D44] border border-white/10 text-slate-200 disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {paginatedSeries.map((anime) => (
                <AnimeCard key={anime.id} anime={anime} />
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Approved Official Distributors Directory */}
      <section className="rounded-2xl border border-white/10 bg-[#111624] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Approved Official Anime Distributors
            </h3>
            <p className="text-xs text-slate-400">
              Only verified rights-holding YouTube channels approved by ANIKORA appear as streaming
              sources.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {approvedProviders.map((prov) => {
            const provStats = providerEpisodeStats.get(prov.id);
            const cursor = syncCursors.find((c) => c.providerId === prov.id);
            return (
              <div
                key={prov.id}
                className="rounded-xl border border-white/10 bg-[#171D2E] p-3.5 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-white">{prov.name}</span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-300">
                      Approved
                    </span>
                  </div>
                  <div className="text-[11px] text-[#22D3EE] font-mono">{prov.channelHandle}</div>
                  <div className="text-[11px] text-slate-300 tabular-nums">
                    {provStats
                      ? `${provStats.seriesIds.size} series · ${provStats.episodes} verified episodes`
                      : 'Ready for sync'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Languages: {(prov.supportedLanguages ?? ['Japanese', 'English']).join(', ')}
                  </div>
                  {cursor && (
                    <div className="text-[10px] font-mono text-slate-400">
                      Sync: {cursor.status} ({cursor.pagesFetched}p · {cursor.videosScannedTotal}{' '}
                      scanned)
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/8">
                  <button
                    type="button"
                    onClick={() => {
                      setHubProvider(prov.category);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="text-xs font-bold text-[#FF8533] hover:text-[#FF9B4D]"
                  >
                    Filter in Hub →
                  </button>
                  {prov.channelUrl.startsWith('https://www.youtube.com/') && (
                    <a
                      href={prov.channelUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                    >
                      YouTube
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
