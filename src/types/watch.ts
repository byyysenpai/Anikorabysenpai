export type WatchAvailabilityFilter = 'all' | 'available' | 'unavailable';

export type WatchProviderFilter = 'all' | 'muse-india' | 'ani-one-india' | 'other';

export type WatchLanguageOption =
  | 'Hindi'
  | 'English'
  | 'Japanese'
  | 'Tamil'
  | 'Telugu'
  | 'Other';

export type WatchLanguageFilter = 'all' | 'Hindi' | 'English' | 'Japanese' | 'Other';

export type WatchRegionFilter = 'IN' | 'OTHER';

export type WatchAccessType = 'free' | 'paid';

export type WatchAccessFilter = 'all' | WatchAccessType;

export type EpisodeVerificationStatus =
  | 'verified'
  | 'unverified'
  | 'unavailable'
  | 'embed_disabled'
  | 'region_restricted';

export interface WatchFilterState {
  availability: WatchAvailabilityFilter;
  provider: WatchProviderFilter;
  language: WatchLanguageFilter;
  region: WatchRegionFilter;
  accessType: WatchAccessFilter;
}

export interface WatchProvider {
  id: string;
  name: string;
  channelId: string; // Official YouTube channel ID (UC...)
  channelHandle: string; // e.g. @MuseIndiaChannel
  channelUrl: string;
  category: 'muse-india' | 'ani-one-india' | 'other';
  supportedRegions: string[]; // ISO-3166 alpha-2 codes or 'GLOBAL'
  verifiedOfficial: boolean;
  verifiedAt: string;
  notes?: string;
  source: 'bundled' | 'firestore';
}

export interface WatchEpisodeRecord {
  id: string;
  anilistId: number;
  animeTitle: string;
  providerId: string;
  providerName: string;
  channelId: string;
  youtubeVideoId: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  language: WatchLanguageOption;
  subtitles?: string; // e.g. 'English', 'Hindi', 'None (Dub)'
  regions: string[]; // e.g. ['IN'], ['IN', 'BD', 'NP'], ['GLOBAL']
  availabilityType: WatchAccessType;
  verificationStatus: EpisodeVerificationStatus;
  lastVerifiedAt: string;
  embeddable: boolean;
  source: 'bundled' | 'firestore';
}

export interface WatchBadgeInfo {
  label: string;
  tone: 'orange' | 'cyan' | 'violet' | 'emerald';
}

export interface AnimeWatchSummary {
  anilistId: number;
  isPlayable: boolean;
  episodeCount: number;
  seasons: number[];
  providers: { id: string; name: string; category: WatchProvider['category'] }[];
  languages: WatchLanguageOption[];
  regions: string[];
  hasFree: boolean;
  hasPaid: boolean;
  hasHindi: boolean;
  hasMultipleSources: boolean;
  badges: WatchBadgeInfo[];
}

export interface WatchHistoryEntry {
  anilistId: number;
  animeTitle: string;
  coverImageUrl: string;
  lastEpisodeId: string;
  lastSeasonNumber: number;
  lastEpisodeNumber: number;
  lastEpisodeTitle: string;
  lastProviderId: string;
  lastProviderName: string;
  lastLanguage: WatchLanguageOption;
  progressSeconds: number;
  durationSeconds: number;
  completedEpisodeIds: string[];
  updatedAtMs: number;
}

export interface WatchEpisodeReport {
  id: string;
  episodeId: string;
  anilistId: number;
  animeTitle: string;
  youtubeVideoId: string;
  providerName: string;
  reporterId: string;
  reason: 'unavailable' | 'embed_disabled' | 'region_blocked' | 'wrong_episode' | 'wrong_language';
  details: string;
  status: 'open' | 'reviewed' | 'resolved';
  createdAtMs: number;
}

export interface YouTubeVerificationResult {
  videoId: string;
  reachable: boolean;
  embeddable: boolean;
  status: EpisodeVerificationStatus;
  authorName: string | null;
  authorUrl: string | null;
  title: string | null;
  thumbnailUrl: string | null;
  allowedRegions: string[] | null;
  blockedRegions: string[] | null;
  checkedAt: string;
  method: 'youtube-data-api' | 'youtube-oembed';
  message: string;
}

export const DEFAULT_WATCH_FILTERS: WatchFilterState = {
  availability: 'all',
  provider: 'all',
  language: 'all',
  region: 'IN',
  accessType: 'all',
};

export const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
export const YOUTUBE_CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;

export function isValidYouTubeVideoId(id: string): boolean {
  return YOUTUBE_VIDEO_ID_REGEX.test(id.trim());
}

export function isValidYouTubeChannelId(id: string): boolean {
  return YOUTUBE_CHANNEL_ID_REGEX.test(id.trim());
}

export function getSafeYouTubeWatchUrl(videoId: string): string | null {
  const trimmed = videoId.trim();
  if (!isValidYouTubeVideoId(trimmed)) return null;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(trimmed)}`;
}

export function episodeMatchesRegion(regions: string[], regionFilter: WatchRegionFilter): boolean {
  const normalized = regions.map((r) => r.toUpperCase());
  if (regionFilter === 'IN') {
    return normalized.includes('IN') || normalized.includes('GLOBAL');
  }
  // 'OTHER': available in at least one supported region outside India (or GLOBAL)
  return normalized.includes('GLOBAL') || normalized.some((r) => r !== 'IN');
}

export function episodeMatchesLanguage(
  language: WatchLanguageOption,
  languageFilter: WatchLanguageFilter
): boolean {
  if (languageFilter === 'all') return true;
  if (languageFilter === 'Other') {
    return language !== 'Hindi' && language !== 'English' && language !== 'Japanese';
  }
  return language === languageFilter;
}

export function isEpisodePlayableRecord(ep: WatchEpisodeRecord): boolean {
  return ep.verificationStatus === 'verified' && ep.embeddable === true && isValidYouTubeVideoId(ep.youtubeVideoId);
}
