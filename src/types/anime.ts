import type { WatchFilterState } from './watch';

export type AniListSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

export type AniListStatus =
  | 'RELEASING'
  | 'FINISHED'
  | 'NOT_YET_RELEASED'
  | 'CANCELLED'
  | 'HIATUS';

export type AniListFormat =
  | 'TV'
  | 'TV_SHORT'
  | 'MOVIE'
  | 'OVA'
  | 'ONA'
  | 'SPECIAL'
  | 'MUSIC';

export type AniListSort =
  | 'TRENDING_DESC'
  | 'POPULARITY_DESC'
  | 'SCORE_DESC'
  | 'START_DATE_DESC'
  | 'END_DATE_DESC'
  | 'FAVOURITES_DESC'
  | 'ID_DESC'
  | 'TITLE_ENGLISH'
  | 'TITLE_ROMAJI';

export type ContentFilterMode = 'safe' | 'standard';

export interface AnimeTitle {
  english: string | null;
  romaji: string;
  native: string | null;
}

export interface AnimeCoverImage {
  extraLarge: string | null;
  large: string | null;
  medium: string | null;
  color: string | null;
}

export interface AnimeTag {
  id: number;
  name: string;
  rank: number;
  isMediaSpoiler: boolean;
  isAdult: boolean;
}

export interface AnimeStudio {
  id: number;
  name: string;
  isAnimationStudio: boolean;
  isMain: boolean;
}

export interface AnimeTrailer {
  id: string;
  site: string;
  thumbnail: string | null;
}

export interface AnimeDate {
  year: number | null;
  month: number | null;
  day: number | null;
}

export interface AnimeCharacterSummary {
  id: number;
  name: {
    full: string;
    native: string | null;
  };
  image: {
    large: string | null;
    medium: string | null;
  };
  role?: string;
  favourites?: number;
  animeTitle?: string;
  animeId?: number;
  voiceActor?: {
    name: string;
    language: string;
  } | null;
}

export interface AnimeRelationItem {
  relationType: string;
  id: number;
  title: AnimeTitle;
  format: AniListFormat | null;
  status: AniListStatus | null;
  seasonYear: number | null;
  averageScore: number | null;
  coverImage: AnimeCoverImage;
}

export interface AnimeMedia {
  id: number;
  title: AnimeTitle;
  synonyms: string[];
  coverImage: AnimeCoverImage;
  bannerImage: string | null;
  description: string | null;
  genres: string[];
  tags: AnimeTag[];
  averageScore: number | null; // 0-100 on AniList
  meanScore: number | null;
  popularity: number;
  favourites: number;
  seasonYear: number | null;
  season: AniListSeason | null;
  startDate: AnimeDate | null;
  endDate: AnimeDate | null;
  status: AniListStatus | null;
  episodes: number | null;
  duration: number | null;
  format: AniListFormat | null;
  isAdult: boolean;
  studios: AnimeStudio[];
  trailer: AnimeTrailer | null;
  nextAiringEpisode?: {
    airingAt: number;
    episode: number;
  } | null;
}

export interface AnimeDetail extends AnimeMedia {
  characters: AnimeCharacterSummary[];
  relations: AnimeRelationItem[];
  recommendations: AnimeMedia[];
}

export interface PageInfo {
  total: number | null;
  currentPage: number;
  lastPage: number | null;
  hasNextPage: boolean;
  perPage: number;
}

export interface PaginatedAnimeResult {
  items: AnimeMedia[];
  pageInfo: PageInfo;
}

export interface DiscoverFilterState {
  search: string;
  genres: string[];
  year: number | null;
  season: AniListSeason | null;
  status: AniListStatus | null;
  format: AniListFormat | null;
  minScore: number | null; // 0-100 scale
  sort: AniListSort;
  contentFilter: ContentFilterMode;
  watch?: WatchFilterState;
}

export const ANILIST_GENRES: string[] = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

/**
 * Official AniList tag categories exposed in search filters alongside genres.
 * Mapped to AniList GraphQL `tag_in` (not fake genres).
 */
export const ANILIST_TAG_CATEGORIES: string[] = ['Isekai'];

export const SEARCH_CATEGORIES: string[] = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Isekai',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

export function isTagCategory(category: string): boolean {
  return ANILIST_TAG_CATEGORIES.includes(category);
}

export function splitCategoriesIntoGenresAndTags(categories: string[]): {
  genres: string[];
  tags: string[];
} {
  const genres: string[] = [];
  const tags: string[] = [];
  for (const cat of categories) {
    if (isTagCategory(cat)) {
      if (!tags.includes(cat)) tags.push(cat);
    } else if (!genres.includes(cat)) {
      genres.push(cat);
    }
  }
  return { genres, tags };
}

export function getDisplayTitle(title: AnimeTitle): string {
  return title.english || title.romaji || title.native || 'Untitled';
}

export function formatScoreOutOfTen(score: number | null | undefined): string {
  if (score === null || score === undefined || score <= 0) return 'N/A';
  return (score / 10).toFixed(1);
}

export function formatStatusLabel(status: AniListStatus | null | undefined): string {
  switch (status) {
    case 'RELEASING':
      return 'Airing';
    case 'FINISHED':
      return 'Completed';
    case 'NOT_YET_RELEASED':
      return 'Upcoming';
    case 'HIATUS':
      return 'On Hiatus';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return 'Unknown';
  }
}

export function formatSeasonLabel(
  season: AniListSeason | null | undefined,
  year: number | null | undefined
): string {
  if (!season && !year) return 'TBA';
  const s = season ? season.charAt(0) + season.slice(1).toLowerCase() : '';
  return [s, year].filter(Boolean).join(' ');
}

export function formatMediaFormat(format: AniListFormat | null | undefined): string {
  switch (format) {
    case 'TV':
      return 'TV';
    case 'TV_SHORT':
      return 'TV Short';
    case 'MOVIE':
      return 'Movie';
    case 'OVA':
      return 'OVA';
    case 'ONA':
      return 'ONA';
    case 'SPECIAL':
      return 'Special';
    case 'MUSIC':
      return 'Music';
    default:
      return 'Anime';
  }
}

export function formatRelationType(type: string): string {
  return type
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getSafeTrailerUrl(trailer: AnimeTrailer | null | undefined): string | null {
  if (!trailer || !trailer.id || !trailer.site) return null;
  const site = trailer.site.toLowerCase();
  const safeId = encodeURIComponent(trailer.id.trim());
  if (!safeId) return null;
  if (site === 'youtube') {
    return `https://www.youtube.com/watch?v=${safeId}`;
  }
  if (site === 'dailymotion') {
    return `https://www.dailymotion.com/video/${safeId}`;
  }
  return null;
}

export function getSafeYouTubeEmbedUrl(trailer: AnimeTrailer | null | undefined): string | null {
  if (!trailer || !trailer.id || trailer.site?.toLowerCase() !== 'youtube') return null;
  const cleanId = trailer.id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) return null;
  return `https://www.youtube-nocookie.com/embed/${cleanId}`;
}

/**
 * Safely strips AniList HTML formatting into clean plain-text paragraphs
 * without ever injecting raw HTML into the DOM.
 */
export function cleanAniListDescription(raw: string | null | undefined): string {
  if (!raw) return 'No synopsis available for this title yet.';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
