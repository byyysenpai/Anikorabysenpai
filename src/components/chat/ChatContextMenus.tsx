import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Bell,
  BellOff,
  Check,
  Copy,
  Edit2,
  Flag,
  Forward,
  Info,
  Link2,
  Loader2,
  LogOut,
  Mail,
  MailOpen,
  MessageCircle,
  Pin,
  PinOff,
  Reply,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { UserAvatar } from '../AnimeArtwork';
import {
  ChatMessage,
  ChatReadState,
  Conversation,
  GroupInvite,
  PublicMemberProfile,
  QUICK_REACTION_EMOJIS,
  ReportTargetType,
} from '../../types/chat';
import { GroupAvatar } from './GroupAvatar';

// --- Scroll-Safe Mobile Long-Press + Desktop Right-Click Hook ---

export function useLongPressHandlers(
  onTrigger: (coords: { x: number; y: number }) => void,
  disabled = false,
  delayMs = 460
) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedRef = useRef(false);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const onTouchStart = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    const touch = e.touches[0];
    startPosRef.current = { x: touch.clientX, y: touch.clientY };
    longPressedRef.current = false;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      longPressedRef.current = true;
      onTrigger({ x: touch.clientX, y: touch.clientY });
    }, delayMs);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!startPosRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dist = Math.hypot(
      touch.clientX - startPosRef.current.x,
      touch.clientY - startPosRef.current.y
    );
    // Cancel long-press immediately if user is scrolling (>10px movement)
    if (dist > 10) {
      clearTimer();
      startPosRef.current = null;
    }
  };

  const onTouchEnd = () => {
    clearTimer();
    startPosRef.current = null;
  };

  const onContextMenu = (e: React.MouseEvent) => {
    if (disabled) return;
    e.preventDefault();
    onTrigger({ x: e.clientX, y: e.clientY });
  };

  const consumeLongPressClick = () => {
    if (longPressedRef.current) {
      longPressedRef.current = false;
      return true;
    }
    return false;
  };

  return {
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
      onContextMenu,
    },
    consumeLongPressClick,
  };
}

// --- Conversation Long-Press / Context Menu ---

interface ConversationContextMenuProps {
  conversation: Conversation | null;
  displayName: string;
  chatState?: ChatReadState;
  isUnread: boolean;
  isOwner: boolean;
  isPlatformAdmin: boolean;
  isPartnerBlocked: boolean;
  onClose: () => void;
  onOpenChat: () => void;
  onToggleUnread: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onToggleArchive: () => void;
  onViewInfo: () => void;
  onLeaveGroup: () => void;
  onDeleteConversation: () => void;
  onToggleBlockUser: () => void;
  onReport: () => void;
}

