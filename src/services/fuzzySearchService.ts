import Fuse from 'fuse.js';
import {
  AnimeMedia,
  ContentFilterMode,
  DiscoverFilterState,
  getDisplayTitle,
  splitCategoriesIntoGenresAndTags,
} from '../types/anime';
import {
  dedupeMedia,
  fetchPopularCandidatePool,
  getCandidateMediaPool,
  quickSearchAnime,
  searchAndFilterAnime,
} from './anilistApi';

export type FuzzyMatchType = 'exact' | 'alias' | 'partial' | 'fuzzy';

export interface FuzzySearchMatch {
  anime: AnimeMedia;
  score: number; // 0..1 higher is stronger relevance
  matchType: FuzzyMatchType;
  matchedLabel: string | null; // e.g. matched synonym or romaji title if different from display title
}

export interface IntelligentSearchResult {
  matches: FuzzySearchMatch[];
  usedFuzzyFallback: boolean;
  suggestedTitle: string | null;
  didYouMean: AnimeMedia[];
  exactCount: number;
}

export interface HighlightSegment {
  text: string;
  highlight: boolean;
}

// --- Text Normalization & Character-Level Distance ---

export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]+/g, ' ')
    .trim();
}

export function compactSearchText(input: string): string {
  return normalizeSearchText(input).replace(/\s+/g, '');
}

export function collapseRepeatedChars(input: string): string {
  return input.replace(/(.)\1+/g, '$1');
}

