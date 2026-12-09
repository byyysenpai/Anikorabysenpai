import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  Heart,
  Languages,
  Minus,
  Play,
  Plus,
  Send,
  Settings2,
  ShieldCheck,
  Star,
  Swords,
  Trash2,
  Tv,
} from 'lucide-react';
import { useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import { useWatch } from '../context/WatchContext';
import { fetchAnimeDetailById } from '../services/anilistApi';
import {
  AnimeDetail,
  cleanAniListDescription,
  formatMediaFormat,
  formatRelationType,
  formatScoreOutOfTen,
  formatSeasonLabel,
  formatStatusLabel,
  getDisplayTitle,
  getSafeTrailerUrl,
  getSafeYouTubeEmbedUrl,
} from '../types/anime';
import { WatchStatus } from '../types/user';
import {
  formatCompactViews,
  formatEpisodeDuration,
  getYouTubeThumbnailUrl,
  WatchEpisodeRecord,
  WatchLanguageOption,
} from '../types/watch';
import { AnimeArtwork, UserAvatar } from './AnimeArtwork';
import { AnimeCard } from './AnimeCard';
import { EmptyState, ErrorState } from './StateViews';
import { WatchTheaterView } from './watch/WatchTheaterView';

const WATCH_STATUSES: WatchStatus[] = [
  'Currently Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
];

export const AnimeDetailView: React.FC<{
  animeId: number;
  initialEpisodeId?: string | null;
}> = ({ animeId, initialEpisodeId = null }) => {
  const {
    state,
    closeAnimeDetail,
    openAnimeDetail,
    navigateTo,
    navigateToDiscover,
    upsertWatchlist,
    removeFromWatchlist,
    incrementEpisode,
    toggleFavorite,
    createPost,
    pushToast,
  } = useAniverse();
  const { isPlatformAdmin } = useAuth();
  const {
    providers,
    preferredLanguage,
    setPreferredLanguage,
    getEpisodesForAnime,
    getHistoryForAnime,
    recordWatchProgress,
    openAdminForAnime,
  } = useWatch();

  const [detail, setDetail] = useState<AnimeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showTrailerEmbed, setShowTrailerEmbed] = useState(false);

  const relatedTvIds = useMemo(() => {
    if (!detail?.relations) return [];
    return detail.relations
      .filter(
        (rel) =>
          (rel.relationType === 'SEQUEL' || rel.relationType === 'PREQUEL') &&
          (rel.format === 'TV' || rel.format === 'ONA' || rel.format === 'TV_SHORT')
      )
      .map((rel) => rel.id);
  }, [detail?.relations]);

  const verifiedEpisodes = useMemo(
    () => getEpisodesForAnime(animeId, false, relatedTvIds),
    [getEpisodesForAnime, animeId, relatedTvIds]
  );
  const animeWatchHistory = getHistoryForAnime(animeId);

  const [activeWatchEpisode, setActiveWatchEpisode] = useState<WatchEpisodeRecord | null>(() => {
    if (!initialEpisodeId) return null;
    const found = verifiedEpisodes.find((ep) => ep.id === initialEpisodeId);
    if (found) return found;
    if (preferredLanguage) {
      const pref = verifiedEpisodes.find((ep) => ep.language === preferredLanguage);
      if (pref) return pref;
    }
    return verifiedEpisodes[0] ?? null;
  });
  const [selectedSeasonTab, setSelectedSeasonTab] = useState<number | null>(null);
  const [selectedLanguageTab, setSelectedLanguageTab] = useState<WatchLanguageOption | 'ALL' | null>(null);
  const [selectedProviderTab, setSelectedProviderTab] = useState<string>('ALL');

  const entry = state.watchlist[String(animeId)];
  const [personalNote, setPersonalNote] = useState(entry?.personalReview ?? '');
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [reviewScore, setReviewScore] = useState<number>(entry?.rating ?? 9);
  const [showReviewComposer, setShowReviewComposer] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    setShowTrailerEmbed(false);
    setSelectedSeasonTab(null);
    setSelectedLanguageTab(null);
    setSelectedProviderTab('ALL');
    try {
      const data = await fetchAnimeDetailById(animeId);
      setDetail(data);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load anime details from AniList.');
    } finally {
      setLoading(false);
    }
  }, [animeId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    setPersonalNote(entry?.personalReview ?? '');
  }, [entry?.personalReview, animeId]);

  // Sync initialEpisodeId if catalogue finishes loading after mount
  useEffect(() => {
    if (initialEpisodeId && !activeWatchEpisode && verifiedEpisodes.length > 0) {
      const found = verifiedEpisodes.find((ep) => ep.id === initialEpisodeId);
      const chosen = found ?? verifiedEpisodes[0] ?? null;
      if (chosen) {
        setActiveWatchEpisode(chosen);
        setSelectedSeasonTab(chosen.seasonNumber);
      }
    }
  }, [initialEpisodeId, activeWatchEpisode, verifiedEpisodes]);

  // Group seasons and compute unique episode counts per season
  const seasonSummaries = useMemo(() => {
    const map = new Map<
      number,
      {
        seasonNumber: number;
        totalUploads: number;
        uniqueEpisodeNumbers: Set<number>;
        languages: Set<WatchLanguageOption>;
        providers: Set<string>;
      }
    >();
    for (const ep of verifiedEpisodes) {
      const curr = map.get(ep.seasonNumber) ?? {
        seasonNumber: ep.seasonNumber,
        totalUploads: 0,
        uniqueEpisodeNumbers: new Set<number>(),
        languages: new Set<WatchLanguageOption>(),
        providers: new Set<string>(),
      };
      curr.totalUploads += 1;
      curr.uniqueEpisodeNumbers.add(ep.episodeNumber);
      curr.languages.add(ep.language);
      curr.providers.add(ep.providerName);
      map.set(ep.seasonNumber, curr);
    }
    return Array.from(map.values()).sort((a, b) => a.seasonNumber - b.seasonNumber);
  }, [verifiedEpisodes]);

  const watchSeasons = useMemo(
    () => seasonSummaries.map((s) => s.seasonNumber),
    [seasonSummaries]
  );

  const watchLanguages = useMemo(
    () => Array.from(new Set(verifiedEpisodes.map((ep) => ep.language))) as WatchLanguageOption[],
    [verifiedEpisodes]
  );

  const watchProviders = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const ep of verifiedEpisodes) {
      if (!map.has(ep.providerId)) map.set(ep.providerId, { id: ep.providerId, name: ep.providerName });
    }
    return Array.from(map.values());
  }, [verifiedEpisodes]);

  const watchRegions = useMemo(
    () => Array.from(new Set(verifiedEpisodes.flatMap((ep) => ep.regions))),
    [verifiedEpisodes]
  );

  // Default to the season matching this exact AniList ID if multiple seasons exist, otherwise first season
  const defaultSeasonForPage = useMemo(() => {
    const directMatch = verifiedEpisodes.find((ep) => ep.anilistId === animeId);
    if (directMatch) return directMatch.seasonNumber;
    return watchSeasons[0] ?? 1;
  }, [verifiedEpisodes, animeId, watchSeasons]);

  const activeSeason =
    selectedSeasonTab !== null && watchSeasons.includes(selectedSeasonTab)
      ? selectedSeasonTab
      : defaultSeasonForPage;

  const seasonEpisodes = useMemo(
    () => verifiedEpisodes.filter((ep) => ep.seasonNumber === activeSeason),
    [verifiedEpisodes, activeSeason]
  );

  const seasonLanguages = useMemo(
    () => Array.from(new Set(seasonEpisodes.map((ep) => ep.language))) as WatchLanguageOption[],
    [seasonEpisodes]
  );

  const seasonProviders = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const ep of seasonEpisodes) {
      if (!map.has(ep.providerId)) map.set(ep.providerId, { id: ep.providerId, name: ep.providerName });
    }
    return Array.from(map.values());
  }, [seasonEpisodes]);

  // Keep selectedLanguageTab valid when switching seasons; default to one clean edition so languages are never mixed unintentionally
  const effectiveLanguage: WatchLanguageOption | 'ALL' = useMemo(() => {
    if (selectedLanguageTab === 'ALL') return 'ALL';
    if (selectedLanguageTab && seasonLanguages.includes(selectedLanguageTab)) {
      return selectedLanguageTab;
    }
    if (seasonLanguages.length === 1) return seasonLanguages[0];
    if (preferredLanguage && seasonLanguages.includes(preferredLanguage)) {
      return preferredLanguage;
    }
    return seasonLanguages[0] ?? 'ALL';
  }, [selectedLanguageTab, seasonLanguages, preferredLanguage]);

  const effectiveProvider = useMemo(() => {
    if (
      selectedProviderTab !== 'ALL' &&
      seasonProviders.some((p) => p.id === selectedProviderTab)
    ) {
      return selectedProviderTab;
    }
    return 'ALL';
  }, [selectedProviderTab, seasonProviders]);

  const filteredDetailEpisodes = useMemo(() => {
    return seasonEpisodes
      .filter((ep) => {
        if (effectiveLanguage !== 'ALL' && ep.language !== effectiveLanguage) return false;
        if (effectiveProvider !== 'ALL' && ep.providerId !== effectiveProvider) return false;
        return true;
      })
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [seasonEpisodes, effectiveLanguage, effectiveProvider]);

  const resumeEpisode = useMemo(() => {
    if (animeWatchHistory) {
      const found = verifiedEpisodes.find((ep) => ep.id === animeWatchHistory.lastEpisodeId);
      if (found) return found;
    }
    if (filteredDetailEpisodes.length > 0) return filteredDetailEpisodes[0];
    if (preferredLanguage) {
      const pref = verifiedEpisodes.find((ep) => ep.language === preferredLanguage);
      if (pref) return pref;
    }
    return verifiedEpisodes[0] ?? null;
  }, [animeWatchHistory, verifiedEpisodes, filteredDetailEpisodes, preferredLanguage]);

  const completedWatchIds = useMemo(
    () => new Set(animeWatchHistory?.completedEpisodeIds ?? []),
    [animeWatchHistory?.completedEpisodeIds]
  );

  const communityReviews = useMemo(
    () => state.posts.filter((p) => p.animeId === animeId && p.type === 'Review'),
    [state.posts, animeId]
  );

  if (loading) {
    return (
      <div className="space-y-8 animate-pulse">
        <div className="h-6 w-28 rounded bg-[#162136]" />
        <div className="h-[380px] rounded-2xl bg-[#121A2B] border border-slate-400/12" />
        <div className="h-48 rounded-2xl bg-[#121A2B] border border-slate-400/12" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-[#121A2B] border border-slate-400/10" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-6 max-w-3xl mx-auto py-8">
        <button
          type="button"
          onClick={closeAnimeDetail}
          className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-300 hover:text-cyan-200"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <ErrorState
          message={error || 'Anime details could not be retrieved from AniList.'}
          onRetry={loadDetail}
        />
      </div>
    );
  }

  const displayTitle = getDisplayTitle(detail.title);
  const accentHex = detail.coverImage.color || '#06B6D4';
  const coverUrl =
    detail.coverImage.extraLarge || detail.coverImage.large || detail.coverImage.medium;
  const trailerUrl = getSafeTrailerUrl(detail.trailer);
  const youtubeEmbedUrl = getSafeYouTubeEmbedUrl(detail.trailer);
  const animationStudios = detail.studios.filter((s) => s.isAnimationStudio);
  const producers = detail.studios.filter((s) => !s.isAnimationStudio);
  const cleanedSynopsis = cleanAniListDescription(detail.description);
  const maxEpisodes = detail.episodes ?? null;

  const formatStartDate = () => {
    const d = detail.startDate;
    if (!d?.year) return 'TBA';
    if (!d.month) return String(d.year);
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return `${months[d.month - 1] ?? ''} ${d.day ? `${d.day}, ` : ''}${d.year}`.trim();
  };

  const handleSavePersonalReview = (e: React.FormEvent) => {
    e.preventDefault();
    upsertWatchlist(detail, { personalReview: personalNote.trim() });
    pushToast('Personal review saved to My Anime.', 'success');
  };

  const handlePublishPublicReview = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTitle.trim() || !reviewBody.trim()) return;
    createPost({
      type: 'Review',
      title: reviewTitle,
      content: reviewBody,
      animeId: detail.id,
      animeTitle: displayTitle,
      rating: reviewScore,
    });
    upsertWatchlist(detail, {
      rating: reviewScore,
      personalReview: reviewBody.trim(),
    });
    setPersonalNote(reviewBody.trim());
    setReviewTitle('');
    setReviewBody('');
    setShowReviewComposer(false);
  };

  const startWatchingEpisode = (ep: WatchEpisodeRecord) => {
    setActiveWatchEpisode(ep);
    setShowTrailerEmbed(false);
    void recordWatchProgress({
      anilistId: detail.id,
      animeTitle: displayTitle,
      coverImageUrl: coverUrl ?? '',
      episode: ep,
      progressSeconds:
        animeWatchHistory?.lastEpisodeId === ep.id ? animeWatchHistory.progressSeconds : 0,
      durationSeconds:
        animeWatchHistory?.lastEpisodeId === ep.id ? animeWatchHistory.durationSeconds : 0,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-10 pb-12">
      {/* Top breadcrumb back bar */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={closeAnimeDetail}
          className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-300 hover:text-cyan-200 transition-colors whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <div className="text-xs text-slate-300 tabular-nums">
          AniList #{detail.id} · {formatMediaFormat(detail.format)} ·{' '}
          {detail.popularity.toLocaleString()} members
        </div>
      </div>

      {/* Dedicated ANIKORA WATCH In-App Viewing Interface */}
      {activeWatchEpisode && verifiedEpisodes.length > 0 && (
        <WatchTheaterView
          anilistId={detail.id}
          animeTitle={displayTitle}
          coverImageUrl={coverUrl ?? ''}
          episodes={verifiedEpisodes}
          activeEpisode={activeWatchEpisode}
          providers={providers}
          onSelectEpisode={startWatchingEpisode}
          onCloseTheater={() => setActiveWatchEpisode(null)}
          onEpisodeCompletedTracker={(completedEp) => {
            const currentWatched = entry?.episodesWatched ?? 0;
            const nextWatched = Math.max(currentWatched, completedEp.episodeNumber);
            const reachedEnd = maxEpisodes !== null && nextWatched >= maxEpisodes;
            upsertWatchlist(detail, {
              status: reachedEnd ? 'Completed' : 'Currently Watching',
              episodesWatched: maxEpisodes !== null ? Math.min(nextWatched, maxEpisodes) : nextWatched,
            });
          }}
        />
      )}

      {/* Hero Detail Header */}
      <section
        className="relative rounded-2xl overflow-hidden border border-slate-300/15 bg-[#121A2B] shadow-2xl"
        style={{
          boxShadow: `0 24px 60px -24px ${accentHex}60`,
        }}
      >
        {/* Banner Artwork */}
        <div className="relative h-60 sm:h-80 w-full overflow-hidden">
          <AnimeArtwork
            src={detail.bannerImage || coverUrl}
            alt={`${displayTitle} banner artwork`}
            title={displayTitle}
            accentHex={accentHex}
            className="w-full h-full"
            imageClassName={detail.bannerImage ? 'opacity-80' : 'opacity-45 scale-105 blur-[2px]'}
            eager
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#121A2B] via-[#121A2B]/65 to-black/20" />
        </div>

        {/* Cover & Primary Metadata */}
        <div className="relative px-6 pb-8 -mt-28 sm:-mt-36 grid grid-cols-1 md:grid-cols-[225px_1fr] gap-8 items-start">
          {/* Large Cover Poster */}
          <div
            className="w-48 md:w-full mx-auto md:mx-0 aspect-[3/4] rounded-2xl overflow-hidden border-2 border-white/25 shadow-2xl bg-[#0D1322]"
            style={{
              boxShadow: `0 18px 40px -12px ${accentHex}75`,
            }}
          >
            <AnimeArtwork
              src={coverUrl}
              alt={`${displayTitle} official cover`}
              title={displayTitle}
              accentHex={accentHex}
              className="w-full h-full"
              eager
            />
          </div>

          <div className="space-y-5 pt-2 md:pt-10">
            <div className="space-y-2">
              <p className="text-xs font-semibold tracking-wide text-cyan-300">
                {formatMediaFormat(detail.format)} ·{' '}
                {formatSeasonLabel(detail.season, detail.seasonYear)} ·{' '}
                {formatStatusLabel(detail.status)}
                {detail.nextAiringEpisode
                  ? ` · Next Ep ${detail.nextAiringEpisode.episode}`
                  : ''}
              </p>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                {displayTitle}
              </h1>

              {/* Alternative Titles (Romaji & Japanese) */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                {detail.title.romaji && detail.title.romaji !== displayTitle && (
                  <span>Romaji: {detail.title.romaji}</span>
                )}
                {detail.title.native && (
                  <>
                    {detail.title.romaji && detail.title.romaji !== displayTitle && (
                      <span aria-hidden="true">·</span>
                    )}
                    <span>Japanese: {detail.title.native}</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-200 tabular-nums pt-1">
                <span className="inline-flex items-center gap-1.5 font-mono font-bold text-amber-300">
                  <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                  {formatScoreOutOfTen(detail.averageScore)}
                  {detail.averageScore ? ` (${detail.averageScore}%)` : ''}
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>{detail.popularity.toLocaleString()} popularity</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>{detail.favourites.toLocaleString()} favorites</span>
              </div>
            </div>

            {/* Synopsis (safely cleaned plain-text paragraphs) */}
            <div className="text-[15px] leading-relaxed text-slate-200 max-w-3xl whitespace-pre-line">
              {cleanedSynopsis}
            </div>

            {/* Clickable Genres + Clean Unboxed Tags */}
            <div className="space-y-2.5">
              {detail.genres.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {detail.genres.map((genre) => (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => navigateToDiscover({ genres: [genre] })}
                      className="px-3 py-1 rounded-lg bg-[#19263F] hover:bg-teal-500/20 border border-teal-400/25 text-xs font-semibold text-teal-200 transition-colors"
                    >
                      {genre}
                    </button>
                  ))}
                </div>
              )}

              {detail.tags.length > 0 && (
                <div className="text-xs text-slate-400 leading-relaxed">
                  <span className="text-slate-300 font-semibold">Tags: </span>
                  {detail.tags
                    .slice(0, 8)
                    .map((t) => t.name)
                    .join(' · ')}
                </div>
              )}
            </div>

            {/* Structured Release, Episode, Studio & Trailer Metadata */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-400/15 text-sm">
              <div>
                <div className="text-xs text-sky-300 font-medium">Release Date</div>
                <div className="mt-0.5 font-semibold text-white tabular-nums">
                  {formatStartDate()}
                </div>
              </div>
              <div>
                <div className="text-xs text-emerald-300 font-medium">Episodes & Runtime</div>
                <div className="mt-0.5 font-semibold text-white tabular-nums">
                  {detail.episodes ? `${detail.episodes} ep` : 'Ongoing / TBA'}
                  {detail.duration ? ` · ${detail.duration} min` : ''}
                </div>
              </div>
              <div>
                <div className="text-xs text-pink-300 font-medium">Animation Studio</div>
                <div className="mt-0.5 font-semibold text-white">
                  {animationStudios.length > 0
                    ? animationStudios.map((s) => s.name).join(', ')
                    : 'Not listed'}
                </div>
              </div>
              <div>
                <div className="text-xs text-amber-300 font-medium">Producers</div>
                <div className="mt-0.5 font-semibold text-white truncate">
                  {producers.length > 0
                    ? producers
                        .slice(0, 2)
                        .map((p) => p.name)
                        .join(', ')
                    : '—'}
                </div>
              </div>
            </div>

            {/* Primary ANIKORA WATCH + Official Trailer Controls */}
            <div className="pt-2 flex flex-wrap items-center gap-3">
              {resumeEpisode && (
                <button
                  type="button"
                  onClick={() => startWatchingEpisode(resumeEpisode)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF6B00] to-[#FF8A33] hover:from-[#FF7D1A] hover:to-[#FF9B4D] text-xs font-extrabold text-[#121216] transition-all shadow-lg shadow-orange-500/30 whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {animeWatchHistory
                    ? `Continue S${resumeEpisode.seasonNumber} E${resumeEpisode.episodeNumber}`
                    : `Watch Episode ${resumeEpisode.episodeNumber} Free`}
                </button>
              )}

              {trailerUrl && youtubeEmbedUrl && (
                <button
                  type="button"
                  onClick={() => setShowTrailerEmbed((prev) => !prev)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-orange-500/20 to-rose-500/20 hover:from-orange-500/30 hover:to-rose-500/30 border border-rose-400/40 text-xs font-bold text-rose-100 transition-all whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {showTrailerEmbed ? 'Hide Official Trailer' : 'Watch Official Trailer'}
                </button>
              )}
              {trailerUrl && (
                <a
                  href={trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#18243A] hover:bg-[#20304D] border border-slate-400/25 text-xs font-semibold text-slate-100 transition-colors whitespace-nowrap"
                >
                  Open Trailer on {detail.trailer?.site}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Inline Official YouTube Trailer Player */}
        {showTrailerEmbed && youtubeEmbedUrl && (
          <div className="px-6 pb-6">
            <div className="aspect-video w-full max-w-3xl rounded-2xl overflow-hidden border border-slate-400/20 bg-black">
              <iframe
                src={youtubeEmbedUrl}
                title={`${displayTitle} Official Trailer`}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          </div>
        )}
      </section>

      {/* ANIKORA WATCH: Verified Official YouTube Episodes & Streaming Sources */}
      <section className="rounded-2xl border border-[#FF6B00]/30 bg-gradient-to-br from-[#1A161F] via-[#14151F] to-[#121824] p-5 sm:p-6 space-y-5 shadow-xl shadow-black/30">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider text-[#FF8533]">
              <Tv className="w-4 h-4" />
              ANIKORA WATCH · OFFICIAL STREAMING
            </div>
            <h2 className="text-xl font-extrabold text-white">
              {verifiedEpisodes.length > 0
                ? `Watch ${displayTitle} on Verified YouTube Channels`
                : 'Streaming Availability'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {watchProviders.map((prov) => (
              <span
                key={prov.id}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs font-bold text-emerald-200"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                {prov.name}
              </span>
            ))}
            {isPlatformAdmin && (
              <button
                type="button"
                onClick={() =>
                  openAdminForAnime({
                    anilistId: detail.id,
                    title: detail.title.english || detail.title.romaji,
                    coverImage: detail.coverImage?.medium || detail.coverImage?.large || undefined,
                    seasonYear: detail.seasonYear,
                    episodesCount: detail.episodes,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#FF6B00]/15 hover:bg-[#FF6B00]/25 border border-[#FF6B00]/45 text-xs font-bold text-[#FF9B4D] transition-colors"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Manage Episodes
              </button>
            )}
          </div>
        </div>

        {verifiedEpisodes.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-[#101016] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-200">
                Not currently available on verified official YouTube channels.
              </p>
              <p className="text-xs text-slate-400">
                ANIKORA WATCH only embeds verified, officially licensed YouTube episodes from publishers such as Muse India and Ani-One India.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Streaming Summary Metadata Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-white/10 bg-[#111118] p-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-slate-400 font-semibold">
                  <Languages className="w-3.5 h-3.5 text-[#22D3EE]" />
                  Verified Languages
                </div>
                <div className="font-bold text-white">{watchLanguages.join(', ')}</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#111118] p-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-slate-400 font-semibold">
                  <Globe className="w-3.5 h-3.5 text-[#8B5CF6]" />
                  Supported Regions
                </div>
                <div className="font-bold text-white">{watchRegions.join(', ')}</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#111118] p-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-slate-400 font-semibold">
                  <Tv className="w-3.5 h-3.5 text-[#FF8533]" />
                  Verified Episodes
                </div>
                <div className="font-bold text-white tabular-nums">
                  {verifiedEpisodes.length} playable {verifiedEpisodes.length === 1 ? 'upload' : 'uploads'} ·{' '}
                  {watchSeasons.length} {watchSeasons.length === 1 ? 'season' : 'seasons'}
                </div>
              </div>
            </div>

            {/* Continue Watching Banner (if user has watched this title) */}
            {animeWatchHistory && resumeEpisode && (
              <div className="rounded-xl border border-[#FF6B00]/40 bg-[#1C161D] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#FF6B00]/20 border border-[#FF6B00]/50 flex items-center justify-center text-[#FF8533] shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-white">
                      Continue Watching · Season {animeWatchHistory.lastSeasonNumber}, Episode{' '}
                      {animeWatchHistory.lastEpisodeNumber}
                    </div>
                    <div className="text-[11px] text-slate-300 truncate">
                      {animeWatchHistory.lastEpisodeTitle} · {animeWatchHistory.lastProviderName} (
                      {animeWatchHistory.lastLanguage}) ·{' '}
                      {animeWatchHistory.completedEpisodeIds.length} completed
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => startWatchingEpisode(resumeEpisode)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-extrabold text-[#121216] transition-colors shrink-0"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Resume Episode
                </button>
              </div>
            )}

            {/* Season, Language & Provider Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-white/10 bg-[#111118] p-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="detail-season-select"
                  className="block text-[10px] font-bold uppercase tracking-wider text-[#FF8533]"
                >
                  Select Season
                </label>
                <select
                  id="detail-season-select"
                  aria-label="Select anime season"
                  value={activeSeason}
                  onChange={(e) => {
                    setSelectedSeasonTab(Number(e.target.value));
                    setSelectedProviderTab('ALL');
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-[#181B29] border border-[#FF6B00]/40 text-xs font-bold text-white focus:border-[#FF6B00]"
                >
                  {seasonSummaries.map((s) => (
                    <option key={s.seasonNumber} value={s.seasonNumber}>
                      Season {s.seasonNumber} · {s.uniqueEpisodeNumbers.size} verified{' '}
                      {s.uniqueEpisodeNumbers.size === 1 ? 'episode' : 'episodes'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="detail-language-select"
                  className="block text-[10px] font-bold uppercase tracking-wider text-[#22D3EE]"
                >
                  Language / Edition
                </label>
                <select
                  id="detail-language-select"
                  aria-label="Select audio language edition"
                  value={effectiveLanguage}
                  onChange={(e) => {
                    const val = e.target.value as WatchLanguageOption | 'ALL';
                    setSelectedLanguageTab(val);
                    if (val !== 'ALL') setPreferredLanguage(val);
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-[#181B29] border border-[#22D3EE]/35 text-xs font-bold text-white focus:border-[#22D3EE]"
                >
                  {seasonLanguages.length > 1 && (
                    <option value="ALL">All Editions ({seasonEpisodes.length} uploads)</option>
                  )}
                  {seasonLanguages.map((lang) => {
                    const langCount = seasonEpisodes.filter((ep) => ep.language === lang).length;
                    return (
                      <option key={lang} value={lang}>
                        {lang} ({langCount} {langCount === 1 ? 'ep' : 'eps'})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="detail-provider-select"
                  className="block text-[10px] font-bold uppercase tracking-wider text-emerald-300"
                >
                  Official Provider
                </label>
                <select
                  id="detail-provider-select"
                  aria-label="Filter season by official provider"
                  value={effectiveProvider}
                  onChange={(e) => setSelectedProviderTab(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#181B29] border border-emerald-400/35 text-xs font-bold text-white focus:border-emerald-400"
                >
                  <option value="ALL">
                    All Providers ({seasonProviders.map((p) => p.name).join(', ')})
                  </option>
                  {seasonProviders.map((prov) => (
                    <option key={prov.id} value={prov.id}>
                      {prov.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Verified Episode Grid */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="font-bold">
                  Season {activeSeason}
                  {effectiveLanguage !== 'ALL' ? ` · ${effectiveLanguage}` : ''} —{' '}
                  {filteredDetailEpisodes.length}{' '}
                  {filteredDetailEpisodes.length === 1 ? 'verified episode' : 'verified episodes'}
                </span>
                <span className="text-[11px] text-slate-400">
                  Official YouTube Embeds Only
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredDetailEpisodes.map((ep) => {
                  const isPlaying = activeWatchEpisode?.id === ep.id;
                  const isCompleted = completedWatchIds.has(ep.id);
                  const thumb = ep.thumbnailUrl || getYouTubeThumbnailUrl(ep.youtubeVideoId);
                  const durationLabel = formatEpisodeDuration(ep.durationSeconds);
                  const viewsLabel = formatCompactViews(ep.viewCount);
                  return (
                    <div
                      key={ep.id}
                      className={`rounded-xl border p-3 flex items-center justify-between gap-3 transition-all ${
                        isPlaying
                          ? 'border-[#FF6B00]/70 bg-[#FF6B00]/12'
                          : 'border-white/10 bg-[#111118] hover:border-[#FF6B00]/45'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-28 h-16 rounded-lg overflow-hidden bg-black relative shrink-0 border border-white/12">
                          <img
                            src={thumb}
                            alt={`Season ${ep.seasonNumber} Episode ${ep.episodeNumber}`}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                          <div className="absolute bottom-1 left-1.5 font-mono text-[10px] font-extrabold text-white">
                            E{String(ep.episodeNumber).padStart(2, '0')}
                          </div>
                          {durationLabel && (
                            <div className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/80 font-mono text-[9px] font-bold text-slate-100">
                              {durationLabel}
                            </div>
                          )}
                          {isCompleted && !isPlaying && (
                            <div className="absolute top-1 right-1 w-4 h-4 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center">
                              <CheckCircle2 className="w-3 h-3" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-sm font-bold text-white truncate">
                            Episode {String(ep.episodeNumber).padStart(2, '0')}: {ep.episodeTitle}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            <span className="text-[#22D3EE] font-semibold">{ep.language}</span>
                            {ep.subtitles ? ` · ${ep.subtitles}` : ''} ·{' '}
                            <span className="text-emerald-300 font-semibold">{ep.providerName}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 truncate tabular-nums">
                            {ep.availabilityType === 'free' ? 'Free Official Stream' : 'Paid'}
                            {viewsLabel ? ` · ${viewsLabel}` : ''}
                            {ep.publishedAt
                              ? ` · ${new Date(ep.publishedAt).toLocaleDateString()}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => startWatchingEpisode(ep)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors shrink-0 ${
                          isPlaying
                            ? 'bg-white/15 text-white'
                            : 'bg-[#FF6B00] hover:bg-[#FF8533] text-[#121216]'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        {isPlaying ? 'Playing' : 'Watch'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Interactive Add to My Anime & Watchlist Controls */}
      <section className="rounded-2xl border border-teal-400/20 bg-gradient-to-br from-[#12202E] via-[#121B2D] to-[#11192A] p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white">Track in My Anime</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Save this title to your watchlist, track episodes, score out of 10, and record notes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => toggleFavorite(detail)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all whitespace-nowrap ${
                entry?.isFavorite
                  ? 'bg-gradient-to-r from-rose-500/25 to-pink-500/25 border-rose-400/60 text-rose-200 shadow-md shadow-rose-500/15'
                  : 'bg-[#18243A] border-slate-400/20 text-slate-200 hover:border-pink-400/50 hover:text-white'
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 ${entry?.isFavorite ? 'fill-rose-400 text-rose-400' : ''}`}
              />
              {entry?.isFavorite ? 'Favorited' : 'Add to Favorites'}
            </button>
            {entry && (
              <button
                type="button"
                onClick={() => removeFromWatchlist(detail.id)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-400/20 text-slate-300 hover:text-rose-200 hover:border-rose-400/50 hover:bg-rose-500/10 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Status selector */}
          <div className="space-y-2">
            <label htmlFor="detail-watch-status" className="block text-xs font-semibold text-cyan-300">
              Watch Status
            </label>
            <div className="flex items-center gap-2">
              <select
                id="detail-watch-status"
                value={entry?.status ?? ''}
                onChange={(e) => {
                  const val = e.target.value as WatchStatus;
                  if (!val) return;
                  upsertWatchlist(detail, { status: val });
                  pushToast(`Marked ${displayTitle} as ${val}.`, 'success');
                }}
                className="w-full h-10 px-3 rounded-xl bg-[#0D1424] border border-slate-400/20 text-sm text-slate-100 focus:border-cyan-400"
              >
                {!entry && <option value="">Not in list — Select status</option>}
                {WATCH_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              {!entry && (
                <button
                  type="button"
                  onClick={() => {
                    upsertWatchlist(detail, { status: 'Plan to Watch', episodesWatched: 0 });
                    pushToast(`Added ${displayTitle} to My Anime.`, 'success');
                  }}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-gradient-to-r from-cyan-400 to-teal-400 hover:from-cyan-300 hover:to-teal-300 text-xs font-bold text-slate-950 transition-all whitespace-nowrap shrink-0"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  Add to My Anime
                </button>
              )}
            </div>
          </div>

          {/* Episode Progress Stepper */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-emerald-300">Episodes Watched</span>
              <span className="font-mono text-white tabular-nums">
                {entry?.episodesWatched ?? 0} / {maxEpisodes ?? '?'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => incrementEpisode(detail.id, -1, detail)}
                disabled={(entry?.episodesWatched ?? 0) <= 0}
                aria-label="Decrease episode count"
                className="w-10 h-10 rounded-xl bg-[#0D1424] border border-slate-400/20 flex items-center justify-center text-slate-200 hover:border-cyan-400/50 disabled:opacity-40 transition-colors shrink-0"
              >
                <Minus className="w-4 h-4" />
              </button>
              <div className="flex-1 h-2.5 rounded-full bg-[#0A101E] border border-slate-400/15 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 via-teal-400 to-emerald-400 transition-all duration-200"
                  style={{
                    width: maxEpisodes
                      ? `${Math.min(100, Math.round(((entry?.episodesWatched ?? 0) / maxEpisodes) * 100))}%`
                      : entry?.episodesWatched
                        ? '35%'
                        : '0%',
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => incrementEpisode(detail.id, 1, detail)}
                disabled={maxEpisodes !== null && (entry?.episodesWatched ?? 0) >= maxEpisodes}
                aria-label="Increase episode count"
                className="w-10 h-10 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 disabled:opacity-40 flex items-center justify-center text-slate-950 transition-all shrink-0"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
              </button>
            </div>
          </div>

          {/* Score 1-10 */}
          <div className="space-y-2">
            <label htmlFor="detail-rating" className="block text-xs font-semibold text-amber-300">
              Your Score (out of 10)
            </label>
            <select
              id="detail-rating"
              value={entry?.rating ?? ''}
              onChange={(e) => {
                const val = e.target.value ? Number(e.target.value) : null;
                upsertWatchlist(detail, { rating: val });
                pushToast(val ? `Rated ${displayTitle} ${val}/10.` : 'Cleared rating.');
              }}
              className="w-full h-10 px-3 rounded-xl bg-[#0D1424] border border-slate-400/20 text-sm text-amber-200 font-semibold tabular-nums focus:border-amber-400"
            >
              <option value="">Unrated</option>
              {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((score) => (
                <option key={score} value={score}>
                  {score} / 10
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Personal Review Note */}
        <form
          onSubmit={handleSavePersonalReview}
          className="pt-4 border-t border-slate-400/15 space-y-2.5"
        >
          <label htmlFor="personal-note" className="block text-xs font-semibold text-slate-300">
            Personal Review & Notes
          </label>
          <textarea
            id="personal-note"
            rows={2}
            value={personalNote}
            onChange={(e) => setPersonalNote(e.target.value)}
            placeholder="Write your private thoughts, episode highlights, or rating justification..."
            className="w-full rounded-xl bg-[#0D1424] border border-slate-400/20 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 resize-y"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#1A2842] hover:bg-[#223454] border border-cyan-400/30 text-xs font-semibold text-cyan-200 transition-colors whitespace-nowrap"
            >
              Save Personal Note
            </button>
          </div>
        </form>
      </section>

      {/* Real Characters from AniList */}
      {detail.characters.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-white">Characters</h2>
            <button
              type="button"
              onClick={() => navigateTo('arena')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-300 hover:text-orange-200 transition-colors whitespace-nowrap"
            >
              <Swords className="w-3.5 h-3.5" />
              Open Anime Arena
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {detail.characters.map((char) => (
              <div
                key={char.id}
                className="rounded-2xl border border-slate-400/15 bg-[#121A2B] p-3.5 flex items-center gap-3.5 hover:border-orange-400/40 transition-colors"
              >
                <div className="w-16 h-20 rounded-xl overflow-hidden shrink-0 border border-white/15">
                  <AnimeArtwork
                    src={char.image.large || char.image.medium}
                    alt={char.name.full}
                    title={char.name.full}
                    accentHex={accentHex}
                    className="w-full h-full"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-display font-bold text-sm text-white truncate">
                    {char.name.full}
                  </div>
                  {char.name.native && (
                    <div className="text-xs text-slate-400 truncate">{char.name.native}</div>
                  )}
                  <div className="text-xs text-cyan-300 font-medium">
                    {char.role ? formatRelationType(char.role) : 'Character'}
                  </div>
                  {char.voiceActor && (
                    <div className="text-[11px] text-slate-400 truncate">
                      VA: <span className="text-slate-200">{char.voiceActor.name}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Related Anime & Sequels */}
      {detail.relations.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-white">Related Anime & Sequels</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {detail.relations.slice(0, 8).map((rel) => {
              const relTitle = getDisplayTitle(rel.title);
              return (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => openAnimeDetail(rel.id)}
                  className="rounded-2xl border border-slate-400/15 bg-[#121A2B] hover:border-cyan-400/45 p-3 flex items-center gap-3 text-left transition-all group"
                >
                  <div className="w-14 h-20 rounded-xl overflow-hidden shrink-0 border border-white/15">
                    <AnimeArtwork
                      src={rel.coverImage.large || rel.coverImage.medium}
                      alt={relTitle}
                      title={relTitle}
                      accentHex={rel.coverImage.color}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-[11px] font-bold text-teal-300">
                      {formatRelationType(rel.relationType)}
                    </div>
                    <div className="font-display text-sm font-bold text-white group-hover:text-cyan-300 transition-colors line-clamp-2">
                      {relTitle}
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {formatMediaFormat(rel.format)} · {rel.seasonYear ?? 'TBA'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Community Reviews for this Anime */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-bold text-white">
            Community Reviews ({communityReviews.length})
          </h2>
          <button
            type="button"
            onClick={() => setShowReviewComposer((prev) => !prev)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 hover:from-pink-400 hover:to-rose-400 text-xs font-bold text-white transition-all shadow-lg shadow-pink-500/20 whitespace-nowrap"
          >
            {showReviewComposer ? 'Cancel' : 'Write Public Review'}
          </button>
        </div>

        {showReviewComposer && (
          <form
            onSubmit={handlePublishPublicReview}
            className="rounded-2xl border border-pink-400/35 bg-[#191529] p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-4">
              <input
                type="text"
                required
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                placeholder="Review headline..."
                className="h-10 px-3.5 rounded-xl bg-[#0D1424] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-pink-400"
              />
              <select
                value={reviewScore}
                onChange={(e) => setReviewScore(Number(e.target.value))}
                className="h-10 px-3 rounded-xl bg-[#0D1424] border border-slate-400/20 text-sm text-amber-300 font-semibold tabular-nums focus:border-amber-400"
              >
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((s) => (
                  <option key={s} value={s}>
                    Score: {s}/10
                  </option>
                ))}
              </select>
            </div>
            <textarea
              required
              rows={3}
              value={reviewBody}
              onChange={(e) => setReviewBody(e.target.value)}
              placeholder={`Share your spoiler-free review of ${displayTitle}...`}
              className="w-full rounded-xl bg-[#0D1424] border border-slate-400/20 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-pink-400"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 hover:from-pink-400 hover:to-rose-400 text-xs font-bold text-white transition-all whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                Publish Review
              </button>
            </div>
          </form>
        )}

        {communityReviews.length === 0 ? (
          <EmptyState
            title="No community reviews yet"
            description={`Be the first member to review ${displayTitle} and help other viewers decide.`}
            actionLabel="Write First Review"
            onAction={() => setShowReviewComposer(true)}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {communityReviews.map((review) => (
              <div
                key={review.id}
                className="rounded-2xl border border-pink-400/15 bg-[#121A2B] p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      avatarId={review.authorAvatarId}
                      username={review.authorName}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {review.authorName}
                      </div>
                      <div className="text-xs text-slate-400">
                        {review.authorHandle} · {review.createdAt}
                      </div>
                    </div>
                  </div>
                  {review.rating !== undefined && (
                    <span className="font-mono text-sm font-bold text-amber-300 tabular-nums shrink-0">
                      {review.rating}/10
                    </span>
                  )}
                </div>
                <h3 className="font-display font-bold text-white">{review.title}</h3>
                <p className="text-sm text-slate-300 leading-relaxed">{review.content}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* AniList Recommended Similar Anime */}
      {detail.recommendations.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-white">Recommended If You Like This</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-5">
            {detail.recommendations.slice(0, 4).map((rec) => (
              <AnimeCard key={rec.id} anime={rec} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
