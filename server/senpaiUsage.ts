import type { SubscriptionTierId } from './senpaiConfig.ts';
import { getTierEntitlement } from './senpaiConfig.ts';

interface UserDailyUsage {
  dayKey: string;
  messagesUsed: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  tier: SubscriptionTierId;
  lastRequestAt: number;
}

interface GlobalDailyMetrics {
  dayKey: string;
  totalRequests: number;
  totalErrors: number;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  activeUserIds: Set<string>;
  usageByTier: Record<SubscriptionTierId, { requests: number; tokens: number }>;
  cleanupRuns: number;
  cleanupDeletedConversations: number;
  cleanupDeletedMessages: number;
  lastCleanupAt: string | null;
}

function getUtcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  return next.toISOString();
}

const userUsageMap = new Map<string, UserDailyUsage>();
const minuteWindowMap = new Map<string, number[]>();

let globalMetrics: GlobalDailyMetrics = createEmptyGlobalMetrics();

function createEmptyGlobalMetrics(dayKey = getUtcDayKey()): GlobalDailyMetrics {
  return {
    dayKey,
    totalRequests: 0,
    totalErrors: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    activeUserIds: new Set<string>(),
    usageByTier: {
      free: { requests: 0, tokens: 0 },
      plus: { requests: 0, tokens: 0 },
      elite: { requests: 0, tokens: 0 },
    },
    cleanupRuns: 0,
    cleanupDeletedConversations: 0,
    cleanupDeletedMessages: 0,
    lastCleanupAt: null,
  };
}

function ensureCurrentDay(): string {
  const today = getUtcDayKey();
  if (globalMetrics.dayKey !== today) {
    globalMetrics = createEmptyGlobalMetrics(today);
  }
  return today;
}

function getOrCreateUserUsage(uid: string, tier: SubscriptionTierId): UserDailyUsage {
  const today = ensureCurrentDay();
  const existing = userUsageMap.get(uid);
  if (existing && existing.dayKey === today) {
    existing.tier = tier;
    return existing;
  }
  const fresh: UserDailyUsage = {
    dayKey: today,
    messagesUsed: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    tier,
    lastRequestAt: 0,
  };
  userUsageMap.set(uid, fresh);
  return fresh;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: 'DAILY_LIMIT_REACHED' | 'RATE_LIMITED';
  retryAfterSeconds?: number;
  usage: {
    tier: SubscriptionTierId;
    messagesUsed: number;
    dailyLimit: number;
    remaining: number;
    resetsAt: string;
    retentionDays: number;
    maxMemories: number;
  };
}

export function getUserQuotaSnapshot(
  uid: string,
  tier: SubscriptionTierId
): QuotaCheckResult['usage'] {
  const entitlement = getTierEntitlement(tier);
  const record = getOrCreateUserUsage(uid, tier);
  return {
    tier,
    messagesUsed: record.messagesUsed,
    dailyLimit: entitlement.dailyMessageLimit,
    remaining: Math.max(0, entitlement.dailyMessageLimit - record.messagesUsed),
    resetsAt: getNextUtcMidnightIso(),
    retentionDays: entitlement.retentionDays,
    maxMemories: entitlement.maxMemories,
  };
}

export function checkAndReserveQuota(uid: string, tier: SubscriptionTierId): QuotaCheckResult {
  const entitlement = getTierEntitlement(tier);
  const record = getOrCreateUserUsage(uid, tier);
  const now = Date.now();

  // 1. Per-minute burst rate limiting
  const timestamps = (minuteWindowMap.get(uid) || []).filter((ts) => now - ts < 60_000);
  if (timestamps.length >= entitlement.requestsPerMinute) {
    const oldest = timestamps[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((60_000 - (now - oldest)) / 1000));
    minuteWindowMap.set(uid, timestamps);
    return {
      allowed: false,
      reason: 'RATE_LIMITED',
      retryAfterSeconds,
      usage: getUserQuotaSnapshot(uid, tier),
    };
  }

  // 2. Daily message allowance check
  if (record.messagesUsed >= entitlement.dailyMessageLimit) {
    return {
      allowed: false,
      reason: 'DAILY_LIMIT_REACHED',
      usage: getUserQuotaSnapshot(uid, tier),
    };
  }

  // Reserve slot
  timestamps.push(now);
  minuteWindowMap.set(uid, timestamps);
  record.messagesUsed += 1;
  record.lastRequestAt = now;

  globalMetrics.totalRequests += 1;
  globalMetrics.activeUserIds.add(uid);
  globalMetrics.usageByTier[tier].requests += 1;

  return {
    allowed: true,
    usage: getUserQuotaSnapshot(uid, tier),
  };
}

/**
 * Refunds a reserved daily message slot when an upstream Gemini failure happens before delivery.
 */
export function refundReservedQuota(uid: string, tier: SubscriptionTierId): void {
  const record = getOrCreateUserUsage(uid, tier);
  if (record.messagesUsed > 0) {
    record.messagesUsed -= 1;
  }
  if (globalMetrics.usageByTier[tier].requests > 0) {
    globalMetrics.usageByTier[tier].requests -= 1;
  }
}

export function recordTokenUsage(
  uid: string,
  tier: SubscriptionTierId,
  tokens: { promptTokens?: number; outputTokens?: number; totalTokens?: number }
): void {
  const record = getOrCreateUserUsage(uid, tier);
  const prompt = Math.max(0, Math.round(tokens.promptTokens || 0));
  const output = Math.max(0, Math.round(tokens.outputTokens || 0));
  const total = Math.max(prompt + output, Math.round(tokens.totalTokens || 0));

  record.promptTokens += prompt;
  record.outputTokens += output;
  record.totalTokens += total;

  globalMetrics.promptTokens += prompt;
  globalMetrics.outputTokens += output;
  globalMetrics.totalTokens += total;
  globalMetrics.usageByTier[tier].tokens += total;
}

export function recordApiError(): void {
  ensureCurrentDay();
  globalMetrics.totalErrors += 1;
}

export function recordCleanupReport(deletedConversations: number, deletedMessages: number): void {
  ensureCurrentDay();
  globalMetrics.cleanupRuns += 1;
  globalMetrics.cleanupDeletedConversations += Math.max(0, Math.round(deletedConversations));
  globalMetrics.cleanupDeletedMessages += Math.max(0, Math.round(deletedMessages));
  globalMetrics.lastCleanupAt = new Date().toISOString();
}

export function getAdminUsageReport() {
  ensureCurrentDay();
  return {
    dayKey: globalMetrics.dayKey,
    resetsAt: getNextUtcMidnightIso(),
    scopeNote:
      'Server-process metrics measured since server start for the current UTC day. Verify authoritative project-wide API billing in Google Cloud / Firebase Consoles.',
    totalRequests: globalMetrics.totalRequests,
    dailyActiveUsers: globalMetrics.activeUserIds.size,
    totalErrors: globalMetrics.totalErrors,
    tokens: {
      promptTokens: globalMetrics.promptTokens,
      outputTokens: globalMetrics.outputTokens,
      totalTokens: globalMetrics.totalTokens,
    },
    usageByTier: globalMetrics.usageByTier,
    cleanup: {
      runsToday: globalMetrics.cleanupRuns,
      deletedConversations: globalMetrics.cleanupDeletedConversations,
      deletedMessages: globalMetrics.cleanupDeletedMessages,
      lastCleanupAt: globalMetrics.lastCleanupAt,
    },
  };
}
