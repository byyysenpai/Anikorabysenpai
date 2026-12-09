import { auth } from '../lib/firebase';
import type {
  SenpaiAdminOverview,
  SenpaiConversation,
  SenpaiQuotaSnapshot,
  SenpaiResponseStyle,
  SenpaiStatusResponse,
  SenpaiWatchlistContext,
  SubscriptionTierId,
} from '../types/senpai';

const LOCAL_CONVERSATIONS_CACHE_PREFIX = 'anikora:senpai:convs:v1:';
const LOCAL_ACTIVE_CONV_PREFIX = 'anikora:senpai:active:v1:';

export class SenpaiApiError extends Error {
  status: number;
  code: string;
  usage?: SenpaiQuotaSnapshot;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    code = 'SENPAI_ERROR',
    usage?: SenpaiQuotaSnapshot,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'SenpaiApiError';
    this.status = status;
    this.code = code;
    this.usage = usage;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new SenpaiApiError('Please sign in to ANIKORA to use SENPAI.', 401, 'AUTH_REQUIRED');
  }
  const token = await currentUser.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function fetchSenpaiStatus(): Promise<SenpaiStatusResponse> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/senpai/status', {
    method: 'GET',
    headers,
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new SenpaiApiError(
      typeof data.error === 'string' ? data.error : 'Could not load SENPAI status.',
      resp.status,
      typeof data.code === 'string' ? data.code : 'STATUS_FAILED'
    );
  }
  return data as unknown as SenpaiStatusResponse;
}

export interface StreamMessagePayload {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  conversationSummary?: string;
  memories?: string[];
  responseStyle?: SenpaiResponseStyle;
  watchlist?: SenpaiWatchlistContext | null;
  userDisplayName?: string;
}

export interface StreamDonePayload {
  model: string;
  toolsUsed: string[];
  tokens: {
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  suggestedMemory: string | null;
  aborted: boolean;
  usage: SenpaiQuotaSnapshot;
}

export interface StreamCallbacks {
  signal?: AbortSignal;
  onChunk: (chunkText: string) => void;
  onTool?: (event: { name: string; status: 'running' | 'done' }) => void;
}

export async function streamSenpaiMessage(
  payload: StreamMessagePayload,
  callbacks: StreamCallbacks
): Promise<StreamDonePayload> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/senpai/chat/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: callbacks.signal,
  });

  if (!resp.ok) {
    const errJson = (await resp.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      usage?: SenpaiQuotaSnapshot;
      retryAfterSeconds?: number;
    };
    throw new SenpaiApiError(
      errJson.error || `SENPAI request failed (HTTP ${resp.status}).`,
      resp.status,
      errJson.code || 'REQUEST_FAILED',
      errJson.usage,
      errJson.retryAfterSeconds
    );
  }

  if (!resp.body) {
    throw new SenpaiApiError('SENPAI returned an empty stream.', 502, 'EMPTY_STREAM');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload: StreamDonePayload | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonText = line.slice(5).trim();
      if (!jsonText) continue;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(jsonText) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (parsed.type === 'chunk' && typeof parsed.text === 'string') {
        callbacks.onChunk(parsed.text);
      } else if (
        parsed.type === 'tool' &&
        typeof parsed.name === 'string' &&
        (parsed.status === 'running' || parsed.status === 'done')
      ) {
        callbacks.onTool?.({ name: parsed.name, status: parsed.status });
      } else if (parsed.type === 'error') {
        throw new SenpaiApiError(
          typeof parsed.error === 'string' ? parsed.error : 'SENPAI encountered an error.',
          502,
          typeof parsed.code === 'string' ? parsed.code : 'STREAM_ERROR',
          parsed.usage as SenpaiQuotaSnapshot | undefined
        );
      } else if (parsed.type === 'done') {
        donePayload = {
          model: typeof parsed.model === 'string' ? parsed.model : 'gemini-4-hydrogen',
          toolsUsed: Array.isArray(parsed.toolsUsed)
            ? parsed.toolsUsed.filter((x): x is string => typeof x === 'string')
            : [],
          tokens: (parsed.tokens as StreamDonePayload['tokens']) || {
            promptTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
          },
          suggestedMemory:
            typeof parsed.suggestedMemory === 'string' ? parsed.suggestedMemory : null,
          aborted: Boolean(parsed.aborted),
          usage: parsed.usage as SenpaiQuotaSnapshot,
        };
      }
    }
  }

  if (!donePayload) {
    return {
      model: 'gemini-4-hydrogen',
      toolsUsed: [],
      tokens: { promptTokens: 0, outputTokens: 0, totalTokens: 0 },
      suggestedMemory: null,
      aborted: Boolean(callbacks.signal?.aborted),
      usage: {
        tier: 'free',
        messagesUsed: 0,
        dailyLimit: 10,
        remaining: 10,
        resetsAt: new Date().toISOString(),
        retentionDays: 7,
        maxMemories: 10,
      },
    };
  }

  return donePayload;
}

