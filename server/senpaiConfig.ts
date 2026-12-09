export type SubscriptionTierId = 'free' | 'plus' | 'elite';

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

export interface SenpaiRuntimeConfig {
  activeModel: string;
  allowedModels: string[];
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
}

export const SUPPORTED_SENPAI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

function resolveInitialModel(): string {
  const envModel = (process.env.SENPAI_MODEL || '').trim();
  if (
    envModel &&
    (SUPPORTED_SENPAI_MODELS as readonly string[]).includes(envModel)
  ) {
    return envModel;
  }
  return 'gemini-4-hydrogen';
}

const runtimeConfig: SenpaiRuntimeConfig = {
  activeModel: resolveInitialModel(),
  allowedModels: [...SUPPORTED_SENPAI_MODELS],
  maintenanceMode: false,
  maintenanceMessage:
    'SENPAI is briefly undergoing maintenance to improve speed and reliability. Please try again shortly.',
  billingConnected: false,
  features: {
    memoryEnabled: true,
    anilistToolsEnabled: true,
    arenaToolsEnabled: true,
    instagramDraftsEnabled: true,
    autoSummaryEnabled: true,
  },
  tiers: {
    free: {
      id: 'free',
      name: 'ANIKORA Free',
      provisionalPriceInr: 0,
      priceLabel: 'Free',
      dailyMessageLimit: 10,
      retentionDays: 7,
      maxMemories: 10,
      maxContextMessages: 10,
      maxInputChars: 2000,
      requestsPerMinute: 6,
      priorityQueue: false,
      highlights: [
        '10 SENPAI messages per day',
        '7-day conversation history retention',
        'Up to 10 user-approved saved memories',
        'AniList search, recommendations & ANIKORA guide',
      ],
    },
    plus: {
      id: 'plus',
      name: 'ANIKORA Plus',
      provisionalPriceInr: 149,
      priceLabel: 'Proposed ₹149/month (Preview)',
      dailyMessageLimit: 100,
      retentionDays: 90,
      maxMemories: 40,
      maxContextMessages: 14,
      maxInputChars: 3500,
      requestsPerMinute: 12,
      priorityQueue: false,
      highlights: [
        '100 SENPAI messages per day',
        '90-day conversation history retention',
        'Up to 40 user-approved saved memories',
        'Extended conversation context & personalization',
      ],
    },
    elite: {
      id: 'elite',
      name: 'ANIKORA Elite',
      provisionalPriceInr: 699,
      priceLabel: 'Proposed ₹699/month (Preview)',
      dailyMessageLimit: 400,
      retentionDays: 365,
      maxMemories: 120,
      maxContextMessages: 18,
      maxInputChars: 5000,
      requestsPerMinute: 20,
      priorityQueue: true,
      highlights: [
        '400 fair-use SENPAI messages per day',
        'Up to 365 days conversation history retention',
        'Up to 120 user-approved saved memories',
        'Priority AI routing & full Arena/Creator workflows',
      ],
    },
  },
  updatedAt: new Date().toISOString(),
};

// Trusted server-side map of admin-assigned tier overrides (never writable by regular users)
const trustedTierOverrides = new Map<string, SubscriptionTierId>();

export function getSenpaiRuntimeConfig(): SenpaiRuntimeConfig {
  return runtimeConfig;
}

/**
 * Resolves a user's trusted subscription tier on the server.
 * NEVER trusts client-supplied tier claims.
 */
export function resolveTrustedUserTier(uid: string, isAdmin: boolean): SubscriptionTierId {
  const override = trustedTierOverrides.get(uid);
  if (override) return override;
  // Verified platform administrators receive Elite entitlements for testing & Instagram announcement workflows.
  if (isAdmin) return 'elite';
  // Until a verified payment gateway webhook is connected, all non-admin accounts default to 'free'.
  return 'free';
}

export function getTierEntitlement(tier: SubscriptionTierId): TierEntitlementConfig {
  return runtimeConfig.tiers[tier] || runtimeConfig.tiers.free;
}

export function setTrustedUserTierOverride(uid: string, tier: SubscriptionTierId | null): void {
  if (!tier) {
    trustedTierOverrides.delete(uid);
    return;
  }
  trustedTierOverrides.set(uid, tier);
}

export interface AdminConfigPatch {
  activeModel?: string;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  features?: Partial<SenpaiRuntimeConfig['features']>;
  tiers?: Partial<
    Record<
      SubscriptionTierId,
      Partial<
        Pick<
          TierEntitlementConfig,
          'dailyMessageLimit' | 'retentionDays' | 'maxMemories' | 'requestsPerMinute'
        >
      >
    >
  >;
}

export function updateSenpaiRuntimeConfig(patch: AdminConfigPatch): SenpaiRuntimeConfig {
  if (
    typeof patch.activeModel === 'string' &&
    runtimeConfig.allowedModels.includes(patch.activeModel)
  ) {
    runtimeConfig.activeModel = patch.activeModel;
  }

  if (typeof patch.maintenanceMode === 'boolean') {
    runtimeConfig.maintenanceMode = patch.maintenanceMode;
  }

  if (typeof patch.maintenanceMessage === 'string' && patch.maintenanceMessage.trim().length > 0) {
    runtimeConfig.maintenanceMessage = patch.maintenanceMessage.trim().slice(0, 280);
  }

  if (patch.features && typeof patch.features === 'object') {
    for (const key of Object.keys(runtimeConfig.features) as Array<
      keyof SenpaiRuntimeConfig['features']
    >) {
      if (typeof patch.features[key] === 'boolean') {
        runtimeConfig.features[key] = patch.features[key] as boolean;
      }
    }
  }

  if (patch.tiers && typeof patch.tiers === 'object') {
    for (const tierId of ['free', 'plus', 'elite'] as const) {
      const tierPatch = patch.tiers[tierId];
      if (!tierPatch) continue;
      const target = runtimeConfig.tiers[tierId];
      if (
        typeof tierPatch.dailyMessageLimit === 'number' &&
        Number.isFinite(tierPatch.dailyMessageLimit)
      ) {
        target.dailyMessageLimit = Math.max(1, Math.min(2000, Math.round(tierPatch.dailyMessageLimit)));
      }
      if (
        typeof tierPatch.retentionDays === 'number' &&
        Number.isFinite(tierPatch.retentionDays)
      ) {
        target.retentionDays = Math.max(1, Math.min(730, Math.round(tierPatch.retentionDays)));
      }
      if (typeof tierPatch.maxMemories === 'number' && Number.isFinite(tierPatch.maxMemories)) {
        target.maxMemories = Math.max(0, Math.min(300, Math.round(tierPatch.maxMemories)));
      }
      if (
        typeof tierPatch.requestsPerMinute === 'number' &&
        Number.isFinite(tierPatch.requestsPerMinute)
      ) {
        target.requestsPerMinute = Math.max(1, Math.min(60, Math.round(tierPatch.requestsPerMinute)));
      }
    }
  }

  runtimeConfig.updatedAt = new Date().toISOString();
  return runtimeConfig;
}
