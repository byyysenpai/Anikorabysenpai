import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import type {
  SenpaiActivityEntry,
  SenpaiAdminCommandResponse,
  SenpaiCatalogueReport,
  SenpaiExpectedSeasonCount,
  SenpaiIssueRecord,
  SenpaiManagerDashboardSnapshot,
  SenpaiRealtimeEvent,
  SenpaiRepairRecord,
} from '../types/senpaiManager';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in as platform admin.');
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function adminFetchSenpaiManagerDashboard(): Promise<SenpaiManagerDashboardSnapshot> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/dashboard', { headers });
  return parseJsonResponse<SenpaiManagerDashboardSnapshot>(res);
}

export async function adminRunSenpaiScan(options?: {
  autoRepairSafe?: boolean;
  recheckBroken?: boolean;
  useAiBriefing?: boolean;
}): Promise<{
  report: SenpaiCatalogueReport;
  repairsExecuted: SenpaiRepairRecord[];
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/scan', {
    method: 'POST',
    headers,
    body: JSON.stringify(options || {}),
  });
  return parseJsonResponse(res);
}

export async function adminRunSenpaiAutoRepairs(options?: {
  includeRecheckUnavailable?: boolean;
  includeRetryFailedSync?: boolean;
}): Promise<{
  repairsExecuted: SenpaiRepairRecord[];
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/repairs/run', {
    method: 'POST',
    headers,
    body: JSON.stringify(options || {}),
  });
  return parseJsonResponse(res);
}

export async function adminUndoSenpaiRepair(repairId: string): Promise<{
  repair: SenpaiRepairRecord;
  restoredCount: number;
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/senpai/manager/repairs/${encodeURIComponent(repairId)}/undo`, {
    method: 'POST',
    headers,
  });
  return parseJsonResponse(res);
}

export async function adminDecideSenpaiIssue(
  issueId: string,
  decision: 'approve' | 'not_a_problem' | 'dismiss',
  note?: string
): Promise<{
  issue: SenpaiIssueRecord;
  repair?: SenpaiRepairRecord | null;
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/senpai/manager/issues/${encodeURIComponent(issueId)}/decision`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ decision, note }),
  });
  return parseJsonResponse(res);
}

export async function adminSetExpectedSeasonEpisodes(payload: {
  anilistId: number;
  animeTitle: string;
  seasonNumber: number;
  expectedEpisodes: number;
  note?: string;
}): Promise<{
  rule: SenpaiExpectedSeasonCount;
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/expected-episodes', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function adminMarkSenpaiNotificationsRead(notificationId?: string): Promise<{
  updated: number;
  unreadCount: number;
  dashboard: SenpaiManagerDashboardSnapshot;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/notifications/read', {
    method: 'POST',
    headers,
    body: JSON.stringify(notificationId ? { notificationId } : {}),
  });
  return parseJsonResponse(res);
}

export async function adminExecuteSenpaiCommand(
  command: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = []
): Promise<SenpaiAdminCommandResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/command', {
    method: 'POST',
    headers,
    body: JSON.stringify({ command, history }),
  });
  return parseJsonResponse<SenpaiAdminCommandResponse>(res);
}

export async function adminConfirmSenpaiCommand(
  confirmationId: string,
  approved: boolean
): Promise<SenpaiAdminCommandResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/senpai/manager/command/confirm', {
    method: 'POST',
    headers,
    body: JSON.stringify({ confirmationId, approved }),
  });
  return parseJsonResponse<SenpaiAdminCommandResponse>(res);
}

export async function adminFetchSenpaiActivity(limitCount = 100): Promise<SenpaiActivityEntry[]> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/senpai/manager/activity?limit=${Math.max(1, limitCount)}`, {
    headers,
  });
  const data = await parseJsonResponse<{ entries: SenpaiActivityEntry[] }>(res);
  return data.entries || [];
}

/**
 * Real-time authenticated SSE push stream for platform admins (zero polling, Bearer header auth).
 * Returns a cleanup function that aborts the stream and cancels any pending reconnect.
 */
export function subscribeSenpaiAdminEvents(
  onEvent: (event: SenpaiRealtimeEvent) => void
): () => void {
  let closed = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const connect = async () => {
    if (closed) return;
    const user = auth.currentUser;
    if (!user) return;

    controller = new AbortController();
    try {
      const token = await user.getIdToken();
      if (closed) return;

      const res = await fetch('/api/senpai/manager/events', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        if (res.status === 401 || res.status === 403) return;
        throw new Error(`SSE status ${res.status}`);
      }

      attempt = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const chunk of parts) {
          const line = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            const parsed = JSON.parse(line.slice(6)) as SenpaiRealtimeEvent;
            onEvent(parsed);
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }
    } catch {
      // Fall through to gentle exponential reconnect if still mounted
    }

    if (!closed) {
      attempt = Math.min(attempt + 1, 5);
      const delayMs = Math.min(30_000, 3_000 * Math.pow(2, attempt - 1));
      retryTimer = setTimeout(() => {
        void connect();
      }, delayMs);
    }
  };

  void connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
  };
}

/**
 * Bounded real-time Firestore listener for open user-submitted Watch issue reports.
 * Strictly mounted ONLY when `isPlatformAdmin` is true.
 */
export function subscribeOpenWatchReportsCount(
  onCount: (openCount: number) => void
): () => void {
  try {
    const q = query(
      collection(db, 'watch_reports'),
      where('status', '==', 'open'),
      limit(20)
    );
    return onSnapshot(
      q,
      (snap) => {
        onCount(snap.size);
      },
      () => {
        // Non-fatal if offline or rules deny
      }
    );
  } catch {
    return () => {};
  }
}

/**
 * Non-blocking Watch player error telemetry (sent only when user is signed in).
 * Feeds directly into SENPAI's Watch App Error scanner so broken embeds are caught fast.
 */
export async function reportWatchClientError(payload: {
  code: string;
  message: string;
  anilistId?: number;
  animeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeId?: string;
  youtubeVideoId?: string;
  providerName?: string;
}): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const token = await user.getIdToken();
    await fetch('/api/watch/client-error', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal telemetry; never interrupt playback fallback UX
  }
}
