import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Tag, X } from 'lucide-react';
import { isTagCategory, SEARCH_CATEGORIES } from '../types/anime';

export const CATEGORY_COLOR_MAP: Record<
  string,
  { dot: string; chip: string; activeBtn: string }
> = {
  Action: {
    dot: 'bg-[#FF6B00]',
    chip: 'bg-[#FF6B00]/18 border-[#FF6B00]/45 text-orange-100',
    activeBtn:
      'bg-gradient-to-r from-[#FF6B00] to-[#FF8A33] text-[#121216] shadow-[0_6px_18px_-6px_rgba(255,107,0,0.5)]',
  },
  Adventure: {
    dot: 'bg-[#FACC15]',
    chip: 'bg-[#FACC15]/16 border-[#FACC15]/45 text-yellow-100',
    activeBtn:
      'bg-gradient-to-r from-[#FACC15] to-[#FF8A33] text-[#121216] shadow-[0_6px_18px_-6px_rgba(250,204,21,0.4)]',
  },
  Comedy: {
    dot: 'bg-[#FACC15]',
    chip: 'bg-[#FACC15]/16 border-[#FACC15]/45 text-yellow-100',
    activeBtn:
      'bg-gradient-to-r from-[#FACC15] to-amber-400 text-[#121216] shadow-[0_6px_18px_-6px_rgba(250,204,21,0.4)]',
  },
  Drama: {
    dot: 'bg-[#EC4899]',
    chip: 'bg-[#EC4899]/18 border-[#EC4899]/45 text-pink-100',
    activeBtn:
      'bg-gradient-to-r from-[#EC4899] to-[#FF6B00] text-white shadow-[0_6px_18px_-6px_rgba(236,72,153,0.45)]',
  },
  Fantasy: {
    dot: 'bg-[#8B5CF6]',
    chip: 'bg-[#8B5CF6]/20 border-[#8B5CF6]/45 text-violet-100',
    activeBtn:
      'bg-gradient-to-r from-[#8B5CF6] to-[#EC4899] text-white shadow-[0_6px_18px_-6px_rgba(139,92,246,0.45)]',
  },
  Horror: {
    dot: 'bg-rose-500',
    chip: 'bg-rose-500/20 border-rose-400/45 text-rose-100',
    activeBtn:
      'bg-gradient-to-r from-rose-600 to-[#EC4899] text-white shadow-[0_6px_18px_-6px_rgba(225,29,72,0.45)]',
  },
  Isekai: {
    dot: 'bg-[#22D3EE]',
    chip: 'bg-[#22D3EE]/16 border-[#22D3EE]/45 text-cyan-100',
    activeBtn:
      'bg-gradient-to-r from-[#22D3EE] to-[#8B5CF6] text-[#121216] shadow-[0_6px_18px_-6px_rgba(34,211,238,0.45)]',
  },
  'Mahou Shoujo': {
    dot: 'bg-[#EC4899]',
    chip: 'bg-[#EC4899]/18 border-[#EC4899]/45 text-pink-100',
    activeBtn:
      'bg-gradient-to-r from-[#EC4899] to-pink-400 text-white shadow-[0_6px_18px_-6px_rgba(236,72,153,0.4)]',
  },
  Mecha: {
    dot: 'bg-[#22D3EE]',
    chip: 'bg-[#22D3EE]/16 border-[#22D3EE]/45 text-cyan-100',
    activeBtn:
      'bg-gradient-to-r from-[#22D3EE] to-sky-400 text-[#121216] shadow-[0_6px_18px_-6px_rgba(34,211,238,0.4)]',
  },
  Music: {
    dot: 'bg-[#EC4899]',
    chip: 'bg-[#EC4899]/18 border-[#EC4899]/45 text-pink-100',
    activeBtn:
      'bg-gradient-to-r from-fuchsia-500 to-[#EC4899] text-white shadow-[0_6px_18px_-6px_rgba(236,72,153,0.4)]',
  },
  Mystery: {
    dot: 'bg-[#8B5CF6]',
    chip: 'bg-[#8B5CF6]/20 border-[#8B5CF6]/45 text-violet-100',
    activeBtn:
      'bg-gradient-to-r from-[#8B5CF6] to-indigo-500 text-white shadow-[0_6px_18px_-6px_rgba(139,92,246,0.4)]',
  },
  Psychological: {
    dot: 'bg-[#8B5CF6]',
    chip: 'bg-[#8B5CF6]/20 border-[#8B5CF6]/45 text-violet-100',
    activeBtn:
      'bg-gradient-to-r from-[#8B5CF6] to-[#22D3EE] text-white shadow-[0_6px_18px_-6px_rgba(139,92,246,0.4)]',
  },
  Romance: {
    dot: 'bg-[#EC4899]',
    chip: 'bg-[#EC4899]/18 border-[#EC4899]/45 text-pink-100',
    activeBtn:
      'bg-gradient-to-r from-[#EC4899] to-rose-400 text-white shadow-[0_6px_18px_-6px_rgba(236,72,153,0.4)]',
  },
  'Sci-Fi': {
    dot: 'bg-[#22D3EE]',
    chip: 'bg-[#22D3EE]/16 border-[#22D3EE]/45 text-cyan-100',
    activeBtn:
      'bg-gradient-to-r from-[#22D3EE] to-blue-400 text-[#121216] shadow-[0_6px_18px_-6px_rgba(34,211,238,0.4)]',
  },
  'Slice of Life': {
    dot: 'bg-emerald-400',
    chip: 'bg-emerald-500/18 border-emerald-400/45 text-emerald-100',
    activeBtn:
      'bg-gradient-to-r from-emerald-400 to-[#22D3EE] text-[#121216] shadow-[0_6px_18px_-6px_rgba(16,185,129,0.4)]',
  },
  Sports: {
    dot: 'bg-[#FF6B00]',
    chip: 'bg-[#FF6B00]/18 border-[#FF6B00]/45 text-orange-100',
    activeBtn:
      'bg-gradient-to-r from-[#FF6B00] to-[#FACC15] text-[#121216] shadow-[0_6px_18px_-6px_rgba(255,107,0,0.4)]',
  },
  Supernatural: {
    dot: 'bg-[#8B5CF6]',
    chip: 'bg-[#8B5CF6]/20 border-[#8B5CF6]/45 text-violet-100',
    activeBtn:
      'bg-gradient-to-r from-[#FF6B00] to-[#8B5CF6] text-white shadow-[0_6px_18px_-6px_rgba(139,92,246,0.4)]',
  },
  Thriller: {
    dot: 'bg-[#EC4899]',
    chip: 'bg-[#EC4899]/18 border-[#EC4899]/45 text-pink-100',
    activeBtn:
      'bg-gradient-to-r from-rose-600 to-[#FF6B00] text-white shadow-[0_6px_18px_-6px_rgba(255,107,0,0.4)]',
  },
};

