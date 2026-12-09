import { AnimeCharacterSummary, AnimeMedia, ContentFilterMode } from './anime';

export type WatchStatus =
  | 'Currently Watching'
  | 'Completed'
  | 'Plan to Watch'
  | 'On Hold'
  | 'Dropped';

export interface WatchlistEntry {
  animeId: number;
  anime: AnimeMedia; // Cached real AniList snapshot so user lists work instantaneously
  status: WatchStatus;
  episodesWatched: number;
  rating: number | null; // 1-10
  personalReview: string;
  isFavorite: boolean;
  updatedAt: string;
}

export interface BattleComment {
  id: string;
  battleId: string;
  authorName: string;
  authorHandle: string;
  authorAvatarId: string;
  content: string;
  createdAt: string;
  likes: number;
  likedByMe?: boolean;
  stance?: 'A' | 'B' | 'Neutral';
}

export interface ArenaBattle {
  id: string;
  title: string;
  scenario: string;
  category: 'Power Clash' | 'Tactical Duel' | 'Character Writing' | 'Fan Favorite';
  characterA: AnimeCharacterSummary;
  characterB: AnimeCharacterSummary;
  votesA: number;
  votesB: number;
  status: 'Active' | 'Completed';
  createdBy: string;
  createdAt: string;
  endsAtLabel: string;
  winnerCharacterId?: number;
  verdictSummary?: string;
}

export interface BattleVoteRecord {
  battleId: string;
  votedForCharacterId: number;
  votedForCharacterName: string;
  battleTitle: string;
  votedAt: string;
}

export interface ArenaPollOption {
  id: string;
  label: string;
  animeId?: number;
  votes: number;
}

export interface ArenaPoll {
  id: string;
  question: string;
  description: string;
  category: string;
  options: ArenaPollOption[];
  closesLabel: string;
}

export type CommunityPostType = 'Review' | 'Discussion' | 'Debate';

export interface CommunityComment {
  id: string;
  authorName: string;
  authorHandle: string;
  authorAvatarId: string;
  content: string;
  createdAt: string;
  likes: number;
  likedByMe?: boolean;
}

export interface CommunityPost {
  id: string;
  type: CommunityPostType;
  title: string;
  content: string;
  animeId?: number;
  animeTitle?: string;
  rating?: number; // 1-10 for reviews
  debateSides?: [string, string];
  authorName: string;
  authorHandle: string;
  authorAvatarId: string;
  createdAt: string;
  likes: number;
  likedByMe?: boolean;
  comments: CommunityComment[];
  isUserAuthored?: boolean;
}

export interface UserProfile {
  uid: string; // Ready for Firebase Auth UID mapping
  username: string;
  handle: string;
  bio: string;
  avatarId: string;
  joinedDate: string;
  favoriteGenre: string;
  contentFilter: ContentFilterMode;
}

export interface PersistedUserState {
  version: number;
  profile: UserProfile;
  watchlist: Record<string, WatchlistEntry>; // keyed by String(animeId)
  userBattles: ArenaBattle[]; // User-created battles using real AniList characters
  battleVotes: Record<string, BattleVoteRecord>;
  battleExtraVotes: Record<string, { a: number; b: number }>; // Local vote increments on live battles
  battleComments: BattleComment[];
  pollVotes: Record<string, string>; // pollId -> optionId
  pollExtraVotes: Record<string, Record<string, number>>; // pollId -> optionId -> delta
  posts: CommunityPost[];
}
