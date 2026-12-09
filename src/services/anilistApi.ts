import {
  AniListFormat,
  AniListSeason,
  AniListStatus,
  AnimeCharacterSummary,
  AnimeDetail,
  AnimeMedia,
  AnimeRelationItem,
  ContentFilterMode,
  DiscoverFilterState,
  PaginatedAnimeResult,
  splitCategoriesIntoGenresAndTags,
} from '../types/anime';
import { trackCacheHit, trackCacheMiss } from './resourceMonitor';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CANDIDATE_POOL_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SESSION_CACHE_PREFIX = 'aniverse:anilist:v2:';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();
const candidateMediaMap = new Map<number, AnimeMedia>();

export function ingestCandidateMedia(list: AnimeMedia[]): void {
  for (const item of list) {
    if (!item || item.isAdult) continue;
    const existing = candidateMediaMap.get(item.id);
    // Keep richer metadata (e.g. one with description/tags) if already present
    if (!existing || (item.tags.length > existing.tags.length) || (!existing.description && item.description)) {
      candidateMediaMap.set(item.id, item);
    }
  }
}

export function getCandidateMediaPool(): AnimeMedia[] {
  return Array.from(candidateMediaMap.values());
}

export class AniListApiError extends Error {
  status?: number;
  isRateLimited: boolean;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AniListApiError';
    this.status = status;
    this.isRateLimited = status === 429;
  }
}

function getCached<T>(key: string): T | null {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.data as T;
  }
  if (mem) memoryCache.delete(key);

  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(SESSION_CACHE_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEntry<T>;
        if (parsed.expiresAt > now) {
          memoryCache.set(key, parsed);
          return parsed.data;
        }
        window.sessionStorage.removeItem(SESSION_CACHE_PREFIX + key);
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }
  return null;
}

function setCached<T>(key: string, data: T, ttlMs = CACHE_TTL_MS): void {
  const entry: CacheEntry<T> = { data, expiresAt: Date.now() + ttlMs };
  memoryCache.set(key, entry);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(SESSION_CACHE_PREFIX + key, JSON.stringify(entry));
    } catch {
      // Ignore storage quota errors
    }
  }
}

async function queryAniList<T>(
  query: string,
  variables: Record<string, unknown>,
  cacheKey?: string,
  signal?: AbortSignal
): Promise<T> {
  if (cacheKey) {
    const hit = getCached<T>(cacheKey);
    if (hit !== null) {
      trackCacheHit();
      return hit;
    }

    const existingPromise = inflightRequests.get(cacheKey);
    if (existingPromise) {
      return existingPromise as Promise<T>;
    }
    trackCacheMiss();
  }

  const execute = async (attempt = 0): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      throw new AniListApiError(
        'Could not reach AniList servers. Please check your connection and try again.'
      );
    }

    if (response.status === 429) {
      if (attempt < 2) {
        const retryHeader = Number(response.headers.get('Retry-After') || '2');
        const waitMs = Math.min(4000, Math.max(1000, retryHeader * 1000));
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        return execute(attempt + 1);
      }
      throw new AniListApiError(
        'AniList API rate limit reached. Please wait a few seconds and retry.',
        429
      );
    }

    if (!response.ok) {
      throw new AniListApiError(
        `AniList API returned an error (HTTP ${response.status}). Please try again.`,
        response.status
      );
    }

    const json = (await response.json()) as {
      data?: T;
      errors?: { message: string; status?: number }[];
    };

    if (json.errors && json.errors.length > 0 && !json.data) {
      throw new AniListApiError(json.errors[0].message, json.errors[0].status);
    }

    if (!json.data) {
      throw new AniListApiError('AniList returned an empty response.');
    }

    if (cacheKey) {
      setCached(cacheKey, json.data);
    }
    return json.data;
  };

  const promise = execute().finally(() => {
    if (cacheKey) inflightRequests.delete(cacheKey);
  });

  if (cacheKey) {
    inflightRequests.set(cacheKey, promise);
  }

  return promise;
}

