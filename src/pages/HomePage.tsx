import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Bookmark, Check, Loader2, Search, Star } from 'lucide-react';
import { AnimeArtwork } from '../components/AnimeArtwork';
import { AnimeCard } from '../components/AnimeCard';
import { ErrorState, PosterGridSkeleton } from '../components/StateViews';
import { useAniverse } from '../context/AniverseContext';
import { fetchHomeSections, fetchPopularByGenre, HomeSectionsData } from '../services/anilistApi';
import {
  AnimeMedia,
  cleanAniListDescription,
  formatMediaFormat,
  formatScoreOutOfTen,
  formatSeasonLabel,
  getDisplayTitle,
} from '../types/anime';

const HOME_GENRE_TABS = [
  'Action',
  'Isekai',
  'Fantasy',
  'Romance',
  'Sci-Fi',
  'Comedy',
  'Mystery',
  'Psychological',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

export const HomePage: React.FC = () => {
  const {
    state,
    stats,
    contentFilter,
    openAnimeDetail,
    navigateToDiscover,
    setIsSearchOpen,
    upsertWatchlist,
    pushToast,
  } = useAniverse();

  const [homeData, setHomeData] = useState<HomeSectionsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [heroIndex, setHeroIndex] = useState(0);
  const [activeGenre, setActiveGenre] = useState('Action');
  const [genreItems, setGenreItems] = useState<AnimeMedia[]>([]);
  const [genreLoading, setGenreLoading] = useState(false);

  const recKey = stats.preferredGenres.join(',');

  const loadHome = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchHomeSections('Action', stats.preferredGenres, contentFilter);
      setHomeData(data);
      setGenreItems(data.popularByGenre);
      setActiveGenre('Action');
      setHeroIndex(0);
    } catch (err) {
      setError(
        (err as Error)?.message ||
          'Unable to load live anime catalog from AniList. Please try again.'
      );
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentFilter, recKey]);

  useEffect(() => {
    loadHome();
  }, [loadHome]);

  const handleGenreSwitch = async (genre: string) => {
    setActiveGenre(genre);
    setGenreLoading(true);
    try {
      const items = await fetchPopularByGenre(genre, contentFilter);
      setGenreItems(items);
    } catch {
      pushToast(`Could not load ${genre} anime right now. Please try again.`, 'error');
    } finally {
      setGenreLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-12">
        <div className="h-[420px] rounded-3xl bg-[#121A2B] border border-slate-400/12 animate-pulse" />
        <div className="space-y-4">
          <div className="h-7 w-48 rounded bg-[#162136] animate-pulse" />
          <PosterGridSkeleton count={6} />
        </div>
        <div className="space-y-4">
          <div className="h-7 w-48 rounded bg-[#162136] animate-pulse" />
          <PosterGridSkeleton count={6} />
        </div>
      </div>
    );
  }

  if (error || !homeData) {
    return (
      <div className="py-10 max-w-2xl mx-auto">
        <ErrorState
          message={error || 'AniList API is temporarily unreachable.'}
          onRetry={loadHome}
        />
      </div>
    );
  }

  const heroCandidates = homeData.trending.slice(0, 4);
  const heroAnime = heroCandidates[heroIndex] ?? homeData.trending[0] ?? homeData.popular[0];
  const heroEntry = heroAnime ? state.watchlist[String(heroAnime.id)] : undefined;

  const handleHeroTrack = () => {
    if (!heroAnime) return;
    if (heroEntry) {
      openAnimeDetail(heroAnime.id);
      return;
    }
    upsertWatchlist(heroAnime, { status: 'Plan to Watch', episodesWatched: 0 });
    pushToast(`Added ${getDisplayTitle(heroAnime.title)} to My Anime.`, 'success');
  };

  return (
    <div className="space-y-14">
      {/* Dynamic Real Hero Spotlight from AniList Trending */}
      {heroAnime && (
        <section className="relative rounded-3xl overflow-hidden border border-cyan-400/20 bg-[#101829] min-h-[410px] sm:min-h-[470px] flex items-end shadow-2xl shadow-sky-950/50">
          <div className="absolute inset-0">
            <AnimeArtwork
              src={
                heroAnime.bannerImage ||
                heroAnime.coverImage.extraLarge ||
                heroAnime.coverImage.large
              }
              alt={`${getDisplayTitle(heroAnime.title)} artwork`}
              title={getDisplayTitle(heroAnime.title)}
              accentHex={heroAnime.coverImage.color}
              className="w-full h-full"
              eager
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B101D] via-[#0B101D]/68 to-cyan-950/20" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0B101D]/95 via-[#0B101D]/55 to-transparent" />
          </div>

          <div className="relative z-10 w-full p-6 sm:p-10 lg:p-12 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-4">
              <p className="text-xs font-bold tracking-wide text-cyan-300">
                Trending Spotlight #{heroIndex + 1} ·{' '}
                {formatSeasonLabel(heroAnime.season, heroAnime.seasonYear)} ·{' '}
                {formatMediaFormat(heroAnime.format)}
              </p>
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.06]">
                {getDisplayTitle(heroAnime.title)}
              </h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-200 tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-mono font-bold text-amber-300">
                  <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                  {formatScoreOutOfTen(heroAnime.averageScore)}
                </span>
                {heroAnime.episodes && (
                  <>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span>{heroAnime.episodes} Episodes</span>
                  </>
                )}
                {heroAnime.genres.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="text-teal-300 font-medium">
                      {heroAnime.genres.slice(0, 3).join(' / ')}
                    </span>
                  </>
                )}
              </div>
              <p className="text-sm sm:text-[15px] text-slate-200/95 leading-relaxed line-clamp-3">
                {cleanAniListDescription(heroAnime.description)}
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => openAnimeDetail(heroAnime.id)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-orange-500 via-rose-500 to-pink-500 hover:from-orange-400 hover:via-rose-400 hover:to-pink-400 text-sm font-bold text-white transition-all shadow-lg shadow-rose-500/30 whitespace-nowrap"
                >
                  View Anime Details
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleHeroTrack}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#132036]/90 hover:bg-[#1A2B47] border border-cyan-400/35 text-sm font-semibold text-cyan-100 transition-colors whitespace-nowrap"
                >
                  {heroEntry ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Bookmark className="w-4 h-4 text-cyan-300" />
                  )}
                  {heroEntry ? `${heroEntry.status}` : 'Add to My Anime'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0D1526]/85 hover:bg-[#162238] border border-slate-400/25 text-sm font-medium text-slate-200 transition-colors whitespace-nowrap"
                >
                  <Search className="w-4 h-4 text-sky-300" />
                  Search Catalog
                </button>
              </div>
            </div>

            {/* Hero Spotlight Switcher */}
            {heroCandidates.length > 1 && (
              <div className="flex items-center gap-2 shrink-0">
                {heroCandidates.map((cand, idx) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => setHeroIndex(idx)}
                    aria-label={`Spotlight ${getDisplayTitle(cand.title)}`}
                    className={`w-11 h-15 rounded-xl overflow-hidden border-2 transition-all ${
                      idx === heroIndex
                        ? 'border-cyan-400 scale-105 shadow-lg shadow-cyan-500/30'
                        : 'border-white/20 opacity-60 hover:opacity-100'
                    }`}
                  >
                    <AnimeArtwork
                      src={cand.coverImage.medium || cand.coverImage.large}
                      alt={getDisplayTitle(cand.title)}
                      title={getDisplayTitle(cand.title)}
                      accentHex={cand.coverImage.color}
                      className="w-full h-full"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* 1. Trending Anime */}
      <HomeSectionRow
        title="Trending Anime"
        subtitle="Most talked-about anime rising right now on AniList."
        gradientTitle="from-cyan-300 via-sky-200 to-white"
        linkColor="text-cyan-300 hover:text-cyan-200"
        items={homeData.trending.slice(0, 6)}
        ranked
        onViewAll={() => navigateToDiscover({ sort: 'TRENDING_DESC' })}
      />

      {/* 2. Popular Anime */}
      <HomeSectionRow
        title="Popular Anime"
        subtitle="All-time fan favorites with the largest global audiences."
        gradientTitle="from-blue-300 via-cyan-200 to-teal-200"
        linkColor="text-sky-300 hover:text-sky-200"
        items={homeData.popular.slice(0, 6)}
        onViewAll={() => navigateToDiscover({ sort: 'POPULARITY_DESC' })}
      />

      {/* 3. Highest Rated Anime */}
      <HomeSectionRow
        title="Highest Rated Anime"
        subtitle="Critically acclaimed masterpieces ranked by community score."
        gradientTitle="from-amber-300 via-yellow-200 to-orange-200"
        linkColor="text-amber-300 hover:text-amber-200"
        items={homeData.highestRated.slice(0, 6)}
        ranked
        onViewAll={() => navigateToDiscover({ sort: 'SCORE_DESC', minScore: 80 })}
      />

      {/* 4. Currently Airing */}
      <HomeSectionRow
        title="Currently Airing"
        subtitle="Ongoing seasonal anime releasing new episodes right now."
        gradientTitle="from-emerald-300 via-teal-200 to-cyan-200"
        linkColor="text-emerald-300 hover:text-emerald-200"
        items={homeData.airing.slice(0, 6)}
        onViewAll={() => navigateToDiscover({ status: 'RELEASING', sort: 'TRENDING_DESC' })}
      />

      {/* 5. Upcoming Anime */}
      <HomeSectionRow
        title="Upcoming Anime"
        subtitle="Most anticipated announced series and upcoming seasons."
        gradientTitle="from-orange-400 via-rose-300 to-amber-200"
        linkColor="text-orange-300 hover:text-orange-200"
        items={homeData.upcoming.slice(0, 6)}
        onViewAll={() => navigateToDiscover({ status: 'NOT_YET_RELEASED', sort: 'POPULARITY_DESC' })}
      />

      {/* 6. Recently Released */}
      <HomeSectionRow
        title="Recently Released"
        subtitle="Freshly completed anime you can watch from start to finish."
        gradientTitle="from-sky-300 via-teal-200 to-emerald-200"
        linkColor="text-teal-300 hover:text-teal-200"
        items={homeData.recentlyReleased.slice(0, 6)}
        onViewAll={() => navigateToDiscover({ status: 'FINISHED', sort: 'START_DATE_DESC' })}
      />

      {/* 7. Popular by Genre (Interactive Live Switcher) */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight bg-gradient-to-r from-pink-400 via-fuchsia-300 to-cyan-200 bg-clip-text text-transparent">
              Popular by Genre
            </h2>
            <p className="text-sm text-slate-300 mt-1">
              Switch categories to explore top {activeGenre} anime from AniList.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigateToDiscover({ genres: [activeGenre], sort: 'POPULARITY_DESC' })}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-pink-300 hover:text-pink-200 transition-colors whitespace-nowrap shrink-0"
          >
            Explore {activeGenre}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {HOME_GENRE_TABS.map((genre) => {
            const active = genre === activeGenre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() => handleGenreSwitch(genre)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-gradient-to-r from-pink-500 to-rose-500 text-white shadow-md shadow-pink-500/25'
                    : 'bg-[#121A2B] border border-slate-400/15 text-slate-300 hover:text-white hover:border-pink-400/40'
                }`}
              >
                {genre}
              </button>
            );
          })}
          {genreLoading && <Loader2 className="w-4 h-4 text-pink-300 animate-spin ml-2 shrink-0" />}
        </div>

        {genreLoading ? (
          <PosterGridSkeleton count={6} />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-5">
            {genreItems.slice(0, 6).map((anime) => (
              <AnimeCard key={anime.id} anime={anime} />
            ))}
          </div>
        )}
      </section>

      {/* 8. Hidden Gems */}
      <HomeSectionRow
        title="Hidden Gems"
        subtitle="High-rated series with devoted followings outside the mainstream spotlight."
        gradientTitle="from-rose-400 via-pink-300 to-amber-200"
        linkColor="text-rose-300 hover:text-rose-200"
        items={homeData.hiddenGems.slice(0, 6)}
        onViewAll={() => navigateToDiscover({ minScore: 78, sort: 'SCORE_DESC' })}
      />

      {/* 9. Recommended Anime */}
      <HomeSectionRow
        title="Recommended Anime"
        subtitle={
          stats.preferredGenres.length > 0
            ? `Tailored around your top genres: ${stats.preferredGenres.join(', ')}.`
            : 'Community-favorited essentials to kickstart your watchlist.'
        }
        gradientTitle="from-teal-300 via-emerald-300 to-lime-200"
        linkColor="text-emerald-300 hover:text-emerald-200"
        items={homeData.recommended.slice(0, 6)}
        onViewAll={() =>
          navigateToDiscover({
            genres: stats.preferredGenres.slice(0, 1),
            sort: 'FAVOURITES_DESC',
          })
        }
      />
    </div>
  );
};

interface HomeSectionRowProps {
  title: string;
  subtitle: string;
  gradientTitle: string;
  linkColor: string;
  items: AnimeMedia[];
  ranked?: boolean;
  onViewAll: () => void;
}

const HomeSectionRow: React.FC<HomeSectionRowProps> = ({
  title,
  subtitle,
  gradientTitle,
  linkColor,
  items,
  ranked = false,
  onViewAll,
}) => {
  if (items.length === 0) return null;

  return (
    <section className="space-y-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2
            className={`text-2xl font-extrabold tracking-tight bg-gradient-to-r ${gradientTitle} bg-clip-text text-transparent`}
          >
            {title}
          </h2>
          <p className="text-sm text-slate-300 mt-1">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onViewAll}
          className={`inline-flex items-center gap-1.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${linkColor}`}
        >
          View All
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-5">
        {items.map((anime, idx) => (
          <AnimeCard key={anime.id} anime={anime} rank={ranked ? idx + 1 : undefined} />
        ))}
      </div>
    </section>
  );
};
