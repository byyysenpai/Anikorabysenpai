import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  BellOff,
  Calendar,
  Camera,
  Check,
  Copy,
  Crown,
  Edit2,
  Flag,
  Link2,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { UserAvatar } from '../AnimeArtwork';
import {
  addGroupMember,
  deleteGroupConversation,
  extractUrlsFromText,
  fetchConversationSharedItems,
  generateGroupInvite,
  leaveGroupConversation,
  removeGroupIcon,
  removeGroupMember,
  revokeGroupInvite,
  toggleGroupAdmin,
  transferGroupOwnership,
  updateGroupDetails,
  updateGroupPermissions,
  uploadGroupIcon,
} from '../../services/chatService';
import {
  ChatMessage,
  Conversation,
  getResolvedGroupPermissions,
  GROUP_ACCENT_COLORS,
  GroupPermissions,
  PublicMemberProfile,
} from '../../types/chat';
import { GroupAvatar } from './GroupAvatar';
import { ImageCropperModal } from './ImageCropperModal';

type InfoTab = 'members' | 'links' | 'settings';

interface GroupInfoModalProps {
  open: boolean;
  conversation: Conversation | null;
  currentUid: string;
  isPlatformAdmin: boolean;
  isMuted: boolean;
  memberProfiles: Record<string, PublicMemberProfile>;
  discoverableUsers: PublicMemberProfile[];
  onClose: () => void;
  onToggleMute: () => void;
  onReportGroup: () => void;
  onLeftOrDeleted: () => void;
  onToast: (text: string, tone?: 'default' | 'success' | 'error') => void;
}

