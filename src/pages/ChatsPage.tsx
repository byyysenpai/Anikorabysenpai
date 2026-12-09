import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DocumentSnapshot, Timestamp } from 'firebase/firestore';
import {
  Archive,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Check,
  ChevronDown,
  ChevronRight,
  Crown,
  ExternalLink,
  FileText,
  Forward,
  Info,
  Link2,
  Loader2,
  Lock,
  LogIn,
  Megaphone,
  MessageCircle,
  MessageSquarePlus,
  MoreVertical,
  Pin,
  RefreshCw,
  Reply,
  Search,
  Send,
  Shield,
  ShieldCheck,
  SmilePlus,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { UserAvatar } from '../components/AnimeArtwork';
import {
  ConversationContextMenu,
  DmProfileModal,
  JoinInviteModal,
  MessageContextMenu,
  ReportModal,
  useLongPressHandlers,
} from '../components/chat/ChatContextMenus';
import { ChatMediaImage, GroupAvatar } from '../components/chat/GroupAvatar';
import { GroupInfoModal } from '../components/chat/GroupInfoModal';
import { useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import {
  blockUser,
  createGroupConversation,
  DEFAULT_MESSAGES_PAGE_SIZE,
  deleteGroupConversation,
  editChatMessage,
  getOrCreateDirectMessage,
  initializeAnnouncementsChannel,
  joinGroupByInvite,
  leaveGroupConversation,
  loadOlderMessages,
  lookupGroupInvite,
  sendChatMessage,
  softDeleteChatMessage,
  submitModerationReport,
  subscribeConversationMessages,
  toggleMessageReaction,
  unblockUser,
  upsertUserChatState,
} from '../services/chatService';
import {
  ChatMessage,
  ChatReadState,
  Conversation,
  getResolvedGroupPermissions,
  GROUP_ACCENT_COLORS,
  MessageAttachment,
  MessageReplyRef,
  OFFICIAL_ANNOUNCEMENTS_ID,
  PublicMemberProfile,
  ReportTargetType,
} from '../types/chat';

type SidebarFilter = 'all' | 'dm' | 'group';

function formatRelativeTime(ts?: Timestamp | null): string {
  if (!ts) return '';
  const ms = ts.toMillis();
  const diff = Date.now() - ms;
  if (diff < 45_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMessageTime(ts?: Timestamp | null): string {
  if (!ts) return 'Sending...';
  return new Date(ts.toMillis()).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function renderMessageTextWithLinks(text: string): React.ReactNode {
  const parts = text.split(/(https?:\/\/[^\s<>()]+)/gi);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    /^https?:\/\//i.test(part) ? (
      <a
        key={idx}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="underline decoration-white/60 hover:decoration-white break-all"
      >
        {part}
      </a>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

// --- Scroll-Safe Conversation Row Component ---

interface ConversationRowProps {
  conversation: Conversation;
  displayName: string;
  partner: PublicMemberProfile | null;
  currentUid: string;
  isActive: boolean;
  isUnread: boolean;
  chatState?: ChatReadState;
  onSelect: () => void;
  onOpenMenu: () => void;
}

const ConversationRow: React.FC<ConversationRowProps> = ({
  conversation,
  displayName,
  partner,
  currentUid,
  isActive,
  isUnread,
  chatState,
  onSelect,
  onOpenMenu,
}) => {
  const { handlers, consumeLongPressClick } = useLongPressHandlers(() => {
    onOpenMenu();
  });

  const isMuted = Boolean(chatState?.muted);
  const isPinned = Boolean(chatState?.pinned);
  const lastPrefix =
    conversation.lastSenderId === currentUid
      ? 'You: '
      : conversation.type === 'group' && conversation.lastSenderName
        ? `${conversation.lastSenderName}: `
        : '';

  return (
    <div
      {...handlers}
      role="button"
      tabIndex={0}
      onClick={() => {
        if (consumeLongPressClick()) return;
        onSelect();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group w-full text-left p-2.5 rounded-2xl border transition-all flex items-center gap-3 cursor-pointer select-none ${
        isActive
          ? 'bg-[#22222F] border-[#FF6B00]/50 shadow-[0_0_18px_-8px_rgba(255,107,0,0.45)]'
          : 'bg-transparent border-transparent hover:bg-white/[0.04] hover:border-white/[0.07]'
      }`}
    >
      {conversation.type === 'dm' ? (
        <UserAvatar
          avatarId={partner?.avatarId || 'cyan-flare'}
          username={displayName}
          photoURL={partner?.photoURL}
          uid={partner?.uid}
          size="md"
        />
      ) : (
        <GroupAvatar
          conversationId={conversation.id}
          title={conversation.title}
          avatarColor={conversation.avatarColor}
          iconUrl={conversation.iconUrl}
          versionKey={conversation.iconUpdatedAt?.toMillis()}
          size="md"
        />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {isPinned && <Pin className="w-3 h-3 text-[#FACC15] shrink-0" />}
            <span
              className={`text-sm truncate ${
                isUnread ? 'font-extrabold text-white' : 'font-semibold text-[#E8E8F0]'
              }`}
            >
              {displayName}
            </span>
          </div>
          <span className="text-[10px] text-[#848499] shrink-0 tabular-nums">
            {formatRelativeTime(conversation.lastMessageAt)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 mt-0.5">
          <p
            className={`text-xs truncate ${
              isUnread ? 'text-[#F7F7FA] font-medium' : 'text-[#8E8EA4]'
            }`}
          >
            {conversation.lastMessageText
              ? `${lastPrefix}${conversation.lastMessageText}`
              : conversation.type === 'dm'
                ? 'Say hello!'
                : `${conversation.memberIds.length} members`}
          </p>
          <div className="flex items-center gap-1.5 shrink-0">
            {isMuted && <BellOff className="w-3.5 h-3.5 text-[#848499]" />}
            {isUnread && !isMuted && (
              <span className="w-2.5 h-2.5 rounded-full bg-[#FF6B00] shadow-[0_0_8px_#FF6B00]" />
            )}
            <button
              type="button"
              aria-label={`Conversation options for ${displayName}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenMenu();
              }}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10 transition-opacity"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// --- Scroll-Safe Message Row Component ---

interface MessageRowProps {
  message: ChatMessage;
  conversation: Conversation;
  currentUid: string;
  isPlatformAdmin: boolean;
  isGroupAdmin: boolean;
  canModerate: boolean;
  canReply: boolean;
  isEditing: boolean;
  editingText: string;
  onChangeEditingText: (val: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onOpenMenu: () => void;
  onQuickReply: () => void;
  onToggleReaction: (emoji: string) => void;
  onOpenLightbox: (msg: ChatMessage) => void;
}

const MessageRow: React.FC<MessageRowProps> = ({
  message,
  conversation,
  currentUid,
  isPlatformAdmin,
  isGroupAdmin,
  canModerate,
  canReply,
  isEditing,
  editingText,
  onChangeEditingText,
  onCancelEdit,
  onSaveEdit,
  onOpenMenu,
  onQuickReply,
  onToggleReaction,
  onOpenLightbox,
}) => {
  const { handlers } = useLongPressHandlers(() => {
    onOpenMenu();
  }, isEditing);

  const isMine = message.senderId === currentUid;
  const isAnnouncement = conversation.type === 'announcement';
  const senderIsOwner = conversation.type === 'group' && message.senderId === conversation.ownerId;
  const senderIsAdmin =
    conversation.type === 'group' &&
    !senderIsOwner &&
    conversation.adminIds.includes(message.senderId);

  const reactionEntries = Object.entries(message.reactions ?? {}).filter(
    ([, uids]) => Array.isArray(uids) && uids.length > 0
  );

  // Announcement broadcast card layout
  if (isAnnouncement) {
    return (
      <article
        {...handlers}
        className="group rounded-2xl border border-[#FF6B00]/30 bg-gradient-to-br from-[#231B1A] via-[#1C1A24] to-[#1A1A22] p-4 sm:p-5 space-y-2.5 shadow-lg select-none sm:select-text"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <UserAvatar
              avatarId={message.senderAvatarId}
              username={message.senderName}
              size="sm"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-extrabold text-white">{message.senderName}</span>
                <span className="px-2 py-0.5 rounded-full bg-[#FF6B00]/20 border border-[#FF6B00]/45 text-[10px] font-bold text-[#FF8533]">
                  ANIKORA Admin
                </span>
              </div>
              <div className="text-[11px] text-[#9C9CB0]">
                {message.senderHandle} · {formatMessageTime(message.createdAt)}
                {message.editedAt && !message.isDeleted ? ' · edited' : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="Announcement actions"
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>

        {isEditing ? (
          <div className="space-y-2 pt-1">
            <textarea
              rows={2}
              value={editingText}
              onChange={(e) => onChangeEditingText(e.target.value)}
              maxLength={1000}
              className="w-full px-3 py-2 rounded-xl bg-[#121218] border border-[#FF6B00]/50 text-sm text-white focus:outline-none"
            />
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={onCancelEdit}
                className="px-3 py-1 rounded-lg bg-white/10 text-xs text-[#D6D6E4]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onSaveEdit}
                className="px-3 py-1 rounded-lg bg-[#FF6B00] text-xs font-bold text-[#121216]"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {message.attachment && !message.isDeleted && (
              <MessageAttachmentBlock
                conversationId={conversation.id}
                attachment={message.attachment}
                onOpenLightbox={() => onOpenLightbox(message)}
              />
            )}
            <p
              className={`text-sm leading-relaxed whitespace-pre-wrap break-words ${
                message.isDeleted ? 'italic text-[#848499]' : 'text-[#F3F3F8]'
              }`}
            >
              {message.isDeleted ? message.text : renderMessageTextWithLinks(message.text)}
            </p>
          </div>
        )}

        {reactionEntries.length > 0 && !message.isDeleted && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {reactionEntries.map(([emoji, uids]) => {
              const mine = uids.includes(currentUid);
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onToggleReaction(emoji)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition-all ${
                    mine
                      ? 'bg-[#FF6B00]/25 border-[#FF6B00]/60 text-white'
                      : 'bg-white/[0.06] border-white/10 text-[#D6D6E4] hover:border-white/25'
                  }`}
                >
                  <span>{emoji}</span>
                  <span className="font-mono text-[11px] font-bold">{uids.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </article>
    );
  }

  // Standard DM / Group message bubble
  void isPlatformAdmin;
  void isGroupAdmin;
  void canModerate;

  return (
    <div
      {...handlers}
      className={`group flex items-end gap-2.5 select-none sm:select-text ${
        isMine ? 'flex-row-reverse' : 'flex-row'
      }`}
    >
      {!isMine && (
        <UserAvatar
          avatarId={message.senderAvatarId}
          username={message.senderName}
          size="sm"
        />
      )}

      <div
        className={`max-w-[82%] sm:max-w-[70%] space-y-1 flex flex-col ${
          isMine ? 'items-end' : 'items-start'
        }`}
      >
        <div
          className={`flex items-center gap-1.5 text-[11px] px-1 ${
            isMine ? 'flex-row-reverse' : 'flex-row'
          }`}
        >
          <span className="font-bold text-[#D6D6E4]">{isMine ? 'You' : message.senderName}</span>
          {senderIsOwner && <span className="text-[10px] font-bold text-[#FACC15]">Owner</span>}
          {senderIsAdmin && <span className="text-[10px] font-bold text-[#A78BFA]">Admin</span>}
          <span className="text-[#848499] tabular-nums">
            {formatMessageTime(message.createdAt)}
          </span>
          {message.editedAt && !message.isDeleted && (
            <span className="text-[#848499] text-[10px]">(edited)</span>
          )}
        </div>

        {isEditing ? (
          <div className="w-full min-w-[240px] rounded-2xl bg-[#22222E] border border-[#FF6B00]/50 p-2.5 space-y-2">
            <input
              type="text"
              value={editingText}
              onChange={(e) => onChangeEditingText(e.target.value)}
              maxLength={1000}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onSaveEdit();
                } else if (e.key === 'Escape') {
                  onCancelEdit();
                }
              }}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#121218] text-sm text-white focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={onCancelEdit}
                className="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] text-[#D6D6E4]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onSaveEdit}
                className="px-2.5 py-1 rounded-lg bg-[#FF6B00] text-[11px] font-bold text-[#121216]"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <div className={`flex items-center gap-1.5 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
            <div
              className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words space-y-2 ${
                message.isDeleted
                  ? 'bg-white/[0.04] border border-white/[0.08] italic text-[#848499]'
                  : isMine
                    ? 'bg-gradient-to-br from-[#FF6B00] to-[#EA580C] text-white rounded-br-md shadow-[0_6px_18px_-8px_rgba(255,107,0,0.65)]'
                    : 'bg-[#232330] border border-white/[0.07] text-[#F3F3F8] rounded-bl-md'
              }`}
            >
              {/* Quoted Reply Preview */}
              {message.replyTo && !message.isDeleted && (
                <div
                  className={`px-2.5 py-1.5 rounded-xl border-l-2 text-xs ${
                    isMine
                      ? 'bg-black/20 border-white/75 text-white/95'
                      : 'bg-black/25 border-[#FF6B00] text-[#D6D6E4]'
                  }`}
                >
                  <div className="font-bold text-[11px] opacity-90">
                    {message.replyTo.senderName}
                  </div>
                  <div className="line-clamp-2 opacity-80">{message.replyTo.text}</div>
                </div>
              )}

              {/* Shared Media / File Attachment */}
              {message.attachment && !message.isDeleted && (
                <MessageAttachmentBlock
                  conversationId={conversation.id}
                  attachment={message.attachment}
                  onOpenLightbox={() => onOpenLightbox(message)}
                />
              )}

              <div>
                {message.isDeleted ? message.text : renderMessageTextWithLinks(message.text)}
              </div>
            </div>

            {/* Subtle Desktop Hover Triggers (Reply / React / Menu) */}
            {!message.isDeleted && (
              <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0">
                {canReply && (
                  <button
                    type="button"
                    onClick={onQuickReply}
                    aria-label="Reply to message"
                    title="Reply"
                    className="p-1.5 rounded-lg text-[#848499] hover:text-[#22D3EE] hover:bg-white/10"
                  >
                    <Reply className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenMenu}
                  aria-label="React or more options"
                  title="React & options"
                  className="p-1.5 rounded-lg text-[#848499] hover:text-white hover:bg-white/10"
                >
                  <SmilePlus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Emoji Reaction Pills */}
        {reactionEntries.length > 0 && !message.isDeleted && (
          <div
            className={`flex flex-wrap items-center gap-1 pt-0.5 ${
              isMine ? 'justify-end' : 'justify-start'
            }`}
          >
            {reactionEntries.map(([emoji, uids]) => {
              const mine = uids.includes(currentUid);
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onToggleReaction(emoji)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition-all ${
                    mine
                      ? 'bg-[#FF6B00]/25 border-[#FF6B00]/65 text-white'
                      : 'bg-[#1D1D28] border-white/10 text-[#D6D6E4] hover:border-white/25'
                  }`}
                >
                  <span>{emoji}</span>
                  <span className="font-mono text-[10px] font-bold">{uids.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const MessageAttachmentBlock: React.FC<{
  conversationId: string;
  attachment: MessageAttachment;
  onOpenLightbox: () => void;
}> = ({ conversationId, attachment, onOpenLightbox }) => {
  if (attachment.kind === 'image') {
    return (
      <div className="rounded-xl overflow-hidden border border-white/15 max-w-[260px]">
        <ChatMediaImage
          conversationId={conversationId}
          url={attachment.url}
          assetId={attachment.assetId}
          alt={attachment.name}
          onClick={onOpenLightbox}
          className="w-full max-h-60 object-cover"
        />
      </div>
    );
  }

  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="flex items-center gap-2.5 p-2.5 rounded-xl bg-black/25 border border-white/15 hover:bg-black/35 transition-colors"
    >
      <FileText className="w-4 h-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold truncate">{attachment.name}</div>
        <div className="text-[10px] opacity-80">
          {Math.max(1, Math.round(attachment.sizeBytes / 1024))} KB
        </div>
      </div>
      <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-80" />
    </a>
  );
};

// --- Main ChatsPage ---

export const ChatsPage: React.FC = () => {
  const { pushToast } = useAniverse();
  const {
    user,
    authReady,
    signingIn,
    authError,
    isPlatformAdmin,
    myPublicProfile,
    signInWithGoogle,
  } = useAuth();
  const {
    announcementsChannel,
    conversations,
    chatStates,
    blockedUsers,
    memberProfiles,
    discoverableUsers,
    loadingDirectory,
    activeConversationId,
    setActiveConversationId,
    pendingInviteCode,
    clearPendingInviteCode,
    unreadMap,
    totalUnreadCount,
    refreshDirectory,
    ensureProfilesLoaded,
    markAsRead,
    getConversationDisplayName,
    getDmPartnerProfile,
    getDmPartnerUid,
    isConversationHiddenByDelete,
  } = useChat();

  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>('all');
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [showArchivedSection, setShowArchivedSection] = useState(false);
  const [mobileShowThread, setMobileShowThread] = useState(false);

  // Active thread messages + cursor pagination
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [oldestDoc, setOldestDoc] = useState<DocumentSnapshot | null>(null);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Composer, Reply, Forwarding & Inline Editing
  const [composerText, setComposerText] = useState('');
  const [replyingTo, setReplyingTo] = useState<MessageReplyRef | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardingToId, setForwardingToId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [initializingAnnouncements, setInitializingAnnouncements] = useState(false);

  // Modals & Context Menus
  const [showNewDmModal, setShowNewDmModal] = useState(false);
  const [showNewGroupModal, setShowNewGroupModal] = useState(false);
  const [showJoinInviteModal, setShowJoinInviteModal] = useState(false);
  const [groupInfoModalConvId, setGroupInfoModalConvId] = useState<string | null>(null);
  const [dmProfilePartnerUid, setDmProfilePartnerUid] = useState<string | null>(null);
  const [contextMenuConv, setContextMenuConv] = useState<Conversation | null>(null);
  const [contextMenuMsg, setContextMenuMsg] = useState<ChatMessage | null>(null);
  const [reportTarget, setReportTarget] = useState<{
    type: ReportTargetType;
    targetId: string;
    conversationId?: string;
    label: string;
  } | null>(null);
  const [lightboxMsg, setLightboxMsg] = useState<ChatMessage | null>(null);

  // New DM state
  const [dmSearch, setDmSearch] = useState('');
  const [creatingDmUid, setCreatingDmUid] = useState<string | null>(null);

  // New Group state
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupColor, setGroupColor] = useState<string>(GROUP_ACCENT_COLORS[0].id);
  const [selectedGroupMemberUids, setSelectedGroupMemberUids] = useState<string[]>([]);
  const [groupMemberSearch, setGroupMemberSearch] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const prevThreadIdRef = useRef<string | null>(null);
  const lastMarkedReadKeyRef = useRef<string>('');

  // Auto-open Join Invite Modal when user arrives via ?invite=CODE
  useEffect(() => {
    if (user && pendingInviteCode) {
      setShowJoinInviteModal(true);
    }
  }, [user, pendingInviteCode]);

  // Default selection when landing on Chats
  useEffect(() => {
    if (!user) return;
    if (!activeConversationId) {
      setActiveConversationId(OFFICIAL_ANNOUNCEMENTS_ID);
    }
  }, [user, activeConversationId, setActiveConversationId]);

  const activeConversation: Conversation | null = useMemo(() => {
    if (!activeConversationId) return null;
    if (activeConversationId === OFFICIAL_ANNOUNCEMENTS_ID) {
      return announcementsChannel;
    }
    return conversations.find((c) => c.id === activeConversationId) ?? null;
  }, [activeConversationId, announcementsChannel, conversations]);

  const groupInfoConversation: Conversation | null = useMemo(() => {
    if (!groupInfoModalConvId) return null;
    return conversations.find((c) => c.id === groupInfoModalConvId) ?? null;
  }, [groupInfoModalConvId, conversations]);

  const isViewingAnnouncementsSlot = activeConversationId === OFFICIAL_ANNOUNCEMENTS_ID;

  useEffect(() => {
    if (activeConversation && activeConversation.memberIds.length > 0) {
      void ensureProfilesLoaded(activeConversation.memberIds);
    }
  }, [activeConversation, ensureProfilesLoaded]);

  // Reset composer/reply/edit when switching threads
  useEffect(() => {
    setEditingMsgId(null);
    setEditingMsgText('');
    setReplyingTo(null);
  }, [activeConversationId]);

  // Subscribe to real-time latest messages for the active conversation ONLY
  useEffect(() => {
    if (!user || !activeConversation) {
      setLiveMessages([]);
      setOlderMessages([]);
      setOldestDoc(null);
      setHasMoreOlder(false);
      setLoadingMessages(false);
      prevThreadIdRef.current = null;
      return;
    }

    setLoadingMessages(true);
    setOlderMessages([]);
    setOldestDoc(null);
    setHasMoreOlder(false);

    const convId = activeConversation.id;
    const unsub = subscribeConversationMessages(
      convId,
      DEFAULT_MESSAGES_PAGE_SIZE,
      ({ messages, oldestDoc: cursor, hasMore }) => {
        setLiveMessages(messages);
        if (prevThreadIdRef.current !== convId) {
          setOldestDoc(cursor);
          setHasMoreOlder(hasMore);
          prevThreadIdRef.current = convId;
        }
        setLoadingMessages(false);
      },
      () => {
        setLoadingMessages(false);
      }
    );

    return () => {
      unsub();
      prevThreadIdRef.current = null;
    };
  }, [user, activeConversation?.id]);

  // Auto-mark conversation read when opened (deduped so no redundant writes fire while snapshot propagates)
  const activeLastMsgMs = activeConversation?.lastMessageAt?.toMillis() ?? 0;
  useEffect(() => {
    if (!user || !activeConversation) return;
    const st = chatStates[activeConversation.id];
    const lastReadMs = st?.lastReadAt?.toMillis() ?? 0;
    const hasNewIncoming =
      activeLastMsgMs > lastReadMs &&
      activeConversation.lastSenderId !== user.uid &&
      Boolean(activeConversation.lastMessageText);

    if (hasNewIncoming || (!st && activeConversation.lastMessageText && activeConversation.lastSenderId !== user.uid)) {
      const markKey = `${activeConversation.id}:${activeLastMsgMs}`;
      if (lastMarkedReadKeyRef.current === markKey) return;
      lastMarkedReadKeyRef.current = markKey;
      void markAsRead(activeConversation.id, activeLastMsgMs);
    }
  }, [user, activeConversation?.id, activeLastMsgMs, chatStates, markAsRead]);

  // Merge older + live messages and respect per-user DM clear timestamp (`deletedBeforeAt`)
  const combinedMessages = useMemo(() => {
    const byId = new Map<string, ChatMessage>();
    olderMessages.forEach((m) => byId.set(m.id, m));
    liveMessages.forEach((m) => byId.set(m.id, m));

    const deletedBeforeMs = activeConversation
      ? chatStates[activeConversation.id]?.deletedBeforeAt?.toMillis() ?? 0
      : 0;

    return Array.from(byId.values())
      .filter((m) => {
        if (!deletedBeforeMs) return true;
        const msgMs = m.createdAt?.toMillis() ?? Date.now();
        return msgMs > deletedBeforeMs;
      })
      .sort((a, b) => {
        const aTime = a.createdAt?.toMillis() ?? Number.MAX_SAFE_INTEGER;
        const bTime = b.createdAt?.toMillis() ?? Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      });
  }, [olderMessages, liveMessages, activeConversation, chatStates]);

  // Auto-scroll to bottom when switching conversation or receiving a new live message
  const latestLiveId = liveMessages[liveMessages.length - 1]?.id ?? '';
  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeConversation?.id, latestLiveId]);

  // Partition conversations into Pinned, Regular Active, and Archived (excluding hidden deleted DMs)
  const { pinnedConversations, activeConversations, archivedConversations } = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    const visible = conversations.filter((conv) => {
      if (isConversationHiddenByDelete(conv)) return false;
      if (sidebarFilter !== 'all' && conv.type !== sidebarFilter) return false;
      if (!q) return true;
      const displayName = getConversationDisplayName(conv).toLowerCase();
      const preview = conv.lastMessageText.toLowerCase();
      return displayName.includes(q) || preview.includes(q);
    });

    const pinned: Conversation[] = [];
    const regular: Conversation[] = [];
    const archived: Conversation[] = [];

    visible.forEach((conv) => {
      const st = chatStates[conv.id];
      if (st?.archived) {
        archived.push(conv);
      } else if (st?.pinned) {
        pinned.push(conv);
      } else {
        regular.push(conv);
      }
    });

    return {
      pinnedConversations: pinned,
      activeConversations: regular,
      archivedConversations: archived,
    };
  }, [conversations, chatStates, sidebarFilter, sidebarSearch, getConversationDisplayName, isConversationHiddenByDelete]);

  const otherUsers = useMemo(() => {
    if (!user) return [];
    return discoverableUsers.filter((u) => u.uid !== user.uid);
  }, [discoverableUsers, user]);

  const filteredDmCandidates = useMemo(() => {
    const q = dmSearch.trim().toLowerCase();
    if (!q) return otherUsers;
    return otherUsers.filter(
      (u) => u.usernameLower.includes(q) || u.handleLower.includes(q)
    );
  }, [otherUsers, dmSearch]);

  const filteredGroupCandidates = useMemo(() => {
    const q = groupMemberSearch.trim().toLowerCase();
    if (!q) return otherUsers;
    return otherUsers.filter(
      (u) => u.usernameLower.includes(q) || u.handleLower.includes(q)
    );
  }, [otherUsers, groupMemberSearch]);

  // Long-press hook for Official Announcements channel row
  const announcementsLongPress = useLongPressHandlers(() => {
    if (announcementsChannel) {
      setContextMenuConv(announcementsChannel);
    }
  }, !announcementsChannel);

  const handleSelectConversation = (convId: string) => {
    setActiveConversationId(convId);
    setMobileShowThread(true);
    if (chatStates[convId]?.markedUnread) {
      void markAsRead(convId);
    }
  };

  const handleLoadOlder = async () => {
    if (!activeConversation || !oldestDoc || loadingOlder) return;
    const container = messagesContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const prevScrollTop = container?.scrollTop ?? 0;

    setLoadingOlder(true);
    try {
      const res = await loadOlderMessages(
        activeConversation.id,
        oldestDoc,
        DEFAULT_MESSAGES_PAGE_SIZE
      );
      if (res.messages.length > 0) {
        setOlderMessages((prev) => [...res.messages, ...prev]);
        // Preserve visual scroll position after prepending older messages
        window.requestAnimationFrame(() => {
          if (messagesContainerRef.current) {
            const nextScrollHeight = messagesContainerRef.current.scrollHeight;
            messagesContainerRef.current.scrollTop =
              prevScrollTop + (nextScrollHeight - prevScrollHeight);
          }
        });
      }
      setOldestDoc(res.oldestDoc);
      setHasMoreOlder(res.hasMore);
    } catch {
      pushToast('Could not load older messages.', 'error');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleMessageListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (e.currentTarget.scrollTop < 60 && hasMoreOlder && !loadingOlder && !loadingMessages) {
      void handleLoadOlder();
    }
  };

  const handleInitializeAnnouncements = async () => {
    if (!myPublicProfile || !isPlatformAdmin) return;
    setInitializingAnnouncements(true);
    try {
      await initializeAnnouncementsChannel(myPublicProfile);
      pushToast('ANIKORA Announcements channel is now live.', 'success');
    } catch {
      pushToast('Unable to initialize Announcements channel.', 'error');
    } finally {
      setInitializingAnnouncements(false);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConversation || !myPublicProfile || !user) return;
    const text = composerText.trim();
    if (!text || sending) return;

    if (activeConversation.type === 'announcement' && !isPlatformAdmin) {
      pushToast('Only ANIKORA admins can broadcast in Announcements.', 'error');
      return;
    }

    setSending(true);
    const replySnapshot = replyingTo;

    try {
      setComposerText('');
      setReplyingTo(null);

      await sendChatMessage(activeConversation, myPublicProfile, text, {
        replyTo: replySnapshot,
      });
    } catch (err) {
      setComposerText(text);
      setReplyingTo(replySnapshot);
      pushToast(
        err instanceof Error ? err.message : 'Message failed to send. Please try again.',
        'error'
      );
    } finally {
      setSending(false);
    }
  };

  const handleForwardMessage = async (targetConv: Conversation) => {
    if (!forwardingMsg || !myPublicProfile || !user || forwardingToId) return;
    setForwardingToId(targetConv.id);
    try {
      const forwardedText = `↪ Forwarded from ${forwardingMsg.senderName}:\n${forwardingMsg.text}`.slice(
        0,
        1000
      );
      await sendChatMessage(targetConv, myPublicProfile, forwardedText);
      const targetName = getConversationDisplayName(targetConv);
      setForwardingMsg(null);
      setForwardSearch('');
      pushToast(`Forwarded message to ${targetName}.`, 'success');
    } catch {
      pushToast('Could not forward message.', 'error');
    } finally {
      setForwardingToId(null);
    }
  };

  const handleStartDm = async (target: PublicMemberProfile) => {
    if (!myPublicProfile) return;
    setCreatingDmUid(target.uid);
    try {
      const conv = await getOrCreateDirectMessage(myPublicProfile, target);
      setShowNewDmModal(false);
      setDmSearch('');
      setActiveConversationId(conv.id);
      setMobileShowThread(true);
      pushToast(`Chat opened with ${target.username}.`, 'success');
    } catch {
      pushToast('Could not start direct message.', 'error');
    } finally {
      setCreatingDmUid(null);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myPublicProfile || !groupTitle.trim() || creatingGroup) return;
    setCreatingGroup(true);
    try {
      const conv = await createGroupConversation(myPublicProfile, {
        title: groupTitle,
        description: groupDesc,
        avatarColor: groupColor,
        memberIds: selectedGroupMemberUids,
      });
      setShowNewGroupModal(false);
      setGroupTitle('');
      setGroupDesc('');
      setGroupColor(GROUP_ACCENT_COLORS[0].id);
      setSelectedGroupMemberUids([]);
      setGroupMemberSearch('');
      setActiveConversationId(conv.id);
      setMobileShowThread(true);
      pushToast(`Group "${conv.title}" created.`, 'success');
    } catch {
      pushToast('Could not create group chat.', 'error');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleToggleMuteFor = async (conv: Conversation) => {
    if (!user) return;
    const existingState = chatStates[conv.id];
    const nextMuted = !existingState?.muted;
    try {
      await upsertUserChatState(user.uid, conv.id, existingState, { muted: nextMuted });
      pushToast(nextMuted ? 'Notifications muted.' : 'Notifications unmuted.');
    } catch {
      pushToast('Could not update mute setting.', 'error');
    }
  };

  const handleTogglePinFor = async (conv: Conversation) => {
    if (!user) return;
    const existingState = chatStates[conv.id];
    const nextPinned = !existingState?.pinned;
    try {
      await upsertUserChatState(user.uid, conv.id, existingState, {
        pinned: nextPinned,
        archived: nextPinned ? false : existingState?.archived,
      });
      pushToast(nextPinned ? 'Chat pinned to top.' : 'Chat unpinned.');
    } catch {
      pushToast('Could not update pin state.', 'error');
    }
  };

  const handleToggleArchiveFor = async (conv: Conversation) => {
    if (!user) return;
    const existingState = chatStates[conv.id];
    const nextArchived = !existingState?.archived;
    try {
      await upsertUserChatState(user.uid, conv.id, existingState, {
        archived: nextArchived,
        pinned: nextArchived ? false : existingState?.pinned,
      });
      pushToast(nextArchived ? 'Chat moved to Archived.' : 'Chat unarchived.');
    } catch {
      pushToast('Could not update archive state.', 'error');
    }
  };

  const handleToggleUnreadFor = async (conv: Conversation) => {
    if (!user) return;
    const isCurrentlyUnread = Boolean(unreadMap[conv.id]);
    const existingState = chatStates[conv.id];
    try {
      if (isCurrentlyUnread) {
        await markAsRead(conv.id);
        pushToast('Marked as read.');
      } else {
        await upsertUserChatState(user.uid, conv.id, existingState, { markedUnread: true });
        pushToast('Marked as unread.');
      }
    } catch {
      pushToast('Could not update unread state.', 'error');
    }
  };

  const handleDeleteConversationFor = async (conv: Conversation) => {
    if (!user) return;
    if (conv.isPermanent || conv.type === 'announcement') return;
    try {
      if (conv.type === 'dm') {
        await upsertUserChatState(user.uid, conv.id, chatStates[conv.id], {
          deletedBeforeAt: 'now',
          pinned: false,
          archived: false,
          markedUnread: false,
        });
        if (activeConversationId === conv.id) {
          setActiveConversationId(OFFICIAL_ANNOUNCEMENTS_ID);
          setMobileShowThread(false);
        }
        pushToast('Chat history cleared for you.');
      } else if (conv.type === 'group' && (conv.ownerId === user.uid || isPlatformAdmin)) {
        await deleteGroupConversation(conv);
        if (activeConversationId === conv.id) {
          setActiveConversationId(OFFICIAL_ANNOUNCEMENTS_ID);
          setMobileShowThread(false);
        }
        pushToast(`Deleted group "${conv.title}".`);
      }
    } catch {
      pushToast('Could not delete conversation.', 'error');
    }
  };

  const handleToggleBlockPartner = async (partnerUid: string) => {
    if (!user) return;
    const isBlocked = Boolean(blockedUsers[partnerUid]);
    const prof = memberProfiles[partnerUid];
    try {
      if (isBlocked) {
        await unblockUser(user.uid, partnerUid);
        pushToast(`Unblocked ${prof?.username || 'user'}.`, 'success');
      } else {
        await blockUser(user.uid, {
          uid: partnerUid,
          username: prof?.username || 'ANIKORA Member',
          handle: prof?.handle || `@user_${partnerUid.slice(0, 6)}`,
        });
        pushToast(`Blocked ${prof?.username || 'user'}.`);
      }
    } catch {
      pushToast('Could not update block status.', 'error');
    }
  };

  const handleSaveEditMessage = async (messageId: string) => {
    if (!activeConversation || !editingMsgText.trim()) return;
    try {
      await editChatMessage(activeConversation.id, messageId, editingMsgText);
      setEditingMsgId(null);
      setEditingMsgText('');
      pushToast('Message updated.', 'success');
    } catch {
      pushToast('Could not edit message.', 'error');
    }
  };

  const handleSoftDeleteMessage = async (messageId: string) => {
    if (!activeConversation) return;
    try {
      await softDeleteChatMessage(activeConversation.id, messageId);
      pushToast('Message removed.');
    } catch {
      pushToast('Could not delete message.', 'error');
    }
  };

  // --- Loading Auth State ---
  if (!authReady) {
    return (
      <div className="min-h-[520px] rounded-3xl bg-[#1A1A22] border border-white/[0.08] flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-[#B8B8C7]">
          <Loader2 className="w-5 h-5 text-[#FF6B00] animate-spin" />
          Connecting to ANIKORA Chats...
        </div>
      </div>
    );
  }

  // --- Guest Sign-In Gate ---
  if (!user) {
    return (
      <section className="max-w-3xl mx-auto py-8">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1C1822] via-[#1A1A22] to-[#151A24] border border-[#FF6B00]/30 p-7 sm:p-10 shadow-2xl">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#FF6B00]/15 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-[#8B5CF6]/15 blur-3xl"
          />

          <div className="relative space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#FF6B00]/15 border border-[#FF6B00]/35 text-xs font-bold text-[#FF8533]">
              <MessageCircle className="w-3.5 h-3.5" />
              ANIKORA · YOUR ANIME. YOUR WORLD.
            </div>

            <div className="space-y-3">
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                Join live anime chats, squads &amp; official drops
              </h1>
              <p className="text-sm sm:text-base text-[#B8B8C7] max-w-2xl leading-relaxed">
                Sign in with your Google account to message fellow fans in real time, customize
                group squads with icons, invite links and role permissions, react &amp; reply to
                messages, and follow ANIKORA Announcements.
              </p>
            </div>

            {pendingInviteCode && (
              <div className="rounded-2xl bg-[#22D3EE]/10 border border-[#22D3EE]/35 px-4 py-3 text-xs font-semibold text-cyan-100 flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#22D3EE] shrink-0" />
                Sign in with Google to accept your group invitation link!
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
              <div className="rounded-2xl bg-[#13131A]/90 border border-white/[0.08] p-4 space-y-1.5">
                <MessageSquarePlus className="w-5 h-5 text-[#22D3EE]" />
                <div className="font-display text-sm font-bold text-white">1-to-1 Direct Messages</div>
                <p className="text-xs text-[#9C9CB0] leading-relaxed">
                  Real-time DMs with replies, emoji reactions, message forwarding, pin &amp; mute.
                </p>
              </div>
              <div className="rounded-2xl bg-[#13131A]/90 border border-white/[0.08] p-4 space-y-1.5">
                <Users className="w-5 h-5 text-[#8B5CF6]" />
                <div className="font-display text-sm font-bold text-white">Advanced Groups</div>
                <p className="text-xs text-[#9C9CB0] leading-relaxed">
                  Custom group pictures, Owner &amp; Admin controls, and revocable invite links.
                </p>
              </div>
              <div className="rounded-2xl bg-[#13131A]/90 border border-white/[0.08] p-4 space-y-1.5">
                <Megaphone className="w-5 h-5 text-[#FF6B00]" />
                <div className="font-display text-sm font-bold text-white">Official Announcements</div>
                <p className="text-xs text-[#9C9CB0] leading-relaxed">
                  Stay synced with permanent ANIKORA releases &amp; Arena tournaments.
                </p>
              </div>
            </div>

            {authError && (
              <div className="rounded-xl bg-[#EC4899]/15 border border-[#EC4899]/40 px-4 py-3 text-xs font-medium text-pink-100">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void signInWithGoogle()}
                className="ani-btn-primary inline-flex items-center gap-2.5 px-6 py-3 rounded-xl text-sm font-bold disabled:opacity-60"
              >
                {signingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                {signingIn ? 'Signing in...' : 'Sign in with Google to Chat'}
              </button>
              <span className="text-xs text-[#848499]">
                Guests can keep browsing Home, Discover, Arena &amp; Community without signing in.
              </span>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // --- Authenticated Workspace Derived Values ---
  const activePartner = activeConversation ? getDmPartnerProfile(activeConversation) : null;
  const activePartnerUid = activeConversation ? getDmPartnerUid(activeConversation) : null;
  const isActivePartnerBlocked = Boolean(activePartnerUid && blockedUsers[activePartnerUid]);
  const activeTitle = activeConversation
    ? getConversationDisplayName(activeConversation)
    : 'ANIKORA Announcements';
  const activeMuted = activeConversation ? Boolean(chatStates[activeConversation.id]?.muted) : false;

  const activeGroupPerms = getResolvedGroupPermissions(activeConversation);
  const isGroupOwner = Boolean(
    activeConversation?.type === 'group' && activeConversation.ownerId === user.uid
  );
  const isGroupAdmin = Boolean(
    activeConversation?.type === 'group' &&
      (activeConversation.ownerId === user.uid || activeConversation.adminIds.includes(user.uid))
  );
  const canModerateActive = Boolean(
    isPlatformAdmin ||
      isGroupOwner ||
      (isGroupAdmin && activeGroupPerms.adminsCanModerateMessages)
  );
  const canSendInActive = Boolean(
    activeConversation &&
      (activeConversation.type === 'announcement'
        ? isPlatformAdmin
        : activeConversation.type === 'dm'
          ? !isActivePartnerBlocked
          : isGroupAdmin || activeGroupPerms.membersCanSendMessages)
  );

  const forwardableConversations = conversations.filter((conv) => {
    if (isConversationHiddenByDelete(conv)) return false;
    if (conv.type === 'dm') {
      const pUid = getDmPartnerUid(conv);
      if (pUid && blockedUsers[pUid]) return false;
    } else if (conv.type === 'group') {
      const perms = getResolvedGroupPermissions(conv);
      const isAdm = conv.ownerId === user.uid || conv.adminIds.includes(user.uid);
      if (!isAdm && !perms.membersCanSendMessages) return false;
    }
    const q = forwardSearch.trim().toLowerCase();
    if (!q) return true;
    return getConversationDisplayName(conv).toLowerCase().includes(q);
  });

  return (
    <div className="space-y-4">
      {/* Compact Workspace Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#FF6B00] to-[#EC4899] flex items-center justify-center shadow-[0_0_24px_-6px_rgba(255,107,0,0.75)]">
            <MessageCircle className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="font-display text-2xl font-extrabold text-white tracking-tight">
                ANIKORA Chats
              </h1>
              {totalUnreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#FF6B00] text-[#121216] text-[11px] font-extrabold tabular-nums">
                  {totalUnreadCount} unread
                </span>
              )}
              {isPlatformAdmin && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FACC15]/15 border border-[#FACC15]/40 text-[#FACC15] text-[11px] font-bold">
                  <ShieldCheck className="w-3 h-3" />
                  Platform Admin
                </span>
              )}
            </div>
            <p className="text-xs text-[#9C9CB0]">
              Signed in as{' '}
              <span className="text-white font-semibold">
                {myPublicProfile?.username || user.displayName}
              </span>{' '}
              <span className="text-[#22D3EE]">{myPublicProfile?.handle}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowJoinInviteModal(true)}
            className="ani-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-[#E8E8F0]"
          >
            <Link2 className="w-3.5 h-3.5 text-[#8B5CF6]" />
            Join Invite
          </button>
          <button
            type="button"
            onClick={() => {
              void refreshDirectory();
              setShowNewDmModal(true);
            }}
            className="ani-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white"
          >
            <MessageSquarePlus className="w-4 h-4 text-[#22D3EE]" />
            New DM
          </button>
          <button
            type="button"
            onClick={() => {
              void refreshDirectory();
              setShowNewGroupModal(true);
            }}
            className="ani-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold"
          >
            <Users className="w-4 h-4" />
            New Group
          </button>
        </div>
      </div>

      {/* Main Split-Pane Messenger Container */}
      <div className="rounded-3xl border border-white/[0.09] bg-[#16161D] overflow-hidden shadow-2xl grid grid-cols-1 md:grid-cols-[320px_1fr] lg:grid-cols-[345px_1fr] h-[calc(100vh-14.5rem)] min-h-[560px] max-h-[840px]">
        {/* LEFT PANE: Conversations & Official Channel Sidebar */}
        <aside
          className={`${
            mobileShowThread ? 'hidden md:flex' : 'flex'
          } flex-col border-r border-white/[0.08] bg-[#14141B] min-h-0`}
        >
          {/* Sidebar Search + Filter Tabs */}
          <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#848499] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={sidebarSearch}
                onChange={(e) => setSidebarSearch(e.target.value)}
                placeholder="Search chats..."
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#1D1D27] border border-white/[0.08] text-xs text-white placeholder-[#848499] focus:outline-none focus:border-[#FF6B00]/60"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#1B1B24] border border-white/[0.06]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'dm', label: 'DMs' },
                  { id: 'group', label: 'Groups' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSidebarFilter(tab.id)}
                  className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                    sidebarFilter === tab.id
                      ? 'bg-[#FF6B00] text-[#121216] shadow-sm'
                      : 'text-[#B8B8C7] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Channels & Threads List */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
            {/* Pinned Permanent Official Announcements Channel */}
            <div>
              <div className="px-2 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-[#FF8533]/90 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3" />
                Official Channel
              </div>
              <div
                {...announcementsLongPress.handlers}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (announcementsLongPress.consumeLongPressClick()) return;
                  handleSelectConversation(OFFICIAL_ANNOUNCEMENTS_ID);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSelectConversation(OFFICIAL_ANNOUNCEMENTS_ID);
                  }
                }}
                className={`w-full text-left p-3 rounded-2xl border transition-all flex items-center gap-3 cursor-pointer select-none ${
                  activeConversationId === OFFICIAL_ANNOUNCEMENTS_ID
                    ? 'bg-gradient-to-r from-[#FF6B00]/20 via-[#FF6B00]/10 to-transparent border-[#FF6B00]/55 shadow-[0_0_20px_-8px_rgba(255,107,0,0.65)]'
                    : 'bg-[#1A1820] border-[#FF6B00]/20 hover:border-[#FF6B00]/45 hover:bg-[#1F1C26]'
                }`}
              >
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#FF6B00] to-[#FACC15] flex items-center justify-center shrink-0 text-[#121216] shadow-md">
                  <Megaphone className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-extrabold text-white truncate">
                      {announcementsChannel
                        ? getConversationDisplayName(announcementsChannel)
                        : 'ANIKORA Announcements'}
                    </span>
                    <span className="text-[10px] text-[#9C9CB0] shrink-0">
                      {formatRelativeTime(announcementsChannel?.lastMessageAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-xs text-[#B8B8C7] truncate">
                      {announcementsChannel?.lastMessageText ||
                        (isPlatformAdmin
                          ? 'Tap to initialize official broadcasts'
                          : 'Official ANIKORA updates & drops')}
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {chatStates[OFFICIAL_ANNOUNCEMENTS_ID]?.muted && (
                        <BellOff className="w-3.5 h-3.5 text-[#848499]" />
                      )}
                      {unreadMap[OFFICIAL_ANNOUNCEMENTS_ID] &&
                        !chatStates[OFFICIAL_ANNOUNCEMENTS_ID]?.muted && (
                          <span className="w-2.5 h-2.5 rounded-full bg-[#FF6B00] shadow-[0_0_8px_#FF6B00]" />
                        )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Pinned Chats */}
            {pinnedConversations.length > 0 && (
              <div className="space-y-1">
                <div className="px-2 pb-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#FACC15]/90 flex items-center gap-1">
                  <Pin className="w-3 h-3" />
                  Pinned ({pinnedConversations.length})
                </div>
                {pinnedConversations.map((conv) => (
                  <ConversationRow
                    key={conv.id}
                    conversation={conv}
                    displayName={getConversationDisplayName(conv)}
                    partner={getDmPartnerProfile(conv)}
                    currentUid={user.uid}
                    isActive={activeConversationId === conv.id}
                    isUnread={Boolean(unreadMap[conv.id])}
                    chatState={chatStates[conv.id]}
                    onSelect={() => handleSelectConversation(conv.id)}
                    onOpenMenu={() => setContextMenuConv(conv)}
                  />
                ))}
              </div>
            )}

            {/* Regular Conversations */}
            <div className="space-y-1">
              <div className="px-2 pb-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#848499] flex items-center justify-between">
                <span>
                  {sidebarFilter === 'dm'
                    ? 'Direct Messages'
                    : sidebarFilter === 'group'
                      ? 'Group Chats'
                      : 'Messages'}
                </span>
                <span className="tabular-nums">{activeConversations.length}</span>
              </div>

              {activeConversations.length === 0 && pinnedConversations.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 p-5 text-center space-y-2">
                  <p className="text-xs font-semibold text-[#B8B8C7]">
                    {sidebarSearch ? 'No chats match your search.' : 'No conversations yet.'}
                  </p>
                  <p className="text-[11px] text-[#848499]">
                    Start a 1-to-1 DM, create a group, or join via invite link above.
                  </p>
                </div>
              ) : (
                activeConversations.map((conv) => (
                  <ConversationRow
                    key={conv.id}
                    conversation={conv}
                    displayName={getConversationDisplayName(conv)}
                    partner={getDmPartnerProfile(conv)}
                    currentUid={user.uid}
                    isActive={activeConversationId === conv.id}
                    isUnread={Boolean(unreadMap[conv.id])}
                    chatState={chatStates[conv.id]}
                    onSelect={() => handleSelectConversation(conv.id)}
                    onOpenMenu={() => setContextMenuConv(conv)}
                  />
                ))
              )}
            </div>

            {/* Collapsible Archived Chats Drawer */}
            {archivedConversations.length > 0 && (
              <div className="pt-1 border-t border-white/[0.06] space-y-1">
                <button
                  type="button"
                  onClick={() => setShowArchivedSection((prev) => !prev)}
                  className="w-full px-2.5 py-2 rounded-xl hover:bg-white/[0.04] flex items-center justify-between text-xs font-bold text-[#9C9CB0]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Archive className="w-3.5 h-3.5" />
                    Archived Chats ({archivedConversations.length})
                  </span>
                  {showArchivedSection ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {showArchivedSection &&
                  archivedConversations.map((conv) => (
                    <ConversationRow
                      key={conv.id}
                      conversation={conv}
                      displayName={getConversationDisplayName(conv)}
                      partner={getDmPartnerProfile(conv)}
                      currentUid={user.uid}
                      isActive={activeConversationId === conv.id}
                      isUnread={Boolean(unreadMap[conv.id])}
                      chatState={chatStates[conv.id]}
                      onSelect={() => handleSelectConversation(conv.id)}
                      onOpenMenu={() => setContextMenuConv(conv)}
                    />
                  ))}
              </div>
            )}
          </div>
        </aside>

        {/* CENTER ACTIVE THREAD PANE */}
        <div
          className={`${
            mobileShowThread ? 'flex' : 'hidden md:flex'
          } flex-col min-w-0 min-h-0 bg-[#181820]`}
        >
          {/* Clickable Chat Header (Tapping Group Name/Icon opens Full Group Info Screen!) */}
          <div className="h-16 px-4 border-b border-white/[0.08] bg-[#1A1A23]/95 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileShowThread(false)}
                aria-label="Back to conversations"
                className="md:hidden w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] flex items-center justify-center text-[#F7F7FA] shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={!activeConversation || isViewingAnnouncementsSlot}
                onClick={() => {
                  if (!activeConversation) return;
                  if (activeConversation.type === 'group') {
                    if (discoverableUsers.length === 0) void refreshDirectory();
                    setGroupInfoModalConvId(activeConversation.id);
                  } else if (activeConversation.type === 'dm' && activePartnerUid) {
                    setDmProfilePartnerUid(activePartnerUid);
                  }
                }}
                className={`flex items-center gap-3 min-w-0 text-left rounded-xl py-1 pr-2 transition-colors ${
                  activeConversation && !isViewingAnnouncementsSlot
                    ? 'hover:bg-white/[0.05] cursor-pointer'
                    : 'cursor-default'
                }`}
              >
                {isViewingAnnouncementsSlot ? (
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FF6B00] to-[#FACC15] flex items-center justify-center text-[#121216] shrink-0">
                    <Megaphone className="w-5 h-5" />
                  </div>
                ) : activeConversation?.type === 'dm' ? (
                  <UserAvatar
                    avatarId={activePartner?.avatarId || 'cyan-flare'}
                    username={activeTitle}
                    size="md"
                  />
                ) : activeConversation ? (
                  <GroupAvatar
                    conversationId={activeConversation.id}
                    title={activeConversation.title}
                    avatarColor={activeConversation.avatarColor}
                    iconUrl={activeConversation.iconUrl}
                    versionKey={activeConversation.iconUpdatedAt?.toMillis()}
                    size="md"
                  />
                ) : null}

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
                      {activeTitle}
                    </h2>
                    {isViewingAnnouncementsSlot && (
                      <span className="px-2 py-0.5 rounded-full bg-[#FF6B00]/20 border border-[#FF6B00]/40 text-[10px] font-bold text-[#FF8533] shrink-0">
                        Official
                      </span>
                    )}
                    {activeConversation?.type === 'group' && isGroupOwner && (
                      <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FACC15]/15 border border-[#FACC15]/35 text-[10px] font-bold text-[#FACC15] shrink-0">
                        <Crown className="w-2.5 h-2.5" />
                        Owner
                      </span>
                    )}
                    {activeConversation?.type === 'group' && !isGroupOwner && isGroupAdmin && (
                      <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 text-[10px] font-bold text-violet-200 shrink-0">
                        <Shield className="w-2.5 h-2.5" />
                        Admin
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#9C9CB0] truncate">
                    {isViewingAnnouncementsSlot
                      ? 'Permanent platform channel · Broadcasts from ANIKORA Admins'
                      : activeConversation?.type === 'dm'
                        ? `${activePartner?.handle || 'Direct Message'} · Tap for profile`
                        : `${activeConversation?.memberIds.length ?? 0} members · Tap for group info`}
                  </p>
                </div>
              </button>
            </div>

            {activeConversation && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleToggleMuteFor(activeConversation)}
                  title={activeMuted ? 'Unmute notifications' : 'Mute notifications'}
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors ${
                    activeMuted
                      ? 'bg-white/[0.08] border-white/20 text-[#FF8533]'
                      : 'bg-transparent border-white/[0.08] text-[#B8B8C7] hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  {activeMuted ? <BellOff className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
                </button>

                {activeConversation.type === 'group' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (discoverableUsers.length === 0) void refreshDirectory();
                      setGroupInfoModalConvId(activeConversation.id);
                    }}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-white/[0.05] border border-white/[0.1] text-xs font-bold text-[#E8E8F0] hover:border-[#FF6B00]/50 transition-colors"
                  >
                    <Info className="w-4 h-4 text-[#FF8533]" />
                    <span className="hidden sm:inline">Group Info</span>
                  </button>
                )}

                {activeConversation.type === 'dm' && activePartnerUid && (
                  <button
                    type="button"
                    onClick={() => setDmProfilePartnerUid(activePartnerUid)}
                    aria-label="View profile"
                    className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.1] flex items-center justify-center text-[#22D3EE] hover:border-[#22D3EE]/50 transition-colors"
                  >
                    <Info className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Thread Body */}
          {isViewingAnnouncementsSlot && !announcementsChannel ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="max-w-md w-full rounded-3xl bg-[#1E1B24] border border-[#FF6B00]/30 p-7 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#FF6B00] to-[#FACC15] text-[#121216] flex items-center justify-center mx-auto shadow-lg">
                  <Megaphone className="w-7 h-7" />
                </div>
                <h3 className="font-display text-xl font-extrabold text-white">
                  ANIKORA Announcements
                </h3>
                <p className="text-sm text-[#B8B8C7] leading-relaxed">
                  {isPlatformAdmin
                    ? 'Initialize the permanent official ANIKORA Announcements channel so all community members can receive platform broadcasts.'
                    : 'Official updates, seasonal anime alerts, and Arena event notices from the ANIKORA team will appear here as soon as the first broadcast is published.'}
                </p>
                {isPlatformAdmin && (
                  <button
                    type="button"
                    disabled={initializingAnnouncements}
                    onClick={() => void handleInitializeAnnouncements()}
                    className="ani-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold disabled:opacity-60"
                  >
                    {initializingAnnouncements ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    {initializingAnnouncements
                      ? 'Initializing...'
                      : 'Initialize Announcements Channel'}
                  </button>
                )}
              </div>
            </div>
          ) : !activeConversation ? (
            <div className="flex-1 flex items-center justify-center p-6 text-center">
              <div className="space-y-2 max-w-sm">
                <MessageCircle className="w-10 h-10 text-[#FF6B00]/70 mx-auto" />
                <h3 className="font-display text-lg font-bold text-white">Select a conversation</h3>
                <p className="text-xs text-[#9C9CB0]">
                  Pick a direct message, group chat, or ANIKORA Announcements from the sidebar.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Scrollable Message Stream (auto-loads older messages when scrolling up) */}
              <div
                ref={messagesContainerRef}
                onScroll={handleMessageListScroll}
                className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-4"
              >
                {hasMoreOlder && (
                  <div className="flex justify-center pb-2">
                    <button
                      type="button"
                      disabled={loadingOlder}
                      onClick={() => void handleLoadOlder()}
                      className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-xs font-semibold text-[#D6D6E4] transition-colors disabled:opacity-50"
                    >
                      {loadingOlder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {loadingOlder ? 'Loading history...' : 'Load older messages'}
                    </button>
                  </div>
                )}

                {loadingMessages ? (
                  <div className="h-full flex items-center justify-center py-12">
                    <Loader2 className="w-6 h-6 text-[#FF6B00] animate-spin" />
                  </div>
                ) : combinedMessages.length === 0 ? (
                  <div className="py-16 text-center space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center mx-auto">
                      <MessageCircle className="w-6 h-6 text-[#FF8533]" />
                    </div>
                    <div className="font-display text-base font-bold text-white">
                      Start the conversation
                    </div>
                    <p className="text-xs text-[#9C9CB0] max-w-xs mx-auto">
                      Long-press or right-click any message to react, reply, edit, or copy.
                    </p>
                  </div>
                ) : (
                  combinedMessages.map((msg) => (
                    <MessageRow
                      key={msg.id}
                      message={msg}
                      conversation={activeConversation}
                      currentUid={user.uid}
                      isPlatformAdmin={isPlatformAdmin}
                      isGroupAdmin={isGroupAdmin}
                      canModerate={canModerateActive}
                      canReply={canSendInActive}
                      isEditing={editingMsgId === msg.id}
                      editingText={editingMsgText}
                      onChangeEditingText={setEditingMsgText}
                      onCancelEdit={() => setEditingMsgId(null)}
                      onSaveEdit={() => void handleSaveEditMessage(msg.id)}
                      onOpenMenu={() => setContextMenuMsg(msg)}
                      onQuickReply={() =>
                        setReplyingTo({
                          messageId: msg.id,
                          senderName: msg.senderName,
                          text: msg.text.slice(0, 200),
                        })
                      }
                      onToggleReaction={(emoji) => {
                        void toggleMessageReaction(activeConversation.id, msg, emoji, user.uid).catch(
                          () => pushToast('Could not update reaction.', 'error')
                        );
                      }}
                      onOpenLightbox={(m) => setLightboxMsg(m)}
                    />
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer Area */}
              <div className="p-3.5 border-t border-white/[0.08] bg-[#16161E] space-y-2.5 shrink-0">
                {activeConversation.type === 'announcement' && !isPlatformAdmin ? (
                  <div className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-[#1E1B24] border border-[#FF6B00]/25 text-xs font-medium text-[#C8C8D6]">
                    <Lock className="w-3.5 h-3.5 text-[#FF8533] shrink-0" />
                    <span>
                      Read-only channel · Only ANIKORA platform admins can post official
                      announcements.
                    </span>
                  </div>
                ) : isActivePartnerBlocked && activePartnerUid ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-4 rounded-2xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-100">
                    <span className="inline-flex items-center gap-2 font-semibold">
                      <Ban className="w-4 h-4 text-rose-400" />
                      You blocked {activeTitle}. Unblock them to send messages.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggleBlockPartner(activePartnerUid)}
                      className="px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold text-white"
                    >
                      Unblock
                    </button>
                  </div>
                ) : !canSendInActive ? (
                  <div className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-[#1E1B24] border border-white/10 text-xs font-medium text-[#B8B8C7]">
                    <Lock className="w-3.5 h-3.5 text-[#8B5CF6] shrink-0" />
                    <span>Only group owners and admins can send messages in this group.</span>
                  </div>
                ) : (
                  <>
                    {/* Reply Preview Strip */}
                    {replyingTo && (
                      <div className="px-3.5 py-2 rounded-xl bg-[#20202C] border-l-2 border-[#FF6B00] flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-[#FF8533]">
                            Replying to {replyingTo.senderName}
                          </div>
                          <div className="text-xs text-[#C8C8D6] truncate">{replyingTo.text}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setReplyingTo(null)}
                          aria-label="Cancel reply"
                          className="p-1 rounded-lg text-[#9C9CB0] hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <form onSubmit={handleSendMessage} className="flex items-end gap-2">
                      <div className="flex-1 relative">
                        <textarea
                          rows={1}
                          value={composerText}
                          onChange={(e) => setComposerText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendMessage();
                            }
                          }}
                          maxLength={1000}
                          placeholder={
                            activeConversation.type === 'announcement'
                              ? 'Broadcast an official ANIKORA announcement...'
                              : `Message ${activeTitle}...`
                          }
                          className="w-full min-h-[44px] max-h-28 resize-none px-4 py-2.5 rounded-2xl bg-[#22222E] border border-white/[0.1] text-sm text-white placeholder-[#848499] focus:outline-none focus:border-[#FF6B00]/65"
                        />
                        {composerText.length > 800 && (
                          <span className="absolute right-3 bottom-2 text-[10px] font-mono text-[#FACC15]">
                            {composerText.length}/1000
                          </span>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={sending || !composerText.trim()}
                        aria-label="Send message"
                        className="ani-btn-primary h-11 px-4 rounded-2xl inline-flex items-center justify-center gap-2 text-xs font-bold shrink-0 disabled:opacity-45"
                      >
                        {sending ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        <span className="hidden sm:inline">
                          {activeConversation.type === 'announcement' ? 'Broadcast' : 'Send'}
                        </span>
                      </button>
                    </form>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* FULL GROUP INFORMATION SCREEN */}
      <GroupInfoModal
        open={Boolean(groupInfoConversation)}
        conversation={groupInfoConversation}
        currentUid={user.uid}
        isPlatformAdmin={isPlatformAdmin}
        isMuted={groupInfoConversation ? Boolean(chatStates[groupInfoConversation.id]?.muted) : false}
        memberProfiles={memberProfiles}
        discoverableUsers={discoverableUsers}
        onClose={() => setGroupInfoModalConvId(null)}
        onToggleMute={() => {
          if (groupInfoConversation) void handleToggleMuteFor(groupInfoConversation);
        }}
        onReportGroup={() => {
          if (groupInfoConversation) {
            setReportTarget({
              type: 'group',
              targetId: groupInfoConversation.id,
              conversationId: groupInfoConversation.id,
              label: groupInfoConversation.title,
            });
          }
        }}
        onLeftOrDeleted={() => {
          setActiveConversationId(OFFICIAL_ANNOUNCEMENTS_ID);
          setMobileShowThread(false);
        }}
        onToast={pushToast}
      />

      {/* CONVERSATION LONG-PRESS / RIGHT-CLICK MENU */}
      <ConversationContextMenu
        conversation={contextMenuConv}
        displayName={contextMenuConv ? getConversationDisplayName(contextMenuConv) : ''}
        chatState={contextMenuConv ? chatStates[contextMenuConv.id] : undefined}
        isUnread={contextMenuConv ? Boolean(unreadMap[contextMenuConv.id]) : false}
        isOwner={Boolean(contextMenuConv && contextMenuConv.ownerId === user.uid)}
        isPlatformAdmin={isPlatformAdmin}
        isPartnerBlocked={Boolean(
          contextMenuConv &&
            contextMenuConv.type === 'dm' &&
            getDmPartnerUid(contextMenuConv) &&
            blockedUsers[getDmPartnerUid(contextMenuConv)!]
        )}
        onClose={() => setContextMenuConv(null)}
        onOpenChat={() => {
          if (contextMenuConv) handleSelectConversation(contextMenuConv.id);
        }}
        onToggleUnread={() => {
          if (contextMenuConv) void handleToggleUnreadFor(contextMenuConv);
        }}
        onTogglePin={() => {
          if (contextMenuConv) void handleTogglePinFor(contextMenuConv);
        }}
        onToggleMute={() => {
          if (contextMenuConv) void handleToggleMuteFor(contextMenuConv);
        }}
        onToggleArchive={() => {
          if (contextMenuConv) void handleToggleArchiveFor(contextMenuConv);
        }}
        onViewInfo={() => {
          if (!contextMenuConv) return;
          if (contextMenuConv.type === 'group') {
            setGroupInfoModalConvId(contextMenuConv.id);
          } else if (contextMenuConv.type === 'dm') {
            const pUid = getDmPartnerUid(contextMenuConv);
            if (pUid) setDmProfilePartnerUid(pUid);
          }
        }}
        onLeaveGroup={() => {
          if (!contextMenuConv || contextMenuConv.type !== 'group') return;
          void leaveGroupConversation(contextMenuConv, user.uid)
            .then(() => {
              pushToast(`Left "${contextMenuConv.title}".`);
              if (activeConversationId === contextMenuConv.id) {
                setActiveConversationId(OFFICIAL_ANNOUNCEMENTS_ID);
                setMobileShowThread(false);
              }
            })
            .catch(() => pushToast('Could not leave group.', 'error'));
        }}
        onDeleteConversation={() => {
          if (contextMenuConv) void handleDeleteConversationFor(contextMenuConv);
        }}
        onToggleBlockUser={() => {
          if (!contextMenuConv || contextMenuConv.type !== 'dm') return;
          const pUid = getDmPartnerUid(contextMenuConv);
          if (pUid) void handleToggleBlockPartner(pUid);
        }}
        onReport={() => {
          if (!contextMenuConv) return;
          if (contextMenuConv.type === 'dm') {
            const pUid = getDmPartnerUid(contextMenuConv);
            if (pUid) {
              setReportTarget({
                type: 'user',
                targetId: pUid,
                conversationId: contextMenuConv.id,
                label: getConversationDisplayName(contextMenuConv),
              });
            }
          } else if (contextMenuConv.type === 'group') {
            setReportTarget({
              type: 'group',
              targetId: contextMenuConv.id,
              conversationId: contextMenuConv.id,
              label: contextMenuConv.title,
            });
          }
        }}
      />

      {/* MESSAGE LONG-PRESS / RIGHT-CLICK MENU (WITH QUICK EMOJI REACTIONS) */}
      <MessageContextMenu
        message={contextMenuMsg}
        currentUid={user.uid}
        canReply={canSendInActive}
        canEdit={Boolean(
          contextMenuMsg &&
            !contextMenuMsg.isDeleted &&
            contextMenuMsg.senderId === user.uid &&
            (activeConversation?.type !== 'announcement' || isPlatformAdmin)
        )}
        canDelete={Boolean(
          contextMenuMsg &&
            !contextMenuMsg.isDeleted &&
            (contextMenuMsg.senderId === user.uid || canModerateActive)
        )}
        onClose={() => setContextMenuMsg(null)}
        onReact={(emoji) => {
          if (activeConversation && contextMenuMsg) {
            void toggleMessageReaction(activeConversation.id, contextMenuMsg, emoji, user.uid).catch(
              () => pushToast('Could not update reaction.', 'error')
            );
          }
        }}
        onReply={() => {
          if (!contextMenuMsg) return;
          setReplyingTo({
            messageId: contextMenuMsg.id,
            senderName: contextMenuMsg.senderName,
            text: contextMenuMsg.text.slice(0, 200),
          });
        }}
        onForward={() => {
          if (!contextMenuMsg || contextMenuMsg.isDeleted) return;
          setForwardingMsg(contextMenuMsg);
          setForwardSearch('');
        }}
        onCopy={() => {
          if (!contextMenuMsg) return;
          void navigator.clipboard
            .writeText(contextMenuMsg.text)
            .then(() => pushToast('Message copied to clipboard.', 'success'))
            .catch(() => pushToast('Could not copy text.', 'error'));
        }}
        onEdit={() => {
          if (!contextMenuMsg) return;
          setEditingMsgId(contextMenuMsg.id);
          setEditingMsgText(contextMenuMsg.text);
        }}
        onDelete={() => {
          if (contextMenuMsg) void handleSoftDeleteMessage(contextMenuMsg.id);
        }}
        onReport={() => {
          if (!contextMenuMsg || !activeConversation) return;
          setReportTarget({
            type: 'message',
            targetId: contextMenuMsg.id,
            conversationId: activeConversation.id,
            label: `Message by ${contextMenuMsg.senderName}`,
          });
        }}
      />

      {/* DM PARTNER PROFILE MODAL */}
      <DmProfileModal
        open={Boolean(dmProfilePartnerUid)}
        partner={dmProfilePartnerUid ? memberProfiles[dmProfilePartnerUid] ?? null : null}
        isMuted={
          dmProfilePartnerUid && activeConversation?.type === 'dm'
            ? Boolean(chatStates[activeConversation.id]?.muted)
            : false
        }
        isBlocked={Boolean(dmProfilePartnerUid && blockedUsers[dmProfilePartnerUid])}
        onClose={() => setDmProfilePartnerUid(null)}
        onToggleMute={() => {
          if (activeConversation?.type === 'dm') {
            void handleToggleMuteFor(activeConversation);
          }
        }}
        onToggleBlock={() => {
          if (dmProfilePartnerUid) void handleToggleBlockPartner(dmProfilePartnerUid);
        }}
        onReport={() => {
          if (!dmProfilePartnerUid) return;
          const prof = memberProfiles[dmProfilePartnerUid];
          setReportTarget({
            type: 'user',
            targetId: dmProfilePartnerUid,
            conversationId: activeConversation?.id,
            label: prof?.username || 'User',
          });
        }}
      />

      {/* MODERATION REPORT MODAL */}
      <ReportModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmit={async (reason, details) => {
          if (!reportTarget || !user) return;
          await submitModerationReport({
            reporterId: user.uid,
            targetType: reportTarget.type,
            targetId: reportTarget.targetId,
            conversationId: reportTarget.conversationId,
            reason,
            details,
          });
          pushToast('Report submitted. Thank you for keeping ANIKORA safe.', 'success');
        }}
      />

      {/* JOIN GROUP BY INVITE LINK / CODE MODAL */}
      <JoinInviteModal
        open={showJoinInviteModal}
        initialCode={pendingInviteCode}
        alreadyJoinedConversationIds={conversations.map((c) => c.id)}
        onClose={() => {
          setShowJoinInviteModal(false);
          clearPendingInviteCode();
        }}
        onLookup={lookupGroupInvite}
        onJoin={async (invite) => {
          const convId = await joinGroupByInvite(invite, user.uid);
          clearPendingInviteCode();
          setActiveConversationId(convId);
          setMobileShowThread(true);
          pushToast(`Joined "${invite.groupTitle}"!`, 'success');
        }}
        onOpenExisting={(convId) => {
          clearPendingInviteCode();
          setActiveConversationId(convId);
          setMobileShowThread(true);
        }}
      />

      {/* FULLSCREEN IMAGE LIGHTBOX */}
      {lightboxMsg?.attachment && activeConversation && (
        <div
          className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setLightboxMsg(null)}
        >
          <div className="max-w-3xl max-h-[85vh] relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxMsg(null)}
              className="absolute -top-10 right-0 p-2 rounded-xl bg-white/10 text-white hover:bg-white/20"
            >
              <X className="w-5 h-5" />
            </button>
            <ChatMediaImage
              conversationId={activeConversation.id}
              url={lightboxMsg.attachment.url}
              assetId={lightboxMsg.attachment.assetId}
              alt={lightboxMsg.attachment.name}
              className="max-h-[80vh] max-w-full rounded-2xl border border-white/15"
            />
          </div>
        </div>
      )}

      {/* MODAL 1: Start a 1-to-1 Direct Message */}
      {showNewDmModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowNewDmModal(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-white/15 p-5 sm:p-6 space-y-4 shadow-2xl ani-modal-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="w-5 h-5 text-[#22D3EE]" />
                <h2 className="font-display text-lg font-extrabold text-white">New Direct Message</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowNewDmModal(false)}
                className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#848499] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dmSearch}
                  onChange={(e) => setDmSearch(e.target.value)}
                  placeholder="Search by username or @handle..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#121218] border border-white/10 text-sm text-white placeholder-[#848499] focus:outline-none focus:border-[#22D3EE]/60"
                />
              </div>
              <button
                type="button"
                onClick={() => void refreshDirectory(true)}
                title="Refresh members"
                className="h-10 w-10 rounded-xl bg-[#121218] border border-white/10 flex items-center justify-center text-[#B8B8C7] hover:text-white"
              >
                <RefreshCw className={`w-4 h-4 ${loadingDirectory ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5">
              {loadingDirectory ? (
                <div className="py-8 flex justify-center">
                  <Loader2 className="w-5 h-5 text-[#FF6B00] animate-spin" />
                </div>
              ) : filteredDmCandidates.length === 0 ? (
                <div className="py-8 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-[#D6D6E4]">
                    No other signed-in members found yet
                  </p>
                  <p className="text-xs text-[#848499]">
                    When another fan signs into ANIKORA, they will appear here automatically.
                  </p>
                </div>
              ) : (
                filteredDmCandidates.map((member) => (
                  <button
                    key={member.uid}
                    type="button"
                    disabled={creatingDmUid === member.uid}
                    onClick={() => void handleStartDm(member)}
                    className="w-full p-3 rounded-2xl bg-[#14141C] hover:bg-[#222230] border border-white/[0.06] hover:border-[#22D3EE]/40 flex items-center justify-between gap-3 text-left transition-all"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar
                        avatarId={member.avatarId}
                        username={member.username}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">
                          {member.username}
                        </div>
                        <div className="text-xs text-[#22D3EE] truncate">{member.handle}</div>
                      </div>
                    </div>
                    {creatingDmUid === member.uid ? (
                      <Loader2 className="w-4 h-4 text-[#22D3EE] animate-spin shrink-0" />
                    ) : (
                      <span className="text-xs font-bold text-[#FF8533] shrink-0">Message</span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Create a Group Conversation */}
      {showNewGroupModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowNewGroupModal(false)}
        >
          <form
            onSubmit={handleCreateGroup}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-white/15 p-5 sm:p-6 space-y-4 shadow-2xl ani-modal-enter"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#FF6B00]" />
                <h2 className="font-display text-lg font-extrabold text-white">Create Group Chat</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowNewGroupModal(false)}
                className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="grp-title" className="text-xs font-semibold text-[#D6D6E4]">
                  Group Name
                </label>
                <input
                  id="grp-title"
                  type="text"
                  required
                  maxLength={80}
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="e.g. Shonen Watch Party"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#121218] border border-white/10 text-sm text-white placeholder-[#848499] focus:outline-none focus:border-[#FF6B00]/65"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="grp-desc" className="text-xs font-semibold text-[#D6D6E4]">
                  Description (optional)
                </label>
                <input
                  id="grp-desc"
                  type="text"
                  maxLength={240}
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Episode spoilers, weekly polls & theories"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#121218] border border-white/10 text-sm text-white placeholder-[#848499] focus:outline-none focus:border-[#FF6B00]/65"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#D6D6E4]">Group Accent Color</div>
                <div className="flex items-center gap-2.5">
                  {GROUP_ACCENT_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setGroupColor(c.id)}
                      aria-label={c.label}
                      className={`w-7 h-7 rounded-full border-2 transition-transform ${
                        groupColor === c.id ? 'border-white scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.id }}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#D6D6E4]">Add Members (optional)</span>
                  <span className="text-[#FF8533] font-bold">
                    {selectedGroupMemberUids.length} selected
                  </span>
                </div>
                <input
                  type="text"
                  value={groupMemberSearch}
                  onChange={(e) => setGroupMemberSearch(e.target.value)}
                  placeholder="Filter members..."
                  className="w-full h-9 px-3 rounded-xl bg-[#121218] border border-white/10 text-xs text-white placeholder-[#848499] focus:outline-none focus:border-[#8B5CF6]/60"
                />
                <div className="max-h-36 overflow-y-auto space-y-1 pt-0.5">
                  {filteredGroupCandidates.length === 0 ? (
                    <p className="text-[11px] text-[#848499] py-2 text-center">
                      You can create the group now and invite members anytime later.
                    </p>
                  ) : (
                    filteredGroupCandidates.map((m) => {
                      const picked = selectedGroupMemberUids.includes(m.uid);
                      return (
                        <button
                          key={m.uid}
                          type="button"
                          onClick={() =>
                            setSelectedGroupMemberUids((prev) =>
                              picked ? prev.filter((id) => id !== m.uid) : [...prev, m.uid]
                            )
                          }
                          className={`w-full px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-all ${
                            picked
                              ? 'bg-[#FF6B00]/15 border-[#FF6B00]/50 text-white'
                              : 'bg-[#14141C] border-white/[0.06] text-[#D6D6E4] hover:border-white/15'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{m.username}</div>
                            <div className="text-[10px] text-[#848499] truncate">{m.handle}</div>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              picked
                                ? 'bg-[#FF6B00] border-[#FF6B00] text-[#121216]'
                                : 'border-white/20'
                            }`}
                          >
                            {picked && <Check className="w-3.5 h-3.5" />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewGroupModal(false)}
                className="px-4 py-2 rounded-xl bg-white/[0.07] text-xs font-bold text-[#D6D6E4] hover:bg-white/[0.12]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingGroup || !groupTitle.trim()}
                className="ani-btn-primary inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
              >
                {creatingGroup && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Create Group
              </button>
            </div>
          </form>
        </div>
      )}
      {/* MODAL 3: Forward Text Message */}
      {forwardingMsg && (
        <div
          className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setForwardingMsg(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-white/15 p-5 sm:p-6 space-y-4 shadow-2xl ani-modal-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Forward className="w-5 h-5 text-[#FF8533]" />
                <h2 className="font-display text-lg font-extrabold text-white">Forward Message</h2>
              </div>
              <button
                type="button"
                onClick={() => setForwardingMsg(null)}
                className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#14141C] border-l-2 border-[#FF6B00] px-3.5 py-2.5">
              <div className="text-[11px] font-bold text-[#FF8533]">{forwardingMsg.senderName}</div>
              <p className="text-xs text-[#D6D6E4] line-clamp-3 mt-0.5 whitespace-pre-wrap">
                {forwardingMsg.text}
              </p>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[#848499] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={forwardSearch}
                onChange={(e) => setForwardSearch(e.target.value)}
                placeholder="Search chats or groups..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#121218] border border-white/10 text-sm text-white placeholder-[#848499] focus:outline-none focus:border-[#FF6B00]/60"
              />
            </div>

            <div className="max-h-64 overflow-y-auto space-y-1.5">
              {forwardableConversations.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#9C9CB0]">
                  No eligible chats available to forward to.
                </div>
              ) : (
                forwardableConversations.map((conv) => {
                  const name = getConversationDisplayName(conv);
                  const partner = getDmPartnerProfile(conv);
                  const isBusy = forwardingToId === conv.id;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      disabled={Boolean(forwardingToId)}
                      onClick={() => void handleForwardMessage(conv)}
                      className="w-full p-2.5 rounded-2xl bg-[#14141C] hover:bg-[#222230] border border-white/[0.06] hover:border-[#FF6B00]/40 flex items-center justify-between gap-3 text-left transition-all disabled:opacity-50"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {conv.type === 'dm' ? (
                          <UserAvatar
                            avatarId={partner?.avatarId || 'cyan-flare'}
                            username={name}
                            photoURL={partner?.photoURL}
                            uid={partner?.uid}
                            size="sm"
                          />
                        ) : (
                          <GroupAvatar
                            conversationId={conv.id}
                            title={conv.title}
                            avatarColor={conv.avatarColor}
                            iconUrl={conv.iconUrl}
                            versionKey={conv.iconUpdatedAt?.toMillis()}
                            size="sm"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-white truncate">{name}</div>
                          <div className="text-[11px] text-[#9C9CB0]">
                            {conv.type === 'group'
                              ? `Group · ${conv.memberIds.length} members`
                              : 'Direct Message'}
                          </div>
                        </div>
                      </div>
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 text-[#FF8533] animate-spin shrink-0" />
                      ) : (
                        <span className="text-xs font-bold text-[#FF8533] shrink-0">Send</span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
