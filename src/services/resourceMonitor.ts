// Client-side Resource Monitor for ANIKORA
// Clearly distinguishes ACTUAL client-session measurements from ESTIMATES.
// Never fabricates live Firebase Console billing data.

export interface QueryStat {
  label: string;
  reads: number;
  writes: number;
  calls: number;
  maxDocsInSingleCall: number;
  lastRunAt: number;
}

export interface ActiveListenerInfo {
  id: string;
  label: string;
  startedAt: number;
  deliveries: number;
  totalDocsDelivered: number;
}

export interface ResourceMonitorSnapshot {
  sessionStartedAt: number;
  // Actual measured client-side counts (this browser session, persisted per UTC day in localStorage)
  measured: {
    sessionReads: number;
    sessionWrites: number;
    todayLocalReads: number;
    todayLocalWrites: number;
    activeListenerCount: number;
    peakListenerCount: number;
    totalListenerDeliveries: number;
    cacheHits: number;
    cacheMisses: number;
    storageUploadedBytes: number;
    storageSavedBytes: number;
    storageUploadsCount: number;
    deduplicatedUploads: number;
  };
  // Clearly labeled estimates (not authoritative Firebase Console billing)
  estimates: {
    estimatedDownloadedBytes: number;
    estimatedDailyReadUnitsPctOfFreeTier: number;
    estimatedDailyWriteUnitsPctOfFreeTier: number;
    disclaimer: string;
  };
  activeListeners: ActiveListenerInfo[];
  topQueries: QueryStat[];
  expensiveQueries: QueryStat[];
}

const DAILY_STORAGE_KEY = 'anikora:resource_monitor:daily:v1';
const FREE_TIER_DAILY_READ_UNITS = 50_000;
const FREE_TIER_DAILY_WRITE_UNITS = 40_000;
const ESTIMATED_AVG_DOC_BYTES = 1400; // Conservative average JSON/wire doc estimate
const EXPENSIVE_QUERY_DOC_THRESHOLD = 30;

