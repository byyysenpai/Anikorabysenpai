import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Loader2,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { useAniverse } from '../context/AniverseContext';
import {
  FuzzySearchMatch,
  getHighlightSegments,
  intelligentAnimeSearch,
} from '../services/fuzzySearchService';
import {
  AnimeMedia,
  formatMediaFormat,
  formatScoreOutOfTen,
  formatStatusLabel,
  getDisplayTitle,
} from '../types/anime';
import { AnimeArtwork } from './AnimeArtwork';
import { CategoryGenreDropdown, SelectedGenreChips } from './CategoryGenreSelector';

const QUICK_POPULAR_CATEGORIES = ['Action', 'Fantasy', 'Isekai', 'Romance', 'Sci-Fi', 'Slice of Life'];

export const GlobalSearchModal: React.FC = () => {
  const {
    isSearchOpen,
    setIsSearchOpen,
    openAnimeDetail,
    navigateToDiscover,
    contentFilter,
    setContentFilter,
  } = useAniverse();

  const [query, setQuery] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [matches, setMatches] = useState<FuzzySearchMatch[]>([]);
  const [usedFuzzyFallback, setUsedFuzzyFallback] = useState(false);
  const [didYouMean, setDidYouMean] = useState<AnimeMedia[]>([]);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen) {
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isSearchOpen]);

  useEffect(() => {
    if (!isSearchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSearchOpen, setIsSearchOpen]);

  // Debounced typo-tolerant live search combining text query + selected genres/tags (240ms)
  useEffect(() => {
    if (!isSearchOpen) return;
    const trimmed = query.trim();
    if (!trimmed && selectedCategories.length === 0) {
      setMatches([]);
      setUsedFuzzyFallback(false);
      setDidYouMean([]);
      setActiveIdx(-1);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const res = await intelligentAnimeSearch({
          query: trimmed,
          contentFilter,
          categories: selectedCategories,
          limit: 8,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setMatches(res.matches);
        setUsedFuzzyFallback(res.usedFuzzyFallback);
        setDidYouMean(res.didYouMean);
        setActiveIdx(-1);
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError((err as Error)?.message || 'Search failed. Please try again.');
        setMatches([]);
        setDidYouMean([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, selectedCategories, contentFilter, isSearchOpen, retryNonce]);

  if (!isSearchOpen) return null;

  const toggleCategory = (category: string) => {
    setSelectedCategories((prev) =>
      prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category]
    );
  };

  const handleClearAll = () => {
    setQuery('');
    setSelectedCategories([]);
    setActiveIdx(-1);
    inputRef.current?.focus();
  };

  const handleViewAllInDiscover = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSearchOpen(false);
    navigateToDiscover({
      search: query.trim(),
      genres: selectedCategories,
    });
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (matches.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (prev + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIdx >= 0 && matches[activeIdx]) {
      e.preventDefault();
      openAnimeDetail(matches[activeIdx].anime.id);
    }
  };

  const hasSearchOrFilter = query.trim().length > 0 || selectedCategories.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-10 sm:pt-20 px-3 sm:px-4 bg-[#09090C]/82 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Global anime search"
      onClick={() => setIsSearchOpen(false)}
    >
      <div
        className="ani-modal-enter w-full max-w-2xl rounded-2xl border border-[#FF6B00]/35 bg-[#181820] shadow-[0_28px_72px_-16px_rgba(0,0,0,0.88),0_0_32px_-12px_rgba(255,107,0,0.28)] overflow-visible"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top search input row */}
        <form
          onSubmit={handleViewAllInDiscover}
          className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.09] bg-[#14141A] rounded-t-2xl"
        >
          {loading ? (
            <Loader2 className="w-5 h-5 text-[#FF6B00] animate-spin shrink-0" />
          ) : (
            <Search className="w-5 h-5 text-[#FF6B00] shrink-0" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search anime, aliases, or typos (e.g. Jujutsu Kisen, Tensura, Overlrd)..."
            aria-label="Search anime titles"
            className="flex-1 bg-transparent text-sm sm:text-base text-[#F7F7FA] placeholder:text-[#848499] focus:outline-none min-w-0"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search text"
              className="text-[#848499] hover:text-white p-1 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsSearchOpen(false)}
            className="px-2.5 py-1 rounded-lg border border-white/15 bg-[#1F1F29] text-xs font-semibold text-[#B8B8C7] hover:text-white hover:border-[#FF6B00]/45 transition-colors shrink-0"
          >
            Esc
          </button>
        </form>

        {/* Visible Category / Genre Filter Bar + Safe Mode + Clear All */}
        <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#16161E] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-48 sm:w-52">
                <CategoryGenreDropdown
                  selected={selectedCategories}
                  onToggle={toggleCategory}
                  onClear={() => setSelectedCategories([])}
                  compact
                />
              </div>

              {hasSearchOrFilter && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-xl bg-[#EC4899]/14 hover:bg-[#EC4899]/24 border border-[#EC4899]/35 text-xs font-semibold text-pink-200 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Clear all
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setContentFilter(contentFilter === 'safe' ? 'standard' : 'safe')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22D3EE] hover:text-cyan-200 transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {contentFilter === 'safe' ? 'Safe Mode: On' : 'Standard (No 18+)'}
            </button>
          </div>

          {/* Removable active category chips */}
          {selectedCategories.length > 0 && (
            <SelectedGenreChips
              selected={selectedCategories}
              onRemove={toggleCategory}
              onClearAll={() => setSelectedCategories([])}
            />
          )}
        </div>

        {/* Results body */}
        <div className="max-h-[58vh] overflow-y-auto p-3 rounded-b-2xl">
          {!hasSearchOrFilter ? (
            <div className="py-7 px-4 text-center space-y-4">
              <p className="text-sm text-[#B8B8C7]">
                Type any English, Romaji, Japanese title, or alias — even with spelling mistakes — or pick a category.
              </p>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#848499]">
                  Popular Searches
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {[
                    'Frieren',
                    'Solo Leveling',
                    'Jujutsu Kaisen',
                    'Tensura',
                    'Mushoku Tensei',
                    'Overlord',
                  ].map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setQuery(suggestion)}
                      className="px-3 py-1.5 rounded-lg bg-[#22222D] hover:bg-[#2B2B38] border border-white/10 hover:border-[#FF6B00]/50 text-xs font-semibold text-[#F7F7FA] hover:text-[#FF8533] transition-all"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#848499]">
                  Browse by Category
                </div>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {QUICK_POPULAR_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className="px-2.5 py-1 rounded-lg bg-[#FF6B00]/12 hover:bg-[#FF6B00]/22 border border-[#FF6B00]/30 text-xs font-semibold text-[#FFB37A] transition-colors"
                    >
                      + {cat}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : error ? (
            <div className="py-8 px-4 text-center space-y-2">
              <p className="text-sm font-semibold text-pink-300">{error}</p>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="text-xs font-semibold text-[#FF8533] hover:underline"
              >
                Retry search
              </button>
            </div>
          ) : loading && matches.length === 0 ? (
            <div className="space-y-2 p-1">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-16 rounded-xl ani-shimmer border border-white/[0.06]"
                />
              ))}
            </div>
          ) : matches.length === 0 ? (
            <div className="py-8 px-4 text-center space-y-4">
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-white">
                  No anime matched “{query.trim() || selectedCategories.join(', ')}”
                </p>
                <p className="text-xs text-[#848499]">
                  {selectedCategories.length > 0
                    ? 'Try removing one of your selected categories or checking your spelling.'
                    : 'Try searching with the English, Romaji, or Japanese title, or explore Discover filters.'}
                </p>
              </div>

              {didYouMean.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-2.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FACC15]">
                    <Sparkles className="w-3.5 h-3.5 text-[#FACC15]" />
                    Did you mean one of these?
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {didYouMean.slice(0, 3).map((anime) => {
                      const label = getDisplayTitle(anime.title);
                      return (
                        <button
                          key={anime.id}
                          type="button"
                          onClick={() => {
                            setSelectedCategories([]);
                            setQuery(label);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#FF6B00]/16 hover:bg-[#FF6B00]/26 border border-[#FF6B00]/40 text-xs font-bold text-orange-100 transition-colors"
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {/* Typo-corrected "Did you mean...?" helper bar */}
              {usedFuzzyFallback && didYouMean.length > 0 && (
                <div className="mb-2 px-3 py-2 rounded-xl border border-[#FACC15]/30 bg-[#FACC15]/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[#FACC15] font-semibold">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    Did you mean:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {didYouMean.slice(0, 2).map((anime) => {
                      const label = getDisplayTitle(anime.title);
                      return (
                        <button
                          key={anime.id}
                          type="button"
                          onClick={() => setQuery(label)}
                          className="px-2 py-0.5 rounded-md bg-[#FACC15]/20 hover:bg-[#FACC15]/30 text-yellow-100 font-bold transition-colors"
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {matches.map((match, idx) => {
                const { anime } = match;
                const title = getDisplayTitle(anime.title);
                const segments = getHighlightSegments(title, query);
                const altTitle =
                  match.matchedLabel ||
                  (anime.title.english && anime.title.romaji !== anime.title.english
                    ? anime.title.romaji
                    : anime.title.native);
                const isActive = idx === activeIdx;

                return (
                  <button
                    key={anime.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => openAnimeDetail(anime.id)}
                    className={`w-full p-2.5 rounded-xl flex items-center gap-3.5 text-left transition-all group ${
                      isActive
                        ? 'bg-[#FF6B00]/16 border border-[#FF6B00]/45 shadow-[0_0_18px_-8px_rgba(255,107,0,0.45)]'
                        : 'hover:bg-[#23232E] border border-transparent'
                    }`}
                  >
                    <div className="w-11 h-15 rounded-lg overflow-hidden shrink-0 border border-white/15">
                      <AnimeArtwork
                        src={anime.coverImage.medium || anime.coverImage.large}
                        alt={title}
                        title={title}
                        accentHex={anime.coverImage.color}
                        className="w-full h-full"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-display text-sm font-bold text-[#F7F7FA] group-hover:text-[#FF8533] truncate">
                        {segments.map((seg, sIdx) =>
                          seg.highlight ? (
                            <mark
                              key={sIdx}
                              className="bg-[#FF6B00]/28 text-[#FFB37A] rounded px-0.5"
                            >
                              {seg.text}
                            </mark>
                          ) : (
                            <React.Fragment key={sIdx}>{seg.text}</React.Fragment>
                          )
                        )}
                      </div>
                      {altTitle && (
                        <div className="text-xs text-[#9C9CB0] truncate">
                          {match.matchType === 'alias' ? (
                            <span className="text-[#22D3EE]">Alias: {altTitle}</span>
                          ) : match.matchType === 'fuzzy' ? (
                            <span className="text-[#FACC15]">Closest match · {altTitle}</span>
                          ) : (
                            altTitle
                          )}
                        </div>
                      )}
                      <div className="text-xs text-[#848499] mt-0.5 tabular-nums truncate">
                        {formatMediaFormat(anime.format)} · {anime.seasonYear ?? 'TBA'} ·{' '}
                        {formatStatusLabel(anime.status)}
                        {anime.episodes ? ` · ${anime.episodes} ep` : ''}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#FACC15] tabular-nums">
                        <Star className="w-3.5 h-3.5 fill-[#FACC15] text-[#FACC15]" />
                        {formatScoreOutOfTen(anime.averageScore)}
                      </div>
                    </div>
                  </button>
                );
              })}

              <div className="pt-2.5 border-t border-white/[0.09] flex items-center justify-between gap-2">
                <span className="hidden sm:inline text-[11px] text-[#848499]">
                  ↑↓ to navigate · Enter to open
                </span>
                <button
                  type="button"
                  onClick={() => handleViewAllInDiscover()}
                  className="flex-1 sm:flex-initial ani-btn-primary py-2 px-4 rounded-xl text-xs flex items-center justify-center gap-2"
                >
                  Open in Discover with all filters
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
