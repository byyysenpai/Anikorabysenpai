import { Timestamp } from 'firebase/firestore';

export type ConversationType = 'dm' | 'group' | 'announcement';

export interface GroupPermissions {
  adminsCanEditInfo: boolean;
  adminsCanManageMembers: boolean;
  adminsCanManageInvites: boolean;
  adminsCanModerateMessages: boolean;
  membersCanSendMedia: boolean;
  membersCanSendMessages: boolean;
}

export const DEFAULT_GROUP_PERMISSIONS: GroupPermissions = {
  adminsCanEditInfo: true,
  adminsCanManageMembers: true,
  adminsCanManageInvites: true,
  adminsCanModerateMessages: true,
  membersCanSendMedia: true,
  membersCanSendMessages: true,
};

export interface PublicMemberProfile {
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
  favoriteAnime?: { id: number; title: string; coverUrl: string; year?: number | null }[];
  isPrivate?: boolean;
  isDiscoverable: boolean;
  onboardingCompleted?: boolean;
  followersCount?: number;
  followingCount?: number;
  postsCount?: number;
  joinedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Conversation {
  id: string;
  type: ConversationType;
  title: string;
  description: string;
  avatarColor: string;
  iconUrl?: string;
  iconStoragePath?: string;
  iconUpdatedAt?: Timestamp | null;
  isPermanent: boolean;
  ownerId: string;
  memberIds: string[];
  adminIds: string[];
  permissions?: GroupPermissions;
  inviteCode?: string;
  inviteEnabled?: boolean;
  dmKey: string;
  lastMessageText: string;
  lastSenderId: string;
  lastSenderName: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface MessageReplyRef {
  messageId: string;
  senderName: string;
  text: string;
}

export interface MessageAttachment {
  kind: 'image' | 'file';
  url: string;
  storagePath?: string;
  assetId?: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderAvatarId: string;
  text: string;
  isDeleted: boolean;
  replyTo?: MessageReplyRef;
  reactions?: Record<string, string[]>;
  attachment?: MessageAttachment;
  links?: string[];
  createdAt: Timestamp | null;
  editedAt?: Timestamp | null;
}

export interface ChatReadState {
  conversationId: string;
  lastReadAt: Timestamp | null;
  muted: boolean;
  pinned?: boolean;
  archived?: boolean;
  markedUnread?: boolean;
  deletedBeforeAt?: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface GroupInvite {
  code: string;
  conversationId: string;
  groupTitle: string;
  groupDescription: string;
  avatarColor: string;
  iconUrl?: string;
  createdBy: string;
  revoked: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BlockedUserRecord {
  blockedUid: string;
  blockedUsername: string;
  blockedHandle: string;
  createdAt: Timestamp | null;
}

export type ReportTargetType = 'group' | 'user' | 'message';

export const OFFICIAL_ANNOUNCEMENTS_ID = 'official_aniverse_announcements';
export const INLINE_GROUP_ICON_TOKEN = 'inline:groupIcon';
export const QUICK_REACTION_EMOJIS = ['❤️', '😂', '🔥', '😮', '👍', '😢'] as const;

export const GROUP_ACCENT_COLORS = [
  { id: '#FF6B00', label: 'ANIKORA Orange' },
  { id: '#8B5CF6', label: 'Electric Violet' },
  { id: '#22D3EE', label: 'Neon Cyan' },
  { id: '#EC4899', label: 'Vibrant Pink' },
  { id: '#FACC15', label: 'Golden Yellow' },
] as const;

export function getResolvedGroupPermissions(conv?: Conversation | null): GroupPermissions {
  if (!conv?.permissions) return DEFAULT_GROUP_PERMISSIONS;
  return {
    ...DEFAULT_GROUP_PERMISSIONS,
    ...conv.permissions,
  };
}
