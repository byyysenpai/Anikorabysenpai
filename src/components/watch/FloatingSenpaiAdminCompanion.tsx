import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Flag,
  History,
  Loader2,
  MessageSquare,
  Minus,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useWatch } from '../../context/WatchContext';
import {
  adminConfirmSenpaiCommand,
  adminExecuteSenpaiCommand,
  adminFetchSenpaiManagerDashboard,
  adminMarkSenpaiNotificationsRead,
  adminUndoSenpaiRepair,
  subscribeOpenWatchReportsCount,
  subscribeSenpaiAdminEvents,
} from '../../services/senpaiManagerService';
import type {
  SenpaiActivityEntry,
  SenpaiAdminCommandAction,
  SenpaiAdminNotification,
  SenpaiManagerDashboardSnapshot,
  SenpaiPendingConfirmation,
} from '../../types/senpaiManager';

type CompanionTab = 'assistant' | 'alerts' | 'activity';

interface CompanionChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  actionsExecuted?: SenpaiAdminCommandAction[];
  pendingConfirmation?: SenpaiPendingConfirmation | null;
  confirmationResolved?: 'approved' | 'cancelled';
}

interface QuickActionDef {
  id: string;
  label: string;
  command: string;
  icon: 'scan' | 'fix' | 'missing' | 'dup' | 'yt' | 'health' | 'activity';
}

const QUICK_ACTIONS: QuickActionDef[] = [
  {
    id: 'scan',
    label: 'Scan Catalogue',
    command: 'Scan the entire catalogue.',
    icon: 'scan',
  },
  {
    id: 'fix',
    label: 'Fix Safe Issues',
    command: 'Fix all safe problems.',
    icon: 'fix',
  },
  {
    id: 'missing',
    label: 'Missing Episodes',
    command: 'Find missing episodes.',
    icon: 'missing',
  },
  {
    id: 'dup',
    label: 'Duplicate Detection',
    command: 'Find all duplicate episodes.',
    icon: 'dup',
  },
  {
    id: 'yt',
    label: 'YouTube Updates',
    command: 'Check all official YouTube provider uploads and sync new updates.',
    icon: 'yt',
  },
  {
    id: 'health',
    label: 'System Health',
    command: "Give me today's system report.",
    icon: 'health',
  },
  {
    id: 'activity',
    label: 'Recent Activity',
    command: 'Show recent SENPAI activity history.',
    icon: 'activity',
  },
];

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (!Number.isFinite(diffSec) || diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

function getActivityKindLabel(kind: SenpaiActivityEntry['kind']): string {
  switch (kind) {
    case 'admin_command':
      return 'Admin Command';
    case 'automatic_scan':
      return 'Catalogue Scan';
    case 'problem_detected':
      return 'Issue Detected';
    case 'automatic_repair':
      return 'Auto-Repair';
    case 'admin_approved_change':
      return 'Admin Change';
    case 'failed_repair':
      return 'Failed Repair';
    case 'undo_operation':
      return 'Undo Restored';
    default:
      return 'Activity';
  }
}

/** Crisp custom SVG SENPAI mascot emblem crafted for the ANIKORA dark/orange/violet palette. */
const SenpaiMascotIcon: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="senpaiCompanionGrad" x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FF8A33" />
        <stop offset="55%" stopColor="#FF6B00" />
        <stop offset="100%" stopColor="#8B5CF6" />
      </linearGradient>
    </defs>
    {/* Subtle anime-cat/fox ear crest */}
    <path
      d="M8.5 13L7 6.5L13.2 10.2C14.7 9.6 16.3 9.3 18 9.3C19.7 9.3 21.3 9.6 22.8 10.2L29 6.5L27.5 13C28.8 14.8 29.5 17 29.5 19.4C29.5 25.5 24.4 29.5 18 29.5C11.6 29.5 6.5 25.5 6.5 19.4C6.5 17 7.2 14.8 8.5 13Z"
      fill="#14141C"
      stroke="url(#senpaiCompanionGrad)"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    {/* Visor eyes */}
    <rect x="10.8" y="16.4" width="14.4" height="5.6" rx="2.8" fill="#1E1E2B" stroke="#FFFFFF" strokeOpacity="0.16" />
    <circle cx="14.7" cy="19.2" r="1.5" fill="#22D3EE" />
    <circle cx="21.3" cy="19.2" r="1.5" fill="#FF8533" />
    {/* Spark accent on forehead */}
    <path d="M18 11.4L18.7 13.1L20.4 13.8L18.7 14.5L18 16.2L17.3 14.5L15.6 13.8L17.3 13.1L18 11.4Z" fill="#FACC15" />
  </svg>
);