/**
 * Optimal String Alignment / Damerau-Levenshtein distance
 * Handles missing letters, extra letters, substitutions, and swapped adjacent letters.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1, // deletion
        dp[i][j - 1] + 1, // insertion
        dp[i - 1][j - 1] + cost // substitution
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1); // transposition
      }
    }
  }
  return dp[m][n];
}

function similarityRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  // Quick length-difference short-circuit
  if (Math.abs(a.length - b.length) / maxLen > 0.55) return 0;
  const dist = damerauLevenshtein(a, b);
  return Math.max(0, 1 - dist / maxLen);
}

// --- Client-Side Filter Compatibility (Genres + Real AniList Tags + Metadata) ---

export function matchesFiltersClientSide(
  anime: AnimeMedia,
  filters: Partial<DiscoverFilterState> & { contentFilter: ContentFilterMode }
): boolean {
  if (anime.isAdult) return false;
  const excluded = filters.contentFilter === 'safe' ? ['Hentai', 'Ecchi'] : ['Hentai'];
  if (anime.genres.some((g) => excluded.includes(g))) return false;

  if (filters.genres && filters.genres.length > 0) {
    const { genres, tags } = splitCategoriesIntoGenresAndTags(filters.genres);
    if (genres.length > 0) {
      const animeGenreSet = new Set(anime.genres.map((g) => g.toLowerCase()));
      for (const reqGenre of genres) {
        if (!animeGenreSet.has(reqGenre.toLowerCase())) return false;
      }
    }
    if (tags.length > 0) {
      const animeTagSet = new Set(anime.tags.map((t) => t.name.toLowerCase()));
      for (const reqTag of tags) {
        if (!animeTagSet.has(reqTag.toLowerCase())) return false;
      }
    }
  }

  if (filters.year !== undefined && filters.year !== null) {
    if (anime.seasonYear !== filters.year) return false;
  }

  if (filters.season !== undefined && filters.season !== null) {
    if (anime.season !== filters.season) return false;
  }

  if (filters.status !== undefined && filters.status !== null) {
    if (anime.status !== filters.status) return false;
  }

  if (filters.format !== undefined && filters.format !== null) {
    if (anime.format !== filters.format) return false;
  }

  if (filters.minScore !== undefined && filters.minScore !== null) {
    if (!anime.averageScore || anime.averageScore < filters.minScore) return false;
  }

  return true;
}

// --- Candidate Indexing & Multi-Signal Fuzzy Scoring ---

interface IndexedCandidate {
  anime: AnimeMedia;
  english: string;
  romaji: string;
  native: string;
  synonyms: string[];
  compactTitles: string[];
  collapsedTitles: string[];
}

function buildIndexedCandidates(candidates: AnimeMedia[]): IndexedCandidate[] {
  return candidates.map((anime) => {
    const rawTitles = [
      anime.title.english ?? '',
      anime.title.romaji ?? '',
      anime.title.native ?? '',
      ...(anime.synonyms ?? []),
    ].filter((t) => t.trim().length > 0);

    const compactSet = new Set<string>();
    const collapsedSet = new Set<string>();
    for (const t of rawTitles) {
      const c = compactSearchText(t);
      if (c) {
        compactSet.add(c);
        collapsedSet.add(collapseRepeatedChars(c));
      }
    }

    return {
      anime,
      english: anime.title.english ?? '',
      romaji: anime.title.romaji ?? '',
      native: anime.title.native ?? '',
      synonyms: anime.synonyms ?? [],
      compactTitles: Array.from(compactSet),
      collapsedTitles: Array.from(collapsedSet),
    };
  });
}

function evaluateSingleTitleVariant(
  qNorm: string,
  qCompact: string,
  qCollapsed: string,
  qTokens: string[],
  rawCandidateTitle: string,
  isSynonym: boolean
): { score: number; matchType: FuzzyMatchType } {
  const cNorm = normalizeSearchText(rawCandidateTitle);
  if (!cNorm) return { score: 0, matchType: 'fuzzy' };
  const cCompact = cNorm.replace(/\s+/g, '');
  const cCollapsed = collapseRepeatedChars(cCompact);

  // 1. Exact full match
  if (cNorm === qNorm) {
    return { score: isSynonym ? 0.97 : 1.0, matchType: isSynonym ? 'alias' : 'exact' };
  }

  // 2. Exact spaceless match (e.g. "sololeveling" === "sololeveling")
  if (cCompact === qCompact) {
    return { score: isSynonym ? 0.95 : 0.96, matchType: isSynonym ? 'alias' : 'partial' };
  }

  // 3. Exact repeat-collapsed match (e.g. "overloooord" === "overlord")
  if (qCompact.length >= 4 && cCollapsed === qCollapsed) {
    return { score: isSynonym ? 0.91 : 0.93, matchType: 'fuzzy' };
  }

  // 4. Prefix match (strong autocomplete relevance)
  if (cNorm.startsWith(qNorm) || (qCompact.length >= 3 && cCompact.startsWith(qCompact))) {
    const lengthCoverage = Math.min(1, qCompact.length / Math.max(cCompact.length, 1));
    const bonus = lengthCoverage * 0.04;
    return {
      score: (isSynonym ? 0.88 : 0.9) + bonus,
      matchType: isSynonym ? 'alias' : 'partial',
    };
  }

  // 5. Substring match on normalized or spaceless text
  if (qNorm.length >= 3 && (cNorm.includes(qNorm) || cCompact.includes(qCompact))) {
    const coverage = Math.min(1, qCompact.length / Math.max(cCompact.length, 1));
    return {
      score: (isSynonym ? 0.82 : 0.85) + coverage * 0.04,
      matchType: isSynonym ? 'alias' : 'partial',
    };
  }

  // 6. Multi-word token matching (handles typos per word AND swapped word order like "Slayer Demon")
  const cTokens = cNorm.split(' ').filter(Boolean);
  if (qTokens.length >= 2 && cTokens.length >= 1) {
    let tokenSum = 0;
    let strongMatches = 0;
    for (const qt of qTokens) {
      let bestTokenSim = 0;
      const qtCollapsed = collapseRepeatedChars(qt);
      for (const ct of cTokens) {
        if (ct === qt) {
          bestTokenSim = 1;
          break;
        }
        if (qt.length >= 3 && ct.startsWith(qt)) {
          bestTokenSim = Math.max(bestTokenSim, 0.92);
        } else {
          const directSim = similarityRatio(qt, ct);
          const collapsedSim =
            qtCollapsed.length >= 3 ? similarityRatio(qtCollapsed, collapseRepeatedChars(ct)) * 0.97 : 0;
          bestTokenSim = Math.max(bestTokenSim, directSim, collapsedSim);
        }
      }
      if (bestTokenSim >= 0.66) strongMatches += 1;
      tokenSum += bestTokenSim;
    }

    const avgTokenSim = tokenSum / qTokens.length;
    if (strongMatches === qTokens.length && avgTokenSim >= 0.72) {
      // Scale into 0.72..0.90 range
      return {
        score: Math.min(0.9, 0.56 + avgTokenSim * 0.34),
        matchType: avgTokenSim >= 0.98 ? (isSynonym ? 'alias' : 'partial') : 'fuzzy',
      };
    }
    // Also handle multi-word query missing a space or matching a contiguous slice of candidate
    if (strongMatches >= Math.ceil(qTokens.length * 0.75) && avgTokenSim >= 0.7) {
      return {
        score: Math.min(0.84, 0.48 + avgTokenSim * 0.34),
        matchType: 'fuzzy',
      };
    }
  }

  // 7. Full-string & spaceless character-level similarity (handles "Overlrd" -> "Overlord", "JujutsuKisen")
  const fullCompactSim = similarityRatio(qCompact, cCompact);
  const collapsedCompactSim =
    qCollapsed.length >= 4 ? similarityRatio(qCollapsed, cCollapsed) * 0.96 : 0;
  let bestCharSim = Math.max(fullCompactSim, collapsedCompactSim);

  // Also compare single-token query against each individual title word (e.g. "Overlrd" vs "Overlord II", "Frierne" vs "Frieren: Beyond Journey's End")
  if (qTokens.length === 1 && qCompact.length >= 4) {
    for (const ct of cTokens) {
      if (ct.length < 3) continue;
      const wordSim = similarityRatio(qCompact, ct);
      const wordCollapsedSim = similarityRatio(qCollapsed, collapseRepeatedChars(ct)) * 0.96;
      // Slightly discount matching just 1 word of a very long title unless it's a near-exact match
      const wordWeight = cTokens.length === 1 ? 1 : 0.94;
      bestCharSim = Math.max(bestCharSim, Math.max(wordSim, wordCollapsedSim) * wordWeight);
    }
  }

  // Also check sliding window of candidate tokens for multi-word query inside a longer title (e.g. "Demon Slayr" inside "Demon Slayer: Kimetsu no Yaiba")
  if (qCompact.length >= 5 && cTokens.length > qTokens.length) {
    const windowSize = Math.max(1, qTokens.length);
    for (let i = 0; i <= cTokens.length - windowSize; i++) {
      const sliceCompact = cTokens.slice(i, i + windowSize).join('');
      const sliceSim = similarityRatio(qCompact, sliceCompact) * 0.96;
      const sliceCollapsedSim =
        similarityRatio(qCollapsed, collapseRepeatedChars(sliceCompact)) * 0.93;
      bestCharSim = Math.max(bestCharSim, sliceSim, sliceCollapsedSim);
    }
  }

  if (bestCharSim >= 0.68) {
    return {
      score: Math.min(0.89, bestCharSim * 0.92),
      matchType: 'fuzzy',
    };
  }

  return { score: 0, matchType: 'fuzzy' };
}

/**
 * Ranks a list of real AniList AnimeMedia candidates against a user query using both
 * Fuse.js fuzzy matching and deterministic character-level + token + alias scoring.
 */
