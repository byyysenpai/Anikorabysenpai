const ANILIST_URL = 'https://graphql.anilist.co';
const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const serverAnilistCache = new Map<string, CacheEntry<unknown>>();

function readCache<T>(key: string): T | null {
  const entry = serverAnilistCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    serverAnilistCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function writeCache<T>(key: string, value: T): void {
  if (serverAnilistCache.size > 200) {
    const oldestKey = serverAnilistCache.keys().next().value;
    if (oldestKey) serverAnilistCache.delete(oldestKey);
  }
  serverAnilistCache.set(key, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

function stripHtml(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 420);
}

async function postAniList<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(ANILIST_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`AniList HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (json.errors?.length) {
      throw new Error(json.errors[0].message);
    }
    if (!json.data) {
      throw new Error('Empty AniList response');
    }
    return json.data;
  } finally {
    clearTimeout(timeout);
  }
}

export interface ServerAnimeSummary {
  id: number;
  title: string;
  romajiTitle: string;
  seasonYear: number | null;
  format: string | null;
  status: string | null;
  episodes: number | null;
  averageScore: number | null;
  genres: string[];
  studios: string[];
  synopsis: string;
  siteUrl: string;
}

interface RawAniListMedia {
  id: number;
  title?: { english?: string | null; romaji?: string | null; native?: string | null };
  seasonYear?: number | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  averageScore?: number | null;
  genres?: string[];
  description?: string | null;
  siteUrl?: string | null;
  studios?: { nodes?: Array<{ name: string }> };
  recommendations?: {
    nodes?: Array<{
      mediaRecommendation?: {
        id: number;
        title?: { english?: string | null; romaji?: string | null };
        averageScore?: number | null;
        seasonYear?: number | null;
        genres?: string[];
        isAdult?: boolean;
      } | null;
    }>;
  };
}

function normalizeMedia(m: RawAniListMedia): ServerAnimeSummary {
  return {
    id: m.id,
    title: m.title?.english || m.title?.romaji || m.title?.native || 'Unknown Title',
    romajiTitle: m.title?.romaji || m.title?.english || 'Unknown',
    seasonYear: m.seasonYear ?? null,
    format: m.format ?? null,
    status: m.status ?? null,
    episodes: m.episodes ?? null,
    averageScore: m.averageScore ?? null,
    genres: (m.genres || []).slice(0, 6),
    studios: (m.studios?.nodes || []).map((s) => s.name).slice(0, 3),
    synopsis: stripHtml(m.description),
    siteUrl: m.siteUrl || `https://anilist.co/anime/${m.id}`,
  };
}

export async function searchAniListForSenpai(params: {
  search?: string;
  genre?: string;
  seasonYear?: number;
  sort?: 'POPULARITY_DESC' | 'SCORE_DESC' | 'TRENDING_DESC';
  limit?: number;
  excludeTitles?: string[];
}): Promise<{ results: ServerAnimeSummary[]; source: 'anilist'; cached: boolean }> {
  const safeLimit = Math.max(1, Math.min(8, Math.round(params.limit || 5)));
  const cleanSearch = params.search?.trim().slice(0, 80) || undefined;
  const cleanGenre = params.genre?.trim().slice(0, 40) || undefined;
  const cleanYear =
    typeof params.seasonYear === 'number' && params.seasonYear >= 1960 && params.seasonYear <= 2030
      ? Math.round(params.seasonYear)
      : undefined;
  const cleanSort =
    params.sort && ['POPULARITY_DESC', 'SCORE_DESC', 'TRENDING_DESC'].includes(params.sort)
      ? params.sort
      : cleanSearch
        ? 'POPULARITY_DESC'
        : 'SCORE_DESC';

  const cacheKey = JSON.stringify({
    op: 'search',
    cleanSearch,
    cleanGenre,
    cleanYear,
    cleanSort,
    safeLimit,
  });

  const cached = readCache<ServerAnimeSummary[]>(cacheKey);
  if (cached) {
    const excludeSet = new Set((params.excludeTitles || []).map((t) => t.toLowerCase()));
    const filtered = cached.filter(
      (item) =>
        !excludeSet.has(item.title.toLowerCase()) && !excludeSet.has(item.romajiTitle.toLowerCase())
    );
    return { results: filtered.slice(0, safeLimit), source: 'anilist', cached: true };
  }

  const query = `
    query ($search: String, $genre: String, $seasonYear: Int, $sort: [MediaSort], $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(
          type: ANIME
          isAdult: false
          search: $search
          genre: $genre
          seasonYear: $seasonYear
          sort: $sort
        ) {
          id
          title { english romaji native }
          seasonYear
          format
          status
          episodes
          averageScore
          genres
          description(asHtml: false)
          siteUrl
          studios(isMain: true) { nodes { name } }
        }
      }
    }
  `;

  const variables: Record<string, unknown> = {
    perPage: Math.min(12, safeLimit + 4),
    sort: [cleanSort],
  };
  if (cleanSearch) variables.search = cleanSearch;
  if (cleanGenre) variables.genre = cleanGenre;
  if (cleanYear) variables.seasonYear = cleanYear;

  const data = await postAniList<{ Page?: { media?: RawAniListMedia[] } }>(query, variables);
  const items = (data.Page?.media || []).map(normalizeMedia);
  writeCache(cacheKey, items);

  const excludeSet = new Set((params.excludeTitles || []).map((t) => t.toLowerCase()));
  const filtered = items.filter(
    (item) =>
      !excludeSet.has(item.title.toLowerCase()) && !excludeSet.has(item.romajiTitle.toLowerCase())
  );

  return { results: filtered.slice(0, safeLimit), source: 'anilist', cached: false };
}

export async function getAniListDetailsForSenpai(params: {
  title?: string;
  animeId?: number;
}): Promise<{
  found: boolean;
  anime?: ServerAnimeSummary & { similarTitles: string[] };
  source: 'anilist';
}> {
  const cleanTitle = params.title?.trim().slice(0, 100);
  const cleanId =
    typeof params.animeId === 'number' && Number.isInteger(params.animeId) && params.animeId > 0
      ? params.animeId
      : undefined;

  if (!cleanTitle && !cleanId) {
    return { found: false, source: 'anilist' };
  }

  const cacheKey = JSON.stringify({ op: 'detail', cleanId, cleanTitle });
  const cached = readCache<ServerAnimeSummary & { similarTitles: string[] }>(cacheKey);
  if (cached) {
    return { found: true, anime: cached, source: 'anilist' };
  }

  const query = `
    query ($id: Int, $search: String) {
      Media(type: ANIME, isAdult: false, id: $id, search: $search) {
        id
        title { english romaji native }
        seasonYear
        format
        status
        episodes
        averageScore
        genres
        description(asHtml: false)
        siteUrl
        studios(isMain: true) { nodes { name } }
        recommendations(perPage: 5, sort: RATING_DESC) {
          nodes {
            mediaRecommendation {
              id
              title { english romaji }
              averageScore
              seasonYear
              genres
              isAdult
            }
          }
        }
      }
    }
  `;

  try {
    const data = await postAniList<{ Media?: RawAniListMedia | null }>(query, {
      id: cleanId,
      search: cleanId ? undefined : cleanTitle,
    });
    if (!data.Media) {
      return { found: false, source: 'anilist' };
    }
    const base = normalizeMedia(data.Media);
    const similarTitles = (data.Media.recommendations?.nodes || [])
      .map((n) => n.mediaRecommendation)
      .filter((r): r is NonNullable<typeof r> => Boolean(r && !r.isAdult))
      .map((r) => r.title?.english || r.title?.romaji || '')
      .filter(Boolean)
      .slice(0, 5);

    const enriched = { ...base, similarTitles };
    writeCache(cacheKey, enriched);
    return { found: true, anime: enriched, source: 'anilist' };
  } catch {
    return { found: false, source: 'anilist' };
  }
}
