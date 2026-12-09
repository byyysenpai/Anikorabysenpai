import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PaginationControlsProps {
  currentPage: number;
  lastPage: number | null;
  hasNextPage: boolean;
  loading?: boolean;
  onPageChange: (page: number) => void;
}

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

/**
 * Builds a compact, accurate numbered page sequence.
 * Relies on `hasNextPage` as truth when `lastPage` is absent or open-ended.
 */
function buildPageTokens(
  currentPage: number,
  lastPage: number | null,
  hasNextPage: boolean
): PageToken[] {
  // Open-ended mode (API didn't provide an exact total/lastPage):
  // Show Page 1, a window around currentPage, and guaranteed `currentPage + 1` when hasNextPage is true.
  if (lastPage === null) {
    const maxGuaranteed = hasNextPage ? currentPage + 1 : currentPage;
    if (maxGuaranteed <= 6) {
      const seq: PageToken[] = Array.from({ length: maxGuaranteed }, (_, i) => i + 1);
      if (hasNextPage) seq.push('ellipsis-right');
      return seq;
    }
    const tokens: PageToken[] = [1, 'ellipsis-left'];
    for (let p = currentPage - 1; p <= maxGuaranteed; p++) {
      if (p > 1) tokens.push(p);
    }
    if (hasNextPage) tokens.push('ellipsis-right');
    return tokens;
  }

  // Exact lastPage known:
  const knownEnd = hasNextPage ? Math.max(lastPage, currentPage + 1) : currentPage;

  if (knownEnd <= 7) {
    return Array.from({ length: knownEnd }, (_, i) => i + 1);
  }

  const tokens: PageToken[] = [1];

  let windowStart = Math.max(2, currentPage - 1);
  let windowEnd = Math.min(knownEnd - 1, currentPage + 1);

  if (currentPage <= 3) {
    windowStart = 2;
    windowEnd = Math.min(knownEnd - 1, 5);
  } else if (currentPage >= knownEnd - 2) {
    windowStart = Math.max(2, knownEnd - 4);
    windowEnd = knownEnd - 1;
  }

  if (windowStart > 2) {
    tokens.push('ellipsis-left');
  }

  for (let p = windowStart; p <= windowEnd; p++) {
    if (p > 1 && !tokens.includes(p)) {
      tokens.push(p);
    }
  }

  if (windowEnd < knownEnd - 1) {
    tokens.push('ellipsis-right');
  }
  if (knownEnd > 1 && !tokens.includes(knownEnd)) {
    tokens.push(knownEnd);
  }

  return tokens;
}

export const PaginationControls: React.FC<PaginationControlsProps> = ({
  currentPage,
  lastPage,
  hasNextPage,
  loading = false,
  onPageChange,
}) => {
  // Never show pagination controls when there is only 1 page
  if (currentPage <= 1 && !hasNextPage) {
    return null;
  }

  const tokens = buildPageTokens(currentPage, lastPage, hasNextPage);
  const canGoPrev = currentPage > 1 && !loading;
  const canGoNext = hasNextPage && !loading;
  const showLastJump =
    lastPage !== null && hasNextPage && lastPage > currentPage + 1 && lastPage <= 250;

  return (
    <nav
      aria-label="Anime catalogue pagination"
      className="pt-6 border-t border-white/[0.09] flex flex-col items-center gap-3.5"
    >
      {/* Current page status */}
      <div className="text-xs font-mono text-[#848499] tabular-nums">
        {lastPage !== null && lastPage >= currentPage ? (
          <>
            Page <span className="text-[#FF8533] font-bold">{currentPage}</span> of{' '}
            <span className="text-[#F7F7FA] font-semibold">{lastPage.toLocaleString()}</span>
          </>
        ) : (
          <>
            Page <span className="text-[#FF8533] font-bold">{currentPage}</span>
          </>
        )}
      </div>

      {/* Pagination button bar */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
        {/* First page button */}
        <button
          type="button"
          disabled={!canGoPrev}
          onClick={() => onPageChange(1)}
          aria-label="First page"
          title="First page"
          className="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-xl ani-btn-secondary text-[#F7F7FA] disabled:opacity-35 disabled:pointer-events-none"
        >
          <ChevronsLeft className="w-4 h-4" />
        </button>

        {/* Previous page button */}
        <button
          type="button"
          disabled={!canGoPrev}
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          aria-label="Previous page"
          className="inline-flex items-center gap-1 h-9 px-3 rounded-xl ani-btn-secondary text-xs sm:text-sm font-semibold text-[#F7F7FA] disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Prev</span>
        </button>

        {/* Numbered page buttons */}
        <div className="flex items-center gap-1">
          {tokens.map((token) => {
            if (token === 'ellipsis-left' || token === 'ellipsis-right') {
              return (
                <span
                  key={token}
                  aria-hidden="true"
                  className="px-1.5 text-sm font-mono text-[#848499] select-none"
                >
                  …
                </span>
              );
            }

            const isCurrent = token === currentPage;
            return (
              <button
                key={token}
                type="button"
                disabled={loading || isCurrent}
                onClick={() => onPageChange(token)}
                aria-label={`Page ${token}`}
                aria-current={isCurrent ? 'page' : undefined}
                className={`min-w-[36px] h-9 px-2.5 rounded-xl text-xs sm:text-sm font-bold font-mono tabular-nums transition-all ${
                  isCurrent
                    ? 'bg-gradient-to-r from-[#FF6B00] to-[#FF8A33] text-[#121216] shadow-[0_0_20px_-4px_rgba(255,107,0,0.65)] cursor-default'
                    : 'bg-[#1A1A22] hover:bg-[#252531] border border-white/[0.12] hover:border-[#FF6B00]/50 text-[#D4D4E0] hover:text-white active:scale-95 disabled:opacity-50'
                }`}
              >
                {token}
              </button>
            );
          })}
        </div>

        {/* Next page button */}
        <button
          type="button"
          disabled={!canGoNext}
          onClick={() => onPageChange(currentPage + 1)}
          aria-label="Next page"
          className="inline-flex items-center gap-1 h-9 px-3 rounded-xl ani-btn-secondary text-xs sm:text-sm font-semibold text-[#F7F7FA] disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap"
        >
          <span>Next</span>
          <ChevronRight className="w-4 h-4" />
        </button>

        {/* Last page button (when practical & real lastPage is known) */}
        {showLastJump && lastPage !== null && (
          <button
            type="button"
            disabled={!canGoNext}
            onClick={() => onPageChange(lastPage)}
            aria-label={`Last page (${lastPage})`}
            title={`Last page (${lastPage})`}
            className="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-xl ani-btn-secondary text-[#F7F7FA] disabled:opacity-35 disabled:pointer-events-none"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        )}
      </div>
    </nav>
  );
};