export function rankFuzzyCandidates(
  query: string,
  candidates: AnimeMedia[],
  limit = 20
): FuzzySearchMatch[] {
  const trimmed = query.trim();
  if (!trimmed || candidates.length === 0) return [];

  const qNorm = normalizeSearchText(trimmed);
  const qCompact = compactSearchText(trimmed);
  const qCollapsed = collapseRepeatedChars(qCompact);
  const qTokens = qNorm.split(' ').filter(Boolean);
  if (!qCompact) return [];

  const uniqueCandidates = dedupeMedia(candidates);
  const indexed = buildIndexedCandidates(uniqueCandidates);

  // Run Fuse.js for fast fuzzy recall across English, Romaji, Native, Synonyms, and Compact titles
  const fuse = new Fuse(indexed, {
    includeScore: true,
    ignoreLocation: true,
    threshold: 0.4,
    minMatchCharLength: Math.min(2, qCompact.length),
    keys: [
      { name: 'english', weight: 0.35 },
      { name: 'romaji', weight: 0.3 },
      { name: 'synonyms', weight: 0.2 },
      { name: 'native', weight: 0.15 },
      { name: 'compactTitles', weight: 0.25 },
      { name: 'collapsedTitles', weight: 0.15 },
    ],
  });

  const fuseScoreById = new Map<number, number>();
  for (const res of fuse.search(trimmed)) {
    const similarity = 1 - (res.score ?? 1);
    fuseScoreById.set(res.item.anime.id, similarity);
  }
  if (qCompact !== trimmed.toLowerCase()) {
    for (const res of fuse.search(qCompact)) {
      const similarity = 1 - (res.score ?? 1);
      const prev = fuseScoreById.get(res.item.anime.id) ?? 0;
      if (similarity > prev) fuseScoreById.set(res.item.anime.id, similarity);
    }
  }

  const minThreshold = qCompact.length <= 3 ? 0.68 : 0.6;
  const scored: FuzzySearchMatch[] = [];

  for (const anime of uniqueCandidates) {
    const displayTitle = getDisplayTitle(anime.title);
    const titleVariants: { text: string; isSynonym: boolean }[] = [];

    if (anime.title.english) titleVariants.push({ text: anime.title.english, isSynonym: false });
    if (anime.title.romaji && anime.title.romaji !== anime.title.english) {
      titleVariants.push({ text: anime.title.romaji, isSynonym: false });
    }
    if (anime.title.native) titleVariants.push({ text: anime.title.native, isSynonym: false });
    for (const syn of anime.synonyms ?? []) {
      titleVariants.push({ text: syn, isSynonym: true });
    }

    let bestScore = 0;
    let bestType: FuzzyMatchType = 'fuzzy';
    let bestLabel: string | null = null;

    for (const variant of titleVariants) {
      const evalRes = evaluateSingleTitleVariant(
        qNorm,
        qCompact,
        qCollapsed,
        qTokens,
        variant.text,
        variant.isSynonym
      );
      if (evalRes.score > bestScore) {
        bestScore = evalRes.score;
        bestType = evalRes.matchType;
        bestLabel =
          variant.text.toLowerCase() !== displayTitle.toLowerCase() ? variant.text : null;
      }
    }

    // Blend in Fuse.js confidence ONLY when deterministic check shows at least modest character proximity
    // or Fuse itself is very confident, preventing noisy unrelated matches.
    const fuseSim = fuseScoreById.get(anime.id) ?? 0;
    if (bestScore === 0 && fuseSim >= 0.72) {
      bestScore = fuseSim * 0.8;
      bestType = 'fuzzy';
    } else if (bestScore > 0 && fuseSim > 0) {
      bestScore = Math.min(1, bestScore + fuseSim * 0.03);
    }

    if (bestScore >= minThreshold) {
      // Small popularity tie-breaker (up to +0.028) so flagship series outrank obscure specials
      const popBonus = Math.min(0.028, Math.log10(Math.max(10, anime.popularity)) / 220);
      scored.push({
        anime,
        score: Math.min(1.03, bestScore + popBonus),
        matchType: bestType,
        matchedLabel: bestLabel,
      });
    }
  }

  scored.sort((a, b) => {
    // Exact / alias / partial above pure fuzzy unless fuzzy is much closer
    if (Math.abs(b.score - a.score) > 0.015) return b.score - a.score;
    return (b.anime.popularity ?? 0) - (a.anime.popularity ?? 0);
  });

  return scored.slice(0, limit);
}

