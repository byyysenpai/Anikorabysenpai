import React from 'react';
import { Bookmark, Check, Play, Star } from 'lucide-react';
import { useAniverse } from '../context/AniverseContext';
import { useWatch } from '../context/WatchContext';
import {
  AnimeMedia,
  formatMediaFormat,
  formatScoreOutOfTen,
  formatStatusLabel,
  getDisplayTitle,
} from '../types/anime';
import { WatchBadgeInfo } from '../types/watch';
import { AnimeArtwork } from './AnimeArtwork';

interface AnimeCardProps {
  anime: AnimeMedia;
  rank?: number;
}

const RANK_STYLES: Record<number, string> = {
  1: 'bg-gradient-to-r from-[#FACC15] to-[#FF8A33] text-[#121216] border-[#FACC15]/70 shadow-[0_4px_16px_rgba(250,204,21,0.35)]',
  2: 'bg-gradient-to-r from-[#FF6B00] to-[#EC4899] text-white border-[#FF8533]/50 shadow-[0_4px_16px_rgba(255,107,0,0.35)]',
  3: 'bg-gradient-to-r from-[#8B5CF6] to-[#22D3EE] text-white border-[#8B5CF6]/50 shadow-[0_4px_16px_rgba(139,92,246,0.35)]',
};

const WATCH_BADGE_TONE: Record<WatchBadgeInfo['tone'], string> = {
  orange:
    'bg-[#FF6B00]/92 text-[#121216] border-orange-200/60 shadow-[0_4px_14px_rgba(255,107,0,0.45)]',
  cyan: 'bg-[#121216]/88 text-[#22D3EE] border-[#22D3EE]/55 shadow-md',
  violet: 'bg-[#121216]/88 text-[#C4B5FD] border-[#8B5CF6]/55 shadow-md',
  emerald: 'bg-[#121216]/88 text-emerald-300 border-emerald-400/50 shadow-md',
};

const STATUS_PROGRESS_COLOR: Record<string, string> = {
  'Currently Watching': 'text-[#22D3EE]',
  Completed: 'text-emerald-300',
  'Plan to Watch': 'text-[#FF8533]',
  'On Hold': 'text-[#FACC15]',
  Dropped: 'text-[#EC4899]',
};