export const GroupInfoModal: React.FC<GroupInfoModalProps> = ({
  open,
  conversation,
  currentUid,
  isPlatformAdmin,
  isMuted,
  memberProfiles,
  discoverableUsers,
  onClose,
  onToggleMute,
  onReportGroup,
  onLeftOrDeleted,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<InfoTab>('members');

  const [showCropper, setShowCropper] = useState(false);
  const [editingInfo, setEditingInfo] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState<string>(GROUP_ACCENT_COLORS[0].id);

  const [memberSearch, setMemberSearch] = useState('');
  const [showAddMember, setShowAddMember] = useState(false);
  const [addSearch, setAddSearch] = useState('');

  const [transferTargetUid, setTransferTargetUid] = useState<string | null>(null);
  const [confirmDanger, setConfirmDanger] = useState<'leave' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'link' | 'code' | null>(null);

  const [sharedItems, setSharedItems] = useState<ChatMessage[]>([]);
  const [loadingShared, setLoadingShared] = useState(false);

  useEffect(() => {
    if (!open) {
      setEditingInfo(false);
      setShowAddMember(false);
      setTransferTargetUid(null);
      setConfirmDanger(null);
      setMemberSearch('');
      setAddSearch('');
      setActiveTab('members');
    }
  }, [open]);

  useEffect(() => {
    if (open && conversation && activeTab === 'links') {
      setLoadingShared(true);
      void fetchConversationSharedItems(conversation.id)
        .then((items) => setSharedItems(items))
        .finally(() => setLoadingShared(false));
    }
  }, [open, conversation?.id, activeTab]);

  const perms = useMemo(() => getResolvedGroupPermissions(conversation), [conversation]);

  if (!open || !conversation || conversation.type !== 'group') return null;

  const isOwner = conversation.ownerId === currentUid;
  const isAdmin = isOwner || conversation.adminIds.includes(currentUid);

  const canEditInfo = isOwner || (isAdmin && perms.adminsCanEditInfo);
  const canManageMembers = isOwner || (isAdmin && perms.adminsCanManageMembers);
  const canManageInvites = isOwner || (isAdmin && perms.adminsCanManageInvites);

  const ownerProfile = memberProfiles[conversation.ownerId];
  const adminUids = conversation.memberIds.filter(
    (uid) => uid === conversation.ownerId || conversation.adminIds.includes(uid)
  );

  const filteredMembers = conversation.memberIds
    .slice()
    .sort((a, b) => {
      if (a === conversation.ownerId) return -1;
      if (b === conversation.ownerId) return 1;
      const aAdm = conversation.adminIds.includes(a) ? 0 : 1;
      const bAdm = conversation.adminIds.includes(b) ? 0 : 1;
      return aAdm - bAdm;
    })
    .filter((uid) => {
      const q = memberSearch.trim().toLowerCase();
      if (!q) return true;
      const prof = memberProfiles[uid];
      if (!prof) return uid.toLowerCase().includes(q);
      return prof.usernameLower.includes(q) || prof.handleLower.includes(q);
    });

  const nonMembers = discoverableUsers.filter((u) => {
    if (conversation.memberIds.includes(u.uid)) return false;
    const q = addSearch.trim().toLowerCase();
    if (!q) return true;
    return u.usernameLower.includes(q) || u.handleLower.includes(q);
  });

  const sharedLinks = sharedItems.flatMap((m) => {
    const urls = m.links && m.links.length > 0 ? m.links : extractUrlsFromText(m.text);
    return urls.map((url) => ({
      id: `${m.id}-${url}`,
      url,
      senderName: m.senderName,
      createdAt: m.createdAt,
    }));
  });

  const createdDateLabel = conversation.createdAt
    ? new Date(conversation.createdAt.toMillis()).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : 'Recently';

  const inviteUrl =
    conversation.inviteEnabled && conversation.inviteCode
      ? `${window.location.origin}${window.location.pathname}?invite=${conversation.inviteCode}`
      : '';

  const copyToClipboard = async (value: string, key: 'link' | 'code') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
      onToast(key === 'link' ? 'Invite link copied.' : 'Invite code copied.', 'success');
    } catch {
      onToast('Could not copy to clipboard.', 'error');
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim() || busy) return;
    setBusy(true);
    try {
      await updateGroupDetails(conversation, {
        title: editTitle,
        description: editDesc,
        avatarColor: editColor,
      });
      setEditingInfo(false);
      onToast('Group info updated.', 'success');
    } catch {
      onToast('Could not update group info.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePerm = async (key: keyof GroupPermissions) => {
    if (!isOwner || busy) return;
    setBusy(true);
    try {
      await updateGroupPermissions(conversation.id, {
        ...perms,
        [key]: !perms[key],
      });
      onToast('Group permissions updated.', 'success');
    } catch {
      onToast('Could not update permissions.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!transferTargetUid || !isOwner || busy) return;
    setBusy(true);
    try {
      await transferGroupOwnership(conversation, transferTargetUid);
      const targetName = memberProfiles[transferTargetUid]?.username || 'member';
      setTransferTargetUid(null);
      onToast(`Group ownership transferred to ${targetName}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Ownership transfer failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92vh] rounded-3xl bg-[#16161E] border border-white/15 overflow-hidden shadow-2xl flex flex-col ani-modal-enter"
      >
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] bg-[#13131A] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#FF6B00]" />
            <h2 className="font-display text-base font-extrabold text-white">Group Info</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close group info"
            className="p-1.5 rounded-xl text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Hero Identity Header */}
          <div className="px-6 py-6 bg-gradient-to-b from-[#1E1B26] to-[#16161E] border-b border-white/[0.08] flex flex-col items-center text-center space-y-4">
            <div className="relative group">
              <GroupAvatar
                conversationId={conversation.id}
                title={conversation.title}
                avatarColor={conversation.avatarColor}
                iconUrl={conversation.iconUrl}
                versionKey={conversation.iconUpdatedAt?.toMillis()}
                size="xl"
                className="shadow-[0_12px_36px_-10px_rgba(255,107,0,0.45)]"
              />
              {canEditInfo && (
                <button
                  type="button"
                  onClick={() => setShowCropper(true)}
                  aria-label="Change group icon"
                  className="absolute -bottom-1.5 -right-1.5 w-9 h-9 rounded-full bg-[#FF6B00] hover:bg-[#FF8533] text-[#121216] border-2 border-[#16161E] flex items-center justify-center shadow-lg transition-transform active:scale-95"
                >
                  <Camera className="w-4 h-4" />
                </button>
              )}
            </div>

            {editingInfo ? (
              <form onSubmit={handleSaveDetails} className="w-full max-w-md space-y-3 text-left">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#C8C8D6]">Group Name</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-xl bg-[#121218] border border-white/15 text-sm text-white focus:outline-none focus:border-[#FF6B00]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#C8C8D6]">Description</label>
                  <textarea
                    rows={2}
                    maxLength={240}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder="What is this anime group about?"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#121218] border border-white/15 text-xs text-white focus:outline-none focus:border-[#FF6B00]"
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {GROUP_ACCENT_COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setEditColor(c.id)}
                        aria-label={c.label}
                        className={`w-6 h-6 rounded-full border-2 transition-transform ${
                          editColor === c.id ? 'border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c.id }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingInfo(false)}
                      className="px-3.5 py-1.5 rounded-xl bg-white/10 text-xs font-bold text-[#D6D6E4]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="ani-btn-primary px-4 py-1.5 rounded-xl text-xs font-bold disabled:opacity-50"
                    >
                      Save
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <div className="space-y-2 max-w-lg">
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <h3 className="font-display text-2xl font-extrabold text-white">
                    {conversation.title}
                  </h3>
                  {canEditInfo && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditTitle(conversation.title);
                        setEditDesc(conversation.description);
                        setEditColor(conversation.avatarColor || '#FF6B00');
                        setEditingInfo(true);
                      }}
                      aria-label="Edit group name and description"
                      className="p-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[#D6D6E4]"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {conversation.description && (
                  <p className="text-xs sm:text-sm text-[#B8B8C7] leading-relaxed">
                    {conversation.description}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#9C9CB0] pt-1">
                  <span className="inline-flex items-center gap-1 font-semibold text-[#F7F7FA]">
                    <Users className="w-3.5 h-3.5 text-[#FF8533]" />
                    {conversation.memberIds.length} members
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#22D3EE]" />
                    Created {createdDateLabel}
                  </span>
                </div>
              </div>
            )}

            {/* Quick Action Strip */}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onToggleMute}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors ${
                  isMuted
                    ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/50 text-violet-100'
                    : 'bg-white/[0.05] border-white/10 text-[#E8E8F0] hover:border-white/25'
                }`}
              >
                {isMuted ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
                {isMuted ? 'Muted' : 'Mute'}
              </button>

              {canEditInfo && (
                <button
                  type="button"
                  onClick={() => setShowCropper(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.05] border border-white/10 hover:border-[#FF6B00]/50 text-xs font-bold text-[#E8E8F0]"
                >
                  <Camera className="w-3.5 h-3.5 text-[#FF8533]" />
                  {conversation.iconUrl ? 'Change Icon' : 'Add Icon'}
                </button>
              )}

              {canManageInvites && (
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.05] border border-white/10 hover:border-[#22D3EE]/50 text-xs font-bold text-[#E8E8F0]"
                >
                  <Link2 className="w-3.5 h-3.5 text-[#22D3EE]" />
                  Invite Link
                </button>
              )}
            </div>
          </div>

          {/* Section Tabs */}
          <div className="px-5 pt-4 pb-2 sticky top-0 z-10 bg-[#16161E]/95 backdrop-blur-md border-b border-white/[0.07]">
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-[#111118] border border-white/[0.07]">
              {(
                [
                  { id: 'members', label: 'Members', icon: Users },
                  { id: 'links', label: 'Shared Links', icon: Link2 },
                  { id: 'settings', label: 'Invite & Roles', icon: Sliders },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`py-2 px-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                      active
                        ? 'bg-[#FF6B00] text-[#121216] shadow-sm'
                        : 'text-[#B8B8C7] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TAB 1: MEMBERS, OWNER, ADMINS & GROUP ACTIONS */}
          {activeTab === 'members' && (
            <div className="p-5 space-y-5">
              {/* Owner & Admin Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-2xl bg-[#1C1B24] border border-[#FACC15]/25 p-3.5 flex items-center gap-3">
                  <UserAvatar
                    avatarId={ownerProfile?.avatarId || 'violet-pulse'}
                    username={ownerProfile?.username || 'Group Owner'}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FACC15] flex items-center gap-1">
                      <Crown className="w-3 h-3" />
                      Group Owner
                    </div>
                    <div className="text-xs font-bold text-white truncate">
                      {ownerProfile?.username || 'ANIKORA Member'}
                      {conversation.ownerId === currentUid ? ' (You)' : ''}
                    </div>
                    <div className="text-[11px] text-[#9C9CB0] truncate">
                      {ownerProfile?.handle || ''}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl bg-[#1C1B24] border border-[#8B5CF6]/25 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#A78BFA] flex items-center gap-1">
                      <Shield className="w-3 h-3" />
                      Admins ({adminUids.length})
                    </div>
                    <div className="text-xs text-[#D6D6E4] truncate mt-0.5">
                      {adminUids
                        .map((uid) => memberProfiles[uid]?.username || 'Member')
                        .slice(0, 3)
                        .join(', ')}
                      {adminUids.length > 3 ? ` +${adminUids.length - 3}` : ''}
                    </div>
                  </div>
                  <div className="text-xs font-mono font-bold text-[#A78BFA] shrink-0">
                    {isOwner ? 'Owner' : isAdmin ? 'Admin' : 'Member'}
                  </div>
                </div>
              </div>

              {/* Add Members Drawer */}
              {canManageMembers && (
                <div className="rounded-2xl bg-[#1A1A23] border border-white/[0.08] p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#22D3EE] inline-flex items-center gap-1.5">
                      <UserPlus className="w-4 h-4" />
                      Add Members
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAddMember((prev) => !prev)}
                      className="text-xs font-bold text-[#FF8533] hover:underline"
                    >
                      {showAddMember ? 'Hide' : 'Add'}
                    </button>
                  </div>

                  {showAddMember && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={addSearch}
                        onChange={(e) => setAddSearch(e.target.value)}
                        placeholder="Search ANIKORA users by name or @handle..."
                        className="w-full h-9 px-3 rounded-xl bg-[#121218] border border-white/10 text-xs text-white placeholder-[#848499] focus:outline-none focus:border-[#22D3EE]/60"
                      />
                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {nonMembers.length === 0 ? (
                          <p className="text-xs text-[#848499] py-2 text-center">
                            No matching users available to add.
                          </p>
                        ) : (
                          nonMembers.slice(0, 8).map((cand) => (
                            <div
                              key={cand.uid}
                              className="flex items-center justify-between gap-2 p-2 rounded-xl bg-[#13131B] border border-white/[0.05]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <UserAvatar
                                  avatarId={cand.avatarId}
                                  username={cand.username}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-white truncate">
                                    {cand.username}
                                  </div>
                                  <div className="text-[10px] text-[#9C9CB0] truncate">
                                    {cand.handle}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await addGroupMember(conversation, cand.uid);
                                    onToast(`Added ${cand.username} to the group.`, 'success');
                                  } catch {
                                    onToast('Could not add member.', 'error');
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="px-3 py-1 rounded-lg bg-[#22D3EE]/15 border border-[#22D3EE]/40 text-xs font-bold text-[#22D3EE] hover:bg-[#22D3EE]/25 shrink-0"
                              >
                                Add
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Transfer Ownership Confirmation Banner */}
              {transferTargetUid && (
                <div className="rounded-2xl bg-[#FACC15]/10 border border-[#FACC15]/45 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-[#FACC15]">
                    <ArrowRightLeft className="w-4 h-4" />
                    Confirm Ownership Transfer
                  </div>
                  <p className="text-xs text-[#E8E8F0] leading-relaxed">
                    Transfer full group ownership to{' '}
                    <span className="font-bold text-white">
                      {memberProfiles[transferTargetUid]?.username || 'this member'}
                    </span>
                    ? You will remain a Group Admin, and only the new owner will be able to delete
                    the group or change owner permissions.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmTransfer()}
                      className="px-4 py-1.5 rounded-xl bg-[#FACC15] text-[#121216] text-xs font-extrabold disabled:opacity-50"
                    >
                      Transfer Ownership
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferTargetUid(null)}
                      className="px-3.5 py-1.5 rounded-xl bg-white/10 text-xs font-bold text-[#D6D6E4]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Search Members + Full Member Roster */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-extrabold uppercase tracking-wider text-[#9C9CB0]">
                    All Members ({conversation.memberIds.length})
                  </div>
                  <div className="relative w-48 sm:w-56">
                    <Search className="w-3.5 h-3.5 text-[#848499] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="Search members..."
                      className="w-full h-8 pl-8 pr-2.5 rounded-xl bg-[#121218] border border-white/10 text-xs text-white placeholder-[#848499] focus:outline-none focus:border-[#FF6B00]/60"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  {filteredMembers.map((uid) => {
                    const prof = memberProfiles[uid];
                    const mIsOwner = uid === conversation.ownerId;
                    const mIsAdmin = conversation.adminIds.includes(uid);
                    const isSelf = uid === currentUid;
                    const canRemove =
                      !mIsOwner &&
                      !isSelf &&
                      (isOwner || (canManageMembers && !mIsAdmin));

                    return (
                      <div
                        key={uid}
                        className="p-2.5 rounded-2xl bg-[#1B1B24] border border-white/[0.06] flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar
                            avatarId={prof?.avatarId || 'violet-pulse'}
                            username={prof?.username || 'Member'}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-bold text-white truncate">
                                {prof?.username || 'ANIKORA Member'}
                                {isSelf ? ' (You)' : ''}
                              </span>
                              {mIsOwner ? (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#FACC15]/15 border border-[#FACC15]/35 text-[10px] font-bold text-[#FACC15]">
                                  Owner
                                </span>
                              ) : mIsAdmin ? (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 text-[10px] font-bold text-violet-200">
                                  Admin
                                </span>
                              ) : (
                                <span className="text-[10px] text-[#848499]">Member</span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#9C9CB0] truncate">
                              {prof?.handle || ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isOwner && !mIsOwner && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    await toggleGroupAdmin(conversation, uid, !mIsAdmin);
                                    onToast(
                                      !mIsAdmin
                                        ? `Promoted ${prof?.username || 'member'} to Admin.`
                                        : `Demoted ${prof?.username || 'admin'} to Member.`,
                                      'success'
                                    );
                                  } catch {
                                    onToast('Could not update role.', 'error');
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                title={mIsAdmin ? 'Demote from Admin' : 'Promote to Admin'}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                                  mIsAdmin
                                    ? 'bg-[#8B5CF6]/20 border-[#8B5CF6]/45 text-violet-100 hover:bg-[#8B5CF6]/30'
                                    : 'bg-white/[0.05] border-white/10 text-[#C8C8D6] hover:text-white'
                                }`}
                              >
                                {mIsAdmin ? 'Demote' : 'Make Admin'}
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setTransferTargetUid(uid)}
                                title="Transfer group ownership"
                                className="p-1.5 rounded-lg bg-[#FACC15]/10 border border-[#FACC15]/30 text-[#FACC15] hover:bg-[#FACC15]/20"
                              >
                                <Crown className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}

                          {canRemove && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                try {
                                  await removeGroupMember(conversation, uid, isOwner);
                                  onToast(`Removed ${prof?.username || 'member'} from group.`);
                                } catch {
                                  onToast('Could not remove member.', 'error');
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              title="Remove from group"
                              className="p-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-[#9C9CB0] hover:text-rose-300 hover:border-rose-400/40"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Danger & Safety Actions */}
              <div className="pt-4 border-t border-white/[0.08] space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onReportGroup();
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-[#EC4899]/10 border border-white/10 hover:border-[#EC4899]/35 text-xs font-bold text-[#E8E8F0] hover:text-pink-200 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Flag className="w-3.5 h-3.5 text-[#EC4899]" />
                  Report Group
                </button>

                {!isOwner &&
                  (confirmDanger === 'leave' ? (
                    <div className="rounded-xl bg-[#EC4899]/10 border border-[#EC4899]/35 p-3.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-pink-100">
                        Leave &ldquo;{conversation.title}&rdquo;?
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await leaveGroupConversation(conversation, currentUid);
                              onToast(`Left "${conversation.title}".`);
                              onLeftOrDeleted();
                              onClose();
                            } catch {
                              onToast('Could not leave group.', 'error');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-[#EC4899] text-white text-xs font-bold"
                        >
                          Confirm Leave
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDanger(null)}
                          className="px-3 py-1.5 rounded-lg bg-white/10 text-xs text-[#D6D6E4]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDanger('leave')}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#EC4899]/10 hover:bg-[#EC4899]/20 border border-[#EC4899]/35 text-xs font-bold text-pink-200 inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Leave Group
                    </button>
                  ))}

                {(isOwner || isPlatformAdmin) &&
                  (confirmDanger === 'delete' ? (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 p-3.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-rose-100">
                        Permanently delete this group for all members?
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await deleteGroupConversation(conversation);
                              onToast(`Deleted group "${conversation.title}".`);
                              onLeftOrDeleted();
                              onClose();
                            } catch {
                              onToast('Could not delete group.', 'error');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold"
                        >
                          Delete Group
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDanger(null)}
                          className="px-3 py-1.5 rounded-lg bg-white/10 text-xs text-[#D6D6E4]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDanger('delete')}
                      className="w-full py-2.5 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-xs font-bold text-rose-200 inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Group
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* TAB 2: SHARED LINKS IN GROUP */}
          {activeTab === 'links' && (
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-display text-sm font-extrabold text-white">
                  Shared Links ({sharedLinks.length})
                </h4>
                <span className="text-[11px] text-[#9C9CB0]">Recent messages</span>
              </div>

              {loadingShared ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-6 h-6 text-[#FF6B00] animate-spin" />
                </div>
              ) : sharedLinks.length === 0 ? (
                <EmptyShared label="No links shared in this group yet." />
              ) : (
                <div className="space-y-2">
                  {sharedLinks.map((item) => (
                    <a
                      key={item.id}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-3 rounded-2xl bg-[#1B1B24] border border-white/[0.07] hover:border-[#22D3EE]/45 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#22D3EE] truncate">
                          {item.url}
                        </div>
                        <div className="text-[11px] text-[#848499] mt-0.5">
                          Shared by {item.senderName}
                        </div>
                      </div>
                      <Link2 className="w-4 h-4 text-[#9C9CB0] shrink-0" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: INVITE LINK & OWNER-DEFINED ROLE PERMISSIONS */}
          {activeTab === 'settings' && (
            <div className="p-5 space-y-6">
              {/* Group Invitation Link */}
              <div className="rounded-2xl bg-[#1B1B24] border border-white/[0.08] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-[#22D3EE]" />
                    <h4 className="font-display text-sm font-extrabold text-white">
                      Group Invitation Link
                    </h4>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      conversation.inviteEnabled && conversation.inviteCode
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/35'
                        : 'bg-white/[0.06] text-[#9C9CB0]'
                    }`}
                  >
                    {conversation.inviteEnabled && conversation.inviteCode ? 'Active' : 'Disabled'}
                  </span>
                </div>

                {!canManageInvites ? (
                  <p className="text-xs text-[#9C9CB0] flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    Only the group owner or authorized admins can view or manage invite links.
                  </p>
                ) : conversation.inviteEnabled && conversation.inviteCode ? (
                  <div className="space-y-3">
                    <div className="p-3 rounded-xl bg-[#121218] border border-white/10 text-xs font-mono text-[#22D3EE] break-all">
                      {inviteUrl}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyToClipboard(inviteUrl, 'link')}
                        className="ani-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold"
                      >
                        {copiedKey === 'link' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        Copy Link
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard(conversation.inviteCode!, 'code')}
                        className="ani-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white"
                      >
                        {copiedKey === 'code' ? (
                          <Check className="w-3.5 h-3.5 text-[#22D3EE]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[#22D3EE]" />
                        )}
                        Code: {conversation.inviteCode}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await generateGroupInvite(conversation, currentUid);
                            onToast('New invite link generated (old link revoked).', 'success');
                          } catch {
                            onToast('Could not regenerate invite link.', 'error');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-[#E8E8F0] inline-flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Reset
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await revokeGroupInvite(conversation);
                            onToast('Invite link revoked.');
                          } catch {
                            onToast('Could not revoke invite link.', 'error');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-bold text-rose-200"
                      >
                        Revoke Link
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-[#9C9CB0]">
                      Create a shareable invite link so other signed-in ANIKORA users can join this
                      group. You can revoke it anytime.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await generateGroupInvite(conversation, currentUid);
                          onToast('Group invite link created.', 'success');
                        } catch {
                          onToast('Could not generate invite link.', 'error');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="ani-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                      Generate Invite Link
                    </button>
                  </div>
                )}
              </div>

              {/* Owner-Controlled Group Permissions */}
              <div className="rounded-2xl bg-[#1B1B24] border border-white/[0.08] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#FF8533]" />
                    <h4 className="font-display text-sm font-extrabold text-white">
                      Role Permissions
                    </h4>
                  </div>
                  <span className="text-[11px] text-[#9C9CB0]">
                    {isOwner ? 'Owner Controls' : 'Set by Group Owner'}
                  </span>
                </div>

                <div className="space-y-2">
                  {(
                    [
                      {
                        key: 'adminsCanEditInfo',
                        label: 'Admins can edit group info & icon',
                        desc: 'Allows appointed admins to rename, update description, or change icon.',
                      },
                      {
                        key: 'adminsCanManageMembers',
                        label: 'Admins can add & remove members',
                        desc: 'Allows admins to invite or remove regular members.',
                      },
                      {
                        key: 'adminsCanManageInvites',
                        label: 'Admins can manage invite links',
                        desc: 'Allows admins to generate, copy, or revoke group invite links.',
                      },
                      {
                        key: 'adminsCanModerateMessages',
                        label: 'Admins can moderate messages',
                        desc: 'Allows admins to remove messages posted by members.',
                      },
                      {
                        key: 'membersCanSendMessages',
                        label: 'Members can send messages',
                        desc: 'Turn off for an admin-only announcement-style group.',
                      },
                    ] as const
                  ).map((item) => {
                    const enabled = perms[item.key];
                    return (
                      <div
                        key={item.key}
                        className="p-3 rounded-xl bg-[#14141C] border border-white/[0.06] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white">{item.label}</div>
                          <div className="text-[11px] text-[#848499] mt-0.5">{item.desc}</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          disabled={!isOwner || busy}
                          onClick={() => void handleTogglePerm(item.key)}
                          className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                            enabled ? 'bg-[#FF6B00]' : 'bg-white/15'
                          } ${!isOwner ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                              enabled ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Group Icon Cropper Modal */}
      <ImageCropperModal
        open={showCropper}
        title="Custom Group Profile Picture"
        hasExistingIcon={Boolean(conversation.iconUrl)}
        onClose={() => setShowCropper(false)}
        onSave={async (blob, dataUrl) => {
          await uploadGroupIcon(conversation, currentUid, blob, dataUrl);
          onToast('Group profile picture updated.', 'success');
        }}
        onRemove={async () => {
          await removeGroupIcon(conversation);
          onToast('Group profile picture removed.');
        }}
      />
    </div>
  );
};

const EmptyShared: React.FC<{ label: string }> = ({ label }) => (
  <div className="py-12 text-center rounded-2xl border border-dashed border-white/10 text-xs text-[#9C9CB0]">
    {label}
  </div>
);