interface CategoryGenreDropdownProps {
  selected: string[];
  onToggle: (category: string) => void;
  onClear: () => void;
  compact?: boolean;
  align?: 'left' | 'right';
}

export const CategoryGenreDropdown: React.FC<CategoryGenreDropdownProps> = ({
  selected,
  onToggle,
  onClear,
  compact = false,
  align = 'left',
}) => {
  const [open, setOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => searchInputRef.current?.focus(), 20);

    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const filteredCategories = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return SEARCH_CATEGORIES;
    return SEARCH_CATEGORIES.filter((cat) => cat.toLowerCase().includes(q));
  }, [filterText]);

  const buttonLabel =
    selected.length === 0
      ? 'Category / Genre'
      : selected.length === 1
        ? selected[0]
        : `${selected[0]} +${selected.length - 1}`;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label="Filter by anime category or genre"
        className={`w-full inline-flex items-center justify-between gap-2 rounded-xl border transition-all text-left active:scale-[0.99] ${
          compact ? 'h-8 px-2.5 text-xs font-semibold' : 'h-10 px-3 text-sm font-medium'
        } ${
          selected.length > 0
            ? 'bg-[#FF6B00]/16 border-[#FF6B00]/55 text-orange-100 hover:bg-[#FF6B00]/22 shadow-[0_0_18px_-6px_rgba(255,107,0,0.4)]'
            : 'bg-[#14141A] border-white/[0.15] text-[#F7F7FA] hover:border-[#FF6B00]/50'
        }`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <Tag className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-[#FF6B00] shrink-0`} />
          <span className="truncate">{buttonLabel}</span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          {selected.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-[#FF6B00]/30 text-orange-100 font-mono text-[10px] font-bold tabular-nums">
              {selected.length}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#848499] transition-transform ${open ? 'rotate-180 text-[#FF8533]' : ''}`}
          />
        </span>
      </button>

      {open && (
        <div
          className={`ani-modal-enter absolute z-40 mt-2 w-72 sm:w-80 rounded-2xl border border-[#FF6B00]/35 bg-[#181820] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.88)] overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {/* Search input inside dropdown */}
          <div className="p-2.5 border-b border-white/[0.09] bg-[#14141A]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#848499] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Search genres or Isekai..."
                aria-label="Search genre list"
                className="ani-input w-full h-8 pl-8 pr-7 rounded-lg text-xs placeholder:text-[#848499]"
              />
              {filterText && (
                <button
                  type="button"
                  onClick={() => setFilterText('')}
                  aria-label="Clear genre search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#848499] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Multi-select list */}
          <div
            role="listbox"
            aria-multiselectable="true"
            className="max-h-64 overflow-y-auto p-2 grid grid-cols-2 gap-1"
          >
            {filteredCategories.length === 0 ? (
              <div className="col-span-2 py-5 text-center text-xs text-[#848499]">
                No category matches “{filterText.trim()}”
              </div>
            ) : (
              filteredCategories.map((category) => {
                const isSelected = selected.includes(category);
                const colors = CATEGORY_COLOR_MAP[category];
                const isTag = isTagCategory(category);
                return (
                  <button
                    key={category}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => onToggle(category)}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-all text-left ${
                      isSelected
                        ? 'bg-[#FF6B00]/18 border border-[#FF6B00]/50 text-white'
                        : 'bg-[#20202A]/80 hover:bg-[#292936] border border-transparent text-[#D4D4E0]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${colors?.dot ?? 'bg-[#FF6B00]'}`}
                      />
                      <span className="truncate">{category}</span>
                      {isTag && (
                        <span className="text-[9px] uppercase tracking-wide text-[#22D3EE] font-mono shrink-0">
                          Tag
                        </span>
                      )}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#FF8533] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>

          {/* Footer actions */}
          <div className="px-3 py-2 border-t border-white/[0.09] bg-[#14141A] flex items-center justify-between gap-2 text-xs">
            <span className="text-[#848499] tabular-nums">
              {selected.length === 0
                ? 'Select one or more'
                : `${selected.length} selected`}
            </span>
            <div className="flex items-center gap-2">
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={onClear}
                  className="text-pink-300 hover:text-pink-200 font-semibold transition-colors"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="ani-btn-primary px-3 py-1 rounded-lg text-xs"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface SelectedGenreChipsProps {
  selected: string[];
  onRemove: (category: string) => void;
  onClearAll?: () => void;
  clearLabel?: string;
}

export const SelectedGenreChips: React.FC<SelectedGenreChipsProps> = ({
  selected,
  onRemove,
  onClearAll,
  clearLabel = 'Clear categories',
}) => {
  if (selected.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Selected anime categories">
      {selected.map((category) => {
        const colors = CATEGORY_COLOR_MAP[category];
        return (
          <span
            key={category}
            className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg border text-xs font-semibold ${
              colors?.chip ?? 'bg-[#FF6B00]/18 border-[#FF6B00]/45 text-orange-100'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${colors?.dot ?? 'bg-[#FF6B00]'}`} />
            {category}
            <button
              type="button"
              onClick={() => onRemove(category)}
              aria-label={`Remove ${category} filter`}
              className="p-0.5 rounded hover:bg-white/15 text-current transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        );
      })}
      {onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="px-2 py-1 text-xs font-semibold text-[#848499] hover:text-pink-300 transition-colors"
        >
          {clearLabel}
        </button>
      )}
    </div>
  );
};