export const ConversationContextMenu: React.FC<ConversationContextMenuProps> = ({
  conversation,
  displayName,
  chatState,
  isUnread,
  isOwner,
  isPlatformAdmin,
  isPartnerBlocked,
  onClose,
  onOpenChat,
  onToggleUnread,
  onTogglePin,
  onToggleMute,
  onToggleArchive,
  onViewInfo,
  onLeaveGroup,
  onDeleteConversation,
  onToggleBlockUser,
  onReport,
}) => {
  if (!conversation) return null;

  const isPinned = Boolean(chatState?.pinned);
  const isMuted = Boolean(chatState?.muted);
  const isArchived = Boolean(chatState?.archived);
  const isDm = conversation.type === 'dm';
  const isGroup = conversation.type === 'group';
  const isAnnouncement = conversation.type === 'announcement';
  const canDelete =
    !conversation.isPermanent &&
    (isDm || (isGroup && (isOwner || isPlatformAdmin)));

  return (
    <div
      className="fixed inset-0 z-[65] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-[#1A1A24] border border-white/15 overflow-hidden shadow-2xl ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#15151E]">
          <div className="min-w-0">
            <div className="font-display text-sm font-extrabold text-white truncate">
              {displayName}
            </div>
            <div className="text-[11px] text-[#9C9CB0]">
              {isAnnouncement
                ? 'Official ANIKORA Channel'
                : isGroup
                  ? `Group · ${conversation.memberIds.length} members`
                  : 'Direct Message'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Actions List */}
        <div className="p-2 space-y-0.5 max-h-[70vh] overflow-y-auto">
          <MenuButton
            icon={<MessageCircle className="w-4 h-4 text-[#FF8533]" />}
            label="Open Chat"
            onClick={() => {
              onOpenChat();
              onClose();
            }}
          />

          <MenuButton
            icon={
              isUnread ? (
                <MailOpen className="w-4 h-4 text-[#22D3EE]" />
              ) : (
                <Mail className="w-4 h-4 text-[#22D3EE]" />
              )
            }
            label={isUnread ? 'Mark as Read' : 'Mark as Unread'}
            onClick={() => {
              onToggleUnread();
              onClose();
            }}
          />

          {!isAnnouncement && (
            <MenuButton
              icon={
                isPinned ? (
                  <PinOff className="w-4 h-4 text-[#FACC15]" />
                ) : (
                  <Pin className="w-4 h-4 text-[#FACC15]" />
                )
              }
              label={isPinned ? 'Unpin Chat' : 'Pin to Top'}
              onClick={() => {
                onTogglePin();
                onClose();
              }}
            />
          )}

          <MenuButton
            icon={
              isMuted ? (
                <Bell className="w-4 h-4 text-[#8B5CF6]" />
              ) : (
                <BellOff className="w-4 h-4 text-[#8B5CF6]" />
              )
            }
            label={isMuted ? 'Unmute Notifications' : 'Mute Notifications'}
            onClick={() => {
              onToggleMute();
              onClose();
            }}
          />

          {!isAnnouncement && (
            <MenuButton
              icon={
                isArchived ? (
                  <ArchiveRestore className="w-4 h-4 text-[#9C9CB0]" />
                ) : (
                  <Archive className="w-4 h-4 text-[#9C9CB0]" />
                )
              }
              label={isArchived ? 'Unarchive Chat' : 'Archive Chat'}
              onClick={() => {
                onToggleArchive();
                onClose();
              }}
            />
          )}

          {(isDm || isGroup) && (
            <MenuButton
              icon={<Info className="w-4 h-4 text-[#22D3EE]" />}
              label={isGroup ? 'View Group Info' : 'View Profile'}
              onClick={() => {
                onViewInfo();
                onClose();
              }}
            />
          )}

          {isGroup && !isOwner && (
            <MenuButton
              icon={<LogOut className="w-4 h-4 text-[#EC4899]" />}
              label="Leave Group"
              danger
              onClick={() => {
                onLeaveGroup();
                onClose();
              }}
            />
          )}

          {isDm && (
            <>
              <MenuButton
                icon={
                  isPartnerBlocked ? (
                    <UserCheck className="w-4 h-4 text-[#22D3EE]" />
                  ) : (
                    <Ban className="w-4 h-4 text-[#EC4899]" />
                  )
                }
                label={isPartnerBlocked ? 'Unblock User' : 'Block User'}
                danger={!isPartnerBlocked}
                onClick={() => {
                  onToggleBlockUser();
                  onClose();
                }}
              />
              <MenuButton
                icon={<Flag className="w-4 h-4 text-[#EC4899]" />}
                label="Report User"
                danger
                onClick={() => {
                  onReport();
                  onClose();
                }}
              />
            </>
          )}

          {isGroup && (
            <MenuButton
              icon={<Flag className="w-4 h-4 text-[#EC4899]" />}
              label="Report Group"
              danger
              onClick={() => {
                onReport();
                onClose();
              }}
            />
          )}

          {canDelete && (
            <MenuButton
              icon={<Trash2 className="w-4 h-4 text-rose-400" />}
              label={isDm ? 'Delete Chat History (For Me)' : 'Delete Group'}
              danger
              onClick={() => {
                onDeleteConversation();
                onClose();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};

// --- Message Long-Press / Context Menu (with Quick Reactions!) ---

interface MessageContextMenuProps {
  message: ChatMessage | null;
  currentUid: string;
  canReply: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onForward?: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReport: () => void;
}

export const MessageContextMenu: React.FC<MessageContextMenuProps> = ({
  message,
  currentUid,
  canReply,
  canEdit,
  canDelete,
  onClose,
  onReact,
  onReply,
  onForward,
  onCopy,
  onEdit,
  onDelete,
  onReport,
}) => {
  if (!message) return null;

  const isMine = message.senderId === currentUid;

  return (
    <div
      className="fixed inset-0 z-[65] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-[#1A1A24] border border-white/15 overflow-hidden shadow-2xl ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Quick Emoji Reaction Bar */}
        {!message.isDeleted && (
          <div className="px-3.5 py-3 border-b border-white/[0.08] bg-[#15151E] flex items-center justify-between gap-1">
            {QUICK_REACTION_EMOJIS.map((emoji) => {
              const active = Boolean(message.reactions?.[emoji]?.includes(currentUid));
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReact(emoji);
                    onClose();
                  }}
                  className={`w-10 h-10 rounded-2xl text-xl flex items-center justify-center transition-transform hover:scale-115 active:scale-95 ${
                    active
                      ? 'bg-[#FF6B00]/25 border border-[#FF6B00]/60 shadow-sm'
                      : 'hover:bg-white/10'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        )}

        {/* Quoted Preview */}
        <div className="px-4 py-2.5 bg-[#16161F] border-b border-white/[0.06]">
          <div className="text-[11px] font-bold text-[#FF8533]">{message.senderName}</div>
          <p className="text-xs text-[#C8C8D6] line-clamp-2 mt-0.5">{message.text}</p>
        </div>

        {/* Actions */}
        <div className="p-2 space-y-0.5">
          {!message.isDeleted && canReply && (
            <MenuButton
              icon={<Reply className="w-4 h-4 text-[#22D3EE]" />}
              label="Reply"
              onClick={() => {
                onReply();
                onClose();
              }}
            />
          )}

          {!message.isDeleted && onForward && (
            <MenuButton
              icon={<Forward className="w-4 h-4 text-[#FF8533]" />}
              label="Forward Message"
              onClick={() => {
                onForward();
                onClose();
              }}
            />
          )}

          {!message.isDeleted && (
            <MenuButton
              icon={<Copy className="w-4 h-4 text-[#B8B8C7]" />}
              label="Copy Text"
              onClick={() => {
                onCopy();
                onClose();
              }}
            />
          )}

          {canEdit && (
            <MenuButton
              icon={<Edit2 className="w-4 h-4 text-[#FACC15]" />}
              label="Edit Message"
              onClick={() => {
                onEdit();
                onClose();
              }}
            />
          )}

          {canDelete && (
            <MenuButton
              icon={<Trash2 className="w-4 h-4 text-rose-400" />}
              label={isMine ? 'Unsend / Delete Message' : 'Remove Message (Moderate)'}
              danger
              onClick={() => {
                onDelete();
                onClose();
              }}
            />
          )}

          {!isMine && !message.isDeleted && (
            <MenuButton
              icon={<Flag className="w-4 h-4 text-[#EC4899]" />}
              label="Report Message"
              danger
              onClick={() => {
                onReport();
                onClose();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};

const MenuButton: React.FC<{
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}> = ({ icon, label, danger = false, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full px-3.5 py-2.5 rounded-2xl text-left text-xs font-bold flex items-center gap-3 transition-colors ${
      danger
        ? 'text-rose-200 hover:bg-rose-500/15'
        : 'text-[#F0F0F6] hover:bg-white/[0.07]'
    }`}
  >
    {icon}
    <span>{label}</span>
  </button>
);

// --- DM Profile Modal ---

interface DmProfileModalProps {
  open: boolean;
  partner: PublicMemberProfile | null;
  isMuted: boolean;
  isBlocked: boolean;
  onClose: () => void;
  onToggleMute: () => void;
  onToggleBlock: () => void;
  onReport: () => void;
}

export const DmProfileModal: React.FC<DmProfileModalProps> = ({
  open,
  partner,
  isMuted,
  isBlocked,
  onClose,
  onToggleMute,
  onToggleBlock,
  onReport,
}) => {
  const { openUserProfile } = useAniverse();
  if (!open || !partner) return null;

  return (
    <div
      className="fixed inset-0 z-[65] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-[#1A1A23] border border-white/15 p-6 space-y-5 shadow-2xl ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3.5">
            <UserAvatar
              avatarId={partner.avatarId}
              username={partner.username}
              photoURL={partner.photoURL}
              uid={partner.uid}
              size="lg"
            />
            <div className="min-w-0">
              <h3 className="font-display text-lg font-extrabold text-white truncate">
                {partner.username}
              </h3>
              <div className="text-xs font-semibold text-[#22D3EE]">{partner.handle}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#C8C8D6] leading-relaxed rounded-2xl bg-[#14141C] border border-white/[0.07] p-3.5">
          {partner.bio || 'ANIKORA community member.'}
        </p>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              openUserProfile(partner.uid);
            }}
            className="ani-btn-primary w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
          >
            <Users className="w-4 h-4" />
            View Social Profile
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className="w-full py-2.5 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs font-bold text-white flex items-center justify-center gap-2"
          >
            {isMuted ? <Bell className="w-4 h-4 text-[#8B5CF6]" /> : <BellOff className="w-4 h-4 text-[#8B5CF6]" />}
            {isMuted ? 'Unmute Notifications' : 'Mute Notifications'}
          </button>

          <button
            type="button"
            onClick={onToggleBlock}
            className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 ${
              isBlocked
                ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                : 'bg-[#EC4899]/10 hover:bg-[#EC4899]/20 border-[#EC4899]/35 text-pink-200'
            }`}
          >
            {isBlocked ? <UserCheck className="w-4 h-4" /> : <Ban className="w-4 h-4" />}
            {isBlocked ? 'Unblock User' : 'Block User'}
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onReport();
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-bold text-rose-200 flex items-center justify-center gap-2"
          >
            <Flag className="w-4 h-4" />
            Report User
          </button>
        </div>
      </div>
    </div>
  );
};

// --- Report Modal ---

const REPORT_REASONS = [
  'Spam or unwanted promotion',
  'Harassment or hate speech',
  'Inappropriate or explicit content',
  'Impersonation or scam',
  'Other community guideline violation',
] as const;

interface ReportModalProps {
  target: {
    type: ReportTargetType;
    targetId: string;
    conversationId?: string;
    label: string;
  } | null;
  onClose: () => void;
  onSubmit: (reason: string, details: string) => Promise<void>;
}

export const ReportModal: React.FC<ReportModalProps> = ({ target, onClose, onSubmit }) => {
  const [reason, setReason] = useState<string>(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!target) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(reason, details);
      setDetails('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-rose-500/30 p-6 space-y-4 shadow-2xl ani-modal-enter"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-rose-400" />
            <h2 className="font-display text-lg font-extrabold text-white">
              Report {target.type === 'group' ? 'Group' : target.type === 'user' ? 'User' : 'Message'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#B8B8C7]">
          Submitting a report for <span className="text-white font-bold">{target.label}</span>.
          Reports are reviewed by ANIKORA platform moderators.
        </p>

        <div className="space-y-1.5">
          {REPORT_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setReason(r)}
              className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold flex items-center justify-between transition-all ${
                reason === r
                  ? 'bg-rose-500/15 border-rose-400/55 text-white'
                  : 'bg-[#14141C] border-white/[0.07] text-[#C8C8D6] hover:border-white/20'
              }`}
            >
              <span>{r}</span>
              {reason === r && <Check className="w-3.5 h-3.5 text-rose-300" />}
            </button>
          ))}
        </div>

        <div className="space-y-1">
          <label htmlFor="report-details" className="text-xs font-semibold text-[#C8C8D6]">
            Additional context (optional)
          </label>
          <textarea
            id="report-details"
            rows={2}
            maxLength={500}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Describe what happened..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#121218] border border-white/10 text-xs text-white placeholder-[#848499] focus:outline-none focus:border-rose-400"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/[0.07] text-xs font-bold text-[#D6D6E4]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white inline-flex items-center gap-2 disabled:opacity-50"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Submit Report
          </button>
        </div>
      </form>
    </div>
  );
};

// --- Join Group via Invite Link / Code Modal ---

interface JoinInviteModalProps {
  open: boolean;
  initialCode?: string | null;
  alreadyJoinedConversationIds: string[];
  onClose: () => void;
  onLookup: (code: string) => Promise<GroupInvite | null>;
  onJoin: (invite: GroupInvite) => Promise<void>;
  onOpenExisting: (conversationId: string) => void;
}

export const JoinInviteModal: React.FC<JoinInviteModalProps> = ({
  open,
  initialCode,
  alreadyJoinedConversationIds,
  onClose,
  onLookup,
  onJoin,
  onOpenExisting,
}) => {
  const [inputCode, setInputCode] = useState('');
  const [invite, setInvite] = useState<GroupInvite | null>(null);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const extractCode = (raw: string): string => {
    const trimmed = raw.trim();
    try {
      if (trimmed.includes('invite=')) {
        const u = new URL(trimmed);
        const param = u.searchParams.get('invite');
        if (param) return param.trim();
      }
    } catch {
      const m = trimmed.match(/invite=([a-zA-Z0-9_-]+)/);
      if (m) return m[1];
    }
    return trimmed;
  };

  const runLookup = async (raw: string) => {
    const code = extractCode(raw);
    if (!code) return;
    setLoading(true);
    setError(null);
    setInvite(null);
    try {
      const res = await onLookup(code);
      if (!res) {
        setError('No active group invitation found for that code.');
      } else if (res.revoked) {
        setError('This invitation link has been revoked by a group admin.');
      } else {
        setInvite(res);
      }
    } catch {
      setError('Could not verify invite code. Please check and try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && initialCode) {
      setInputCode(initialCode);
      void runLookup(initialCode);
    } else if (!open) {
      setInputCode('');
      setInvite(null);
      setError(null);
    }
  }, [open, initialCode]);

  if (!open) return null;

  const alreadyMember = invite ? alreadyJoinedConversationIds.includes(invite.conversationId) : false;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-white/15 p-6 space-y-4 shadow-2xl ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-[#22D3EE]" />
            <h2 className="font-display text-lg font-extrabold text-white">Join Group via Invite</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLookup(inputCode);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value)}
            placeholder="Paste invite link or code..."
            className="flex-1 h-10 px-3.5 rounded-xl bg-[#121218] border border-white/10 text-sm text-white placeholder-[#848499] focus:outline-none focus:border-[#22D3EE]/60"
          />
          <button
            type="submit"
            disabled={loading || !inputCode.trim()}
            className="ani-btn-secondary px-4 h-10 rounded-xl text-xs font-bold text-white disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Lookup'}
          </button>
        </form>

        {error && (
          <div className="rounded-xl bg-[#EC4899]/15 border border-[#EC4899]/40 px-3.5 py-2.5 text-xs text-pink-100">
            {error}
          </div>
        )}

        {invite && (
          <div className="rounded-2xl bg-[#14141C] border border-[#FF6B00]/30 p-4 space-y-4">
            <div className="flex items-center gap-3.5">
              <GroupAvatar
                conversationId={invite.conversationId}
                title={invite.groupTitle}
                avatarColor={invite.avatarColor}
                iconUrl={invite.iconUrl}
                size="lg"
              />
              <div className="min-w-0">
                <div className="font-display text-base font-extrabold text-white truncate">
                  {invite.groupTitle}
                </div>
                <p className="text-xs text-[#9C9CB0] line-clamp-2 mt-0.5">
                  {invite.groupDescription || 'ANIKORA group conversation'}
                </p>
              </div>
            </div>

            {alreadyMember ? (
              <button
                type="button"
                onClick={() => {
                  onOpenExisting(invite.conversationId);
                  onClose();
                }}
                className="w-full py-2.5 rounded-xl bg-[#22D3EE]/20 border border-[#22D3EE]/45 text-xs font-bold text-[#22D3EE] inline-flex items-center justify-center gap-2"
              >
                <Users className="w-4 h-4" />
                Already a Member — Open Group
              </button>
            ) : (
              <button
                type="button"
                disabled={joining}
                onClick={async () => {
                  setJoining(true);
                  try {
                    await onJoin(invite);
                    onClose();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Unable to join group.');
                  } finally {
                    setJoining(false);
                  }
                }}
                className="ani-btn-primary w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {joining ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
                {joining ? 'Joining...' : 'Join Group'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
