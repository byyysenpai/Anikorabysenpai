import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Crown,
  Edit3,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { SenpaiConversation, SenpaiQuotaSnapshot } from '../../types/senpai';

interface SenpaiSidebarProps {
  conversations: SenpaiConversation[];
  activeConversationId: string | null;
  loadingConversations: boolean;
  hasMoreConversations: boolean;
  loadingMoreConversations: boolean;
  quota: SenpaiQuotaSnapshot | null;
  tierName: string;
  onNewConversation: () => void;
  onSelectConversation: (conversationId: string) => void;
  onLoadMoreConversations: () => void;
  onRenameConversation: (conversationId: string, title: string) => Promise<void>;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onClearAllConversations: () => Promise<void>;
  onOpenSettings: (tab?: 'memory' | 'preferences' | 'plans' | 'admin') => void;
  onCloseMobile?: () => void;
}

export const SenpaiSidebar: React.FC<SenpaiSidebarProps> = ({
  conversations,
  activeConversationId,
  loadingConversations,
  hasMoreConversations,
  loadingMoreConversations,
  quota,
  tierName,
  onNewConversation,
  onSelectConversation,
  onLoadMoreConversations,
  onRenameConversation,
  onDeleteConversation,
  onClearAllConversations,
  onOpenSettings,
  onCloseMobile,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.lastMessagePreview || '').toLowerCase().includes(q)
    );
  }, [conversations, searchQuery]);

  const usagePct =
    quota && quota.dailyLimit > 0
      ? Math.min(100, Math.round((quota.messagesUsed / quota.dailyLimit) * 100))
      : 0;

  const handleSaveRename = async (conversationId: string) => {
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    setBusyId(conversationId);
    try {
      await onRenameConversation(conversationId, trimmed);
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (conversationId: string) => {
    setBusyId(conversationId);
    try {
      await onDeleteConversation(conversationId);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#15151C] text-[#F7F7FA]">
      {/* Header + New Chat */}
      <div className="p-4 border-b border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FF6B00] via-[#8B5CF6] to-[#22D3EE] p-[1.5px] shrink-0">
              <div className="w-full h-full rounded-[10px] bg-[#15151C] flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-[#FF8533]" />
              </div>
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-extrabold tracking-wide text-white">
                SENPAI
              </div>
              <div className="text-[11px] text-[#9C9CB0] truncate">ANIKORA AI Companion</div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenSettings('memory')}
              aria-label="Open SENPAI settings and memory"
              title="Settings & Memory"
              className="p-2 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/[0.07] transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close sidebar"
                className="lg:hidden p-2 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/[0.07]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile?.();
          }}
          className="ani-btn-primary w-full inline-flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-xl text-xs font-bold min-h-[42px]"
        >
          <Plus className="w-4 h-4" />
          New Conversation
        </button>

        {/* Search conversations */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#848499] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations..."
            className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#111117] border border-white/10 text-xs text-white placeholder:text-[#7E7E94] focus:border-[#FF6B00] focus:outline-none"
          />
        </div>
      </div>

      {/* Conversation History List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
        {loadingConversations && conversations.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
            <Loader2 className="w-4 h-4 animate-spin text-[#FF6B00]" />
            Loading history...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-1.5">
            <MessageSquare className="w-5 h-5 text-[#7E7E94] mx-auto" />
            <p className="text-xs font-semibold text-[#D6D6E4]">
              {searchQuery.trim() ? 'No matching chats' : 'No conversations yet'}
            </p>
            <p className="text-[11px] text-[#848499]">
              {searchQuery.trim()
                ? 'Try a different keyword.'
                : 'Start a fresh chat with SENPAI anytime.'}
            </p>
          </div>
        ) : (
          <>
            {filtered.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const isEditing = editingId === conv.id;
              const isBusy = busyId === conv.id;

              return (
                <div
                  key={conv.id}
                  className={`group rounded-xl border transition-colors ${
                    isActive
                      ? 'bg-[#FF6B00]/14 border-[#FF6B00]/40 text-white'
                      : 'bg-transparent border-transparent hover:bg-white/[0.05] text-[#D6D6E4]'
                  }`}
                >
                  {isEditing ? (
                    <div className="p-2 flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        maxLength={100}
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSaveRename(conv.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[#111117] border border-[#FF6B00]/60 text-xs text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveRename(conv.id)}
                        aria-label="Save title"
                        className="p-1.5 rounded-lg bg-[#FF6B00] text-[#121216]"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                        className="p-1.5 rounded-lg bg-white/10 text-[#D6D6E4]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConversation(conv.id);
                          onCloseMobile?.();
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="text-xs font-bold truncate">{conv.title}</div>
                        {conv.lastMessagePreview && (
                          <div className="text-[11px] text-[#848499] truncate mt-0.5">
                            {conv.lastMessagePreview}
                          </div>
                        )}
                      </button>

                      <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingId(conv.id);
                            setDraftTitle(conv.title);
                          }}
                          aria-label="Rename conversation"
                          title="Rename"
                          className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(conv.id);
                          }}
                          aria-label="Delete conversation"
                          title="Delete"
                          className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-rose-300 hover:bg-rose-500/15"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {hasMoreConversations && (
              <button
                type="button"
                disabled={loadingMoreConversations}
                onClick={onLoadMoreConversations}
                className="w-full mt-2 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-[11px] font-bold text-[#D6D6E4] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {loadingMoreConversations ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin text-[#FF6B00]" />
                    Loading...
                  </>
                ) : (
                  'Load older chats'
                )}
              </button>
            )}
          </>
        )}
      </div>

      {/* Footer: Clear History + Subscription Usage Indicator */}
      <div className="p-3.5 border-t border-white/[0.08] space-y-3 bg-[#121218]">
        {conversations.length > 0 && (
          <div>
            {!confirmClearAll ? (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="w-full py-1.5 px-2.5 rounded-lg text-[11px] font-semibold text-[#848499] hover:text-rose-300 hover:bg-rose-500/10 inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                Clear conversation history
              </button>
            ) : (
              <div className="rounded-xl bg-rose-500/12 border border-rose-400/30 p-2.5 space-y-2 text-[11px]">
                <p className="text-rose-200 font-semibold">
                  Delete all SENPAI chats? Saved memories remain untouched.
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={clearingAll}
                    onClick={async () => {
                      setClearingAll(true);
                      try {
                        await onClearAllConversations();
                        setConfirmClearAll(false);
                      } finally {
                        setClearingAll(false);
                      }
                    }}
                    className="flex-1 py-1 rounded-lg bg-rose-600 text-white font-bold disabled:opacity-50"
                  >
                    {clearingAll ? 'Clearing...' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="flex-1 py-1 rounded-lg bg-white/10 text-[#E8E8F0] font-semibold"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Subscription Usage Card */}
        <button
          type="button"
          onClick={() => onOpenSettings('plans')}
          className="w-full text-left rounded-xl bg-[#1A1A22] hover:bg-[#22222D] border border-white/10 p-3 space-y-2 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-white">
              <Crown className="w-3.5 h-3.5 text-[#FACC15]" />
              {tierName}
            </span>
            <span className="font-mono text-[11px] font-bold text-[#22D3EE] tabular-nums">
              {quota ? `${quota.messagesUsed}/${quota.dailyLimit}` : '—'}
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                usagePct >= 90
                  ? 'bg-[#EC4899]'
                  : usagePct >= 70
                    ? 'bg-[#FACC15]'
                    : 'bg-gradient-to-r from-[#FF6B00] to-[#22D3EE]'
              }`}
              style={{ width: `${usagePct}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[10px] text-[#9C9CB0]">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {quota ? `${quota.retentionDays}-day history` : 'Retention active'}
            </span>
            <span className="text-[#FF8533] font-semibold">Plans &amp; Limits</span>
          </div>
        </button>
      </div>
    </div>
  );
};