export async function requestSenpaiTitle(
  firstUserMessage: string,
  firstAssistantReply: string
): Promise<string> {
  try {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/senpai/title', {
      method: 'POST',
      headers,
      body: JSON.stringify({ firstUserMessage, firstAssistantReply }),
    });
    if (!resp.ok) return firstUserMessage.trim().slice(0, 48) || 'New Conversation';
    const data = (await resp.json()) as { title?: string };
    return (data.title || firstUserMessage.trim().slice(0, 48) || 'New Conversation').slice(0, 80);
  } catch {
    return firstUserMessage.trim().slice(0, 48) || 'New Conversation';
  }
}

export async function requestSenpaiSummary(
  previousSummary: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>
): Promise<string> {
  try {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/senpai/summarize', {
      method: 'POST',
      headers,
      body: JSON.stringify({ previousSummary, messages }),
    });
    if (!resp.ok) return previousSummary;
    const data = (await resp.json()) as { summary?: string };
    return (data.summary || previousSummary).slice(0, 1450);
  } catch {
    return previousSummary;
  }
}

export async function reportSenpaiCleanup(
  deletedConversations: number,
  deletedMessages: number
): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    await fetch('/api/senpai/cleanup-report', {
      method: 'POST',
      headers,
      body: JSON.stringify({ deletedConversations, deletedMessages }),
    });
  } catch {
    // Non-blocking telemetry report
  }
}

export async function fetchSenpaiAdminOverview(): Promise<SenpaiAdminOverview> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/senpai/admin/overview', {
    method: 'GET',
    headers,
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new SenpaiApiError(
      typeof data.error === 'string' ? data.error : 'Could not load admin overview.',
      resp.status
    );
  }
  return data as unknown as SenpaiAdminOverview;
}

export async function updateSenpaiAdminConfig(patch: {
  activeModel?: string;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  features?: Partial<SenpaiStatusResponse['config']['features']>;
  tiers?: Partial<
    Record<
      SubscriptionTierId,
      Partial<{
        dailyMessageLimit: number;
        retentionDays: number;
        maxMemories: number;
        requestsPerMinute: number;
      }>
    >
  >;
  testTierOverride?: SubscriptionTierId | null;
}): Promise<SenpaiAdminOverview['config']> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/senpai/admin/config', {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new SenpaiApiError(
      typeof data.error === 'string' ? data.error : 'Could not save SENPAI admin config.',
      resp.status
    );
  }
  return data.config as SenpaiAdminOverview['config'];
}

// --- Local Device Cache Helpers (performance optimization only; Firestore is source of truth) ---

export interface CachedConversationSummary {
  id: string;
  title: string;
  lastMessagePreview: string;
  messageCount: number;
  subscriptionTier: SubscriptionTierId;
}

export function loadCachedConversationSummaries(uid: string): CachedConversationSummary[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_CONVERSATIONS_CACHE_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CachedConversationSummary[];
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveCachedConversationSummaries(uid: string, list: SenpaiConversation[]): void {
  if (typeof window === 'undefined') return;
  try {
    const compact: CachedConversationSummary[] = list.slice(0, 20).map((c) => ({
      id: c.id,
      title: c.title,
      lastMessagePreview: c.lastMessagePreview,
      messageCount: c.messageCount,
      subscriptionTier: c.subscriptionTier,
    }));
    window.localStorage.setItem(LOCAL_CONVERSATIONS_CACHE_PREFIX + uid, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSenpaiLocalCache(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LOCAL_CONVERSATIONS_CACHE_PREFIX + uid);
    window.localStorage.removeItem(LOCAL_ACTIVE_CONV_PREFIX + uid);
  } catch {
    // Ignore
  }
}

export function getLastActiveSenpaiConversationId(uid: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LOCAL_ACTIVE_CONV_PREFIX + uid);
  } catch {
    return null;
  }
}

export function setLastActiveSenpaiConversationId(uid: string, convId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!convId) {
      window.localStorage.removeItem(LOCAL_ACTIVE_CONV_PREFIX + uid);
    } else {
      window.localStorage.setItem(LOCAL_ACTIVE_CONV_PREFIX + uid, convId);
    }
  } catch {
    // Ignore
  }
}
