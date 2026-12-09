import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AuthenticatedRequest,
  requireFirebaseAuth,
  requirePlatformAdmin,
} from './server/firebaseAuth.ts';
import {
  type AdminConfigPatch,
  getSenpaiRuntimeConfig,
  getTierEntitlement,
  resolveTrustedUserTier,
  setTrustedUserTierOverride,
  type SubscriptionTierId,
  updateSenpaiRuntimeConfig,
} from './server/senpaiConfig.ts';
import {
  generateConversationSummary,
  generateConversationTitle,
  isGeminiConfigured,
  type SenpaiHistoryItem,
  type SenpaiWatchlistSnapshot,
  streamSenpaiReply,
} from './server/senpaiGemini.ts';
import {
  checkAndReserveQuota,
  getAdminUsageReport,
  getUserQuotaSnapshot,
  recordApiError,
  recordCleanupReport,
  recordTokenUsage,
  refundReservedQuota,
} from './server/senpaiUsage.ts';
import { getSupabaseIntegrationStatus } from './server/supabaseArena.ts';
import {
  isValidYouTubeId,
  isYouTubeDataApiConfigured,
  verifyYouTubeVideoAvailability,
} from './server/watchVerification.ts';

const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.resolve(process.cwd(), 'dist');
const HAS_BUILT_DIST = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const IS_PROD =
  HAS_BUILT_DIST &&
  process.env.NODE_ENV !== 'development' &&
  (process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start' ||
    Boolean(process.env.K_SERVICE));

function sanitizeHistory(raw: unknown, maxMessages: number): SenpaiHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: SenpaiHistoryItem[] = [];
  for (const item of raw.slice(-maxMessages)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { role?: unknown; content?: unknown };
    if ((rec.role === 'user' || rec.role === 'assistant') && typeof rec.content === 'string') {
      const text = rec.content.trim().slice(0, 2400);
      if (text) cleaned.push({ role: rec.role, content: text });
    }
  }
  return cleaned;
}

function sanitizeMemories(raw: unknown, maxMemories: number): string[] {
  if (!Array.isArray(raw) || maxMemories <= 0) return [];
  const out: string[] = [];
  for (const item of raw.slice(0, maxMemories)) {
    if (typeof item === 'string') {
      const text = item.trim().slice(0, 240);
      if (text) out.push(text);
    }
  }
  return out;
}

function sanitizeWatchlist(raw: unknown): SenpaiWatchlistSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const toStrArray = (v: unknown, max: number) =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === 'string')
          .map((s) => s.trim().slice(0, 100))
          .filter(Boolean)
          .slice(0, max)
      : [];
  return {
    completedTitles: toStrArray(obj.completedTitles, 60),
    watchingTitles: toStrArray(obj.watchingTitles, 20),
    favoriteGenres: toStrArray(obj.favoriteGenres, 8),
  };
}