interface DailyPersistedCounts {
  dayKey: string;
  reads: number;
  writes: number;
  downloadedBytes: number;
  uploadedBytes: number;
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadDailyCounts(): DailyPersistedCounts {
  const today = getTodayKey();
  if (typeof window === 'undefined') {
    return { dayKey: today, reads: 0, writes: 0, downloadedBytes: 0, uploadedBytes: 0 };
  }
  try {
    const raw = window.localStorage.getItem(DAILY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DailyPersistedCounts;
      if (parsed && parsed.dayKey === today) {
        return {
          dayKey: today,
          reads: Number(parsed.reads) || 0,
          writes: Number(parsed.writes) || 0,
          downloadedBytes: Number(parsed.downloadedBytes) || 0,
          uploadedBytes: Number(parsed.uploadedBytes) || 0,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return { dayKey: today, reads: 0, writes: 0, downloadedBytes: 0, uploadedBytes: 0 };
}

let dailyCounts: DailyPersistedCounts = loadDailyCounts();
let persistTimer: number | null = null;

function schedulePersistDaily(): void {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const today = getTodayKey();
      if (dailyCounts.dayKey !== today) {
        dailyCounts = { dayKey: today, reads: 0, writes: 0, downloadedBytes: 0, uploadedBytes: 0 };
      }
      window.localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(dailyCounts));
    } catch {
      // Ignore storage quota errors
    }
  }, 1500);
}

const sessionStartedAt = Date.now();
let sessionReads = 0;
let sessionWrites = 0;
let peakListenerCount = 0;
let totalListenerDeliveries = 0;
let cacheHits = 0;
let cacheMisses = 0;
let storageUploadedBytes = 0;
let storageSavedBytes = 0;
let storageUploadsCount = 0;
let deduplicatedUploads = 0;
let estimatedDownloadedBytes = 0;

const activeListenersMap = new Map<string, ActiveListenerInfo>();
const queryStatsMap = new Map<string, QueryStat>();
const subscribers = new Set<() => void>();
let listenerCounter = 0;

function notify(): void {
  subscribers.forEach((cb) => cb());
}

function ensureDailyDay(): void {
  const today = getTodayKey();
  if (dailyCounts.dayKey !== today) {
    dailyCounts = { dayKey: today, reads: 0, writes: 0, downloadedBytes: 0, uploadedBytes: 0 };
  }
}

export function trackFirestoreRead(
  label: string,
  docCount = 1,
  estimatedBytes?: number
): void {
  const count = Math.max(1, docCount);
  ensureDailyDay();
  sessionReads += count;
  dailyCounts.reads += count;

  const bytes = estimatedBytes ?? count * ESTIMATED_AVG_DOC_BYTES;
  estimatedDownloadedBytes += bytes;
  dailyCounts.downloadedBytes += bytes;

  const prev = queryStatsMap.get(label);
  if (prev) {
    prev.reads += count;
    prev.calls += 1;
    prev.maxDocsInSingleCall = Math.max(prev.maxDocsInSingleCall, count);
    prev.lastRunAt = Date.now();
  } else {
    queryStatsMap.set(label, {
      label,
      reads: count,
      writes: 0,
      calls: 1,
      maxDocsInSingleCall: count,
      lastRunAt: Date.now(),
    });
  }

  schedulePersistDaily();
  notify();
}

export function trackFirestoreWrite(label: string, writeOps = 1): void {
  const count = Math.max(1, writeOps);
  ensureDailyDay();
  sessionWrites += count;
  dailyCounts.writes += count;

  const prev = queryStatsMap.get(label);
  if (prev) {
    prev.writes += count;
    prev.calls += 1;
    prev.lastRunAt = Date.now();
  } else {
    queryStatsMap.set(label, {
      label,
      reads: 0,
      writes: count,
      calls: 1,
      maxDocsInSingleCall: 0,
      lastRunAt: Date.now(),
    });
  }

  schedulePersistDaily();
  notify();
}

export function trackCacheHit(): void {
  cacheHits += 1;
  notify();
}

export function trackCacheMiss(): void {
  cacheMisses += 1;
  notify();
}

export function trackStorageUpload(
  uploadedBytes: number,
  originalBytes: number,
  wasDeduplicated = false
): void {
  ensureDailyDay();
  if (wasDeduplicated) {
    deduplicatedUploads += 1;
    storageSavedBytes += Math.max(0, originalBytes);
  } else {
    storageUploadsCount += 1;
    storageUploadedBytes += Math.max(0, uploadedBytes);
    dailyCounts.uploadedBytes += Math.max(0, uploadedBytes);
    storageSavedBytes += Math.max(0, originalBytes - uploadedBytes);
  }
  schedulePersistDaily();
  notify();
}

export function registerRealtimeListener(label: string): {
  onDelivery: (docCount: number) => void;
  dispose: () => void;
} {
  const id = `rt_${++listenerCounter}_${label}`;
  const info: ActiveListenerInfo = {
    id,
    label,
    startedAt: Date.now(),
    deliveries: 0,
    totalDocsDelivered: 0,
  };
  activeListenersMap.set(id, info);
  peakListenerCount = Math.max(peakListenerCount, activeListenersMap.size);
  notify();

  let disposed = false;
  return {
    onDelivery: (docCount: number) => {
      if (disposed) return;
      info.deliveries += 1;
      info.totalDocsDelivered += Math.max(1, docCount);
      totalListenerDeliveries += 1;
      // Initial snapshot delivers full result set; subsequent deliveries bill changed docs (at least 1 if empty)
      trackFirestoreRead(`rt:${label}`, Math.max(1, docCount));
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      activeListenersMap.delete(id);
      notify();
    },
  };
}

export function getResourceMonitorSnapshot(): ResourceMonitorSnapshot {
  ensureDailyDay();
  const allQueries = Array.from(queryStatsMap.values());
  const topQueries = [...allQueries]
    .sort((a, b) => b.reads + b.writes - (a.reads + a.writes))
    .slice(0, 10);

  const expensiveQueries = allQueries
    .filter((q) => q.maxDocsInSingleCall >= EXPENSIVE_QUERY_DOC_THRESHOLD || q.reads >= 80)
    .sort((a, b) => b.reads - a.reads)
    .slice(0, 6);

  return {
    sessionStartedAt,
    measured: {
      sessionReads,
      sessionWrites,
      todayLocalReads: dailyCounts.reads,
      todayLocalWrites: dailyCounts.writes,
      activeListenerCount: activeListenersMap.size,
      peakListenerCount,
      totalListenerDeliveries,
      cacheHits,
      cacheMisses,
      storageUploadedBytes,
      storageSavedBytes,
      storageUploadsCount,
      deduplicatedUploads,
    },
    estimates: {
      estimatedDownloadedBytes,
      estimatedDailyReadUnitsPctOfFreeTier: Number(
        ((dailyCounts.reads / FREE_TIER_DAILY_READ_UNITS) * 100).toFixed(2)
      ),
      estimatedDailyWriteUnitsPctOfFreeTier: Number(
        ((dailyCounts.writes / FREE_TIER_DAILY_WRITE_UNITS) * 100).toFixed(2)
      ),
      disclaimer:
        'Client-session measurements reflect only this browser. Bandwidth and free-tier percentages are local estimates, not live Firebase Console billing.',
    },
    activeListeners: Array.from(activeListenersMap.values()),
    topQueries,
    expensiveQueries,
  };
}

export function subscribeResourceMonitor(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function resetDailyLocalMonitorCounts(): void {
  dailyCounts = {
    dayKey: getTodayKey(),
    reads: 0,
    writes: 0,
    downloadedBytes: 0,
    uploadedBytes: 0,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(DAILY_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  notify();
}

// Expose read-only diagnostic handle for developers in DevTools without cluttering user UI
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__ANIKORA_MONITOR__ = {
    getSnapshot: getResourceMonitorSnapshot,
    resetDaily: resetDailyLocalMonitorCounts,
  };
}
