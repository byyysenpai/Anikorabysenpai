import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Database,
  HardDrive,
  Radio,
  RotateCcw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import {
  getResourceMonitorSnapshot,
  resetDailyLocalMonitorCounts,
  ResourceMonitorSnapshot,
  subscribeResourceMonitor,
} from '../services/resourceMonitor';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ResourceMonitorPanel: React.FC = () => {
  const [expanded, setExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<ResourceMonitorSnapshot>(() =>
    getResourceMonitorSnapshot()
  );

  useEffect(() => {
    if (!expanded) return;
    setSnapshot(getResourceMonitorSnapshot());
    return subscribeResourceMonitor(() => {
      setSnapshot(getResourceMonitorSnapshot());
    });
  }, [expanded]);

  const { measured, estimates, activeListeners, topQueries, expensiveQueries } = snapshot;
  const totalCacheChecks = measured.cacheHits + measured.cacheMisses;
  const cacheHitRate =
    totalCacheChecks > 0 ? Math.round((measured.cacheHits / totalCacheChecks) * 100) : 0;

  return (
    <section className="rounded-2xl border border-white/[0.1] bg-[#17171F] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#22D3EE]/12 border border-[#22D3EE]/30 text-[#22D3EE] flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-extrabold text-white">
                Admin Resource Diagnostics
              </h2>
              <span className="text-[11px] font-mono text-[#9C9CB0]">
                Client Session Only
              </span>
            </div>
            <p className="text-xs text-[#848499] truncate">
              Inspect this browser&apos;s measured Firestore operations, active listeners, cache efficiency, and local estimates.
            </p>
          </div>
        </div>
        <div className="shrink-0 text-[#9C9CB0]">
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>

      {expanded && (
        <div className="px-5 pb-5 pt-2 border-t border-white/[0.08] space-y-6">
          {/* Section 1: Actual Client Measurements */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#22D3EE]" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                  Actual Client Measurements (This Browser)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => resetDailyLocalMonitorCounts()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-[11px] font-semibold text-[#D6D6E4] transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Today&apos;s Local Counter
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3.5">
                <div className="text-[11px] text-[#848499]">Session Reads</div>
                <div className="font-mono text-xl font-extrabold text-[#22D3EE] tabular-nums mt-0.5">
                  {measured.sessionReads.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#9C9CB0] mt-0.5 tabular-nums">
                  Today (local): {measured.todayLocalReads.toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3.5">
                <div className="text-[11px] text-[#848499]">Session Writes</div>
                <div className="font-mono text-xl font-extrabold text-[#FF8533] tabular-nums mt-0.5">
                  {measured.sessionWrites.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#9C9CB0] mt-0.5 tabular-nums">
                  Today (local): {measured.todayLocalWrites.toLocaleString()}
                </div>
              </div>

              <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3.5">
                <div className="text-[11px] text-[#848499]">Active Listeners</div>
                <div className="font-mono text-xl font-extrabold text-emerald-300 tabular-nums mt-0.5">
                  {measured.activeListenerCount}
                </div>
                <div className="text-[11px] text-[#9C9CB0] mt-0.5 tabular-nums">
                  Peak: {measured.peakListenerCount} · Deliveries: {measured.totalListenerDeliveries}
                </div>
              </div>

              <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3.5">
                <div className="text-[11px] text-[#848499]">Cache Hit Rate</div>
                <div className="font-mono text-xl font-extrabold text-[#FACC15] tabular-nums mt-0.5">
                  {totalCacheChecks > 0 ? `${cacheHitRate}%` : '—'}
                </div>
                <div className="text-[11px] text-[#9C9CB0] mt-0.5 tabular-nums">
                  {measured.cacheHits} hits / {measured.cacheMisses} misses
                </div>
              </div>
            </div>

            {/* Storage Optimization Metrics */}
            <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-[#D6D6E4] font-semibold">
                <HardDrive className="w-4 h-4 text-[#8B5CF6]" />
                <span>Media Uploads (WebP + Deduplication)</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[11px]">
                <span className="text-[#9C9CB0]">
                  Uploads: <strong className="text-white">{measured.storageUploadsCount}</strong>
                </span>
                <span className="text-[#9C9CB0]">
                  Uploaded:{' '}
                  <strong className="text-white">
                    {formatBytes(measured.storageUploadedBytes)}
                  </strong>
                </span>
                <span className="text-[#9C9CB0]">
                  Saved:{' '}
                  <strong className="text-emerald-300">
                    {formatBytes(measured.storageSavedBytes)}
                  </strong>
                </span>
                <span className="text-[#9C9CB0]">
                  Deduped:{' '}
                  <strong className="text-[#22D3EE]">{measured.deduplicatedUploads}</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Active Real-Time Listeners List */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-300" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Active Real-Time Subscriptions ({activeListeners.length})
              </h3>
            </div>
            {activeListeners.length === 0 ? (
              <p className="text-xs text-[#848499]">No active real-time listeners right now.</p>
            ) : (
              <div className="rounded-xl bg-[#121218] border border-white/[0.08] divide-y divide-white/[0.06]">
                {activeListeners.map((item) => (
                  <div
                    key={item.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="font-mono text-[#E8E8F0] truncate">{item.label}</span>
                    <span className="font-mono text-[11px] text-[#9C9CB0] tabular-nums shrink-0">
                      {item.deliveries} updates · {item.totalDocsDelivered} docs
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Expensive Query Alerts */}
          {expensiveQueries.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-300" />
                High-Volume Query Alerts (&ge; 30 docs/call or &ge; 80 session reads)
              </div>
              <div className="space-y-1.5">
                {expensiveQueries.map((q) => (
                  <div
                    key={q.label}
                    className="flex items-center justify-between gap-2 text-xs font-mono"
                  >
                    <span className="text-amber-100 truncate">{q.label}</span>
                    <span className="text-amber-200/90 tabular-nums shrink-0">
                      {q.reads} reads ({q.calls} calls, max {q.maxDocsInSingleCall}/call)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top Operations Breakdown */}
          {topQueries.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#FF8533]" />
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                  Top Session Operations
                </h3>
              </div>
              <div className="rounded-xl bg-[#121218] border border-white/[0.08] divide-y divide-white/[0.06]">
                {topQueries.map((q) => (
                  <div
                    key={q.label}
                    className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs font-mono"
                  >
                    <span className="text-[#D6D6E4] truncate">{q.label}</span>
                    <span className="text-[11px] text-[#9C9CB0] tabular-nums shrink-0">
                      {q.reads}R / {q.writes}W ({q.calls}x)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section 2: Clearly Labeled Estimates */}
          <div className="rounded-xl bg-[#121218] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#EC4899]" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Local Estimates (Not Live Firebase Billing)
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-[#848499]">Est. Wire Read Payload</div>
                <div className="font-mono font-bold text-white tabular-nums mt-0.5">
                  ~{formatBytes(estimates.estimatedDownloadedBytes)}
                </div>
              </div>
              <div>
                <div className="text-[#848499]">Est. Spark Daily Reads (50k)</div>
                <div className="font-mono font-bold text-white tabular-nums mt-0.5">
                  ~{estimates.estimatedDailyReadUnitsPctOfFreeTier}%
                </div>
              </div>
              <div>
                <div className="text-[#848499]">Est. Spark Daily Writes (40k)</div>
                <div className="font-mono font-bold text-white tabular-nums mt-0.5">
                  ~{estimates.estimatedDailyWriteUnitsPctOfFreeTier}%
                </div>
              </div>
            </div>
            <p className="text-[11px] text-[#9C9CB0] leading-relaxed">
              {estimates.disclaimer} Always verify project-wide reads, writes, egress, and Storage quotas in the Firebase Console.
            </p>
          </div>
        </div>
      )}
    </section>
  );
};
