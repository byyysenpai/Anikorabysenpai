import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import {
  adminDecideSenpaiIssue,
  adminFetchSenpaiManagerDashboard,
  adminMarkSenpaiNotificationsRead,
  adminRunSenpaiAutoRepairs,
  adminRunSenpaiScan,
  adminSetExpectedSeasonEpisodes,
  adminUndoSenpaiRepair,
} from '../../services/senpaiManagerService';
import type {
  SenpaiIssueDisposition,
  SenpaiIssueRecord,
  SenpaiManagerDashboardSnapshot,
} from '../../types/senpaiManager';
import type { SelectedAdminAnime } from './ManageEpisodesPanel';

type SubView = 'reports' | 'repairs' | 'notifications';

interface SenpaiManagerPanelProps {
  onOpenInManageEpisodes: (anime: SelectedAdminAnime, seasonNumber?: number) => void;
  onDataChanged: () => Promise<void>;
  onUnreadCountChange?: (count: number) => void;
}

const DISPOSITION_META: Record<
  SenpaiIssueDisposition,
  { label: string; badgeClass: string }
> = {
  needs_admin_approval: {
    label: 'Needs Admin Approval',
    badgeClass: 'bg-amber-500/20 border-amber-400/40 text-amber-200',
  },
  automatically_fixed: {
    label: 'Automatically Fixed',
    badgeClass: 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200',
  },
  waiting_verification: {
    label: 'Waiting Verification',
    badgeClass: 'bg-cyan-500/20 border-cyan-400/40 text-cyan-200',
  },
  not_a_problem: {
    label: 'Not a Problem',
    badgeClass: 'bg-slate-500/20 border-white/15 text-slate-300',
  },
};

function formatDate(iso?: string | null): string {
  if (!iso) return 'Not yet run';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return 'Not yet run';
  return new Date(parsed).toLocaleString();
}