// GraphQL reusable media fragment
const MEDIA_CARD_FIELDS = `
  id
  title {
    english
    romaji
    native
  }
  synonyms
  coverImage {
    extraLarge
    large
    medium
    color
  }
  bannerImage
  description(asHtml: false)
  genres
  tags {
    id
    name
    rank
    isMediaSpoiler
    isAdult
  }
  averageScore
  meanScore
  popularity
  favourites
  seasonYear
  season
  startDate {
    year
    month
    day
  }
  endDate {
    year
    month
    day
  }
  status
  episodes
  duration
  format
  isAdult
  studios {
    edges {
      isMain
      node {
        id
        name
        isAnimationStudio
      }
    }
  }
  trailer {
    id
    site
    thumbnail
  }
  nextAiringEpisode {
    airingAt
    episode
  }
`;

// Raw API node normalization
interface RawStudioEdge {
  isMain: boolean;
  node: {
    id: number;
    name: string;
    isAnimationStudio: boolean;
  };
}

interface RawMediaNode {
  id: number;
  title: { english: string | null; romaji: string; native: string | null };
  synonyms?: string[];
  coverImage: {
    extraLarge: string | null;
    large: string | null;
    medium: string | null;
    color: string | null;
  };
  bannerImage: string | null;
  description: string | null;
  genres: string[];
  tags?: { id: number; name: string; rank: number; isMediaSpoiler: boolean; isAdult: boolean }[];
  averageScore: number | null;
  meanScore: number | null;
  popularity: number;
  favourites: number;
  seasonYear: number | null;
  season: AniListSeason | null;
  startDate: { year: number | null; month: number | null; day: number | null } | null;
  endDate: { year: number | null; month: number | null; day: number | null } | null;
  status: AniListStatus | null;
  episodes: number | null;
  duration: number | null;
  format: AniListFormat | null;
  isAdult: boolean;
  studios?: { edges: RawStudioEdge[] };
  trailer?: { id: string; site: string; thumbnail: string | null } | null;
  nextAiringEpisode?: { airingAt: number; episode: number } | null;
}

function normalizeMedia(raw: RawMediaNode): AnimeMedia {
  const studios = (raw.studios?.edges ?? []).map((edge) => ({
    id: edge.node.id,
    name: edge.node.name,
    isAnimationStudio: edge.node.isAnimationStudio,
    isMain: edge.isMain,
  }));

  const safeTags = (raw.tags ?? []).filter((t) => !t.isAdult && !t.isMediaSpoiler);

  return {
    id: raw.id,
    title: {
      english: raw.title?.english ?? null,
      romaji: raw.title?.romaji ?? raw.title?.english ?? 'Untitled',
      native: raw.title?.native ?? null,
    },
    synonyms: Array.isArray(raw.synonyms)
      ? raw.synonyms.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    coverImage: {
      extraLarge: raw.coverImage?.extraLarge ?? null,
      large: raw.coverImage?.large ?? null,
      medium: raw.coverImage?.medium ?? null,
      color: raw.coverImage?.color ?? null,
    },
    bannerImage: raw.bannerImage ?? null,
    description: raw.description ?? null,
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    tags: safeTags,
    averageScore: raw.averageScore ?? null,
    meanScore: raw.meanScore ?? null,
    popularity: raw.popularity ?? 0,
    favourites: raw.favourites ?? 0,
    seasonYear: raw.seasonYear ?? raw.startDate?.year ?? null,
    season: raw.season ?? null,
    startDate: raw.startDate ?? null,
    endDate: raw.endDate ?? null,
    status: raw.status ?? null,
    episodes: raw.episodes ?? null,
    duration: raw.duration ?? null,
    format: raw.format ?? null,
    isAdult: Boolean(raw.isAdult),
    studios,
    trailer: raw.trailer ?? null,
    nextAiringEpisode: raw.nextAiringEpisode ?? null,
  };
}

export function dedupeMedia(list: AnimeMedia[]): AnimeMedia[] {
  const seen = new Set<number>();
  const out: AnimeMedia[] = [];
  for (const item of list) {
    if (!item || seen.has(item.id) || item.isAdult) continue;
    seen.add(item.id);
    out.push(item);
  }
  ingestCandidateMedia(out);
  return out;
}

