import { Timestamp } from 'firebase/firestore';

export interface InterestCategory {
  id: string;
  label: string;
  description: string;
  accent: string;
}

export const INTEREST_CATEGORIES: InterestCategory[] = [
  {
    id: 'anime-manga',
    label: 'Anime and manga',
    description: 'Seasonal shows, manga chapters, and studio craft',
    accent: '#FF6B00',
  },
  {
    id: 'gaming',
    label: 'Gaming',
    description: 'RPGs, competitive play, indie gems, and esports',
    accent: '#8B5CF6',
  },
  {
    id: 'technology',
    label: 'Technology',
    description: 'Apps, hardware, coding, and emerging tools',
    accent: '#22D3EE',
  },
  {
    id: 'music',
    label: 'Music',
    description: 'OSTs, J-pop, hip-hop, rock, and playlists',
    accent: '#EC4899',
  },
  {
    id: 'art-design',
    label: 'Art and design',
    description: 'Illustration, character art, UI, and visual craft',
    accent: '#FACC15',
  },
  {
    id: 'fitness',
    label: 'Fitness',
    description: 'Training routines, running, and wellness',
    accent: '#10B981',
  },
  {
    id: 'movies-tv',
    label: 'Movies and TV',
    description: 'Cinema, series recs, and story breakdowns',
    accent: '#F97316',
  },
  {
    id: 'memes-humour',
    label: 'Memes and humour',
    description: 'Comedy edits, reaction threads, and daily laughs',
    accent: '#A855F7',
  },
  {
    id: 'sports',
    label: 'Sports',
    description: 'Football, basketball, combat sports, and highlights',
    accent: '#38BDF8',
  },
  {
    id: 'lifestyle',
    label: 'Lifestyle',
    description: 'Daily routines, travel spots, food, and setups',
    accent: '#FB7185',
  },
  {
    id: 'education',
    label: 'Education',
    description: 'Languages, study habits, science, and deep dives',
    accent: '#14B8A6',
  },
  {
    id: 'photography',
    label: 'Photography',
    description: 'Street shots, portraits, framing, and edits',
    accent: '#EAB308',
  },
  {
    id: 'fashion',
    label: 'Fashion',
    description: 'Streetwear, cosplay styling, and lookbooks',
    accent: '#F472B6',
  },
  {
    id: 'books-writing',
    label: 'Books and writing',
    description: 'Light novels, fiction, lore, and creative writing',
    accent: '#60A5FA',
  },
];

export const INTEREST_LABEL_MAP: Record<string, string> = Object.fromEntries(
  INTEREST_CATEGORIES.map((c) => [c.id, c.label])
);

export interface FavoriteAnimeSummary {
  id: number;
  title: string;
  coverUrl: string;
  year?: number | null;
}

export interface SocialProfile {
  uid: string;
  username: string;
  usernameLower: string;
  handle: string;
  handleLower: string;
  avatarId: string;
  photoURL?: string;
  avatarStoragePath?: string;
  avatarUpdatedAt?: Timestamp | null;
  bannerURL?: string;
  bannerStoragePath?: string;
  bannerUpdatedAt?: Timestamp | null;
  bio: string;
  location?: string;
  showLocation?: boolean;
  interests?: string[];
  favoriteAnime?: FavoriteAnimeSummary[];
  isPrivate?: boolean;
  isDiscoverable: boolean;
  onboardingCompleted?: boolean;
  followersCount?: number;
  followingCount?: number;
  postsCount?: number;
  joinedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PrivateAccountSettings {
  location: string;
  showLocation: boolean;
  isPrivate: boolean;
  onboardingCompleted: boolean;
  interests: string[];
}

export type FollowRelationStatus = 'self' | 'following' | 'requested' | 'none';

export interface FollowRequestRecord {
  requesterUid: string;
  targetUid: string;
  requesterUsername: string;
  requesterHandle: string;
  requesterAvatarId: string;
  requesterPhotoURL?: string;
  createdAt: Timestamp | null;
}

export interface OutgoingFollowRequestRecord {
  requesterUid: string;
  targetUid: string;
  targetUsername: string;
  targetHandle: string;
  createdAt: Timestamp | null;
}

export type SocialPostKind = 'text' | 'image' | 'multi-image' | 'video';

export interface SocialPostMedia {
  kind: 'image' | 'video';
  url: string;
  thumbnailUrl?: string;
  contentHash?: string;
  storagePath?: string;
  assetId?: string;
  alt?: string;
}

export interface SocialPost {
  id: string;
  authorId: string;
  authorUsername: string;
  authorHandle: string;
  authorAvatarId: string;
  authorPhotoURL?: string;
  authorIsPrivate: boolean;
  kind: SocialPostKind;
  text: string;
  media?: SocialPostMedia[];
  hashtags?: string[];
  mentions?: string[];
  likesCount: number;
  commentsCount: number;
  repostsCount: number;
  bookmarksCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SocialPostComment {
  id: string;
  postId: string;
  authorId: string;
  authorUsername: string;
  authorHandle: string;
  authorAvatarId: string;
  authorPhotoURL?: string;
  text: string;
  createdAt: Timestamp | null;
}

export const INLINE_PROFILE_AVATAR_TOKEN = 'inline-profile:avatar';
export const INLINE_PROFILE_BANNER_TOKEN = 'inline-profile:banner';
export const INLINE_POST_MEDIA_PREFIX = 'inline-post:';