function classifyGeminiError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 503,
      code: 'GEMINI_KEY_ERROR',
      message:
        'SENPAI could not authenticate with Gemini right now. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      code: 'GEMINI_QUOTA_EXHAUSTED',
      message:
        'SENPAI is temporarily busy due to upstream Gemini quota limits. Please wait a moment and retry.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 503,
      code: 'GEMINI_MODEL_NOT_FOUND',
      message:
        'The configured Gemini model could not be reached. Platform admins can switch models in SENPAI Settings.',
    };
  }
  return {
    status: 502,
    code: 'UPSTREAM_ERROR',
    message: 'SENPAI hit a temporary connection issue. Your message was kept—please retry.',
  };
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'anikora-server',
      geminiConfigured: isGeminiConfigured(),
      supabaseArena: getSupabaseIntegrationStatus(),
      youtubeDataApiConfigured: isYouTubeDataApiConfigured(),
    });
  });

  // ANIKORA WATCH: Cached public YouTube availability check (strict 11-char ID validation)
  app.get('/api/watch/verify/:videoId', async (req, res) => {
    const rawId = typeof req.params.videoId === 'string' ? req.params.videoId.trim() : '';
    if (!isValidYouTubeId(rawId)) {
      res.status(400).json({ error: 'Invalid YouTube video ID.' });
      return;
    }
    const result = await verifyYouTubeVideoAvailability(rawId);
    res.json({ verification: result });
  });

  // ANIKORA WATCH: Admin-only batch verification (bypasses cache when requested)
  app.post(
    '/api/watch/admin/verify-batch',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        videoIds?: unknown;
        expectedChannelId?: unknown;
        bypassCache?: unknown;
      };
      if (!Array.isArray(body.videoIds) || body.videoIds.length === 0) {
        res.status(400).json({ error: 'videoIds must be a non-empty array.' });
        return;
      }
      const uniqueIds = Array.from(
        new Set(
          body.videoIds
            .filter((x): x is string => typeof x === 'string')
            .map((s) => s.trim())
            .filter((s) => isValidYouTubeId(s))
        )
      ).slice(0, 20);

      if (uniqueIds.length === 0) {
        res.status(400).json({ error: 'No valid 11-character YouTube video IDs provided.' });
        return;
      }

      const expectedChannelId =
        typeof body.expectedChannelId === 'string' && /^UC[a-zA-Z0-9_-]{22}$/.test(body.expectedChannelId.trim())
          ? body.expectedChannelId.trim()
          : undefined;
      const bypassCache = Boolean(body.bypassCache);

      const results = await Promise.all(
        uniqueIds.map((vid) =>
          verifyYouTubeVideoAvailability(vid, { bypassCache, expectedChannelId })
        )
      );

      res.json({
        results,
        youtubeDataApiConfigured: isYouTubeDataApiConfigured(),
      });
    }
  );

  // 1. SENPAI Status, Trusted Tier Entitlements & Daily Quota
  app.get('/api/senpai/status', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const user = req.firebaseUser!;
    const cfg = getSenpaiRuntimeConfig();
    const tier = resolveTrustedUserTier(user.uid, user.isAdmin);
    const usage = getUserQuotaSnapshot(user.uid, tier);

    res.json({
      user: {
        uid: user.uid,
        isAdmin: user.isAdmin,
        tier,
      },
      usage,
      config: {
        activeModel: cfg.activeModel,
        maintenanceMode: cfg.maintenanceMode,
        maintenanceMessage: cfg.maintenanceMessage,
        billingConnected: cfg.billingConnected,
        features: cfg.features,
        tiers: cfg.tiers,
        updatedAt: cfg.updatedAt,
      },
      integrations: {
        geminiConnected: isGeminiConfigured(),
        anilistConnected: true,
        supabaseArena: getSupabaseIntegrationStatus(),
        billingConnected: cfg.billingConnected,
      },
    });
  });

  // 2. SENPAI Streaming Chat (SSE)
  app.post('/api/senpai/chat/stream', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.firebaseUser!;
    const cfg = getSenpaiRuntimeConfig();

    if (cfg.maintenanceMode && !user.isAdmin) {
      res.status(503).json({
        error: cfg.maintenanceMessage,
        code: 'MAINTENANCE',
      });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error:
          'SENPAI AI backend is ready, but GEMINI_API_KEY is not configured in server secrets yet.',
        code: 'GEMINI_NOT_CONFIGURED',
      });
      return;
    }

    const tier = resolveTrustedUserTier(user.uid, user.isAdmin);
    const entitlement = getTierEntitlement(tier);

    const body = (req.body || {}) as Record<string, unknown>;
    const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
    if (!rawMessage) {
      res.status(400).json({ error: 'Message cannot be empty.', code: 'EMPTY_MESSAGE' });
      return;
    }
    if (rawMessage.length > entitlement.maxInputChars) {
      res.status(400).json({
        error: `Message is too long (maximum ${entitlement.maxInputChars.toLocaleString()} characters on ${entitlement.name}).`,
        code: 'MESSAGE_TOO_LONG',
      });
      return;
    }

    // Enforce server-authoritative burst rate limit & daily message allowance
    const quota = checkAndReserveQuota(user.uid, tier);
    if (!quota.allowed) {
      res.status(429).json({
        error:
          quota.reason === 'RATE_LIMITED'
            ? `You are sending messages a bit too quickly. Please wait ${quota.retryAfterSeconds ?? 10}s and try again.`
            : `You have used all ${quota.usage.dailyLimit} SENPAI messages for today on ${entitlement.name}.`,
        code: quota.reason,
        retryAfterSeconds: quota.retryAfterSeconds,
        usage: quota.usage,
      });
      return;
    }

    const history = sanitizeHistory(body.history, entitlement.maxContextMessages);
    const conversationSummary =
      typeof body.conversationSummary === 'string'
        ? body.conversationSummary.trim().slice(0, 1400)
        : undefined;
    const memories = cfg.features.memoryEnabled
      ? sanitizeMemories(body.memories, entitlement.maxMemories)
      : [];
    const responseStyle =
      body.responseStyle === 'concise' || body.responseStyle === 'detailed'
        ? body.responseStyle
        : 'balanced';
    const watchlist = sanitizeWatchlist(body.watchlist);
    const userDisplayName =
      typeof body.userDisplayName === 'string'
        ? body.userDisplayName.trim().slice(0, 40)
        : user.name;

    // Prepare Server-Sent Events stream
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const controller = new AbortController();
    req.on('close', () => {
      controller.abort();
    });

    let emittedAnyChunk = false;

    try {
      const result = await streamSenpaiReply(
        {
          userMessage: rawMessage,
          history,
          conversationSummary,
          memories,
          responseStyle,
          watchlist,
          userDisplayName,
          isAdmin: user.isAdmin,
          tier,
        },
        {
          signal: controller.signal,
          onToolEvent: (evt) => {
            sendEvent({ type: 'tool', name: evt.name, status: evt.status });
          },
          onChunk: (text) => {
            emittedAnyChunk = true;
            sendEvent({ type: 'chunk', text });
          },
        }
      );

      recordTokenUsage(user.uid, tier, result.tokens);

      sendEvent({
        type: 'done',
        model: result.model,
        toolsUsed: result.toolsUsed,
        tokens: result.tokens,
        suggestedMemory: result.suggestedMemory,
        aborted: controller.signal.aborted,
        usage: getUserQuotaSnapshot(user.uid, tier),
      });
      res.end();
    } catch (err) {
      if (controller.signal.aborted) {
        res.end();
        return;
      }
      recordApiError();
      if (!emittedAnyChunk) {
        refundReservedQuota(user.uid, tier);
      }
      const classified = classifyGeminiError(err);
      sendEvent({
        type: 'error',
        code: classified.code,
        error: classified.message,
        usage: getUserQuotaSnapshot(user.uid, tier),
      });
      res.end();
    }
  });

  // 3. Auto-generate concise conversation title
  app.post('/api/senpai/title', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.firebaseUser!;
    const tier = resolveTrustedUserTier(user.uid, user.isAdmin);
    const body = (req.body || {}) as Record<string, unknown>;
    const firstUserMessage =
      typeof body.firstUserMessage === 'string' ? body.firstUserMessage.trim().slice(0, 400) : '';
    const firstAssistantReply =
      typeof body.firstAssistantReply === 'string'
        ? body.firstAssistantReply.trim().slice(0, 400)
        : '';

    if (!firstUserMessage) {
      res.status(400).json({ error: 'firstUserMessage is required.' });
      return;
    }

    const result = await generateConversationTitle(firstUserMessage, firstAssistantReply);
    if (result.tokens > 0) {
      recordTokenUsage(user.uid, tier, { totalTokens: result.tokens });
    }
    res.json({ title: result.title });
  });

  // 4. Rolling compact conversation summary (keeps Gemini context small & cheap)
  app.post('/api/senpai/summarize', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.firebaseUser!;
    const cfg = getSenpaiRuntimeConfig();
    if (!cfg.features.autoSummaryEnabled || !isGeminiConfigured()) {
      res.json({ summary: typeof req.body?.previousSummary === 'string' ? req.body.previousSummary : '' });
      return;
    }

    const tier = resolveTrustedUserTier(user.uid, user.isAdmin);
    const body = (req.body || {}) as Record<string, unknown>;
    const previousSummary =
      typeof body.previousSummary === 'string' ? body.previousSummary.trim().slice(0, 1400) : undefined;
    const messages = sanitizeHistory(body.messages, 16);

    if (messages.length < 4) {
      res.json({ summary: previousSummary || '' });
      return;
    }

    try {
      const result = await generateConversationSummary({ previousSummary, messages });
      if (result.tokens > 0) {
        recordTokenUsage(user.uid, tier, { totalTokens: result.tokens });
      }
      res.json({ summary: result.summary });
    } catch {
      recordApiError();
      res.json({ summary: previousSummary || '' });
    }
  });

  // 5. Cleanup telemetry report (called when expired conversations are purged)
  app.post('/api/senpai/cleanup-report', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const deletedConversations =
      typeof body.deletedConversations === 'number' ? body.deletedConversations : 0;
    const deletedMessages = typeof body.deletedMessages === 'number' ? body.deletedMessages : 0;
    if (deletedConversations > 0 || deletedMessages > 0) {
      recordCleanupReport(deletedConversations, deletedMessages);
    }
    res.json({ ok: true });
  });

  // 6. Admin-Only Usage Overview & Runtime Configuration
  app.get(
    '/api/senpai/admin/overview',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (_req: AuthenticatedRequest, res) => {
      res.json({
        usage: getAdminUsageReport(),
        config: getSenpaiRuntimeConfig(),
        integrations: {
          geminiConnected: isGeminiConfigured(),
          anilistConnected: true,
          supabaseArena: getSupabaseIntegrationStatus(),
          billingConnected: getSenpaiRuntimeConfig().billingConnected,
        },
      });
    }
  );

  app.patch(
    '/api/senpai/admin/config',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      const patch = (req.body || {}) as AdminConfigPatch & {
        testTierOverride?: SubscriptionTierId | null;
      };
      const updated = updateSenpaiRuntimeConfig(patch);

      if (patch.testTierOverride !== undefined && req.firebaseUser) {
        const val = patch.testTierOverride;
        if (val === null || val === 'free' || val === 'plus' || val === 'elite') {
          setTrustedUserTierOverride(req.firebaseUser.uid, val);
        }
      }

      res.json({ config: updated });
    }
  );

  // Mount Vite dev middleware in development or static dist in production / Cloud Run
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `ANIKORA server running on http://0.0.0.0:${PORT} (mode=${IS_PROD ? 'production' : 'development'})`
    );
  });
}

createServer().catch((err) => {
  console.error('Fatal ANIKORA server startup error:', err);
  process.exit(1);
});