function getExcludedGenres(contentFilter: ContentFilterMode): string[] {
  return contentFilter === 'safe' ? ['Hentai', 'Ecchi'] : ['Hentai'];
}

export interface HomeSectionsData {
  trending: AnimeMedia[];
  popular: AnimeMedia[];
  highestRated: AnimeMedia[];
  airing: AnimeMedia[];
  upcoming: AnimeMedia[];
  recentlyReleased: AnimeMedia[];
  popularByGenre: AnimeMedia[];
  hiddenGems: AnimeMedia[];
  recommended: AnimeMedia[];
}

/**
 * Fetches all 9 Homepage sections in ONE single batched GraphQL query
 * so Homepage loads fast without hammering AniList rate limits.
 */
export async function fetchHomeSections(
  activeGenre: string,
  recommendedGenres: string[],
  contentFilter: ContentFilterMode
): Promise<HomeSectionsData> {
  const excludedGenres = getExcludedGenres(contentFilter);
  const recGenreKey = recommendedGenres.slice(0, 2).sort().join(',');
  const cacheKey = `home:${activeGenre}:${recGenreKey}:${contentFilter}`;

  const query = `
    query HomeBatch(
      $genre: String,
      $recGenres: [String],
      $genreNotIn: [String]
    ) {
      trending: Page(page: 1, perPage: 10) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [TRENDING_DESC, POPULARITY_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      popular: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [POPULARITY_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      highestRated: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, popularity_greater: 15000, sort: [SCORE_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      airing: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, status: RELEASING, sort: [TRENDING_DESC, POPULARITY_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      upcoming: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, status: NOT_YET_RELEASED, sort: [POPULARITY_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      recentlyReleased: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, status: FINISHED, popularity_greater: 4000, sort: [END_DATE_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      popularByGenre: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, genre: $genre, sort: [POPULARITY_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      hiddenGems: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, averageScore_greater: 78, popularity_greater: 4000, popularity_lesser: 65000, sort: [SCORE_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      recommended: Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, genre_in: $recGenres, averageScore_greater: 76, sort: [FAVOURITES_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
    }
  `;

  const variables: Record<string, unknown> = {
    genre: activeGenre,
    genreNotIn: excludedGenres,
    recGenres: recommendedGenres.length > 0 ? recommendedGenres.slice(0, 3) : undefined,
  };

  type BatchRes = Record<keyof HomeSectionsData, { media: RawMediaNode[] }>;
  const data = await queryAniList<BatchRes>(query, variables, cacheKey);

  return {
    trending: dedupeMedia((data.trending?.media ?? []).map(normalizeMedia)),
    popular: dedupeMedia((data.popular?.media ?? []).map(normalizeMedia)),
    highestRated: dedupeMedia((data.highestRated?.media ?? []).map(normalizeMedia)),
    airing: dedupeMedia((data.airing?.media ?? []).map(normalizeMedia)),
    upcoming: dedupeMedia((data.upcoming?.media ?? []).map(normalizeMedia)),
    recentlyReleased: dedupeMedia((data.recentlyReleased?.media ?? []).map(normalizeMedia)),
    popularByGenre: dedupeMedia((data.popularByGenre?.media ?? []).map(normalizeMedia)),
    hiddenGems: dedupeMedia((data.hiddenGems?.media ?? []).map(normalizeMedia)),
    recommended: dedupeMedia((data.recommended?.media ?? []).map(normalizeMedia)),
  };
}

/**
 * Fetches Popular Anime for a specific genre or real AniList tag category (e.g. Isekai) on the Homepage.
 */