export const AnimeCard: React.FC<AnimeCardProps> = ({ anime, rank }) => {
  const { state, discoverFilters, openAnimeDetail, upsertWatchlist, pushToast } = useAniverse();
  const { getAnimeSummary } = useWatch();
  const entry = state.watchlist[String(anime.id)];
  const watchSummary = getAnimeSummary(anime.id, discoverFilters.watch?.region ?? 'IN');
  const displayTitle = getDisplayTitle(anime.title);
  const accentHex = anime.coverImage.color || '#FF6B00';
  const coverUrl = anime.coverImage.extraLarge || anime.coverImage.large || anime.coverImage.medium;
  const mainStudio = anime.studios.find((s) => s.isAnimationStudio)?.name ?? anime.studios[0]?.name;

  const handleQuickBookmark = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (entry) {
      openAnimeDetail(anime.id);
      return;
    }
    upsertWatchlist(anime, { status: 'Plan to Watch', episodesWatched: 0 });
    pushToast(`Added ${displayTitle} to Plan to Watch.`, 'success');
  };

  const rankBadgeClass =
    rank !== undefined && RANK_STYLES[rank]
      ? RANK_STYLES[rank]
      : 'bg-[#121216]/85 text-[#F7F7FA] border-white/15';

  const statusText = formatStatusLabel(anime.status);

  return (
    <article
      onClick={() => openAnimeDetail(anime.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openAnimeDetail(anime.id);
        }
      }}
      tabIndex={0}
      role="button"
      aria-label={`View details for ${displayTitle}`}
      className="group cursor-pointer flex flex-col gap-3 rounded-2xl ani-card-interactive focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
    >
      <div
        className="relative aspect-[3/4] w-full rounded-2xl overflow-hidden border border-white/[0.11] bg-[#1A1A22] shadow-[0_14px_30px_-14px_rgba(0,0,0,0.75)] transition-all duration-300 group-hover:border-[#FF6B00]/55"
        style={{
          boxShadow: `0 16px 32px -18px ${accentHex}66`,
        }}
      >
        <AnimeArtwork
          src={coverUrl}
          alt={`${displayTitle} official cover`}
          title={displayTitle}
          subtitle={mainStudio}
          accentHex={accentHex}
          className="w-full h-full"
          imageClassName="transition-transform duration-300 ease-out group-hover:scale-105"
        />

        {/* Subtle top color rim derived from official cover palette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 opacity-90"
          style={{ backgroundColor: accentHex }}
        />

        {/* Charcoal bottom scrim for crisp legibility */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#101014]/96 via-[#101014]/58 to-transparent" />

        {/* Top-left stack: editorial rank + verified ANIKORA WATCH badges */}
        {(rank !== undefined || watchSummary.isPlayable) && (
          <div className="absolute top-2.5 left-2.5 right-12 flex flex-col items-start gap-1.5 pointer-events-none">
            {rank !== undefined && (
              <div
                className={`px-2.5 py-0.5 rounded-lg backdrop-blur-md border font-mono text-xs font-bold tabular-nums shadow-md ${rankBadgeClass}`}
              >
                #{String(rank).padStart(2, '0')}
              </div>
            )}
            {watchSummary.isPlayable &&
              watchSummary.badges.map((badge, idx) => (
                <div
                  key={badge.label}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md backdrop-blur-md border text-[10px] font-extrabold tracking-wide leading-tight ${WATCH_BADGE_TONE[badge.tone]}`}
                >
                  {idx === 0 && <Play className="w-2.5 h-2.5 fill-current shrink-0" />}
                  <span className="truncate">{badge.label}</span>
                </div>
              ))}
          </div>
        )}

        {/* Quick watchlist action button */}
        <button
          type="button"
          onClick={handleQuickBookmark}
          aria-label={
            entry ? `Manage ${displayTitle} in My Anime` : `Add ${displayTitle} to Watchlist`
          }
          title={entry ? `${entry.status}` : 'Add to Plan to Watch'}
          className={`absolute top-2.5 right-2.5 w-8 h-8 rounded-lg flex items-center justify-center backdrop-blur-md border transition-all active:scale-95 ${
            entry
              ? 'bg-gradient-to-br from-[#22D3EE] to-emerald-400 border-cyan-200/70 text-[#121216] shadow-md shadow-cyan-500/25'
              : 'bg-[#121216]/78 border-white/20 text-[#F7F7FA] hover:bg-gradient-to-br hover:from-[#FF6B00] hover:to-[#FF8A33] hover:text-[#121216] hover:border-orange-200 hover:shadow-[0_0_14px_rgba(255,107,0,0.45)]'
          }`}
        >
          {entry ? <Check className="w-4 h-4 stroke-[2.5]" /> : <Bookmark className="w-4 h-4" />}
        </button>

        {/* Bottom rating & status inside poster scrim */}
        <div className="absolute inset-x-3 bottom-2.5 flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1 font-mono font-bold text-[#FACC15] tabular-nums">
            <Star className="w-3.5 h-3.5 text-[#FACC15] fill-[#FACC15]" />
            {formatScoreOutOfTen(anime.averageScore)}
          </span>
          <span
            className={`text-[11px] font-semibold ${
              anime.status === 'RELEASING'
                ? 'text-[#22D3EE]'
                : anime.status === 'NOT_YET_RELEASED'
                  ? 'text-[#FF8533]'
                  : 'text-[#D4D4E0]'
            }`}
          >
            {statusText}
          </span>
        </div>
      </div>

      {/* Unboxed clean metadata below poster */}
      <div className="flex flex-col gap-1 px-0.5">
        <h3 className="font-display text-[15px] font-bold text-[#F7F7FA] group-hover:text-[#FF8533] transition-colors line-clamp-1">
          {displayTitle}
        </h3>
        <div className="flex items-center gap-1.5 text-xs text-[#848499] truncate tabular-nums">
          <span>{formatMediaFormat(anime.format)}</span>
          <span aria-hidden="true">·</span>
          <span>{anime.seasonYear ?? 'TBA'}</span>
          {anime.episodes && (
            <>
              <span aria-hidden="true">·</span>
              <span>{anime.episodes} ep</span>
            </>
          )}
        </div>
        {entry ? (
          <div
            className={`text-xs font-semibold truncate tabular-nums ${
              STATUS_PROGRESS_COLOR[entry.status] ?? 'text-[#FF8533]'
            }`}
          >
            {entry.status} · {entry.episodesWatched}
            {anime.episodes ? `/${anime.episodes}` : ''} ep
          </div>
        ) : (
          anime.genres.length > 0 && (
            <div className="text-xs text-[#9C9CB0] truncate">
              {anime.genres.slice(0, 2).join(' · ')}
            </div>
          )
        )}
      </div>
    </article>
  );
};
