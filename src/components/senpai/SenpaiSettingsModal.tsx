import React, { useEffect, useState } from 'react';
import {
  Activity,
  Brain,
  Check,
  Clock,
  Crown,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { fetchSenpaiAdminOverview, updateSenpaiAdminConfig } from '../../services/senpaiApi';
import type {
  SenpaiAdminOverview,
  SenpaiMemory,
  SenpaiMemoryCategory,
  SenpaiResponseStyle,
  SenpaiStatusResponse,
  SenpaiUserSettings,
  SubscriptionTierId,
} from '../../types/senpai';

type SettingsTab = 'memory' | 'preferences' | 'plans' | 'admin';

interface SenpaiSettingsModalProps {
  open: boolean;
  initialTab: SettingsTab;
  isAdmin: boolean;
  status: SenpaiStatusResponse | null;
  settings: SenpaiUserSettings;
  memories: SenpaiMemory[];
  onClose: () => void;
  onSaveSettings: (next: Omit<SenpaiUserSettings, 'uid' | 'updatedAt'>) => Promise<void>;
  onAddMemory: (content: string, category: SenpaiMemoryCategory) => Promise<void>;
  onDeleteMemory: (memoryId: string) => Promise<void>;
  onClearAllMemories: () => Promise<void>;
  onRunExpiredCleanup: () => Promise<{ deletedConversations: number; deletedMessages: number }>;
  onStatusRefresh: () => Promise<void>;
}

const MEMORY_CATEGORIES: { id: SenpaiMemoryCategory; label: string }[] = [
  { id: 'anime', label: 'Anime Taste' },
  { id: 'preference', label: 'Preference' },
  { id: 'goal', label: 'Goal / Project' },
  { id: 'personal', label: 'About Me' },
  { id: 'general', label: 'General' },
];

export const SenpaiSettingsModal: React.FC<SenpaiSettingsModalProps> = ({
  open,
  initialTab,
  isAdmin,
  status,
  settings,
  memories,
  onClose,
  onSaveSettings,
  onAddMemory,
  onDeleteMemory,
  onClearAllMemories,
  onRunExpiredCleanup,
  onStatusRefresh,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCat, setNewMemoryCat] = useState<SenpaiMemoryCategory>('anime');
  const [savingMem, setSavingMem] = useState(false);
  const [clearingMem, setClearingMem] = useState(false);

  const [memoryEnabled, setMemoryEnabled] = useState(settings.memoryEnabled);
  const [shareWatchlist, setShareWatchlist] = useState(settings.shareWatchlist);
  const [responseStyle, setResponseStyle] = useState<SenpaiResponseStyle>(settings.responseStyle);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [runningCleanup, setRunningCleanup] = useState(false);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);

  // Admin state
  const [adminOverview, setAdminOverview] = useState<SenpaiAdminOverview | null>(null);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [adminMessage, setAdminMessage] = useState<string | null>(null);
  const [adminModel, setAdminModel] = useState('gemini-4-hydrogen');
  const [adminMaintenance, setAdminMaintenance] = useState(false);
  const [freeLimit, setFreeLimit] = useState(10);
  const [plusLimit, setPlusLimit] = useState(100);
  const [eliteLimit, setEliteLimit] = useState(400);
  const [freeRetention, setFreeRetention] = useState(7);

  useEffect(() => {
    if (open) {
      setTab(initialTab === 'admin' && !isAdmin ? 'memory' : initialTab);
      setMemoryEnabled(settings.memoryEnabled);
      setShareWatchlist(settings.shareWatchlist);
      setResponseStyle(settings.responseStyle);
      setCleanupNotice(null);
      setAdminMessage(null);
    }
  }, [open, initialTab, isAdmin, settings]);

  const loadAdminOverview = async () => {
    if (!isAdmin) return;
    setLoadingAdmin(true);
    try {
      const data = await fetchSenpaiAdminOverview();
      setAdminOverview(data);
      setAdminModel(data.config.activeModel);
      setAdminMaintenance(data.config.maintenanceMode);
      setFreeLimit(data.config.tiers.free.dailyMessageLimit);
      setPlusLimit(data.config.tiers.plus.dailyMessageLimit);
      setEliteLimit(data.config.tiers.elite.dailyMessageLimit);
      setFreeRetention(data.config.tiers.free.retentionDays);
    } catch (err) {
      setAdminMessage(err instanceof Error ? err.message : 'Could not load admin telemetry.');
    } finally {
      setLoadingAdmin(false);
    }
  };

  useEffect(() => {
    if (open && tab === 'admin' && isAdmin) {
      void loadAdminOverview();
    }
  }, [open, tab, isAdmin]);

  if (!open) return null;

  const maxMemories = status?.usage.maxMemories ?? 10;
  const activeTierId: SubscriptionTierId = status?.usage.tier ?? 'free';

  const handleCreateMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMemoryText.trim();
    if (!trimmed || savingMem || memories.length >= maxMemories) return;
    setSavingMem(true);
    try {
      await onAddMemory(trimmed, newMemoryCat);
      setNewMemoryText('');
    } finally {
      setSavingMem(false);
    }
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      await onSaveSettings({
        memoryEnabled,
        shareWatchlist,
        responseStyle,
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSaveAdminConfig = async () => {
    setSavingAdmin(true);
    setAdminMessage(null);
    try {
      await updateSenpaiAdminConfig({
        activeModel: adminModel,
        maintenanceMode: adminMaintenance,
        tiers: {
          free: { dailyMessageLimit: freeLimit, retentionDays: freeRetention },
          plus: { dailyMessageLimit: plusLimit },
          elite: { dailyMessageLimit: eliteLimit },
        },
      });
      await loadAdminOverview();
      await onStatusRefresh();
      setAdminMessage('SENPAI server configuration updated.');
    } catch (err) {
      setAdminMessage(err instanceof Error ? err.message : 'Failed to update configuration.');
    } finally {
      setSavingAdmin(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-3xl bg-[#181820] border border-white/15 shadow-2xl overflow-hidden ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#FF8533]" />
            <h2 className="font-display text-base font-extrabold text-white">
              SENPAI Settings &amp; Memory
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-white/[0.08] flex flex-wrap items-center gap-1.5">
          {[
            { id: 'memory' as const, label: 'Memories', icon: Brain },
            { id: 'preferences' as const, label: 'Privacy & Style', icon: Shield },
            { id: 'plans' as const, label: 'Plans & Retention', icon: Crown },
            ...(isAdmin ? [{ id: 'admin' as const, label: 'Admin Controls', icon: Wrench }] : []),
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                  active
                    ? 'bg-[#FF6B00] text-[#121216]'
                    : 'bg-white/[0.05] text-[#B8B8C7] hover:text-white hover:bg-white/[0.09]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* TAB 1: MEMORIES */}
          {tab === 'memory' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#121218] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-white">
                    Long-Term Memory ({memories.length} / {maxMemories})
                  </div>
                  <p className="text-[11px] text-[#9C9CB0] leading-relaxed">
                    SENPAI only remembers facts you explicitly approve. Memories are separate from conversation history and are not automatically deleted when chats expire.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={memoryEnabled}
                    onChange={(e) => {
                      const nextVal = e.target.checked;
                      setMemoryEnabled(nextVal);
                      void onSaveSettings({
                        memoryEnabled: nextVal,
                        shareWatchlist,
                        responseStyle,
                      });
                    }}
                    className="w-4 h-4 accent-[#8B5CF6]"
                  />
                  <span className="text-xs font-bold text-white">
                    {memoryEnabled ? 'Enabled' : 'Disabled'}
                  </span>
                </label>
              </div>

              {/* Add Memory Form */}
              <form onSubmit={(e) => void handleCreateMemory(e)} className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    maxLength={240}
                    disabled={!memoryEnabled || memories.length >= maxMemories}
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    placeholder={
                      memories.length >= maxMemories
                        ? 'Memory allowance full — delete an item to add more'
                        : 'e.g. I love psychological thrillers like Monster and Steins;Gate'
                    }
                    className="flex-1 h-10 px-3.5 rounded-xl bg-[#111117] border border-white/12 text-xs text-white placeholder:text-[#7E7E94] focus:border-[#8B5CF6] focus:outline-none disabled:opacity-50"
                  />
                  <select
                    aria-label="Memory category"
                    value={newMemoryCat}
                    onChange={(e) => setNewMemoryCat(e.target.value as SenpaiMemoryCategory)}
                    className="h-10 px-3 rounded-xl bg-[#111117] border border-white/12 text-xs text-white focus:border-[#8B5CF6] focus:outline-none"
                  >
                    {MEMORY_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={
                      savingMem ||
                      !memoryEnabled ||
                      !newMemoryText.trim() ||
                      memories.length >= maxMemories
                    }
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#9D74F8] text-xs font-bold text-white disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingMem ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    Add
                  </button>
                </div>
              </form>

              {/* Saved Memories List */}
              {memories.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/12 py-8 px-4 text-center space-y-1">
                  <p className="text-xs font-bold text-white">No saved memories yet</p>
                  <p className="text-[11px] text-[#848499]">
                    Add preferences above or approve memory suggestions when chatting with SENPAI.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {memories.map((mem) => (
                    <div
                      key={mem.id}
                      className="rounded-xl bg-[#121218] border border-white/[0.08] px-3.5 py-2.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-[#22D3EE]">
                          {mem.category}
                        </span>
                        <p className="text-xs text-[#E8E8F0] leading-relaxed">{mem.content}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteMemory(mem.id)}
                        aria-label="Delete memory"
                        className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-rose-300 hover:bg-rose-500/15 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}

                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      disabled={clearingMem}
                      onClick={async () => {
                        setClearingMem(true);
                        try {
                          await onClearAllMemories();
                        } finally {
                          setClearingMem(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {clearingMem ? 'Clearing...' : 'Clear all SENPAI memories'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PRIVACY & PREFERENCES */}
          {tab === 'preferences' && (
            <div className="space-y-4">
              <label className="flex items-start gap-3 p-4 rounded-2xl bg-[#121218] border border-white/[0.08] cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareWatchlist}
                  onChange={(e) => setShareWatchlist(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#FF6B00]"
                />
                <div className="space-y-1">
                  <div className="text-xs font-bold text-white">
                    Share My Anime Watchlist with SENPAI
                  </div>
                  <p className="text-[11px] text-[#9C9CB0] leading-relaxed">
                    When enabled, SENPAI receives your completed &amp; watching titles so it avoids recommending anime you have already finished.
                  </p>
                </div>
              </label>

              <div className="p-4 rounded-2xl bg-[#121218] border border-white/[0.08] space-y-2.5">
                <div className="text-xs font-bold text-white">Response Style</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'concise', label: 'Concise', desc: 'Short & scannable' },
                      { id: 'balanced', label: 'Balanced', desc: 'Adaptive depth' },
                      { id: 'detailed', label: 'Detailed', desc: 'In-depth answers' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setResponseStyle(opt.id)}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        responseStyle === opt.id
                          ? 'border-[#FF6B00] bg-[#FF6B00]/14 text-white'
                          : 'border-white/10 bg-[#181822] text-[#B8B8C7] hover:border-white/25'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10px] text-[#9C9CB0] mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#121218] border border-white/[0.08] space-y-1.5 text-[11px] text-[#9C9CB0] leading-relaxed">
                <div className="text-xs font-bold text-[#22D3EE]">Privacy Guarantee</div>
                <p>
                  SENPAI conversations and memories are stored privately under your authenticated ANIKORA UID and isolated from all other users. SENPAI never reads your private direct messages, group chats, or private social posts.
                </p>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingPrefs}
                  onClick={() => void handleSavePrefs()}
                  className="ani-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold disabled:opacity-50"
                >
                  {savingPrefs ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  Save Preferences
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: PLANS & DATA RETENTION */}
          {tab === 'plans' && status && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#121218] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-white">
                    Current Plan: {status.config.tiers[activeTierId].name}
                  </div>
                  <p className="text-[11px] text-[#9C9CB0] tabular-nums">
                    Used {status.usage.messagesUsed} of {status.usage.dailyLimit} daily messages ·
                    Resets {new Date(status.usage.resetsAt).toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={runningCleanup}
                  onClick={async () => {
                    setRunningCleanup(true);
                    setCleanupNotice(null);
                    try {
                      const res = await onRunExpiredCleanup();
                      setCleanupNotice(
                        res.deletedConversations > 0
                          ? `Cleaned up ${res.deletedConversations} expired conversation(s) and ${res.deletedMessages} message(s).`
                          : 'No expired SENPAI conversations found.'
                      );
                    } finally {
                      setRunningCleanup(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-xs font-bold text-[#E8E8F0] disabled:opacity-50"
                >
                  {runningCleanup ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#22D3EE]" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 text-[#22D3EE]" />
                  )}
                  Clean Up Expired Chats
                </button>
              </div>

              {cleanupNotice && (
                <div className="rounded-xl bg-[#22D3EE]/12 border border-[#22D3EE]/30 px-3.5 py-2.5 text-xs text-cyan-100">
                  {cleanupNotice}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(['free', 'plus', 'elite'] as const).map((tierId) => {
                  const tier = status.config.tiers[tierId];
                  const isCurrent = tierId === activeTierId;
                  return (
                    <div
                      key={tierId}
                      className={`rounded-2xl p-4 border flex flex-col justify-between space-y-3 ${
                        isCurrent
                          ? 'bg-[#FF6B00]/12 border-[#FF6B00]/50'
                          : 'bg-[#121218] border-white/[0.08]'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-extrabold text-white">
                            {tier.name}
                          </span>
                          {isCurrent && (
                            <span className="text-[10px] font-extrabold uppercase text-[#FF8533]">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-[#22D3EE]">{tier.priceLabel}</div>
                        <ul className="space-y-1.5 pt-1 text-[11px] text-[#D6D6E4]">
                          {tier.highlights.map((h) => (
                            <li key={h} className="flex items-start gap-1.5">
                              <Check className="w-3 h-3 text-emerald-300 shrink-0 mt-0.5" />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {!isCurrent && tierId !== 'free' && (
                        <div className="pt-2 border-t border-white/[0.07] text-[10px] text-[#9C9CB0]">
                          Billing checkout not yet connected — provisional preview tier.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-[#848499] leading-relaxed">
                Data Retention Policy: Conversations expire after {status.usage.retentionDays} days on your active plan (Free: 7 days, Plus: 90 days, Elite: 365 days). Expired conversations and their child messages are automatically purged while saved memories and permanent ANIKORA content remain intact.
              </p>
            </div>
          )}

          {/* TAB 4: ADMIN CONTROLS & USAGE (PLATFORM ADMINS ONLY) */}
          {tab === 'admin' && isAdmin && (
            <div className="space-y-4">
              {loadingAdmin && !adminOverview ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF6B00]" />
                  Loading server diagnostics...
                </div>
              ) : adminOverview ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-white">
                      <Activity className="w-4 h-4 text-[#22D3EE]" />
                      Server AI Usage ({adminOverview.usage.dayKey} UTC)
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadAdminOverview()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[11px] font-semibold text-[#D6D6E4]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Refresh
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3">
                      <div className="text-[10px] text-[#848499]">SENPAI Requests</div>
                      <div className="font-mono text-lg font-extrabold text-[#22D3EE] tabular-nums">
                        {adminOverview.usage.totalRequests}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3">
                      <div className="text-[10px] text-[#848499]">Daily Active Users</div>
                      <div className="font-mono text-lg font-extrabold text-[#FF8533] tabular-nums">
                        {adminOverview.usage.dailyActiveUsers}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3">
                      <div className="text-[10px] text-[#848499]">Gemini Tokens</div>
                      <div className="font-mono text-lg font-extrabold text-[#FACC15] tabular-nums">
                        {adminOverview.usage.tokens.totalTokens.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3">
                      <div className="text-[10px] text-[#848499]">API Errors</div>
                      <div className="font-mono text-lg font-extrabold text-[#EC4899] tabular-nums">
                        {adminOverview.usage.totalErrors}
                      </div>
                    </div>
                  </div>

                  {/* Integration health */}
                  <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3.5 text-xs space-y-1.5">
                    <div className="font-bold text-white">Connected Services Status</div>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <span className="text-[#B8B8C7]">
                        Gemini API:{' '}
                        <strong
                          className={
                            adminOverview.integrations.geminiConnected
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }
                        >
                          {adminOverview.integrations.geminiConnected ? 'Connected' : 'Missing Key'}
                        </strong>
                      </span>
                      <span className="text-[#B8B8C7]">
                        AniList GraphQL: <strong className="text-emerald-300">Connected</strong>
                      </span>
                      <span className="text-[#B8B8C7]">
                        Supabase Arena:{' '}
                        <strong
                          className={
                            adminOverview.integrations.supabaseArena.connected
                              ? 'text-emerald-300'
                              : 'text-amber-300'
                          }
                        >
                          {adminOverview.integrations.supabaseArena.connected
                            ? 'Connected'
                            : 'Not Configured'}
                        </strong>
                      </span>
                      <span className="text-[#B8B8C7]">
                        Payment Billing:{' '}
                        <strong className="text-amber-300">
                          {adminOverview.integrations.billingConnected
                            ? 'Connected'
                            : 'Provisional Preview'}
                        </strong>
                      </span>
                    </div>
                    <p className="text-[10px] text-[#848499] pt-1">
                      {adminOverview.usage.scopeNote}
                    </p>
                  </div>

                  {/* Editable Runtime Config */}
                  <div className="rounded-2xl bg-[#121218] border border-white/[0.08] p-4 space-y-3.5">
                    <div className="text-xs font-bold text-white">Runtime Configuration</div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-[#9C9CB0]">
                          Active Gemini Model
                        </label>
                        <select
                          value={adminModel}
                          onChange={(e) => setAdminModel(e.target.value)}
                          className="w-full h-9 px-3 rounded-xl bg-[#181822] border border-white/12 text-xs text-white"
                        >
                          {adminOverview.config.allowedModels.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-end pb-1">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-white">
                          <input
                            type="checkbox"
                            checked={adminMaintenance}
                            onChange={(e) => setAdminMaintenance(e.target.checked)}
                            className="w-4 h-4 accent-[#EC4899]"
                          />
                          Enable Maintenance Mode (non-admins paused)
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="space-y-1">
                        <label className="block text-[10px] text-[#9C9CB0]">Free / day</label>
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          value={freeLimit}
                          onChange={(e) => setFreeLimit(Number(e.target.value))}
                          className="w-full h-9 px-2.5 rounded-lg bg-[#181822] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[10px] text-[#9C9CB0]">Plus / day</label>
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          value={plusLimit}
                          onChange={(e) => setPlusLimit(Number(e.target.value))}
                          className="w-full h-9 px-2.5 rounded-lg bg-[#181822] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[10px] text-[#9C9CB0]">Elite / day</label>
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          value={eliteLimit}
                          onChange={(e) => setEliteLimit(Number(e.target.value))}
                          className="w-full h-9 px-2.5 rounded-lg bg-[#181822] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[10px] text-[#9C9CB0]">Free TTL (days)</label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={freeRetention}
                          onChange={(e) => setFreeRetention(Number(e.target.value))}
                          className="w-full h-9 px-2.5 rounded-lg bg-[#181822] border border-white/12 text-xs text-white font-mono"
                        />
                      </div>
                    </div>

                    {adminMessage && (
                      <div className="text-xs text-[#22D3EE] font-semibold">{adminMessage}</div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingAdmin}
                        onClick={() => void handleSaveAdminConfig()}
                        className="ani-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50"
                      >
                        {savingAdmin ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        Save Admin Config
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