export async function fetchPopularByGenre(
  category: string,
  contentFilter: ContentFilterMode
): Promise<AnimeMedia[]> {
  const excludedGenres = getExcludedGenres(contentFilter);
  const { genres, tags } = splitCategoriesIntoGenresAndTags([category]);
  const cacheKey = `genre-row:${category}:${contentFilter}`;

  const query = `
    query PopularByGenre($genreIn: [String], $tagIn: [String], $genreNotIn: [String]) {
      Page(page: 1, perPage: 8) {
        media(
          type: ANIME,
          isAdult: false,
          genre_in: $genreIn,
          tag_in: $tagIn,
          genre_not_in: $genreNotIn,
          sort: [POPULARITY_DESC, ID]
        ) {
          ${MEDIA_CARD_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniList<{ Page: { media: RawMediaNode[] } }>(
    query,
    {
      genreIn: genres.length > 0 ? genres : undefined,
      tagIn: tags.length > 0 ? tags : undefined,
      genreNotIn: excludedGenres,
    },
    cacheKey
  );

  return dedupeMedia((data.Page?.media ?? []).map(normalizeMedia));
}

function buildDeterministicSortOrder(sort: DiscoverFilterState['sort'], hasSearch: boolean): string[] {
  if (hasSearch && sort === 'POPULARITY_DESC') {
    return ['SEARCH_MATCH', 'POPULARITY_DESC', 'ID'];
  }
  switch (sort) {
    case 'POPULARITY_DESC':
      return ['POPULARITY_DESC', 'ID'];
    case 'SCORE_DESC':
      return ['SCORE_DESC', 'POPULARITY_DESC', 'ID'];
    case 'START_DATE_DESC':
      return ['START_DATE_DESC', 'POPULARITY_DESC', 'ID'];
    case 'END_DATE_DESC':
      return ['END_DATE_DESC', 'POPULARITY_DESC', 'ID'];
    case 'TRENDING_DESC':
      return ['TRENDING_DESC', 'POPULARITY_DESC', 'ID'];
    case 'FAVOURITES_DESC':
      return ['FAVOURITES_DESC', 'ID'];
    case 'ID_DESC':
      return ['ID_DESC'];
    case 'TITLE_ENGLISH':
      return ['TITLE_ENGLISH', 'ID'];
    case 'TITLE_ROMAJI':
      return ['TITLE_ROMAJI', 'ID'];
    default:
      return ['POPULARITY_DESC', 'ID'];
  }
}

/**
 * Advanced Discover & Search Query supporting server-side pagination (default 24/page),
 * deterministic API-level sorting, combinable genres, real AniList tags (e.g. Isekai),
 * year, season, status, format, and rating filters.
 */
export async function searchAndFilterAnime(
  filters: DiscoverFilterState,
  page = 1,
  perPage = 24,
  signal?: AbortSignal,
  idFilter?: { idIn?: number[]; idNotIn?: number[] }
): Promise<PaginatedAnimeResult> {
  const safePage = Math.max(1, Math.floor(page));
  const safePerPage = Math.min(50, Math.max(1, Math.floor(perPage)));
  const excludedGenres = getExcludedGenres(filters.contentFilter);
  const trimmedSearch = filters.search.trim();
  const { genres, tags } = splitCategoriesIntoGenresAndTags(filters.genres);

  // If caller explicitly filters by idIn and the list is empty, return empty page immediately
  if (idFilter?.idIn && idFilter.idIn.length === 0) {
    return {
      items: [],
      pageInfo: {
        total: 0,
        currentPage: safePage,
        lastPage: 1,
        hasNextPage: false,
        perPage: safePerPage,
      },
    };
  }

  const sortOrder = buildDeterministicSortOrder(filters.sort, Boolean(trimmedSearch));

  const variables: Record<string, unknown> = {
    page: safePage,
    perPage: safePerPage,
    search: trimmedSearch || undefined,
    genreIn: genres.length > 0 ? genres : undefined,
    tagIn: tags.length > 0 ? tags : undefined,
    genreNotIn: excludedGenres,
    seasonYear: filters.year ?? undefined,
    season: filters.season ?? undefined,
    status: filters.status ?? undefined,
    format: filters.format ?? undefined,
    averageScoreGreater: filters.minScore ?? undefined,
    idIn: idFilter?.idIn && idFilter.idIn.length > 0 ? [...idFilter.idIn].sort((a, b) => a - b) : undefined,
    idNotIn:
      idFilter?.idNotIn && idFilter.idNotIn.length > 0
        ? [...idFilter.idNotIn].sort((a, b) => a - b)
        : undefined,
    sort: sortOrder,
  };

  const cacheKey = `discover:v3:${JSON.stringify(variables)}`;

  const query = `
    query DiscoverAnime(
      $page: Int,
      $perPage: Int,
      $search: String,
      $genreIn: [String],
      $tagIn: [String],
      $genreNotIn: [String],
      $seasonYear: Int,
      $season: MediaSeason,
      $status: MediaStatus,
      $format: MediaFormat,
      $averageScoreGreater: Int,
      $idIn: [Int],
      $idNotIn: [Int],
      $sort: [MediaSort]
    ) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          total
          currentPage
          lastPage
          hasNextPage
          perPage
        }
        media(
          type: ANIME,
          isAdult: false,
          search: $search,
          genre_in: $genreIn,
          tag_in: $tagIn,
          genre_not_in: $genreNotIn,
          seasonYear: $seasonYear,
          season: $season,
          status: $status,
          format: $format,
          averageScore_greater: $averageScoreGreater,
          id_in: $idIn,
          id_not_in: $idNotIn,
          sort: $sort
        ) {
          ${MEDIA_CARD_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniList<{
    Page: {
      pageInfo?: {
        total?: number | null;
        currentPage?: number | null;
        lastPage?: number | null;
        hasNextPage?: boolean | null;
        perPage?: number | null;
      } | null;
      media: RawMediaNode[];
    };
  }>(query, variables, cacheKey, signal);

  const items = dedupeMedia((data.Page?.media ?? []).map(normalizeMedia));
  const rawInfo = data.Page?.pageInfo;
  const hasNextPage = Boolean(rawInfo?.hasNextPage);
  const currentPage = rawInfo?.currentPage ?? safePage;

  // AniList returns 5000 as an uncalculated placeholder estimate on many filtered/tag queries.
  // Never invent totals or expose unreachable lastPage jumps; trust `hasNextPage` as source of truth.
  const isSentinelEstimate = rawInfo?.total === 5000 && hasNextPage;

  const exactTotal = !hasNextPage
    ? (currentPage - 1) * safePerPage + items.length
    : !isSentinelEstimate && typeof rawInfo?.total === 'number' && rawInfo.total >= 0
      ? rawInfo.total
      : null;

  const exactLastPage = !hasNextPage
    ? currentPage
    : !isSentinelEstimate && typeof rawInfo?.lastPage === 'number' && rawInfo.lastPage >= 1
      ? Math.max(rawInfo.lastPage, currentPage + 1)
      : null;

  return {
    items,
    pageInfo: {
      total: exactTotal,
      currentPage,
      lastPage: exactLastPage,
      hasNextPage,
      perPage: rawInfo?.perPage ?? safePerPage,
    },
  };
}

/**
 * Lightweight instant search against AniList GraphQL API with optional genre/tag category filtering.
 */
export async function quickSearchAnime(
  search: string,
  contentFilter: ContentFilterMode,
  signal?: AbortSignal,
  categories: string[] = []
): Promise<AnimeMedia[]> {
  const trimmed = search.trim();
  const { genres, tags } = splitCategoriesIntoGenresAndTags(categories);
  if (!trimmed && genres.length === 0 && tags.length === 0) return [];

  const excludedGenres = getExcludedGenres(contentFilter);
  const sortKey = [...categories].sort().join(',');
  const cacheKey = `quick-search:${trimmed.toLowerCase()}:${sortKey}:${contentFilter}`;

  const query = `
    query QuickSearchAnime(
      $search: String,
      $genreIn: [String],
      $tagIn: [String],
      $genreNotIn: [String],
      $sort: [MediaSort]
    ) {
      Page(page: 1, perPage: 12) {
        media(
          type: ANIME,
          isAdult: false,
          search: $search,
          genre_in: $genreIn,
          tag_in: $tagIn,
          genre_not_in: $genreNotIn,
          sort: $sort
        ) {
          ${MEDIA_CARD_FIELDS}
        }
      }
    }
  `;

  const variables: Record<string, unknown> = {
    search: trimmed || undefined,
    genreIn: genres.length > 0 ? genres : undefined,
    tagIn: tags.length > 0 ? tags : undefined,
    genreNotIn: excludedGenres,
    sort: trimmed ? ['SEARCH_MATCH', 'POPULARITY_DESC'] : ['POPULARITY_DESC'],
  };

  const data = await queryAniList<{ Page: { media: RawMediaNode[] } }>(
    query,
    variables,
    cacheKey,
    signal
  );

  return dedupeMedia((data.Page?.media ?? []).map(normalizeMedia));
}

const CANDIDATE_POOL_FIELDS = `
  id
  title {
    english
    romaji
    native
  }
  synonyms
  coverImage {
    extraLarge
    large
    medium
    color
  }
  genres
  tags {
    id
    name
    rank
    isMediaSpoiler
    isAdult
  }
  averageScore
  meanScore
  popularity
  favourites
  seasonYear
  season
  status
  episodes
  duration
  format
  isAdult
`;

/**
 * Fetches a compact, cached candidate pool of the top 200 most popular real anime from AniList
 * in ONE single batched GraphQL request (30-min cache) for instant client-side typo tolerance.
 */
export async function fetchPopularCandidatePool(
  contentFilter: ContentFilterMode,
  signal?: AbortSignal
): Promise<AnimeMedia[]> {
  const excludedGenres = getExcludedGenres(contentFilter);
  const cacheKey = `candidate-pool-v2:${contentFilter}`;
  const cached = getCached<AnimeMedia[]>(cacheKey);
  if (cached) {
    ingestCandidateMedia(cached);
    return cached;
  }

  const query = `
    query CandidatePool($genreNotIn: [String]) {
      p1: Page(page: 1, perPage: 50) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [POPULARITY_DESC]) {
          ${CANDIDATE_POOL_FIELDS}
        }
      }
      p2: Page(page: 2, perPage: 50) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [POPULARITY_DESC]) {
          ${CANDIDATE_POOL_FIELDS}
        }
      }
      p3: Page(page: 3, perPage: 50) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [POPULARITY_DESC]) {
          ${CANDIDATE_POOL_FIELDS}
        }
      }
      p4: Page(page: 4, perPage: 50) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [POPULARITY_DESC]) {
          ${CANDIDATE_POOL_FIELDS}
        }
      }
    }
  `;

  type PoolRes = {
    p1: { media: RawMediaNode[] };
    p2: { media: RawMediaNode[] };
    p3: { media: RawMediaNode[] };
    p4: { media: RawMediaNode[] };
  };

  const data = await queryAniList<PoolRes>(query, { genreNotIn: excludedGenres }, undefined, signal);
  const merged = dedupeMedia(
    [
      ...(data.p1?.media ?? []),
      ...(data.p2?.media ?? []),
      ...(data.p3?.media ?? []),
      ...(data.p4?.media ?? []),
    ].map(normalizeMedia)
  );

  setCached(cacheKey, merged, CANDIDATE_POOL_TTL_MS);
  return merged;
}

/**
 * Full Anime Detail Query: titles, synopsis, cover/banner, genres/tags, studios/producers,
 * characters (with Japanese voice actors), related anime (sequels/prequels/etc.), recommendations, and trailer.
 */
export async function fetchAnimeDetailById(animeId: number): Promise<AnimeDetail> {
  const cacheKey = `detail:${animeId}`;

  const query = `
    query AnimeDetail($id: Int!) {
      Media(id: $id, type: ANIME) {
        ${MEDIA_CARD_FIELDS}
        characters(sort: [ROLE, FAVOURITES_DESC], page: 1, perPage: 12) {
          edges {
            role
            voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) {
              name {
                full
              }
              languageV2
            }
            node {
              id
              name {
                full
                native
              }
              image {
                large
                medium
              }
              favourites
            }
          }
        }
        relations {
          edges {
            relationType
            node {
              id
              type
              isAdult
              title {
                english
                romaji
                native
              }
              format
              status
              seasonYear
              averageScore
              coverImage {
                extraLarge
                large
                medium
                color
              }
            }
          }
        }
        recommendations(sort: [RATING_DESC], page: 1, perPage: 8) {
          nodes {
            mediaRecommendation {
              ${MEDIA_CARD_FIELDS}
            }
          }
        }
      }
    }
  `;

  interface RawDetailNode extends RawMediaNode {
    characters?: {
      edges: {
        role: string;
        voiceActors?: { name: { full: string }; languageV2: string }[];
        node: {
          id: number;
          name: { full: string; native: string | null };
          image: { large: string | null; medium: string | null };
          favourites: number;
        };
      }[];
    };
    relations?: {
      edges: {
        relationType: string;
        node: {
          id: number;
          type: string;
          isAdult: boolean;
          title: { english: string | null; romaji: string; native: string | null };
          format: AniListFormat | null;
          status: AniListStatus | null;
          seasonYear: number | null;
          averageScore: number | null;
          coverImage: {
            extraLarge: string | null;
            large: string | null;
            medium: string | null;
            color: string | null;
          };
        };
      }[];
    };
    recommendations?: {
      nodes: {
        mediaRecommendation: RawMediaNode | null;
      }[];
    };
  }

  const data = await queryAniList<{ Media: RawDetailNode | null }>(
    query,
    { id: animeId },
    cacheKey
  );

  if (!data.Media) {
    throw new AniListApiError('Anime title could not be found on AniList.', 404);
  }

  const base = normalizeMedia(data.Media);
  const displayTitle = base.title.english || base.title.romaji;

  const characters: AnimeCharacterSummary[] = (data.Media.characters?.edges ?? []).map((edge) => ({
    id: edge.node.id,
    name: {
      full: edge.node.name?.full ?? 'Unknown Character',
      native: edge.node.name?.native ?? null,
    },
    image: {
      large: edge.node.image?.large ?? null,
      medium: edge.node.image?.medium ?? null,
    },
    role: edge.role,
    favourites: edge.node.favourites ?? 0,
    animeId: base.id,
    animeTitle: displayTitle,
    voiceActor: edge.voiceActors?.[0]
      ? {
          name: edge.voiceActors[0].name.full,
          language: edge.voiceActors[0].languageV2 || 'Japanese',
        }
      : null,
  }));

  const relationSeen = new Set<number>();
  const relations: AnimeRelationItem[] = (data.Media.relations?.edges ?? [])
    .filter((edge) => edge.node && edge.node.type === 'ANIME' && !edge.node.isAdult)
    .filter((edge) => {
      if (relationSeen.has(edge.node.id)) return false;
      relationSeen.add(edge.node.id);
      return true;
    })
    .map((edge) => ({
      relationType: edge.relationType,
      id: edge.node.id,
      title: {
        english: edge.node.title?.english ?? null,
        romaji: edge.node.title?.romaji ?? 'Untitled',
        native: edge.node.title?.native ?? null,
      },
      format: edge.node.format ?? null,
      status: edge.node.status ?? null,
      seasonYear: edge.node.seasonYear ?? null,
      averageScore: edge.node.averageScore ?? null,
      coverImage: {
        extraLarge: edge.node.coverImage?.extraLarge ?? null,
        large: edge.node.coverImage?.large ?? null,
        medium: edge.node.coverImage?.medium ?? null,
        color: edge.node.coverImage?.color ?? null,
      },
    }));

  const recommendations = dedupeMedia(
    (data.Media.recommendations?.nodes ?? [])
      .map((n) => n.mediaRecommendation)
      .filter((m): m is RawMediaNode => Boolean(m && !m.isAdult))
      .map(normalizeMedia)
  );

  return {
    ...base,
    characters,
    relations,
    recommendations,
  };
}

/**
 * Fetches real popular anime characters & airing anime for the Anime Arena battles and polls.
 */
export async function fetchArenaLiveCatalog(contentFilter: ContentFilterMode): Promise<{
  characters: AnimeCharacterSummary[];
  airingAnime: AnimeMedia[];
  topAnime: AnimeMedia[];
}> {
  const excludedGenres = getExcludedGenres(contentFilter);
  const cacheKey = `arena-live:${contentFilter}`;

  const query = `
    query ArenaLive($genreNotIn: [String]) {
      characters: Page(page: 1, perPage: 16) {
        characters(sort: [FAVOURITES_DESC]) {
          id
          name {
            full
            native
          }
          image {
            large
            medium
          }
          favourites
          media(type: ANIME, sort: [POPULARITY_DESC], perPage: 1) {
            nodes {
              id
              isAdult
              title {
                english
                romaji
              }
            }
          }
        }
      }
      airing: Page(page: 1, perPage: 4) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, status: RELEASING, sort: [TRENDING_DESC]) {
          ${MEDIA_CARD_FIELDS}
        }
      }
      topAnime: Page(page: 1, perPage: 4) {
        media(type: ANIME, isAdult: false, genre_not_in: $genreNotIn, sort: [SCORE_DESC], popularity_greater: 30000) {
          ${MEDIA_CARD_FIELDS}
        }
      }
    }
  `;

  interface RawCharNode {
    id: number;
    name: { full: string; native: string | null };
    image: { large: string | null; medium: string | null };
    favourites: number;
    media?: {
      nodes: { id: number; isAdult: boolean; title: { english: string | null; romaji: string } }[];
    };
  }

  const data = await queryAniList<{
    characters: { characters: RawCharNode[] };
    airing: { media: RawMediaNode[] };
    topAnime: { media: RawMediaNode[] };
  }>(query, { genreNotIn: excludedGenres }, cacheKey);

  const characters: AnimeCharacterSummary[] = (data.characters?.characters ?? [])
    .filter((c) => !c.media?.nodes?.[0]?.isAdult)
    .map((c) => {
      const m = c.media?.nodes?.[0];
      return {
        id: c.id,
        name: { full: c.name.full, native: c.name.native },
        image: { large: c.image.large, medium: c.image.medium },
        favourites: c.favourites,
        animeId: m?.id,
        animeTitle: m ? m.title.english || m.title.romaji : 'Anime',
      };
    });

  return {
    characters,
    airingAnime: dedupeMedia((data.airing?.media ?? []).map(normalizeMedia)),
    topAnime: dedupeMedia((data.topAnime?.media ?? []).map(normalizeMedia)),
  };
}

/**
 * Search real characters on AniList for custom Anime Arena matchup creation.
 */
export async function searchAniListCharacters(
  search: string,
  signal?: AbortSignal
): Promise<AnimeCharacterSummary[]> {
  const trimmed = search.trim();
  if (!trimmed) return [];

  const cacheKey = `char-search:${trimmed.toLowerCase()}`;

  const query = `
    query SearchCharacters($search: String) {
      Page(page: 1, perPage: 8) {
        characters(search: $search, sort: [SEARCH_MATCH, FAVOURITES_DESC]) {
          id
          name {
            full
            native
          }
          image {
            large
            medium
          }
          favourites
          media(type: ANIME, sort: [POPULARITY_DESC], perPage: 1) {
            nodes {
              id
              isAdult
              title {
                english
                romaji
              }
            }
          }
        }
      }
    }
  `;

  interface RawCharNode {
    id: number;
    name: { full: string; native: string | null };
    image: { large: string | null; medium: string | null };
    favourites: number;
    media?: {
      nodes: { id: number; isAdult: boolean; title: { english: string | null; romaji: string } }[];
    };
  }

  const data = await queryAniList<{ Page: { characters: RawCharNode[] } }>(
    query,
    { search: trimmed },
    cacheKey,
    signal
  );

  return (data.Page?.characters ?? [])
    .filter((c) => !c.media?.nodes?.[0]?.isAdult)
    .map((c) => {
      const m = c.media?.nodes?.[0];
      return {
        id: c.id,
        name: { full: c.name.full, native: c.name.native },
        image: { large: c.image.large, medium: c.image.medium },
        favourites: c.favourites,
        animeId: m?.id,
        animeTitle: m ? m.title.english || m.title.romaji : 'Anime',
      };
    });
}