/**
 * Generates up to 1 smart fallback probe query for AniList when exact search returns 0/few
 * results and the cached popular pool didn't produce a strong match.
 */
function buildControlledFallbackProbe(query: string): string | null {
  const norm = normalizeSearchText(query);
  if (!norm) return null;
  const words = norm.split(' ').filter((w) => w.length >= 2);
  if (words.length >= 2) {
    // Pick the longest meaningful word (usually the anchor word, e.g. "jujutsu" in "jujutsu kisen")
    const sorted = [...words].sort((a, b) => b.length - a.length);
    return sorted[0];
  }
  const single = words[0] ?? norm;
  if (single.length >= 5) {
    return single.slice(0, Math.min(4, single.length - 1));
  }
  return null;
}

/**
 * Full intelligent anime search combining:
 * 1. Live AniList search (with genres & real tags like Isekai)
 * 2. Cached top-200 real AniList candidate pool + session-discovered anime
 * 3. Controlled single fallback token probe for long-tail typos
 * 4. Fuse.js + character-level Levenshtein + alias + spaceless + word-order ranking
 */
export async function intelligentAnimeSearch(options: {
  query: string;
  contentFilter: ContentFilterMode;
  categories?: string[];
  filters?: Partial<DiscoverFilterState>;
  limit?: number;
  signal?: AbortSignal;
}): Promise<IntelligentSearchResult> {
  const { query, contentFilter, categories = [], filters, limit = 10, signal } = options;
  const trimmed = query.trim();
  const activeCategories = filters?.genres ?? categories;

  const effectiveFilters: Partial<DiscoverFilterState> & { contentFilter: ContentFilterMode } = {
    ...filters,
    genres: activeCategories,
    contentFilter,
  };

  // If no search text, just return category-filtered live results
  if (!trimmed) {
    if (activeCategories.length === 0) {
      return {
        matches: [],
        usedFuzzyFallback: false,
        suggestedTitle: null,
        didYouMean: [],
        exactCount: 0,
      };
    }
    const catResults = await quickSearchAnime('', contentFilter, signal, activeCategories);
    return {
      matches: catResults.slice(0, limit).map((anime) => ({
        anime,
        score: 1,
        matchType: 'exact',
        matchedLabel: null,
      })),
      usedFuzzyFallback: false,
      suggestedTitle: null,
      didYouMean: [],
      exactCount: catResults.length,
    };
  }

  // Step 1: Run live AniList search + ensure cached popular pool is hydrated in parallel
  const [liveExact, popularPool] = await Promise.all([
    filters
      ? searchAndFilterAnime(
          {
            search: trimmed,
            genres: activeCategories,
            year: filters.year ?? null,
            season: filters.season ?? null,
            status: filters.status ?? null,
            format: filters.format ?? null,
            minScore: filters.minScore ?? null,
            sort: filters.sort ?? 'POPULARITY_DESC',
            contentFilter,
          },
          1,
          Math.max(12, limit),
          signal
        )
          .then((r) => r.items)
          .catch((err) => {
            if ((err as Error)?.name === 'AbortError') throw err;
            return [] as AnimeMedia[];
          })
      : quickSearchAnime(trimmed, contentFilter, signal, activeCategories).catch((err) => {
          if ((err as Error)?.name === 'AbortError') throw err;
          return [] as AnimeMedia[];
        }),
    fetchPopularCandidatePool(contentFilter, signal).catch((err) => {
      if ((err as Error)?.name === 'AbortError') throw err;
      return getCandidateMediaPool();
    }),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Merge all real candidates (live results + cached popular pool + any other fetched anime)
  const allRealCandidates = dedupeMedia([
    ...liveExact,
    ...popularPool,
    ...getCandidateMediaPool(),
  ]);

  // Filter candidate pool by ALL active user filters (genres, Isekai tag, year, season, status, format, rating)
  const filteredPool = allRealCandidates.filter((anime) =>
    matchesFiltersClientSide(anime, effectiveFilters)
  );

  // Rank filtered candidates
  let ranked = rankFuzzyCandidates(trimmed, filteredPool, limit);

  // Step 2: If live exact returned nothing AND local pool didn't find a strong match,
  // run ONE controlled fallback probe on AniList for long-tail anime typos (e.g. "Baccno" -> probe "Bacc")
  const topScore = ranked[0]?.score ?? 0;
  if (liveExact.length === 0 && topScore < 0.78) {
    const probeTerm = buildControlledFallbackProbe(trimmed);
    if (probeTerm && probeTerm.toLowerCase() !== trimmed.toLowerCase()) {
      try {
        const probeItems = await quickSearchAnime(probeTerm, contentFilter, signal, activeCategories);
        if (probeItems.length > 0) {
          const expandedFiltered = dedupeMedia([...filteredPool, ...probeItems]).filter((anime) =>
            matchesFiltersClientSide(anime, effectiveFilters)
          );
          ranked = rankFuzzyCandidates(trimmed, expandedFiltered, limit);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        // Ignore non-fatal fallback probe error
      }
    }
  }

  // Also ensure any liveExact matches that AniList explicitly returned for the exact query aren't lost
  // (e.g. Japanese kanji search or obscure synonym AniList knows internally)
  const rankedIds = new Set(ranked.map((r) => r.anime.id));
  const extraLiveExact: FuzzySearchMatch[] = [];
  for (const item of liveExact) {
    if (!rankedIds.has(item.id) && matchesFiltersClientSide(item, effectiveFilters)) {
      extraLiveExact.push({
        anime: item,
        score: 0.72,
        matchType: 'partial',
        matchedLabel: null,
      });
    }
  }

  const finalMatches = [...ranked, ...extraLiveExact].slice(0, limit);

  // Detect whether we relied on typo-tolerant fuzzy correction
  const usedFuzzyFallback =
    liveExact.length === 0 && finalMatches.length > 0;

  // Build "Did you mean...?" suggestions:
  // - If exact returned 0 and fuzzy found filtered matches, suggest top 3
  // - If even filtered matches are 0 (e.g. typo + strict year/genre), check unfiltered pool for "Did you mean...?"
  let didYouMean: AnimeMedia[] = [];
  if (liveExact.length === 0) {
    if (finalMatches.length > 0) {
      didYouMean = finalMatches.slice(0, 3).map((m) => m.anime);
    } else {
      const unfilteredRanked = rankFuzzyCandidates(trimmed, allRealCandidates, 4);
      didYouMean = unfilteredRanked.map((m) => m.anime);
    }
  } else if (finalMatches[0]?.matchType === 'fuzzy') {
    didYouMean = finalMatches.slice(0, 3).map((m) => m.anime);
  }

  const suggestedTitle =
    didYouMean.length > 0 ? getDisplayTitle(didYouMean[0].title) : null;

  return {
    matches: finalMatches,
    usedFuzzyFallback,
    suggestedTitle,
    didYouMean,
    exactCount: liveExact.length,
  };
}

/**
 * Safely splits a title into highlighted and non-highlighted segments for React rendering
 * (never uses dangerouslySetInnerHTML).
 */
export function getHighlightSegments(text: string, query: string): HighlightSegment[] {
  const trimmed = query.trim();
  if (!trimmed || !text) return [{ text, highlight: false }];

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();

  // Direct substring match first
  const directIdx = lowerText.indexOf(lowerQuery);
  if (directIdx !== -1) {
    const out: HighlightSegment[] = [];
    if (directIdx > 0) out.push({ text: text.slice(0, directIdx), highlight: false });
    out.push({ text: text.slice(directIdx, directIdx + trimmed.length), highlight: true });
    if (directIdx + trimmed.length < text.length) {
      out.push({ text: text.slice(directIdx + trimmed.length), highlight: false });
    }
    return out;
  }

  // Token-based highlight (including fuzzy prefix tokens >= 3 chars)
  const tokens = normalizeSearchText(trimmed)
    .split(' ')
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return [{ text, highlight: false }];

  const ranges: [number, number][] = [];
  for (const token of tokens) {
    let idx = lowerText.indexOf(token);
    if (idx !== -1) {
      ranges.push([idx, idx + token.length]);
    } else if (token.length >= 4) {
      // Highlight matching 3-char prefix for misspelled words like "Slayr" -> "Sla" or "Overlrd" -> "Over"
      const prefix = token.slice(0, Math.min(4, token.length - 1));
      idx = lowerText.indexOf(prefix);
      if (idx !== -1) {
        ranges.push([idx, idx + prefix.length]);
      }
    }
  }

  if (ranges.length === 0) return [{ text, highlight: false }];

  // Merge overlapping highlight ranges
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    if (ranges[i][0] <= prev[1]) {
      prev[1] = Math.max(prev[1], ranges[i][1]);
    } else {
      merged.push(ranges[i]);
    }
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), highlight: false });
    segments.push({ text: text.slice(start, end), highlight: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), highlight: false });

  return segments;
}