export const FloatingSenpaiAdminCompanion: React.FC = () => {
  const { user, authReady, isPlatformAdmin } = useAuth();
  const { pushToast } = useAniverse();
  const { openAdminForAnime, refreshCatalogue, adminModalOpen } = useWatch();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<CompanionTab>('assistant');
  const [dashboard, setDashboard] = useState<SenpaiManagerDashboardSnapshot | null>(null);
  const [loadingDash, setLoadingDash] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [urgentCount, setUrgentCount] = useState(0);
  const [healthScore, setHealthScore] = useState<number | null>(null);
  const [openReportsCount, setOpenReportsCount] = useState(0);
  const [pulseSignal, setPulseSignal] = useState(false);

  // Command chat state (persisted per admin UID in localStorage)
  const storageKey = user?.uid ? `anikora_senpai_admin_companion_chat_${user.uid}` : null;
  const [messages, setMessages] = useState<CompanionChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [markingRead, setMarkingRead] = useState(false);

  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  // Load persisted chat history for this admin
  useEffect(() => {
    if (!storageKey || !isPlatformAdmin) return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as CompanionChatMessage[];
        if (Array.isArray(parsed)) {
          setMessages(parsed.slice(-40));
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [storageKey, isPlatformAdmin]);

  useEffect(() => {
    if (!storageKey || !isPlatformAdmin) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(messages.slice(-40)));
    } catch {
      // Ignore quota errors
    }
  }, [messages, storageKey, isPlatformAdmin]);

  const applyDashboardSnapshot = useCallback((snap: SenpaiManagerDashboardSnapshot) => {
    setDashboard(snap);
    setUnreadCount(snap.unreadNotificationCount);
    setUrgentCount(snap.urgentNotificationCount);
    setHealthScore(snap.healthScore);
  }, []);

  const fetchDashboard = useCallback(
    async (silent = false) => {
      if (!isPlatformAdmin || !user) return;
      if (!silent) setLoadingDash(true);
      try {
        const snap = await adminFetchSenpaiManagerDashboard();
        applyDashboardSnapshot(snap);
      } catch {
        // Silent background fetch failure should not spam UI
      } finally {
        if (!silent) setLoadingDash(false);
      }
    },
    [isPlatformAdmin, user, applyDashboardSnapshot]
  );

  // Initial load + Real-time authenticated SSE push + bounded Firestore open watch_reports listener
  useEffect(() => {
    if (!authReady || !user || !isPlatformAdmin) return;

    void fetchDashboard(true);

    const unsubEvents = subscribeSenpaiAdminEvents((evt) => {
      setUnreadCount(evt.unreadNotificationCount);
      setUrgentCount(evt.urgentNotificationCount);
      setHealthScore(evt.healthScore);

      if (evt.type === 'notification' && evt.latestNotification) {
        setPulseSignal(true);
        setDashboard((prev) => {
          if (!prev) return prev;
          const nextNotifs = [
            evt.latestNotification!,
            ...prev.notifications.filter((n) => n.id !== evt.latestNotification!.id),
          ].slice(0, 80);
          return {
            ...prev,
            healthScore: evt.healthScore,
            unreadNotificationCount: evt.unreadNotificationCount,
            urgentNotificationCount: evt.urgentNotificationCount,
            notifications: nextNotifs,
          };
        });
      } else if (evt.type === 'state_updated') {
        if (evt.latestActivity) {
          setDashboard((prev) => {
            if (!prev) return prev;
            const nextAct = [
              evt.latestActivity!,
              ...prev.activityHistory.filter((a) => a.id !== evt.latestActivity!.id),
            ].slice(0, 120);
            return {
              ...prev,
              healthScore: evt.healthScore,
              unreadNotificationCount: evt.unreadNotificationCount,
              urgentNotificationCount: evt.urgentNotificationCount,
              activityHistory: nextAct,
            };
          });
        }
        if (isOpenRef.current) {
          void fetchDashboard(true);
        }
      }
    });

    const unsubReports = subscribeOpenWatchReportsCount((count) => {
      setOpenReportsCount(count);
    });

    return () => {
      unsubEvents();
      unsubReports();
    };
  }, [authReady, user, isPlatformAdmin, fetchDashboard]);

  // Refresh full snapshot when opening the companion panel
  useEffect(() => {
    if (isOpen && isPlatformAdmin) {
      setPulseSignal(false);
      void fetchDashboard(false);
    }
  }, [isOpen, isPlatformAdmin, fetchDashboard]);

  // Keep chat scrolled to latest reply
  useEffect(() => {
    if (isOpen && activeTab === 'assistant') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, sending, isOpen, activeTab]);

  // Close with Escape key when open
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const totalBadgeCount = unreadCount + openReportsCount;
  const hasUrgentAlert = urgentCount > 0 || openReportsCount > 0;

  const recentHistoryForApi = useMemo(
    () =>
      messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      })),
    [messages]
  );

  // Strict admin-only gate: ordinary users receive zero DOM, zero requests, zero admin visibility
  if (!authReady || !user || !isPlatformAdmin) {
    return null;
  }

  const handleRunCommand = async (rawCommand: string) => {
    const command = rawCommand.trim();
    if (!command || sending) return;

    setActiveTab('assistant');
    setInputText('');
    const userMsg: CompanionChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: command,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await adminExecuteSenpaiCommand(command, recentHistoryForApi);
      applyDashboardSnapshot(res.dashboard);

      const assistantMsg: CompanionChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        timestamp: new Date().toISOString(),
        actionsExecuted: res.actionsExecuted,
        pendingConfirmation: res.pendingConfirmation,
      };
      setMessages((prev) => [...prev, assistantMsg]);

      // Refresh public Watch catalogue if any repair or sync executed
      const mutatedCatalogue = res.actionsExecuted.some(
        (a) =>
          a.status === 'executed' &&
          (a.tool === 'fix_safe_issues' ||
            a.tool === 'check_provider_uploads' ||
            a.tool === 'scan_catalogue')
      );
      if (mutatedCatalogue) {
        void refreshCatalogue();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to execute admin command.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: `Command failed: ${msg}`,
          timestamp: new Date().toISOString(),
        },
      ]);
      pushToast(msg, 'error');
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const handleConfirmAction = async (
    messageId: string,
    confirmationId: string,
    approved: boolean
  ) => {
    setConfirmingId(confirmationId);
    try {
      const res = await adminConfirmSenpaiCommand(confirmationId, approved);
      applyDashboardSnapshot(res.dashboard);
      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                confirmationResolved: approved ? ('approved' as const) : ('cancelled' as const),
              }
            : m
        ),
        {
          id: `conf_res_${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          timestamp: new Date().toISOString(),
          actionsExecuted: res.actionsExecuted,
        },
      ]);
      if (approved) {
        void refreshCatalogue();
        pushToast('Confirmed action completed by SENPAI.', 'success');
      } else {
        pushToast('Action cancelled. No changes were made.', 'default');
      }
    } catch (err) {
      pushToast((err as Error)?.message || 'Confirmation failed.', 'error');
    } finally {
      setConfirmingId(null);
    }
  };

  const handleUndoRepair = async (repairId: string) => {
    setUndoingId(repairId);
    try {
      const res = await adminUndoSenpaiRepair(repairId);
      applyDashboardSnapshot(res.dashboard);
      void refreshCatalogue();
      pushToast(`Restored previous state (${res.restoredCount} record(s)).`, 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Unable to undo repair.', 'error');
    } finally {
      setUndoingId(null);
    }
  };

  const handleMarkNotificationRead = async (notificationId?: string) => {
    setMarkingRead(true);
    try {
      const res = await adminMarkSenpaiNotificationsRead(notificationId);
      applyDashboardSnapshot(res.dashboard);
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to mark notification read.', 'error');
    } finally {
      setMarkingRead(false);
    }
  };

  const handleOpenNotificationIssue = async (notif: SenpaiAdminNotification) => {
    if (!notif.read) {
      void handleMarkNotificationRead(notif.id);
    }
    setIsOpen(false);
    if (notif.anilistId && notif.animeTitle) {
      openAdminForAnime(
        { anilistId: notif.anilistId, title: notif.animeTitle },
        { seasonNumber: notif.seasonNumber ?? null, tab: 'manage' }
      );
    } else {
      openAdminForAnime(null, { tab: 'senpai_manager' });
    }
  };

  const handleOpenAnimeInManage = (
    anilistId?: number,
    animeTitle?: string,
    seasonNumber?: number
  ) => {
    setIsOpen(false);
    if (anilistId && animeTitle) {
      openAdminForAnime(
        { anilistId, title: animeTitle },
        { seasonNumber: seasonNumber ?? null, tab: 'manage' }
      );
    } else {
      openAdminForAnime(null, { tab: 'senpai_manager' });
    }
  };

  const renderQuickActionIcon = (icon: QuickActionDef['icon']) => {
    switch (icon) {
      case 'scan':
        return <ScanSearch className="w-3.5 h-3.5 text-[#FF8533]" />;
      case 'fix':
        return <Wrench className="w-3.5 h-3.5 text-emerald-400" />;
      case 'missing':
        return <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />;
      case 'dup':
        return <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />;
      case 'yt':
        return <Sparkles className="w-3.5 h-3.5 text-[#FF8533]" />;
      case 'health':
        return <Activity className="w-3.5 h-3.5 text-violet-400" />;
      case 'activity':
        return <History className="w-3.5 h-3.5 text-slate-300" />;
    }
  };

  return (
    <>
      {/* FLOATING ASSISTANT PANEL */}
      {isOpen && !adminModalOpen && (
        <section
          role="dialog"
          aria-label="SENPAI Admin Companion"
          className="fixed inset-x-3 bottom-[84px] sm:inset-x-auto sm:right-5 sm:bottom-[86px] sm:w-[440px] max-h-[78dvh] z-40 rounded-2xl border border-white/15 bg-[#12121A]/98 backdrop-blur-xl shadow-[0_24px_64px_-16px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden ani-modal-enter"
        >
          {/* Compact Single-Elevation Header */}
          <div className="px-4 py-3 border-b border-white/10 bg-[#171722] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-[#12121A] border border-[#FF6B00]/45 flex items-center justify-center shrink-0">
                <SenpaiMascotIcon className="w-7 h-7" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-extrabold text-white tracking-tight truncate">
                    SENPAI Companion
                  </h2>
                  {healthScore !== null && (
                    <span
                      className={`text-xs font-bold tabular-nums ${
                        healthScore >= 90
                          ? 'text-emerald-400'
                          : healthScore >= 70
                            ? 'text-amber-400'
                            : 'text-red-400'
                      }`}
                    >
                      {healthScore}%
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#9C9CB0] truncate">
                  Admin Operations · Live Connected
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  openAdminForAnime(null, { tab: 'senpai_manager' });
                }}
                title="Open full SENPAI AI Manager dashboard"
                className="h-8 px-2.5 rounded-lg border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
              >
                <span>Dashboard</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Minimize SENPAI Admin Companion"
                className="w-8 h-8 rounded-lg hover:bg-white/10 text-[#B8B8C7] hover:text-white flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
              >
                <Minus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Segmented Navigation Bar */}
          <div className="px-3 pt-2.5 pb-2 border-b border-white/[0.08] bg-[#14141E] flex items-center gap-1">
            {(
              [
                { id: 'assistant', label: 'Assistant', icon: MessageSquare, count: 0 },
                { id: 'alerts', label: 'Alerts', icon: Bell, count: totalBadgeCount },
                {
                  id: 'activity',
                  label: 'Activity',
                  icon: History,
                  count: dashboard?.activityHistory.length ?? 0,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`flex-1 h-9 px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                    active
                      ? 'bg-[#FF6B00] text-[#121216]'
                      : 'text-[#B8B8C7] hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.label}</span>
                  {t.id === 'alerts' && t.count > 0 && (
                    <span
                      className={`text-[10px] font-extrabold tabular-nums px-1.5 py-0.5 rounded-full leading-none ${
                        active
                          ? 'bg-[#121216] text-white'
                          : hasUrgentAlert
                            ? 'bg-red-600 text-white'
                            : 'bg-[#FF6B00] text-[#121216]'
                      }`}
                    >
                      {t.count > 99 ? '99+' : t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* =============================================================== */}
          {/* TAB 1: DIRECT COMMAND ASSISTANT + 7 QUICK ACTIONS               */}
          {/* =============================================================== */}
          {activeTab === 'assistant' && (
            <div className="flex flex-col flex-1 min-h-0">
              {/* 7 Quick Action Buttons */}
              <div className="px-3 py-2.5 border-b border-white/[0.08] bg-[#13131C]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#8F8FA6]">
                    Quick Actions
                  </span>
                  {messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMessages([])}
                      className="text-[11px] font-semibold text-[#8F8FA6] hover:text-white inline-flex items-center gap-1 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_ACTIONS.map((qa) => (
                    <button
                      key={qa.id}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleRunCommand(qa.command)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/12 bg-[#1A1A25] hover:border-[#FF6B00]/55 hover:bg-[#222230] disabled:opacity-45 text-[11px] font-semibold text-slate-200 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
                    >
                      {renderQuickActionIcon(qa.icon)}
                      <span>{qa.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Chat Thread */}
              <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 min-h-[210px] max-h-[42dvh]">
                {messages.length === 0 ? (
                  <div className="py-4 px-2 space-y-3">
                    <div className="text-xs text-[#C7C7D8] leading-relaxed">
                      Ask SENPAI to inspect the live ANIKORA WATCH catalogue, check official YouTube providers, fix safe issues, or generate today&apos;s report. Destructive actions always pause for your confirmation.
                    </div>
                    <div className="space-y-1.5 border-t border-white/[0.08] pt-3">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#8F8FA6]">
                        Example Commands
                      </p>
                      {[
                        'Check all Muse India uploads',
                        'Find broken YouTube links',
                        'Organize Season 2 episode numbering',
                        'Show recently discovered anime',
                      ].map((example) => (
                        <button
                          key={example}
                          type="button"
                          disabled={sending}
                          onClick={() => void handleRunCommand(example)}
                          className="w-full text-left px-2.5 py-2 rounded-lg border border-white/[0.08] hover:border-[#FF6B00]/40 bg-white/[0.02] hover:bg-white/[0.05] text-xs text-slate-200 flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="truncate">&ldquo;{example}&rdquo;</span>
                          <ChevronRight className="w-3.5 h-3.5 text-[#8F8FA6] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1.5 ${
                        msg.role === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-[#FF6B00] text-[#121216] font-semibold'
                            : 'bg-[#1B1B27] border border-white/10 text-slate-100'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      </div>

                      {/* Real Executed Backend Actions */}
                      {msg.role === 'assistant' &&
                        msg.actionsExecuted &&
                        msg.actionsExecuted.length > 0 && (
                          <div className="w-[95%] divide-y divide-white/[0.07] rounded-xl border border-white/10 bg-[#151520] overflow-hidden">
                            {msg.actionsExecuted.map((act, idx) => (
                              <div key={`${msg.id}_act_${idx}`} className="px-3 py-2 space-y-1">
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="font-bold text-white inline-flex items-center gap-1.5 min-w-0 truncate">
                                    {act.status === 'executed' ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    ) : act.status === 'needs_confirmation' ? (
                                      <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    ) : (
                                      <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                    )}
                                    <span className="truncate">{act.label}</span>
                                  </span>
                                  <span className="text-[10px] font-semibold text-[#8F8FA6] uppercase shrink-0">
                                    {act.status === 'executed'
                                      ? 'Executed'
                                      : act.status === 'needs_confirmation'
                                        ? 'Confirm'
                                        : 'Error'}
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#B8B8C7] leading-snug">
                                  {act.summary}
                                </p>
                                {(act.repairId || (act.anilistId && act.animeTitle)) && (
                                  <div className="pt-1 flex flex-wrap items-center gap-2">
                                    {act.repairId && act.canUndo && (
                                      <button
                                        type="button"
                                        disabled={undoingId === act.repairId}
                                        onClick={() => void handleUndoRepair(act.repairId!)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-bold text-amber-200 transition-colors"
                                      >
                                        {undoingId === act.repairId ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <RotateCcw className="w-3 h-3" />
                                        )}
                                        Undo Repair
                                      </button>
                                    )}
                                    {act.anilistId && act.animeTitle && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleOpenAnimeInManage(
                                            act.anilistId,
                                            act.animeTitle,
                                            act.seasonNumber
                                          )
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/15 hover:border-[#FF6B00]/50 text-[11px] font-semibold text-slate-200 transition-colors"
                                      >
                                        Open in Manage Episodes
                                        <ChevronRight className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                      {/* Explicit Admin Confirmation Guard for Destructive / Risky Commands */}
                      {msg.role === 'assistant' &&
                        msg.pendingConfirmation &&
                        !msg.confirmationResolved && (
                          <div className="w-[95%] rounded-xl border border-red-500/45 bg-red-950/35 p-3 space-y-2">
                            <div className="flex items-start gap-2">
                              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-red-100">
                                  {msg.pendingConfirmation.title}
                                </p>
                                <p className="text-[11px] text-red-200/85 mt-0.5 leading-snug">
                                  {msg.pendingConfirmation.description}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={confirmingId === msg.pendingConfirmation.id}
                                onClick={() =>
                                  void handleConfirmAction(
                                    msg.id,
                                    msg.pendingConfirmation!.id,
                                    true
                                  )
                                }
                                className="flex-1 h-8 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                              >
                                {confirmingId === msg.pendingConfirmation.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                                Confirm Action
                              </button>
                              <button
                                type="button"
                                disabled={confirmingId === msg.pendingConfirmation.id}
                                onClick={() =>
                                  void handleConfirmAction(
                                    msg.id,
                                    msg.pendingConfirmation!.id,
                                    false
                                  )
                                }
                                className="flex-1 h-8 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-xs font-semibold text-slate-200 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                      {msg.confirmationResolved && (
                        <span className="text-[10px] font-semibold text-[#8F8FA6]">
                          Confirmation {msg.confirmationResolved}
                        </span>
                      )}

                      <span className="text-[10px] text-[#7A7A90] tabular-nums">
                        {formatRelativeTime(msg.timestamp)}
                      </span>
                    </div>
                  ))
                )}

                {sending && (
                  <div className="flex items-center gap-2 text-xs text-[#B8B8C7] px-2 py-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF8533]" />
                    <span>Running live backend check...</span>
                  </div>
                )}
                <div ref={chatBottomRef} />
              </div>

              {/* Command Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRunCommand(inputText);
                }}
                className="p-3 border-t border-white/10 bg-[#161621] flex items-center gap-2"
              >
                <input
                  ref={inputRef}
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  disabled={sending}
                  placeholder="Type an admin command (e.g. Find missing episodes)..."
                  aria-label="SENPAI admin command input"
                  className="flex-1 h-10 px-3 rounded-xl border border-white/12 bg-[#0F0F16] text-xs text-white placeholder:text-[#7F7F96] focus:outline-none focus:border-[#FF6B00]/65"
                />
                <button
                  type="submit"
                  disabled={sending || !inputText.trim()}
                  aria-label="Send admin command"
                  className="w-10 h-10 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-[#121216] flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8533]"
                >
                  {sending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </form>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: LIVE ADMIN NOTIFICATIONS (DEDUPLICATED + DIRECT OPEN)    */}
          {/* =============================================================== */}
          {activeTab === 'alerts' && (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#14141E] flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#C7C7D8] tabular-nums">
                  {unreadCount} unread · {urgentCount} urgent
                </div>
                <button
                  type="button"
                  disabled={markingRead || unreadCount === 0}
                  onClick={() => void handleMarkNotificationRead()}
                  className="text-[11px] font-bold text-[#FF8533] hover:text-[#FFA366] disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  Mark All Read
                </button>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.07] max-h-[54dvh]">
                {/* Live Firestore User Watch Reports Strip */}
                {openReportsCount > 0 && (
                  <div className="px-4 py-3 bg-red-950/25 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-red-200 inline-flex items-center gap-1.5">
                        <Flag className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        <span>
                          {openReportsCount} open user playback report
                          {openReportsCount === 1 ? '' : 's'}
                        </span>
                      </p>
                      <p className="text-[11px] text-red-200/75 mt-0.5">
                        Submitted by viewers via Watch player reporting.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        openAdminForAnime(null, { tab: 'reports' });
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-[11px] font-bold text-white whitespace-nowrap shrink-0 transition-colors"
                    >
                      Review
                    </button>
                  </div>
                )}

                {loadingDash && !dashboard ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#FF8533]" />
                    Loading live admin alerts...
                  </div>
                ) : (dashboard?.notifications.length ?? 0) === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                    <p className="text-xs font-semibold text-white">All clear</p>
                    <p className="text-[11px] text-[#9C9CB0]">
                      No admin notifications yet. SENPAI will alert you automatically if issues or new uploads appear.
                    </p>
                  </div>
                ) : (
                  dashboard!.notifications.slice(0, 35).map((notif) => {
                    const isUrgent = notif.urgent === true || notif.severity === 'error';
                    return (
                      <div
                        key={notif.id}
                        className={`px-4 py-3 space-y-1.5 transition-colors ${
                          notif.read ? 'bg-transparent opacity-75' : 'bg-white/[0.03]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                              {isUrgent ? (
                                <span className="text-red-400">Urgent</span>
                              ) : notif.severity === 'warning' ? (
                                <span className="text-amber-400">Review</span>
                              ) : notif.severity === 'success' ? (
                                <span className="text-emerald-400">Completed</span>
                              ) : (
                                <span className="text-cyan-400">Update</span>
                              )}
                              <span aria-hidden="true" className="text-white/25">
                                ·
                              </span>
                              <span className="text-[#8F8FA6] tabular-nums">
                                {formatRelativeTime(notif.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs font-bold text-white mt-0.5 leading-snug">
                              {notif.title}
                            </p>
                          </div>
                          {!notif.read && (
                            <span
                              title="Unread"
                              className={`w-2 h-2 rounded-full shrink-0 mt-1.5 ${
                                isUrgent ? 'bg-red-500' : 'bg-[#FF6B00]'
                              }`}
                            />
                          )}
                        </div>
                        <p className="text-[11px] text-[#B8B8C7] leading-snug">{notif.message}</p>
                        <div className="pt-1 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void handleOpenNotificationIssue(notif)}
                            className="text-[11px] font-bold text-[#FF8533] hover:text-[#FFA366] inline-flex items-center gap-1 transition-colors"
                          >
                            <span>
                              {notif.anilistId ? 'Open in Manage Episodes' : 'Open Report'}
                            </span>
                            <ChevronRight className="w-3 h-3" />
                          </button>
                          {!notif.read && (
                            <button
                              type="button"
                              onClick={() => void handleMarkNotificationRead(notif.id)}
                              className="text-[11px] font-semibold text-[#8F8FA6] hover:text-white transition-colors"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: UNIFIED ACTIVITY HISTORY + LOSSLESS UNDO                 */}
          {/* =============================================================== */}
          {activeTab === 'activity' && (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#14141E] flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#C7C7D8] tabular-nums">
                  {dashboard?.activityHistory.length ?? 0} recorded events
                </span>
                <button
                  type="button"
                  onClick={() => void fetchDashboard(false)}
                  className="text-[11px] font-bold text-[#B8B8C7] hover:text-white inline-flex items-center gap-1 transition-colors"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingDash ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.07] max-h-[54dvh]">
                {(dashboard?.activityHistory.length ?? 0) === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <Clock className="w-7 h-7 text-[#8F8FA6] mx-auto" />
                    <p className="text-xs font-semibold text-white">No activity logged yet</p>
                    <p className="text-[11px] text-[#9C9CB0]">
                      Commands, automatic scans, repairs, and undos appear here with full audit timestamps.
                    </p>
                  </div>
                ) : (
                  dashboard!.activityHistory.slice(0, 50).map((entry) => {
                    const linkedRepair = entry.repairId
                      ? dashboard?.repairs.find((r) => r.id === entry.repairId)
                      : null;
                    const showUndo =
                      Boolean(entry.repairId) &&
                      entry.canUndo === true &&
                      !entry.undone &&
                      linkedRepair?.undone !== true;

                    return (
                      <div key={entry.id} className="px-4 py-3 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider">
                          <span
                            className={
                              entry.status === 'error'
                                ? 'text-red-400'
                                : entry.status === 'warning'
                                  ? 'text-amber-400'
                                  : entry.status === 'success'
                                    ? 'text-emerald-400'
                                    : 'text-cyan-400'
                            }
                          >
                            {getActivityKindLabel(entry.kind)}
                          </span>
                          <span className="text-[#8F8FA6] tabular-nums">
                            {formatRelativeTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-white leading-snug">{entry.title}</p>
                        <p className="text-[11px] text-[#B8B8C7] leading-snug">{entry.details}</p>

                        <div className="pt-1 flex flex-wrap items-center gap-3">
                          {entry.animeTitle && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenAnimeInManage(
                                  entry.anilistId,
                                  entry.animeTitle,
                                  entry.seasonNumber
                                )
                              }
                              className="text-[11px] font-semibold text-[#FF8533] hover:text-[#FFA366] transition-colors"
                            >
                              {entry.animeTitle}
                              {entry.seasonNumber ? ` S${entry.seasonNumber}` : ''}
                              {entry.episodeNumber ? ` E${entry.episodeNumber}` : ''}
                            </button>
                          )}
                          {showUndo && entry.repairId && (
                            <button
                              type="button"
                              disabled={undoingId === entry.repairId}
                              onClick={() => void handleUndoRepair(entry.repairId!)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-bold text-amber-200 transition-colors"
                            >
                              {undoingId === entry.repairId ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3 h-3" />
                              )}
                              Undo
                            </button>
                          )}
                          {entry.undone && (
                            <span className="text-[10px] font-semibold text-[#8F8FA6]">
                              Undone
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* PERSISTENT FLOATING CIRCULAR SENPAI BUTTON (ADMIN ONLY) */}
      {!adminModalOpen && (
        <div className="fixed bottom-5 right-5 z-40">
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
            aria-label={
              isOpen
                ? 'Minimize SENPAI Admin Companion'
                : `Open SENPAI Admin Companion${totalBadgeCount > 0 ? ` (${totalBadgeCount} unread${hasUrgentAlert ? ', urgent alerts' : ''})` : ''}`
            }
            className={`group relative w-14 h-14 rounded-full border-2 flex items-center justify-center shadow-[0_12px_32px_-6px_rgba(0,0,0,0.85)] transition-transform duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8533] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E0E12] ${
              isOpen
                ? 'bg-[#1D1D2B] border-[#FF6B00] text-white'
                : hasUrgentAlert
                  ? 'bg-[#171420] border-red-500/90 hover:border-red-400'
                  : 'bg-[#171724] border-[#FF6B00]/80 hover:border-[#FF8533]'
            }`}
          >
            {/* Subtle pulse ONLY when new important reports arrive and panel is closed */}
            {!isOpen && (pulseSignal || hasUrgentAlert) && totalBadgeCount > 0 && (
              <span
                aria-hidden="true"
                className={`absolute inset-0 rounded-full motion-safe:animate-ping opacity-30 pointer-events-none ${
                  hasUrgentAlert ? 'bg-red-500' : 'bg-[#FF6B00]'
                }`}
              />
            )}

            {isOpen ? (
              <X className="w-5 h-5 text-[#FF8533]" />
            ) : (
              <SenpaiMascotIcon className="w-8 h-8 transition-transform duration-150 group-hover:scale-105" />
            )}

            {/* Unread Report Count Badge */}
            {totalBadgeCount > 0 && !isOpen && (
              <span
                className={`absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-extrabold tabular-nums flex items-center justify-center leading-none ring-2 ring-[#0E0E12] ${
                  hasUrgentAlert
                    ? 'bg-red-600 text-white'
                    : 'bg-[#FF6B00] text-[#121216]'
                }`}
              >
                {totalBadgeCount > 99 ? '99+' : totalBadgeCount}
              </span>
            )}

            {/* Red Urgent Indicator Dot */}
            {hasUrgentAlert && !isOpen && (
              <span
                title={`${urgentCount + openReportsCount} urgent issue(s) need attention`}
                className="absolute -top-0.5 -left-0.5 w-3.5 h-3.5 rounded-full bg-red-600 ring-2 ring-[#0E0E12]"
              />
            )}
          </button>
        </div>
      )}
    </>
  );
};