export const SenpaiManagerPanel: React.FC<SenpaiManagerPanelProps> = ({
  onOpenInManageEpisodes,
  onDataChanged,
  onUnreadCountChange,
}) => {
  const { pushToast } = useAniverse();

  const [dashboard, setDashboard] = useState<SenpaiManagerDashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [subView, setSubView] = useState<SubView>('reports');
  const [dispositionFilter, setDispositionFilter] =
    useState<SenpaiIssueDisposition>('needs_admin_approval');
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  // Expected Episode Count mini-form
  const [expectedTarget, setExpectedTarget] = useState<{
    anilistId: number;
    animeTitle: string;
    seasonNumber: number;
  } | null>(null);
  const [expectedCountInput, setExpectedCountInput] = useState('12');

  const applyDashboard = useCallback(
    (next: SenpaiManagerDashboardSnapshot) => {
      setDashboard(next);
      onUnreadCountChange?.(next.unreadNotificationCount);
    },
    [onUnreadCountChange]
  );

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await adminFetchSenpaiManagerDashboard();
      applyDashboard(snap);
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to load SENPAI AI Manager.', 'error');
    } finally {
      setLoading(false);
    }
  }, [applyDashboard, pushToast]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const activeReport = useMemo(() => {
    if (!dashboard || dashboard.reports.length === 0) return null;
    if (selectedReportId) {
      return dashboard.reports.find((r) => r.id === selectedReportId) || dashboard.reports[0];
    }
    return dashboard.reports[0];
  }, [dashboard, selectedReportId]);

  const filteredIssues = useMemo(() => {
    if (!dashboard) return [];
    return dashboard.issues.filter((i) => i.disposition === dispositionFilter);
  }, [dashboard, dispositionFilter]);

  const handleRunScan = async (autoRepairSafe: boolean, recheckBroken = false) => {
    setScanning(true);
    try {
      const res = await adminRunSenpaiScan({
        autoRepairSafe,
        recheckBroken,
        useAiBriefing: true,
      });
      applyDashboard(res.dashboard);
      setSelectedReportId(res.report.id);
      if (res.repairsExecuted.length > 0) {
        await onDataChanged();
      }
      pushToast(
        autoRepairSafe
          ? `SENPAI scan complete: ${res.repairsExecuted.length} safe repair(s) applied, ${res.report.summaryCounts.needsAdminApprovalCount} item(s) need review.`
          : `SENPAI scan complete: verified ${res.report.catalogueStats.playableEpisodes} playable episodes.`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Catalogue scan failed.', 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleRunAutoRepairs = async (includeRecheckUnavailable = false) => {
    setRepairing(true);
    try {
      const res = await adminRunSenpaiAutoRepairs({
        includeRecheckUnavailable,
        includeRetryFailedSync: true,
      });
      applyDashboard(res.dashboard);
      if (res.repairsExecuted.length > 0) {
        await onDataChanged();
      }
      pushToast(
        res.repairsExecuted.length > 0
          ? `SENPAI safely completed ${res.repairsExecuted.length} repair(s). All reversible edits can be undone in Repair Log.`
          : 'No safe automatic repairs needed right now.',
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Auto-repair failed.', 'error');
    } finally {
      setRepairing(false);
    }
  };

  const handleUndoRepair = async (repairId: string) => {
    setBusyId(repairId);
    try {
      const res = await adminUndoSenpaiRepair(repairId);
      applyDashboard(res.dashboard);
      await onDataChanged();
      pushToast(`Repair undone cleanly (${res.restoredCount} record(s) restored).`, 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Could not undo repair.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleIssueDecision = async (
    issue: SenpaiIssueRecord,
    decision: 'approve' | 'not_a_problem'
  ) => {
    setBusyId(issue.id);
    try {
      const res = await adminDecideSenpaiIssue(issue.id, decision);
      applyDashboard(res.dashboard);
      if (decision === 'approve' && res.repair) {
        await onDataChanged();
      }
      pushToast(
        decision === 'approve'
          ? 'Issue resolved and logged by SENPAI.'
          : 'Marked as Not a Problem (SENPAI will remember this).',
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to update issue.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveExpectedCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expectedTarget) return;
    const count = Math.max(1, Math.floor(Number(expectedCountInput) || 12));
    setBusyId('expected_save');
    try {
      const res = await adminSetExpectedSeasonEpisodes({
        anilistId: expectedTarget.anilistId,
        animeTitle: expectedTarget.animeTitle,
        seasonNumber: expectedTarget.seasonNumber,
        expectedEpisodes: count,
      });
      applyDashboard(res.dashboard);
      setExpectedTarget(null);
      pushToast(
        `Saved expected episode count (${count}) for ${expectedTarget.animeTitle} Season ${expectedTarget.seasonNumber}.`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Could not save expected count.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkNotificationsRead = async (notificationId?: string) => {
    setBusyId(notificationId || 'read_all');
    try {
      const res = await adminMarkSenpaiNotificationsRead(notificationId);
      applyDashboard(res.dashboard);
    } catch (err) {
      pushToast((err as Error)?.message || 'Could not mark notifications read.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !dashboard) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-300">
        <Loader2 className="w-4 h-4 animate-spin text-[#FF8533]" />
        Loading SENPAI AI Manager &amp; Catalogue Diagnostics...
      </div>
    );
  }

  if (!dashboard) return null;

  const healthColor =
    dashboard.healthScore >= 85
      ? 'text-emerald-300'
      : dashboard.healthScore >= 65
        ? 'text-amber-300'
        : 'text-rose-300';

  return (
    <div className="space-y-4">
      {/* HERO COMMAND DECK */}
      <div className="rounded-2xl border border-[#8B5CF6]/40 bg-gradient-to-r from-[#1A162B] via-[#171724] to-[#131C2A] p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#FF6B00] via-[#8B5CF6] to-[#22D3EE] p-[1.5px] shrink-0">
              <div className="w-full h-full rounded-[14px] bg-[#14141D] flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-[#FF8533]" />
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-extrabold text-white">
                  SENPAI AI Catalogue Manager
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-200">
                  {dashboard.geminiConfigured ? 'Gemini Connected' : 'Deterministic Engine'}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Continuously audits episodes, seasons, duplicates, thumbnails, broken links, and sync
                health — safely auto-fixing low-risk issues with full Undo protection.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={scanning || repairing}
              onClick={() => void handleRunScan(false, false)}
              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-45 text-xs font-extrabold text-[#121216] transition-colors"
            >
              {scanning ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              {scanning ? 'Scanning...' : 'Run Scan'}
            </button>
            <button
              type="button"
              disabled={scanning || repairing}
              onClick={() => void handleRunAutoRepairs(true)}
              className="inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 disabled:opacity-45 text-xs font-extrabold text-emerald-200 transition-colors"
            >
              {repairing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wrench className="w-4 h-4" />
              )}
              {repairing ? 'Repairing...' : 'Auto-Repair Safe Issues'}
            </button>
          </div>
        </div>

        {/* TOP METRICS BAR */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="rounded-xl bg-[#101018]/80 border border-white/10 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Catalogue Health</div>
            <div className={`text-xl font-extrabold font-mono tabular-nums ${healthColor}`}>
              {dashboard.healthScore}%
            </div>
          </div>
          <div className="rounded-xl bg-[#101018]/80 border border-white/10 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Needs Approval</div>
            <div className="text-xl font-extrabold font-mono tabular-nums text-amber-300">
              {dashboard.counts.needsAdminApproval}
            </div>
          </div>
          <div className="rounded-xl bg-[#101018]/80 border border-white/10 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Auto-Fixed</div>
            <div className="text-xl font-extrabold font-mono tabular-nums text-emerald-300">
              {dashboard.counts.automaticallyFixed}
            </div>
          </div>
          <div className="rounded-xl bg-[#101018]/80 border border-white/10 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Waiting Check</div>
            <div className="text-xl font-extrabold font-mono tabular-nums text-cyan-300">
              {dashboard.counts.waitingVerification}
            </div>
          </div>
          <div className="rounded-xl bg-[#101018]/80 border border-white/10 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Undoable Repairs</div>
            <div className="text-xl font-extrabold font-mono tabular-nums text-violet-300">
              {dashboard.counts.undoableRepairs}
            </div>
          </div>
        </div>

        {/* GEMINI BRIEFING */}
        {activeReport && (
          <div className="rounded-xl border border-white/10 bg-[#101018]/80 px-3.5 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="space-y-1 text-xs">
              <div className="font-bold text-[#22D3EE] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                SENPAI Briefing
                {activeReport.aiBriefingModel && (
                  <span className="text-[10px] font-mono text-slate-400">
                    ({activeReport.aiBriefingModel})
                  </span>
                )}
              </div>
              <p className="text-slate-200 leading-relaxed">{activeReport.aiBriefing}</p>
            </div>
            <div className="text-[10px] text-slate-400 font-mono shrink-0 space-y-0.5">
              <div>Last Scan: {formatDate(dashboard.lastScanAt)}</div>
              <div>Next Auto Scan: {formatDate(dashboard.nextScheduledScanAt)}</div>
            </div>
          </div>
        )}
      </div>

      {/* SUB-NAVIGATION */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSubView('reports')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
            subView === 'reports'
              ? 'bg-[#FF6B00] text-[#121216]'
              : 'bg-[#171722] text-slate-300 hover:text-white border border-white/10'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          SENPAI Reports &amp; Issues ({dashboard.issues.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('repairs')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
            subView === 'repairs'
              ? 'bg-[#FF6B00] text-[#121216]'
              : 'bg-[#171722] text-slate-300 hover:text-white border border-white/10'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Repair Audit Log &amp; Undo ({dashboard.repairs.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('notifications')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
            subView === 'notifications'
              ? 'bg-[#FF6B00] text-[#121216]'
              : 'bg-[#171722] text-slate-300 hover:text-white border border-white/10'
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          Notifications
          {dashboard.unreadNotificationCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-extrabold">
              {dashboard.unreadNotificationCount}
            </span>
          )}
        </button>
      </div>

      {/* ================================================================= */}
      {/* SUB-VIEW 1: SENPAI REPORTS & 4-BUCKET ISSUES                      */}
      {/* ================================================================= */}
      {subView === 'reports' && (
        <div className="space-y-4">
          {/* Structured ANIKORA CATALOGUE REPORT Summary */}
          {activeReport && (
            <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF8533]">
                    ANIKORA CATALOGUE REPORT
                  </div>
                  <div className="text-xs text-slate-400">
                    {formatDate(activeReport.createdAt)} · Trigger: {activeReport.trigger} ·{' '}
                    {activeReport.catalogueStats.totalAnime} anime /{' '}
                    {activeReport.catalogueStats.totalSeasons} seasons /{' '}
                    {activeReport.catalogueStats.playableEpisodes} playable episodes
                  </div>
                </div>
                {dashboard.reports.length > 1 && (
                  <select
                    value={activeReport.id}
                    onChange={(e) => setSelectedReportId(e.target.value)}
                    className="h-8 px-2.5 rounded-lg bg-[#101017] border border-white/12 text-[11px] text-white"
                  >
                    {dashboard.reports.map((r, idx) => (
                      <option key={r.id} value={r.id}>
                        {idx === 0 ? 'Latest Report · ' : ''}
                        {formatDate(r.createdAt)}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                {[
                  {
                    label: 'New Episodes',
                    value: activeReport.summaryCounts.newEpisodesDiscoveredSinceLastReport,
                    color: 'text-emerald-300',
                  },
                  {
                    label: 'Missing Episodes',
                    value: activeReport.summaryCounts.missingEpisodesIdentified,
                    color: 'text-amber-300',
                  },
                  {
                    label: 'Duplicates Detected',
                    value: activeReport.summaryCounts.duplicateReferencesDetected,
                    color: 'text-rose-300',
                  },
                  {
                    label: 'Sequences Fixed',
                    value: activeReport.summaryCounts.incorrectSequencesCorrected,
                    color: 'text-cyan-300',
                  },
                  {
                    label: 'Broken Videos',
                    value: activeReport.summaryCounts.brokenVideosNeedingAttention,
                    color: 'text-rose-300',
                  },
                  {
                    label: 'Failed Syncs / Errors',
                    value:
                      activeReport.summaryCounts.failedSyncs +
                      activeReport.summaryCounts.watchAppErrors,
                    color: 'text-amber-300',
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl bg-[#111119] border border-white/8 p-2.5"
                  >
                    <div className="text-[10px] font-bold text-slate-400">{stat.label}</div>
                    <div className={`text-lg font-extrabold font-mono tabular-nums ${stat.color}`}>
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional Expected Episodes Modal Strip */}
          {expectedTarget && (
            <form
              onSubmit={handleSaveExpectedCount}
              className="rounded-2xl border border-[#22D3EE]/40 bg-[#111924] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="text-xs text-slate-200">
                Set expected episode count for{' '}
                <strong className="text-white">
                  {expectedTarget.animeTitle} · Season {expectedTarget.seasonNumber}
                </strong>{' '}
                so SENPAI tracks missing episodes accurately without guessing 12/24:
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={expectedCountInput}
                  onChange={(e) => setExpectedCountInput(e.target.value)}
                  className="w-20 h-9 px-2.5 rounded-lg bg-[#0C1018] border border-white/15 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={busyId === 'expected_save'}
                  className="px-3 h-9 rounded-lg bg-[#22D3EE] text-[#121216] text-xs font-extrabold"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setExpectedTarget(null)}
                  className="px-2.5 h-9 rounded-lg bg-white/10 text-xs font-bold text-slate-300"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* 4-BUCKET DISPOSITION FILTER */}
          <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  'needs_admin_approval',
                  'automatically_fixed',
                  'waiting_verification',
                  'not_a_problem',
                ] as SenpaiIssueDisposition[]
              ).map((bucket) => {
                const count = dashboard.issues.filter((i) => i.disposition === bucket).length;
                const active = dispositionFilter === bucket;
                return (
                  <button
                    key={bucket}
                    type="button"
                    onClick={() => setDispositionFilter(bucket)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                      active
                        ? 'bg-[#FF6B00] text-[#121216] border-[#FF6B00]'
                        : 'bg-[#101017] text-slate-300 border-white/10 hover:text-white'
                    }`}
                  >
                    {DISPOSITION_META[bucket].label} ({count})
                  </button>
                );
              })}
            </div>

            {filteredIssues.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                <div className="text-sm font-bold text-white">
                  No items in &ldquo;{DISPOSITION_META[dispositionFilter].label}&rdquo;
                </div>
                <p className="text-xs text-slate-400">
                  SENPAI is actively monitoring the catalogue. Run a fresh scan any time after
                  channel updates.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredIssues.map((issue) => (
                  <div
                    key={issue.id}
                    className="rounded-xl border border-white/10 bg-[#111119] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              DISPOSITION_META[issue.disposition].badgeClass
                            }`}
                          >
                            {DISPOSITION_META[issue.disposition].label}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-white/6 text-[10px] font-mono uppercase text-slate-300">
                            {issue.category.replace(/_/g, ' ')}
                          </span>
                          {issue.providerName && (
                            <span className="text-[10px] font-bold text-[#22D3EE]">
                              {issue.providerName}
                            </span>
                          )}
                          {issue.language && (
                            <span className="text-[10px] text-slate-400">· {issue.language}</span>
                          )}
                        </div>
                        <div className="text-xs sm:text-sm font-bold text-white">{issue.title}</div>
                        <p className="text-xs text-slate-300">{issue.description}</p>
                        <p className="text-[11px] text-slate-400">{issue.recommendation}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {issue.anilistId && issue.animeTitle && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenInManageEpisodes(
                                {
                                  anilistId: issue.anilistId!,
                                  title: issue.animeTitle!,
                                },
                                issue.seasonNumber
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FF6B00]/18 hover:bg-[#FF6B00]/30 border border-[#FF6B00]/40 text-[11px] font-bold text-[#FF9B4D]"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Manage Episodes
                          </button>
                        )}

                        {issue.category === 'missing_episode' &&
                          issue.anilistId &&
                          issue.animeTitle &&
                          issue.seasonNumber && (
                            <button
                              type="button"
                              onClick={() => {
                                setExpectedTarget({
                                  anilistId: issue.anilistId!,
                                  animeTitle: issue.animeTitle!,
                                  seasonNumber: issue.seasonNumber!,
                                });
                                setExpectedCountInput('12');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#22D3EE]/15 hover:bg-[#22D3EE]/25 border border-[#22D3EE]/35 text-[11px] font-bold text-cyan-200"
                            >
                              Set Expected #
                            </button>
                          )}

                        {issue.disposition === 'needs_admin_approval' && (
                          <>
                            {issue.safeAutoRepairable && (
                              <button
                                type="button"
                                disabled={busyId === issue.id}
                                onClick={() => void handleIssueDecision(issue, 'approve')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-bold text-emerald-200 disabled:opacity-40"
                              >
                                <Check className="w-3 h-3" />
                                Approve Fix
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === issue.id}
                              onClick={() => void handleIssueDecision(issue, 'not_a_problem')}
                              className="px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-[11px] font-bold text-slate-300 disabled:opacity-40"
                            >
                              Not a Problem
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 2: REPAIR AUDIT LOG & LOSSLESS UNDO                      */}
      {/* ================================================================= */}
      {subView === 'repairs' && (
        <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-white">
                SENPAI Repair Audit Trail &amp; Undo
              </h4>
              <p className="text-xs text-slate-400">
                Every automatic or approved repair records a full before/after snapshot. Never
                deletes original YouTube video records destructively.
              </p>
            </div>
          </div>

          {dashboard.repairs.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No automatic repairs have been recorded yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {dashboard.repairs.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-xl border border-white/10 bg-[#111119] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-violet-500/20 border border-violet-400/35 text-[10px] font-bold uppercase text-violet-200">
                        {rep.actionType.replace(/_/g, ' ')}
                      </span>
                      {rep.undone ? (
                        <span className="px-2 py-0.5 rounded-md bg-slate-500/20 text-[10px] font-bold text-slate-300">
                          Undone {formatDate(rep.undoneAt)}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-[10px] font-bold text-emerald-200">
                          Active
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-slate-400">
                        <Clock className="w-3 h-3 inline mr-0.5" />
                        {formatDate(rep.timestamp)}
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm font-bold text-white">{rep.summary}</div>
                    <div className="text-[11px] text-slate-400">
                      <strong className="text-slate-300">Before:</strong> {rep.beforeSummary}
                    </div>
                    <div className="text-[11px] text-emerald-300/90">
                      <strong>After:</strong> {rep.afterSummary}
                    </div>
                  </div>

                  {rep.canUndo && !rep.undone && (
                    <button
                      type="button"
                      disabled={busyId === rep.id}
                      onClick={() => void handleUndoRepair(rep.id)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-xs font-extrabold text-amber-200 disabled:opacity-40 shrink-0"
                    >
                      {busyId === rep.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      Undo Repair
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 3: PERSISTENT ADMIN NOTIFICATIONS                        */}
      {/* ================================================================= */}
      {subView === 'notifications' && (
        <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-white">
                Admin Notifications ({dashboard.unreadNotificationCount} unread)
              </h4>
              <p className="text-xs text-slate-400">
                Alerts for new official uploads, new seasons, recovered episodes, sync failures, and
                completed repairs.
              </p>
            </div>
            {dashboard.unreadNotificationCount > 0 && (
              <button
                type="button"
                disabled={busyId === 'read_all'}
                onClick={() => void handleMarkNotificationsRead()}
                className="px-3 py-1.5 rounded-xl bg-[#222232] hover:bg-[#2E2E42] text-xs font-bold text-slate-200"
              >
                Mark All Read
              </button>
            )}
          </div>

          {dashboard.notifications.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No notifications yet. SENPAI will alert you whenever providers upload new content,
              episodes recover, or syncs fail.
            </div>
          ) : (
            <div className="space-y-2">
              {dashboard.notifications.map((notif) => (
                <div
                  key={notif.id}
                  className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    notif.read
                      ? 'border-white/8 bg-[#111119] opacity-80'
                      : 'border-[#FF6B00]/35 bg-[#191624]'
                  }`}
                >
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!notif.read && (
                        <span className="w-2 h-2 rounded-full bg-[#FF6B00] shrink-0" />
                      )}
                      <span
                        className={`text-[10px] font-bold uppercase ${
                          notif.severity === 'error'
                            ? 'text-rose-300'
                            : notif.severity === 'warning'
                              ? 'text-amber-300'
                              : notif.severity === 'success'
                                ? 'text-emerald-300'
                                : 'text-cyan-300'
                        }`}
                      >
                        {notif.kind.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        · {formatDate(notif.createdAt)}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-white">{notif.title}</div>
                    <p className="text-xs text-slate-300">{notif.message}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {notif.anilistId && notif.animeTitle && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenInManageEpisodes(
                            { anilistId: notif.anilistId!, title: notif.animeTitle! },
                            notif.seasonNumber
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#FF6B00]/18 hover:bg-[#FF6B00]/30 border border-[#FF6B00]/35 text-[11px] font-bold text-[#FF9B4D]"
                      >
                        Open Anime
                      </button>
                    )}
                    {!notif.read && (
                      <button
                        type="button"
                        disabled={busyId === notif.id}
                        onClick={() => void handleMarkNotificationsRead(notif.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-[11px] font-bold text-slate-300"
                      >
                        Mark Read
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
