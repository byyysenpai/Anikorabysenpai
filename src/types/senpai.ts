import type { Timestamp } from 'firebase/firestore';

export type SubscriptionTierId = 'free' | 'plus' | 'elite';

export type SenpaiMemoryCategory = 'preference' | 'anime' | 'personal' | 'goal' | 'general';

export type SenpaiResponseStyle = 'balanced' | 'concise' | 'detailed';

export interface SenpaiConversation {
  id: string;
  uid: string;
  title: string;
  summary: string;
  summarizedUpToCount: number;
  messageCount: number;
  lastMessagePreview: string;
  subscriptionTier: SubscriptionTierId;
  retentionType: 'conversation_ttl';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  lastActivityAt?: Timestamp;
  expiresAt?: Timestamp;
}

export interface SenpaiMessage {
  id: string;
  conversationId: string;
  uid: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  tokenCount?: number;
  toolsUsed?: string[];
  createdAt?: Timestamp;
  expiresAt?: Timestamp;
  // Client-only transient fields (never written to Firestore)
  isStreaming?: boolean;
  isError?: boolean;
  suggestedMemory?: string | null;
}

export interface SenpaiMemory {
  id: string;
  uid: string;
  content: string;
  category: SenpaiMemoryCategory;
  sourceConversationId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SenpaiUserSettings {
  uid: string;
  memoryEnabled: boolean;
  shareWatchlist: boolean;
  responseStyle: SenpaiResponseStyle;
  updatedAt?: Timestamp;
}

export interface TierEntitlementConfig {
  id: SubscriptionTierId;
  name: string;
  provisionalPriceInr: number | null;
  priceLabel: string;
  dailyMessageLimit: number;
  retentionDays: number;
  maxMemories: number;
  maxContextMessages: number;
  maxInputChars: number;
  requestsPerMinute: number;
  priorityQueue: boolean;
  highlights: string[];
}

export interface SenpaiQuotaSnapshot {
  tier: SubscriptionTierId;
  messagesUsed: number;
  dailyLimit: number;
  remaining: number;
  resetsAt: string;
  retentionDays: number;
  maxMemories: number;
}

export interface SenpaiStatusResponse {
  user: {
    uid: string;
    isAdmin: boolean;
    tier: SubscriptionTierId;
  };
  usage: SenpaiQuotaSnapshot;
  config: {
    activeModel: string;
    maintenanceMode: boolean;
    maintenanceMessage: string;
    billingConnected: boolean;
    features: {
      memoryEnabled: boolean;
      anilistToolsEnabled: boolean;
      arenaToolsEnabled: boolean;
      instagramDraftsEnabled: boolean;
      autoSummaryEnabled: boolean;
    };
    tiers: Record<SubscriptionTierId, TierEntitlementConfig>;
    updatedAt: string;
  };
  integrations: {
    geminiConnected: boolean;
    anilistConnected: boolean;
    supabaseArena: {
      connected: boolean;
      reason?: string;
    };
    billingConnected: boolean;
  };
}

export interface SenpaiAdminOverview {
  usage: {
    dayKey: string;
    resetsAt: string;
    scopeNote: string;
    totalRequests: number;
    dailyActiveUsers: number;
    totalErrors: number;
    tokens: {
      promptTokens: number;
      outputTokens: number;
      totalTokens: number;
    };
    usageByTier: Record<SubscriptionTierId, { requests: number; tokens: number }>;
    cleanup: {
      runsToday: number;
      deletedConversations: number;
      deletedMessages: number;
      lastCleanupAt: string | null;
    };
  };
  config: SenpaiStatusResponse['config'] & { allowedModels: string[] };
  integrations: SenpaiStatusResponse['integrations'];
}

export interface SenpaiWatchlistContext {
  completedTitles: string[];
  watchingTitles: string[];
  favoriteGenres: string[];
}
