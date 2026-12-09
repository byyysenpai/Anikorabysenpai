import 'dotenv/config';
import crypto from 'node:crypto';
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
  confirmSenpaiAdminCommand,
  executeSenpaiAdminCommand,
} from './server/senpaiAdminCommands.ts';
import {
  applyAdminIssueDecision,
  buildRealtimeSummaryPayload,
  getSenpaiActivityHistory,
  getSenpaiManagerDashboardSnapshot,
  markSenpaiNotificationsRead,
  recordWatchApplicationError,
  runSenpaiCatalogueScan,
  runSenpaiSafeAutoRepairs,
  setExpectedSeasonEpisodeCount,
  startSenpaiManagerAutomation,
  subscribeSenpaiManagerEvents,
  undoSenpaiRepair,
} from './server/senpaiManager.ts';
import {
  adminBatchUpsertManualEpisodes,
  adminDecideDiscovery,
  adminDeleteManualEpisode,
  adminPreviewPlaylistImport,
  adminResolveYouTubeVideoUrl,
  adminUpdateWatchSchedulerConfig,
  adminUpsertManualEpisode,
  adminUpsertServerDistributor,
  DuplicateVideoError,
  getPublicWatchCatalogueSnapshot,
  getWatchAdminDashboardSnapshot,
  recheckPublishedWatchEpisodes,
  runWatchDiscoverySync,
  startWatchBackgroundScheduler,
} from './server/watchScheduler.ts';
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

  // ANIKORA WATCH: Public approved distributors + auto-published verified episodes (supports optional page & perPage pagination)
  app.get('/api/watch/catalogue', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    const pageRaw = Number(req.query.page);
    const perPageRaw = Number(req.query.perPage);
    const pagination =
      Number.isFinite(perPageRaw) && perPageRaw > 0
        ? { page: Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1, perPage: perPageRaw }
        : undefined;
    res.json(getPublicWatchCatalogueSnapshot(pagination));
  });

  // ANIKORA WATCH: Secret-protected external cron trigger (for Cloud Scheduler / external cron)
  app.post('/api/watch/cron/sync', async (req, res) => {
    const expectedSecret = process.env.WATCH_CRON_SECRET?.trim();
    if (!expectedSecret || expectedSecret.length < 12) {
      res.status(503).json({
        error: 'WATCH_CRON_SECRET is not configured on the server.',
      });
      return;
    }

    const headerSecret =
      (typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : '') ||
      (typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7)
        : '');

    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(headerSecret.trim(), 'utf8');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      res.status(401).json({ error: 'Invalid or missing cron authorization secret.' });
      return;
    }

    const body = (req.body || {}) as { mode?: unknown };
    const mode =
      body.mode === 'full_backfill' || body.mode === 'resume' ? body.mode : 'incremental';
    const job = await runWatchDiscoverySync({ trigger: 'cron', mode });
    const recheck = await recheckPublishedWatchEpisodes(20);
    res.json({ ok: job.status !== 'failed', job, recheck });
  });

  // ANIKORA WATCH: Admin Operations Dashboard Snapshot
  app.get(
    '/api/watch/admin/dashboard',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (_req: AuthenticatedRequest, res) => {
      res.json(getWatchAdminDashboardSnapshot());
    }
  );

  // ANIKORA WATCH: Admin Manual Discovery Sync Trigger (incremental, full_backfill, or resume)
  app.post(
    '/api/watch/admin/sync',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        distributorId?: unknown;
        maxPerChannel?: unknown;
        mode?: unknown;
        maxPages?: unknown;
      };
      const distributorId =
        typeof body.distributorId === 'string' && body.distributorId.trim()
          ? body.distributorId.trim().slice(0, 64)
          : undefined;
      const maxPerChannel =
        typeof body.maxPerChannel === 'number' && Number.isFinite(body.maxPerChannel)
          ? Math.max(1, Math.min(500, Math.round(body.maxPerChannel)))
          : undefined;
      const mode =
        body.mode === 'full_backfill' || body.mode === 'resume' ? body.mode : 'incremental';
      const maxPages =
        typeof body.maxPages === 'number' && Number.isFinite(body.maxPages)
          ? Math.max(1, Math.min(100, Math.round(body.maxPages)))
          : undefined;

      const job = await runWatchDiscoverySync({
        trigger: 'manual',
        mode,
        distributorId,
        maxPerChannel,
        maxPages,
      });
      res.json({ job, dashboard: getWatchAdminDashboardSnapshot() });
    }
  );

  // ANIKORA WATCH: Admin Periodic Episode Health Recheck Trigger
  app.post(
    '/api/watch/admin/recheck-episodes',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (_req: AuthenticatedRequest, res) => {
      const summary = await recheckPublishedWatchEpisodes(40);
      res.json({ summary, dashboard: getWatchAdminDashboardSnapshot() });
    }
  );

  // ANIKORA WATCH: Admin Scheduler Configuration Update
  app.patch(
    '/api/watch/admin/scheduler',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        enabled?: unknown;
        intervalHours?: unknown;
        autoPublishHighConfidence?: unknown;
        maxVideosPerChannel?: unknown;
        maxPagesPerSync?: unknown;
      };
      const config = adminUpdateWatchSchedulerConfig({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        intervalHours: typeof body.intervalHours === 'number' ? body.intervalHours : undefined,
        autoPublishHighConfidence:
          typeof body.autoPublishHighConfidence === 'boolean'
            ? body.autoPublishHighConfidence
            : undefined,
        maxVideosPerChannel:
          typeof body.maxVideosPerChannel === 'number' ? body.maxVideosPerChannel : undefined,
        maxPagesPerSync:
          typeof body.maxPagesPerSync === 'number' ? body.maxPagesPerSync : undefined,
      });
      res.json({ config, dashboard: getWatchAdminDashboardSnapshot() });
    }
  );

  // ANIKORA WATCH: Admin Distributor Add/Update/Verify/Approve/Disable
  app.post(
    '/api/watch/admin/distributors',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const distributor = adminUpsertServerDistributor({
          id: String(body.id ?? ''),
          name: String(body.name ?? ''),
          channelId: String(body.channelId ?? ''),
          channelHandle: String(body.channelHandle ?? ''),
          channelUrl: String(body.channelUrl ?? ''),
          officialWebsite:
            typeof body.officialWebsite === 'string' ? body.officialWebsite : undefined,
          category:
            body.category === 'muse-india' ||
            body.category === 'ani-one-india' ||
            body.category === 'muse-asia' ||
            body.category === 'ani-one-asia'
              ? body.category
              : 'other',
          supportedRegions: Array.isArray(body.supportedRegions)
            ? body.supportedRegions.map(String)
            : ['IN'],
          supportedLanguages: Array.isArray(body.supportedLanguages)
            ? (body.supportedLanguages.map(String) as Array<
                'Hindi' | 'English' | 'Japanese' | 'Tamil' | 'Telugu' | 'Other'
              >)
            : undefined,
          verificationLevel:
            body.verificationLevel === 'discovered' ||
            body.verificationLevel === 'channel_verified' ||
            body.verificationLevel === 'rights_verified' ||
            body.verificationLevel === 'approved'
              ? body.verificationLevel
              : 'discovered',
          rightsVerified:
            typeof body.rightsVerified === 'boolean' ? body.rightsVerified : undefined,
          healthStatus:
            body.healthStatus === 'healthy' ||
            body.healthStatus === 'degraded' ||
            body.healthStatus === 'error' ||
            body.healthStatus === 'disabled'
              ? body.healthStatus
              : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        });
        res.json({ distributor, dashboard: getWatchAdminDashboardSnapshot() });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid distributor data.',
        });
      }
    }
  );

  // ANIKORA WATCH: Admin Review Queue Decision (Approve & Publish or Reject)
  app.post(
    '/api/watch/admin/discoveries/:discoveryId/decision',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      try {
        const discoveryId =
          typeof req.params.discoveryId === 'string' ? req.params.discoveryId.trim() : '';
        const body = (req.body || {}) as Record<string, unknown>;
        const action = body.action === 'approve' ? 'approve' : 'reject';
        const result = adminDecideDiscovery(discoveryId, {
          action,
          anilistId: typeof body.anilistId === 'number' ? body.anilistId : undefined,
          animeTitle: typeof body.animeTitle === 'string' ? body.animeTitle : undefined,
          seasonNumber: typeof body.seasonNumber === 'number' ? body.seasonNumber : undefined,
          episodeNumber: typeof body.episodeNumber === 'number' ? body.episodeNumber : undefined,
          episodeTitle: typeof body.episodeTitle === 'string' ? body.episodeTitle : undefined,
          language:
            body.language === 'Hindi' ||
            body.language === 'English' ||
            body.language === 'Japanese' ||
            body.language === 'Tamil' ||
            body.language === 'Telugu' ||
            body.language === 'Other'
              ? body.language
              : undefined,
          subtitles: typeof body.subtitles === 'string' ? body.subtitles : undefined,
          regions: Array.isArray(body.regions) ? body.regions.map(String) : undefined,
        });
        res.json({ ...result, dashboard: getWatchAdminDashboardSnapshot() });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to apply discovery decision.',
        });
      }
    }
  );

  // ANIKORA WATCH: Admin-only YouTube single-video metadata resolver & duplicate checker
  app.post(
    '/api/watch/admin/resolve-video',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as { urlOrId?: unknown };
        const urlOrId = typeof body.urlOrId === 'string' ? body.urlOrId.trim().slice(0, 300) : '';
        if (!urlOrId) {
          res.status(400).json({ error: 'Please provide a YouTube video URL or 11-character ID.' });
          return;
        }
        const resolved = await adminResolveYouTubeVideoUrl(urlOrId);
        res.json({ video: resolved });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Could not resolve YouTube video metadata.',
        });
      }
    }
  );

  // ANIKORA WATCH: Admin-only Manual Episode Upsert (hybrid registry + global videoId uniqueness)
  app.post(
    '/api/watch/admin/manual-episode',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const lang =
          body.language === 'Hindi' ||
          body.language === 'English' ||
          body.language === 'Japanese' ||
          body.language === 'Tamil' ||
          body.language === 'Telugu' ||
          body.language === 'Other'
            ? body.language
            : 'Japanese';
        const origin =
          body.entryOrigin === 'playlist_import' || body.entryOrigin === 'automatic'
            ? body.entryOrigin
            : 'manual';

        const episode = adminUpsertManualEpisode({
          id: typeof body.id === 'string' ? body.id : undefined,
          anilistId: Number(body.anilistId),
          seriesRootId:
            typeof body.seriesRootId === 'number' && Number.isFinite(body.seriesRootId)
              ? body.seriesRootId
              : undefined,
          animeTitle: String(body.animeTitle ?? ''),
          providerId: String(body.providerId ?? ''),
          providerName: typeof body.providerName === 'string' ? body.providerName : undefined,
          channelId: typeof body.channelId === 'string' ? body.channelId : undefined,
          youtubeVideoId: String(body.youtubeVideoId ?? ''),
          seasonNumber: Number(body.seasonNumber ?? 1),
          episodeNumber: Number(body.episodeNumber ?? 1),
          episodeTitle: typeof body.episodeTitle === 'string' ? body.episodeTitle : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
          thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : undefined,
          publishedAt: typeof body.publishedAt === 'string' ? body.publishedAt : undefined,
          durationSeconds:
            typeof body.durationSeconds === 'number' ? body.durationSeconds : undefined,
          viewCount: typeof body.viewCount === 'number' ? body.viewCount : undefined,
          playlistId: typeof body.playlistId === 'string' ? body.playlistId : undefined,
          playlistTitle: typeof body.playlistTitle === 'string' ? body.playlistTitle : undefined,
          language: lang,
          subtitles: typeof body.subtitles === 'string' ? body.subtitles : undefined,
          regions: Array.isArray(body.regions) ? body.regions.map(String) : undefined,
          availabilityType: body.availabilityType === 'paid' ? 'paid' : 'free',
          verificationStatus:
            typeof body.verificationStatus === 'string'
              ? (body.verificationStatus as 'verified' | 'available' | 'unverified' | 'unavailable' | 'embed_disabled' | 'region_restricted')
              : 'verified',
          embeddable: typeof body.embeddable === 'boolean' ? body.embeddable : true,
          published: typeof body.published === 'boolean' ? body.published : true,
          entryOrigin: origin,
          allowReplaceExistingVideoId: Boolean(body.allowReplaceExistingVideoId),
        });

        res.json({ episode, dashboard: getWatchAdminDashboardSnapshot() });
      } catch (err) {
        if (err instanceof DuplicateVideoError) {
          res.status(409).json({
            error: err.message,
            code: 'DUPLICATE_VIDEO_ID',
            existingEpisode: err.existingEpisode,
          });
          return;
        }
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to save manual episode.',
        });
      }
    }
  );

  // ANIKORA WATCH: Admin-only Batch Playlist Episode Import (deduplicated & numerically ordered)
  app.post(
    '/api/watch/admin/manual-episode/batch',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as { items?: unknown };
        if (!Array.isArray(body.items) || body.items.length === 0) {
          res.status(400).json({ error: 'items must be a non-empty array of episodes.' });
          return;
        }
        const bounded = body.items.slice(0, 200).map((raw) => {
          const item = (raw || {}) as Record<string, unknown>;
          const lang: 'Hindi' | 'English' | 'Japanese' | 'Tamil' | 'Telugu' | 'Other' =
            item.language === 'Hindi' ||
            item.language === 'English' ||
            item.language === 'Japanese' ||
            item.language === 'Tamil' ||
            item.language === 'Telugu' ||
            item.language === 'Other'
              ? item.language
              : 'Japanese';
          return {
            id: typeof item.id === 'string' ? item.id : undefined,
            anilistId: Number(item.anilistId),
            seriesRootId:
              typeof item.seriesRootId === 'number' && Number.isFinite(item.seriesRootId)
                ? item.seriesRootId
                : undefined,
            animeTitle: String(item.animeTitle ?? ''),
            providerId: String(item.providerId ?? ''),
            providerName: typeof item.providerName === 'string' ? item.providerName : undefined,
            channelId: typeof item.channelId === 'string' ? item.channelId : undefined,
            youtubeVideoId: String(item.youtubeVideoId ?? ''),
            seasonNumber: Number(item.seasonNumber ?? 1),
            episodeNumber: Number(item.episodeNumber ?? 1),
            episodeTitle: typeof item.episodeTitle === 'string' ? item.episodeTitle : undefined,
            description: typeof item.description === 'string' ? item.description : undefined,
            thumbnailUrl: typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : undefined,
            publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : undefined,
            durationSeconds:
              typeof item.durationSeconds === 'number' ? item.durationSeconds : undefined,
            viewCount: typeof item.viewCount === 'number' ? item.viewCount : undefined,
            playlistId: typeof item.playlistId === 'string' ? item.playlistId : undefined,
            playlistTitle: typeof item.playlistTitle === 'string' ? item.playlistTitle : undefined,
            language: lang,
            subtitles: typeof item.subtitles === 'string' ? item.subtitles : undefined,
            regions: Array.isArray(item.regions) ? item.regions.map(String) : undefined,
            availabilityType: item.availabilityType === 'paid' ? ('paid' as const) : ('free' as const),
            verificationStatus: 'verified' as const,
            embeddable: item.embeddable !== false,
            published: item.published !== false,
            entryOrigin: 'playlist_import' as const,
            allowReplaceExistingVideoId: Boolean(item.allowReplaceExistingVideoId),
          };
        });

        const result = adminBatchUpsertManualEpisodes(bounded);
        res.json({ result, dashboard: getWatchAdminDashboardSnapshot() });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Batch playlist import failed.',
        });
      }
    }
  );

  // ANIKORA WATCH: Admin-only Delete Episode from server hybrid registry
  app.delete(
    '/api/watch/admin/manual-episode/:episodeId',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      const episodeId =
        typeof req.params.episodeId === 'string' ? req.params.episodeId.trim().slice(0, 140) : '';
      if (!episodeId) {
        res.status(400).json({ error: 'Episode ID is required.' });
        return;
      }
      const outcome = adminDeleteManualEpisode(episodeId);
      res.json({ ...outcome, dashboard: getWatchAdminDashboardSnapshot() });
    }
  );

  // ANIKORA WATCH: Admin-only Official YouTube Playlist Import Preview (paginated + sorted numerically)
  app.post(
    '/api/watch/admin/playlist/preview',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const playlistUrlOrId =
          typeof body.playlistUrlOrId === 'string' ? body.playlistUrlOrId.trim().slice(0, 300) : '';
        const anilistId = Math.floor(Number(body.anilistId));
        const animeTitle =
          typeof body.animeTitle === 'string' ? body.animeTitle.trim().slice(0, 180) : '';
        const seasonNumber = Math.max(1, Math.min(100, Math.floor(Number(body.seasonNumber) || 1)));

        if (!playlistUrlOrId) {
          res.status(400).json({ error: 'Please paste an official YouTube playlist URL or ID.' });
          return;
        }
        if (!Number.isFinite(anilistId) || anilistId < 1 || !animeTitle) {
          res.status(400).json({ error: 'Please select an anime before importing a playlist.' });
          return;
        }

        const defaultLanguage =
          body.defaultLanguage === 'Hindi' ||
          body.defaultLanguage === 'English' ||
          body.defaultLanguage === 'Japanese' ||
          body.defaultLanguage === 'Tamil' ||
          body.defaultLanguage === 'Telugu' ||
          body.defaultLanguage === 'Other'
            ? body.defaultLanguage
            : undefined;

        const preview = await adminPreviewPlaylistImport({
          playlistUrlOrId,
          anilistId,
          seriesRootId:
            typeof body.seriesRootId === 'number' && Number.isFinite(body.seriesRootId)
              ? body.seriesRootId
              : undefined,
          animeTitle,
          seasonNumber,
          defaultProviderId:
            typeof body.defaultProviderId === 'string' ? body.defaultProviderId.trim() : undefined,
          defaultLanguage,
          supplementFromChannelUploads: Boolean(body.supplementFromChannelUploads),
        });

        res.json({ preview });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to preview YouTube playlist.',
        });
      }
    }
  );

  // ANIKORA WATCH: Authenticated non-destructive Watch player error reporter (feeds SENPAI Watch Error scanner)
  app.post('/api/watch/client-error', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const code = typeof body.code === 'string' ? body.code.trim().slice(0, 40) : 'PLAYER_ERROR';
    const message =
      typeof body.message === 'string'
        ? body.message.trim().slice(0, 260)
        : 'Watch playback error reported.';
    const recorded = recordWatchApplicationError({
      code,
      message,
      anilistId:
        typeof body.anilistId === 'number' && Number.isFinite(body.anilistId)
          ? Math.floor(body.anilistId)
          : undefined,
      animeTitle: typeof body.animeTitle === 'string' ? body.animeTitle.slice(0, 140) : undefined,
      seasonNumber:
        typeof body.seasonNumber === 'number' && Number.isFinite(body.seasonNumber)
          ? Math.floor(body.seasonNumber)
          : undefined,
      episodeNumber:
        typeof body.episodeNumber === 'number' && Number.isFinite(body.episodeNumber)
          ? Math.floor(body.episodeNumber)
          : undefined,
      episodeId: typeof body.episodeId === 'string' ? body.episodeId.slice(0, 120) : undefined,
      youtubeVideoId:
        typeof body.youtubeVideoId === 'string' ? body.youtubeVideoId.slice(0, 16) : undefined,
      providerName:
        typeof body.providerName === 'string' ? body.providerName.slice(0, 80) : undefined,
    });
    res.json({ ok: true, id: recorded.id });
  });

  // =========================================================================
  // SENPAI AI MANAGER — STRICTLY ADMIN-ONLY ENDPOINTS
  // =========================================================================

  app.get(
    '/api/senpai/manager/dashboard',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (_req: AuthenticatedRequest, res) => {
      res.json(getSenpaiManagerDashboardSnapshot());
    }
  );

  app.post(
    '/api/senpai/manager/scan',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await runSenpaiCatalogueScan({
        trigger: 'manual',
        autoRepairSafe: Boolean(body.autoRepairSafe),
        recheckBroken: Boolean(body.recheckBroken),
        useAiBriefing: body.useAiBriefing !== false,
      });
      res.json(result);
    }
  );

  app.post(
    '/api/senpai/manager/repairs/run',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const repairOut = await runSenpaiSafeAutoRepairs({
        triggeredBy: 'admin_auto_repair',
        includeRecheckUnavailable: Boolean(body.includeRecheckUnavailable),
        includeRetryFailedSync: Boolean(body.includeRetryFailedSync),
      });
      const scanOut = await runSenpaiCatalogueScan({
        trigger: 'manual',
        autoRepairSafe: false,
        recheckBroken: false,
        useAiBriefing: false,
      });
      res.json({
        repairsExecuted: repairOut.repairsExecuted,
        recoveredEpisodes: repairOut.recoveredEpisodes,
        dashboard: scanOut.dashboard,
      });
    }
  );

  app.post(
    '/api/senpai/manager/repairs/:repairId/undo',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const repairId =
          typeof req.params.repairId === 'string' ? req.params.repairId.trim().slice(0, 100) : '';
        if (!repairId) {
          res.status(400).json({ error: 'repairId is required.' });
          return;
        }
        const undone = undoSenpaiRepair(repairId);
        const scanOut = await runSenpaiCatalogueScan({
          trigger: 'manual',
          autoRepairSafe: false,
          recheckBroken: false,
          useAiBriefing: false,
        });
        res.json({ ...undone, dashboard: scanOut.dashboard });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to undo SENPAI repair.',
        });
      }
    }
  );

  app.post(
    '/api/senpai/manager/issues/:issueId/decision',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const issueId =
          typeof req.params.issueId === 'string' ? req.params.issueId.trim().slice(0, 100) : '';
        const body = (req.body || {}) as Record<string, unknown>;
        const decision =
          body.decision === 'approve' || body.decision === 'not_a_problem'
            ? body.decision
            : 'dismiss';
        const note = typeof body.note === 'string' ? body.note.slice(0, 180) : undefined;
        const outcome = await applyAdminIssueDecision(issueId, decision, note);
        res.json({ ...outcome, dashboard: getSenpaiManagerDashboardSnapshot() });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to apply issue decision.',
        });
      }
    }
  );

  app.post(
    '/api/senpai/manager/expected-episodes',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const anilistId = Math.floor(Number(body.anilistId));
      const seasonNumber = Math.floor(Number(body.seasonNumber) || 1);
      const expectedEpisodes = Math.floor(Number(body.expectedEpisodes));
      const animeTitle =
        typeof body.animeTitle === 'string' ? body.animeTitle.trim().slice(0, 160) : '';
      if (!Number.isFinite(anilistId) || anilistId < 1 || !animeTitle || !Number.isFinite(expectedEpisodes) || expectedEpisodes < 1) {
        res.status(400).json({
          error: 'anilistId, animeTitle, and expectedEpisodes (>= 1) are required.',
        });
        return;
      }
      const rule = setExpectedSeasonEpisodeCount({
        anilistId,
        animeTitle,
        seasonNumber,
        expectedEpisodes,
        note: typeof body.note === 'string' ? body.note : undefined,
      });
      const scanOut = await runSenpaiCatalogueScan({
        trigger: 'manual',
        autoRepairSafe: false,
        recheckBroken: false,
        useAiBriefing: false,
      });
      res.json({ rule, dashboard: scanOut.dashboard });
    }
  );

  app.post(
    '/api/senpai/manager/notifications/read',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as { notificationId?: unknown };
      const notificationId =
        typeof body.notificationId === 'string' && body.notificationId.trim()
          ? body.notificationId.trim().slice(0, 100)
          : undefined;
      const result = markSenpaiNotificationsRead(notificationId);
      res.json({ ...result, dashboard: getSenpaiManagerDashboardSnapshot() });
    }
  );

  // Admin-Only Natural-Language Command Execution (real backend tool execution + confirmation guard)
  app.post(
    '/api/senpai/manager/command',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as { command?: unknown; history?: unknown };
        const command = typeof body.command === 'string' ? body.command.trim().slice(0, 600) : '';
        if (!command) {
          res.status(400).json({ error: 'Command text is required.' });
          return;
        }
        const history = sanitizeHistory(body.history, 8);
        const result = await executeSenpaiAdminCommand({
          command,
          history,
          adminEmail: req.firebaseUser?.email || 'platform-admin',
        });
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to execute SENPAI admin command.',
        });
      }
    }
  );

  // Admin-Only Explicit Confirmation for Risky / Destructive Commands
  app.post(
    '/api/senpai/manager/command/confirm',
    requireFirebaseAuth,
    requirePlatformAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        const body = (req.body || {}) as { confirmationId?: unknown; approved?: unknown };
        const confirmationId =
          typeof body.confirmationId === 'string' ? body.confirmationId.trim().slice(0, 100) : '';
        if (!confirmationId) {
          res.status(400).json({ error: 'confirmationId is required.' });
          return;
        }
        const result = await confirmSenpaiAdminCommand({
          confirmationId,
          approved: body.approved === true,
          adminEmail: req.firebaseUser?.email || 'platform-admin',
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to process confirmation.',
        });
      }
    }
  );

  // Admin-Only Unified Activity History
  app.get(
    '/api/senpai/manager/activity',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      const limit = Number(req.query.limit) || 100;
      res.json({
        entries: getSenpaiActivityHistory(limit),
      });
    }
  );

  // Admin-Only Real-Time Push SSE Stream (Zero Polling; Bearer Header Auth)
  app.get(
    '/api/senpai/manager/events',
    requireFirebaseAuth,
    requirePlatformAdmin,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (payload: unknown) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      writeEvent(buildRealtimeSummaryPayload('connected'));

      const unsubscribe = subscribeSenpaiManagerEvents((evt) => {
        writeEvent(evt);
      });

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': heartbeat\n\n');
        }
      }, 25_000);
      heartbeat.unref?.();

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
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
    startWatchBackgroundScheduler();
    startSenpaiManagerAutomation();
  });
}

createServer().catch((err) => {
  console.error('Fatal ANIKORA server startup error:', err);
  process.exit(1);
});
