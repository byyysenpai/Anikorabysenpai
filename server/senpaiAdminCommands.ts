import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';
import type {
  SenpaiAdminCommandAction,
  SenpaiAdminCommandResponse,
  SenpaiPendingConfirmation,
} from '../src/types/senpaiManager.ts';
import { getSenpaiRuntimeConfig } from './senpaiConfig.ts';
import {
  getCompleteMergedWatchCatalogue,
  getSenpaiActivityHistory,
  getSenpaiManagerDashboardSnapshot,
  recordSenpaiActivity,
  runSenpaiCatalogueScan,
  runSenpaiSafeAutoRepairs,
  undoSenpaiRepair,
} from './senpaiManager.ts';
import {
  adminDeleteManualEpisode,
  getWatchStateForSenpaiInspection,
  runWatchDiscoverySync,
} from './watchScheduler.ts';

interface StoredPendingConfirmation {
  confirmation: SenpaiPendingConfirmation;
  adminEmail: string;
  originalCommand: string;
}

const pendingConfirmations = new Map<string, StoredPendingConfirmation>();
const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

function pruneExpiredConfirmations(): void {
  const now = Date.now();
  for (const [id, item] of pendingConfirmations.entries()) {
    if (Date.parse(item.confirmation.expiresAt) <= now) {
      pendingConfirmations.delete(id);
    }
  }
}

function makeConfirmId(): string {
  return `conf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function createPendingConfirmation(
  input: Omit<SenpaiPendingConfirmation, 'id' | 'createdAt' | 'expiresAt'>,
  adminEmail: string,
  originalCommand: string
): SenpaiPendingConfirmation {
  pruneExpiredConfirmations();
  const now = Date.now();
  const confirmation: SenpaiPendingConfirmation = {
    ...input,
    id: makeConfirmId(),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CONFIRMATION_TTL_MS).toISOString(),
  };
  pendingConfirmations.set(confirmation.id, {
    confirmation,
    adminEmail,
    originalCommand,
  });
  return confirmation;
}

// ============================================================================
// REAL BACKEND TOOL EXECUTORS (NEVER SIMULATED)
// ============================================================================

async function execScanCatalogue(args: {
  autoRepairSafe?: boolean;
  recheckBroken?: boolean;
}): Promise<{ action: SenpaiAdminCommandAction; data: Record<string, unknown> }> {
  const out = await runSenpaiCatalogueScan({
    trigger: 'manual',
    autoRepairSafe: Boolean(args.autoRepairSafe),
    recheckBroken: Boolean(args.recheckBroken),
    useAiBriefing: false,
  });
  const s = out.report.catalogueStats;
  const c = out.report.summaryCounts;
  const summary =
    `Scanned ${s.totalEpisodes} episodes across ${s.totalAnime} anime (${s.totalSeasons} seasons). ` +
    `Playable: ${s.playableEpisodes} · Missing gaps: ${c.missingEpisodesIdentified} · ` +
    `Duplicates: ${c.duplicateReferencesDetected} · Broken: ${c.brokenVideosNeedingAttention} · ` +
    `Auto-fixed: ${out.repairsExecuted.length}.`;

  return {
    action: {
      tool: 'scan_catalogue',
      label: 'Catalogue Scan',
      status: 'executed',
      summary,
      affectedCount: s.totalEpisodes,
    },
    data: {
      healthScore: out.dashboard.healthScore,
      catalogueStats: s,
      summaryCounts: c,
      repairsExecuted: out.repairsExecuted.map((r) => ({
        id: r.id,
        actionType: r.actionType,
        summary: r.summary,
        canUndo: r.canUndo,
      })),
    },
  };
}

async function execFindMissingEpisodes(args: {
  animeTitle?: string;
  seasonNumber?: number;
}): Promise<{ action: SenpaiAdminCommandAction; data: Record<string, unknown> }> {
  let dash = getSenpaiManagerDashboardSnapshot();
  if (!dash.lastScanAt) {
    dash = (
      await runSenpaiCatalogueScan({
        trigger: 'manual',
        autoRepairSafe: false,
        recheckBroken: false,
        useAiBriefing: false,
      })
    ).dashboard;
  }

  const titleQ = (args.animeTitle || '').trim().toLowerCase();
  const seasonQ =
    typeof args.seasonNumber === 'number' && Number.isFinite(args.seasonNumber)
      ? Math.floor(args.seasonNumber)
      : null;

  const missing = dash.issues.filter((i) => {
    if (i.category !== 'missing_episode' && i.category !== 'missing_season') return false;
    if (i.disposition === 'not_a_problem') return false;
    if (titleQ && !(i.animeTitle || '').toLowerCase().includes(titleQ)) return false;
    if (seasonQ !== null && i.seasonNumber !== seasonQ) return false;
    return true;
  });

  const partialNotAProblem = dash.issues.filter(
    (i) => i.category === 'missing_episode' && i.disposition === 'not_a_problem'
  ).length;

  const first = missing[0];
  return {
    action: {
      tool: 'find_missing_episodes',
      label: 'Missing Episodes Inspection',
      status: 'executed',
      summary:
        missing.length === 0
          ? `No confirmed missing episode gaps found${titleQ ? ` for "${args.animeTitle}"` : ''} (${partialNotAProblem} partial/unlicensed season(s) cleanly excluded).`
          : `Found ${missing.length} confirmed missing-episode gap(s). Top: ${first.title}`,
      affectedCount: missing.length,
      anilistId: first?.anilistId,
      animeTitle: first?.animeTitle,
      seasonNumber: first?.seasonNumber,
    },
    data: {
      totalConfirmedGaps: missing.length,
      partialUnlicensedNotAProblem: partialNotAProblem,
      items: missing.slice(0, 12).map((i) => ({
        id: i.id,
        animeTitle: i.animeTitle,
        anilistId: i.anilistId,
        seasonNumber: i.seasonNumber,
        providerName: i.providerName,
        language: i.language,
        title: i.title,
        description: i.description,
      })),
    },
  };
}

async function execFindDuplicates(): Promise<{
  action: SenpaiAdminCommandAction;
  data: Record<string, unknown>;
}> {
  const scanOut = await runSenpaiCatalogueScan({
    trigger: 'manual',
    autoRepairSafe: false,
    recheckBroken: false,
    useAiBriefing: false,
  });
  const dups = scanOut.dashboard.issues.filter(
    (i) =>
      (i.category === 'duplicate_video_id' || i.category === 'duplicate_episode_slot') &&
      i.disposition !== 'not_a_problem' &&
      i.disposition !== 'automatically_fixed'
  );
  const first = dups[0];
  return {
    action: {
      tool: 'find_duplicate_videos',
      label: 'Duplicate Detection',
      status: 'executed',
      summary:
        dups.length === 0
          ? 'No duplicate YouTube video IDs or duplicate episode slots detected.'
          : `Detected ${dups.length} duplicate entry issue(s). Top: ${first.title}`,
      affectedCount: dups.length,
      anilistId: first?.anilistId,
      animeTitle: first?.animeTitle,
      seasonNumber: first?.seasonNumber,
    },
    data: {
      totalDuplicates: dups.length,
      safeAutoRepairableCount: dups.filter((d) => d.safeAutoRepairable).length,
      items: dups.slice(0, 12).map((d) => ({
        category: d.category,
        title: d.title,
        description: d.description,
        safeAutoRepairable: d.safeAutoRepairable,
        animeTitle: d.animeTitle,
        seasonNumber: d.seasonNumber,
      })),
    },
  };
}

async function execFixSafeIssues(args: {
  scope?: 'all' | 'duplicates' | 'ordering' | 'metadata' | 'season' | 'reconcile';
  includeRecheckUnavailable?: boolean;
  includeRetryFailedSync?: boolean;
  seasonNote?: string;
}): Promise<{ action: SenpaiAdminCommandAction; data: Record<string, unknown> }> {
  const scope = args.scope || 'all';
  const result = await runSenpaiSafeAutoRepairs({
    triggeredBy: 'admin_auto_repair',
    scope,
    includeRecheckUnavailable: Boolean(args.includeRecheckUnavailable),
    includeRetryFailedSync: Boolean(args.includeRetryFailedSync),
  });
  const scanOut = await runSenpaiCatalogueScan({
    trigger: 'manual',
    autoRepairSafe: false,
    recheckBroken: false,
    useAiBriefing: false,
  });

  const primary = result.repairsExecuted[0];
  const labelMap: Record<string, string> = {
    all: 'Safe Auto-Repair',
    duplicates: 'Duplicate Cleanup',
    ordering: 'Episode Sequence Ordering',
    metadata: 'Metadata & Thumbnail Repair',
    season: 'Season Assignment Fix',
    reconcile: 'Hybrid Queue Reconciliation',
  };

  return {
    action: {
      tool: 'fix_safe_issues',
      label: labelMap[scope] || 'Safe Auto-Repair',
      status: 'executed',
      summary:
        result.repairsExecuted.length === 0
          ? `Catalogue is already clean for scope "${scope}" — no safe repairs were needed.${args.seasonNote ? ` (${args.seasonNote})` : ''}`
          : `Completed ${result.repairsExecuted.length} safe repair(s): ${result.repairsExecuted.map((r) => r.summary).join(' ')}`,
      repairId: primary?.canUndo ? primary.id : undefined,
      canUndo: primary?.canUndo === true,
      anilistId: primary?.anilistId,
      animeTitle: primary?.animeTitle,
      seasonNumber: primary?.seasonNumber,
      affectedCount: result.repairsExecuted.length,
    },
    data: {
      scope,
      repairsExecuted: result.repairsExecuted.map((r) => ({
        id: r.id,
        actionType: r.actionType,
        summary: r.summary,
        canUndo: r.canUndo,
      })),
      recoveredEpisodesCount: result.recoveredEpisodes.length,
      healthScoreAfter: scanOut.dashboard.healthScore,
      remainingApprovalItems: scanOut.dashboard.counts.needsAdminApproval,
    },
  };
}

async function execCheckProviderUploads(args: {
  providerName?: string;
  triggerSync?: boolean;
}): Promise<{ action: SenpaiAdminCommandAction; data: Record<string, unknown> }> {
  const watchState = getWatchStateForSenpaiInspection();
  const { playableEpisodes } = getCompleteMergedWatchCatalogue();
  const q = (args.providerName || '').trim().toLowerCase();

  const matchedDistributors = q
    ? watchState.distributors.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          d.id.toLowerCase().includes(q) ||
          (d.channelHandle || '').toLowerCase().includes(q)
      )
    : watchState.distributors.filter((d) => d.enabled);

  let syncJobSummary: Record<string, unknown> | null = null;
  if (args.triggerSync) {
    const targetDist = matchedDistributors.length === 1 ? matchedDistributors[0].id : undefined;
    const job = await runWatchDiscoverySync({
      trigger: 'manual',
      mode: 'incremental',
      distributorId: targetDist,
    });
    syncJobSummary = {
      id: job.id,
      status: job.status,
      videosScanned: job.videosScanned,
      autoPublished: job.autoPublishedCount,
      queuedForReview: job.queuedForReviewCount,
      errors: job.errors.slice(0, 3),
    };
  }

  const latestState = getWatchStateForSenpaiInspection();
  const providerStats = matchedDistributors.map((dist) => {
    const eps = playableEpisodes.filter((e) => e.providerId === dist.id);
    const animeCount = new Set(eps.map((e) => e.seriesRootId ?? e.anilistId)).size;
    const cursor = latestState.syncCursors.find((c) => c.providerId === dist.id);
    const latestEp = [...eps].sort(
      (a, b) => Date.parse(b.publishedAt || '') - Date.parse(a.publishedAt || '')
    )[0];
    return {
      providerId: dist.id,
      providerName: dist.name,
      playableEpisodes: eps.length,
      animeSeries: animeCount,
      syncStatus: cursor?.status || 'idle',
      lastSyncedAt: cursor?.lastSyncedAt || null,
      pagesFetched: cursor?.pagesFetched ?? 0,
      hasMorePages: Boolean(cursor?.nextPageToken),
      latestEpisode: latestEp
        ? `${latestEp.animeTitle} S${latestEp.seasonNumber} E${latestEp.episodeNumber} (${latestEp.language})`
        : null,
    };
  });

  const targetLabel =
    matchedDistributors.length === 1 ? matchedDistributors[0].name : 'All Official Providers';
  const totalProviderEps = providerStats.reduce((sum, p) => sum + p.playableEpisodes, 0);
  const summary = syncJobSummary
    ? `Checked ${targetLabel}: sync ${String(syncJobSummary.status)} (${String(syncJobSummary.videosScanned)} videos scanned, ${String(syncJobSummary.autoPublished)} auto-published). ${totalProviderEps} playable episodes live.`
    : `${targetLabel}: ${totalProviderEps} playable episodes across ${providerStats.length} distributor(s).`;

  return {
    action: {
      tool: 'check_provider_uploads',
      label: `${targetLabel} Uploads`,
      status: 'executed',
      summary,
      affectedCount: totalProviderEps,
    },
    data: {
      providerStats,
      syncJob: syncJobSummary,
      lastGlobalSyncAt: latestState.lastSyncAt,
    },
  };
}

async function execFindBrokenLinks(args: {
  recheckLive?: boolean;
}): Promise<{ action: SenpaiAdminCommandAction; data: Record<string, unknown> }> {
  const scanOut = await runSenpaiCatalogueScan({
    trigger: 'manual',
    autoRepairSafe: Boolean(args.recheckLive),
    recheckBroken: Boolean(args.recheckLive),
    useAiBriefing: false,
  });
  const broken = scanOut.dashboard.issues.filter(
    (i) =>
      (i.category === 'broken_video' ||
        i.category === 'embed_disabled' ||
        i.category === 'watch_app_error') &&
      i.disposition !== 'automatically_fixed' &&
      i.disposition !== 'not_a_problem'
  );
  const first = broken[0];
  return {
    action: {
      tool: 'find_broken_links',
      label: 'Broken Links & Playback Check',
      status: 'executed',
      summary:
        broken.length === 0
          ? 'No broken YouTube links, disabled embeds, or unresolved Watch playback errors found.'
          : `Found ${broken.length} broken/playback issue(s). Top: ${first.title}`,
      affectedCount: broken.length,
      anilistId: first?.anilistId,
      animeTitle: first?.animeTitle,
      seasonNumber: first?.seasonNumber,
    },
    data: {
      totalBrokenOrErrors: broken.length,
      recheckedLive: Boolean(args.recheckLive),
      items: broken.slice(0, 12).map((b) => ({
        category: b.category,
        title: b.title,
        description: b.description,
        youtubeVideoId: b.youtubeVideoId,
        animeTitle: b.animeTitle,
        seasonNumber: b.seasonNumber,
        episodeNumber: b.episodeNumber,
      })),
    },
  };
}

async function execShowRecentDiscoveries(args: {
  limit?: number;
}): Promise<{ action: SenpaiAdminCommandAction; data: Record<string, unknown> }> {
  const limit = Math.max(1, Math.min(20, Math.floor(args.limit || 10)));
  const { playableEpisodes } = getCompleteMergedWatchCatalogue();
  const watchState = getWatchStateForSenpaiInspection();

  const sortedEps = [...playableEpisodes].sort(
    (a, b) =>
      (Date.parse(b.publishedAt || b.lastVerifiedAt || '') || 0) -
      (Date.parse(a.publishedAt || a.lastVerifiedAt || '') || 0)
  );

  const uniqueRecentAnime: Array<{
    anilistId: number;
    animeTitle: string;
    latestSeason: number;
    latestEpisode: number;
    language: string;
    providerName: string;
    publishedAt: string | null;
  }> = [];
  const seenAnime = new Set<number>();

  for (const ep of sortedEps) {
    const key = ep.seriesRootId ?? ep.anilistId;
    if (seenAnime.has(key)) continue;
    seenAnime.add(key);
    uniqueRecentAnime.push({
      anilistId: key,
      animeTitle: ep.animeTitle,
      latestSeason: ep.seasonNumber,
      latestEpisode: ep.episodeNumber,
      language: ep.language,
      providerName: ep.providerName,
      publishedAt: ep.publishedAt || ep.lastVerifiedAt || null,
    });
    if (uniqueRecentAnime.length >= limit) break;
  }

  const pendingReviewCount = watchState.discoveries.filter(
    (d) => d.decision === 'pending_review'
  ).length;
  const top = uniqueRecentAnime[0];

  return {
    action: {
      tool: 'show_recent_discoveries',
      label: 'Recently Discovered Anime',
      status: 'executed',
      summary: top
        ? `Showing ${uniqueRecentAnime.length} most recent anime releases (latest: ${top.animeTitle} S${top.latestSeason} E${top.latestEpisode} via ${top.providerName}). Pending review queue: ${pendingReviewCount}.`
        : 'No verified anime episodes found in the catalogue yet.',
      affectedCount: uniqueRecentAnime.length,
      anilistId: top?.anilistId,
      animeTitle: top?.animeTitle,
      seasonNumber: top?.latestSeason,
    },
    data: {
      recentAnime: uniqueRecentAnime,
      pendingReviewQueueCount: pendingReviewCount,
    },
  };
}

async function execGetSystemReport(): Promise<{
  action: SenpaiAdminCommandAction;
  data: Record<string, unknown>;
}> {
  let dash = getSenpaiManagerDashboardSnapshot();
  if (!dash.latestReport) {
    dash = (
      await runSenpaiCatalogueScan({
        trigger: 'manual',
        autoRepairSafe: false,
        recheckBroken: false,
        useAiBriefing: false,
      })
    ).dashboard;
  }
  const rep = dash.latestReport;
  const summary = rep
    ? `Health ${dash.healthScore}% · ${rep.catalogueStats.playableEpisodes} playable episodes across ${rep.catalogueStats.totalAnime} anime · ${dash.counts.needsAdminApproval} need approval · ${rep.summaryCounts.brokenVideosNeedingAttention} broken · ${dash.unreadNotificationCount} unread alert(s).`
    : `Health ${dash.healthScore}% · ${dash.counts.needsAdminApproval} item(s) need approval.`;

  return {
    action: {
      tool: 'get_system_report',
      label: "Today's System Report",
      status: 'executed',
      summary,
      affectedCount: rep?.catalogueStats.playableEpisodes ?? 0,
    },
    data: {
      healthScore: dash.healthScore,
      lastScanAt: dash.lastScanAt,
      unreadNotifications: dash.unreadNotificationCount,
      urgentNotifications: dash.urgentNotificationCount,
      counts: dash.counts,
      latestReport: rep
        ? {
            createdAt: rep.createdAt,
            catalogueStats: rep.catalogueStats,
            summaryCounts: rep.summaryCounts,
            aiBriefing: rep.aiBriefing,
          }
        : null,
    },
  };
}

function execGetActivityHistory(args: { limit?: number }): {
  action: SenpaiAdminCommandAction;
  data: Record<string, unknown>;
} {
  const items = getSenpaiActivityHistory(Math.min(20, Math.max(1, args.limit || 10)));
  return {
    action: {
      tool: 'get_activity_history',
      label: 'Recent Activity',
      status: 'executed',
      summary:
        items.length === 0
          ? 'No SENPAI activity recorded yet.'
          : `Loaded ${items.length} recent activity event(s). Latest: ${items[0].title}`,
      affectedCount: items.length,
    },
    data: {
      entries: items.map((a) => ({
        timestamp: a.timestamp,
        kind: a.kind,
        status: a.status,
        title: a.title,
        details: a.details,
        canUndo: a.canUndo,
        undone: a.undone,
        repairId: a.repairId,
      })),
    },
  };
}

// ============================================================================
// DESTRUCTIVE / RISKY INTENT SAFETY DETECTOR
// ============================================================================

function detectRiskyDestructiveCommand(
  command: string,
  adminEmail: string
): SenpaiPendingConfirmation | null {
  const lower = command.toLowerCase();

  // 1. Delete / remove / wipe episodes or anime
  if (
    /\b(delete|remove|wipe|purge|clear\s+all|drop)\b/.test(lower) &&
    !/\bduplicate/i.test(lower)
  ) {
    const { rawManualEpisodes } = getCompleteMergedWatchCatalogue();
    // Try to locate a specific manual episode if mentioned by title or ID
    const matchedManual = rawManualEpisodes.find(
      (ep) =>
        lower.includes(ep.id.toLowerCase()) ||
        lower.includes(ep.youtubeVideoId.toLowerCase()) ||
        (ep.animeTitle.length >= 4 && lower.includes(ep.animeTitle.toLowerCase()))
    );

    if (matchedManual && /\b(ep|episode)\s*#?\s*(\d+)/i.test(lower)) {
      const epNumMatch = lower.match(/\b(?:ep|episode)\s*#?\s*(\d+)/i);
      const targetEpNum = epNumMatch ? Number(epNumMatch[1]) : matchedManual.episodeNumber;
      const exactEp =
        rawManualEpisodes.find(
          (e) =>
            e.animeTitle.toLowerCase() === matchedManual.animeTitle.toLowerCase() &&
            e.episodeNumber === targetEpNum
        ) || matchedManual;

      return createPendingConfirmation(
        {
          actionType: 'delete_episode',
          title: `Confirm deletion of ${exactEp.animeTitle} S${exactEp.seasonNumber} E${exactEp.episodeNumber}`,
          description: `You asked to delete manual episode "${exactEp.episodeTitle}" (${exactEp.youtubeVideoId}). SENPAI never deletes episode records without explicit admin confirmation.`,
          riskLevel: 'high',
          anilistId: exactEp.seriesRootId ?? exactEp.anilistId,
          animeTitle: exactEp.animeTitle,
          seasonNumber: exactEp.seasonNumber,
          episodeNumber: exactEp.episodeNumber,
          episodeId: exactEp.id,
        },
        adminEmail,
        command
      );
    }

    return createPendingConfirmation(
      {
        actionType: 'bulk_destructive',
        title: 'Confirm destructive removal request',
        description:
          'SENPAI never deletes verified episodes or clears catalogue data automatically. Please review and confirm — for safety, bulk deletion is blocked and must be performed per episode inside Manage Episodes.',
        riskLevel: 'high',
        anilistId: matchedManual?.seriesRootId ?? matchedManual?.anilistId,
        animeTitle: matchedManual?.animeTitle,
      },
      adminEmail,
      command
    );
  }

  // 2. Replace working video URL or override admin-locked records
  if (
    /\b(replace|overwrite|override)\b/.test(lower) &&
    /\b(url|link|video|locked|admin[\s-]?lock|manual)\b/.test(lower)
  ) {
    return createPendingConfirmation(
      {
        actionType: lower.includes('lock') ? 'override_admin_locked' : 'replace_video_url',
        title: 'Confirm video link replacement / lock override',
        description:
          'SENPAI protects working official YouTube links and admin-locked episodes from automatic overwrites. Confirm if you want to open Manage Episodes to perform this verified edit safely.',
        riskLevel: 'high',
      },
      adminEmail,
      command
    );
  }

  // 3. Full historical backfill sync (high quota impact)
  if (/\b(full\s+backfill|resync\s+all\s+history|sync\s+entire\s+history)\b/.test(lower)) {
    return createPendingConfirmation(
      {
        actionType: 'full_backfill_sync',
        title: 'Confirm full historical YouTube backfill sync',
        description:
          'A full backfill scans multiple historical YouTube pages across distributors and consumes additional API quota. Confirm to proceed.',
        riskLevel: 'medium',
      },
      adminEmail,
      command
    );
  }

  return null;
}

// ============================================================================
// DETERMINISTIC INTENT ROUTER (Fast-path + Gemini Fallback)
// ============================================================================

async function runDeterministicAdminCommand(
  command: string,
  adminEmail: string
): Promise<{
  reply: string;
  actionsExecuted: SenpaiAdminCommandAction[];
  pendingConfirmation: SenpaiPendingConfirmation | null;
}> {
  const lower = command.toLowerCase();
  const actions: SenpaiAdminCommandAction[] = [];

  if (/\b(undo|revert|rollback)\b/.test(lower)) {
    const dash = getSenpaiManagerDashboardSnapshot();
    const targetRepair = dash.repairs.find((r) => r.canUndo && !r.undone);
    if (!targetRepair) {
      return {
        reply: 'There are currently no active reversible SENPAI repairs left to undo.',
        actionsExecuted: [],
        pendingConfirmation: null,
      };
    }
    const conf = createPendingConfirmation(
      {
        actionType: 'undo_repair',
        title: `Confirm Undo: ${targetRepair.actionType.replace(/_/g, ' ')}`,
        description: `Restore previous catalogue state for repair "${targetRepair.summary}"?`,
        riskLevel: 'medium',
        repairId: targetRepair.id,
        anilistId: targetRepair.anilistId,
        animeTitle: targetRepair.animeTitle,
        seasonNumber: targetRepair.seasonNumber,
      },
      adminEmail,
      command
    );
    actions.push({
      tool: 'undo_repair',
      label: 'Undo Repair (Confirmation Required)',
      status: 'needs_confirmation',
      summary: conf.description,
      repairId: targetRepair.id,
    });
    return {
      reply: `I found the latest reversible repair ("${targetRepair.summary}"). Please confirm below before I restore its previous state.`,
      actionsExecuted: actions,
      pendingConfirmation: conf,
    };
  }

  if (/\b(fix|repair|clean|deduplicate|resolve)\b/.test(lower) && /\bduplicate\b/.test(lower)) {
    const out = await execFixSafeIssues({ scope: 'duplicates' });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(organize|sort|order|reorder|renumber)\b/.test(lower)) {
    const seasonMatch = lower.match(/\bseason\s*(\d+)\b/);
    const out = await execFixSafeIssues({
      scope: 'ordering',
      seasonNote: seasonMatch ? `Season ${seasonMatch[1]} checked in strict numerical order` : undefined,
    });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(fix|repair)\b/.test(lower) && /\b(safe|all|auto|problem|issue|metadata|thumbnail)\b/.test(lower)) {
    const out = await execFixSafeIssues({ scope: 'all', includeRecheckUnavailable: false });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(missing|gap|incomplete)\b/.test(lower)) {
    const seasonMatch = lower.match(/\bseason\s*(\d+)\b/);
    const out = await execFindMissingEpisodes({
      seasonNumber: seasonMatch ? Number(seasonMatch[1]) : undefined,
    });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(duplicate|duplicates|dup)\b/.test(lower)) {
    const out = await execFindDuplicates();
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(broken|unavailable|embed|dead|error|failing)\b/.test(lower)) {
    const out = await execFindBrokenLinks({ recheckLive: /\b(recheck|verify|live)\b/.test(lower) });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(muse\s+india|ani-?one\s+india|muse\s+asia|ani-?one\s+asia|gundam|youtube|upload|sync|update)\b/.test(lower)) {
    const providerMatch =
      lower.match(/muse\s+india|ani-?one\s+india|muse\s+asia|ani-?one\s+asia|gundaminfo/i)?.[0] ||
      undefined;
    const triggerSync = /\b(sync|refresh|fetch|update|check\s+for\s+new)\b/.test(lower);
    const out = await execCheckProviderUploads({
      providerName: providerMatch,
      triggerSync,
    });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(recent|newest|latest|discovered)\b/.test(lower) && !/\bactivity\b/.test(lower)) {
    const out = await execShowRecentDiscoveries({ limit: 8 });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(activity|history|log|audit)\b/.test(lower)) {
    const out = execGetActivityHistory({ limit: 10 });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  if (/\b(scan|inspect|audit|check\s+the\s+entire|check\s+catalogue)\b/.test(lower)) {
    const out = await execScanCatalogue({ autoRepairSafe: false, recheckBroken: false });
    actions.push(out.action);
    return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
  }

  // Default: System report
  const out = await execGetSystemReport();
  actions.push(out.action);
  return { reply: out.action.summary, actionsExecuted: actions, pendingConfirmation: null };
}

// ============================================================================
// GEMINI FUNCTION-CALLING ADMIN COMMAND ENGINE
// ============================================================================

const ADMIN_TOOLS: FunctionDeclaration[] = [
  {
    name: 'scan_catalogue',
    description:
      'Runs a real live catalogue health scan across all ANIKORA WATCH anime, seasons, episodes, thumbnails, duplicates, sync cursors, and Watch errors.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        autoRepairSafe: {
          type: Type.BOOLEAN,
          description: 'Set true ONLY if the admin explicitly asked to scan AND fix safe issues.',
        },
        recheckBroken: {
          type: Type.BOOLEAN,
          description: 'Set true if the admin asked to live re-verify unavailable YouTube videos.',
        },
      },
    },
  },
  {
    name: 'find_missing_episodes',
    description:
      'Returns confirmed missing episode sequence gaps and expected-count shortfalls in ANIKORA WATCH.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        animeTitle: { type: Type.STRING, description: 'Optional anime title filter.' },
        seasonNumber: { type: Type.INTEGER, description: 'Optional season number filter.' },
      },
    },
  },
  {
    name: 'find_duplicate_videos',
    description:
      'Scans and lists duplicate YouTube video IDs and duplicate episode slots in the catalogue.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'fix_safe_issues',
    description:
      'Executes real safe automatic repairs (deduplicating duplicate video references, numerical ordering, missing thumbnails/metadata, confident non-locked season fixes, hybrid queue reconciliation) with full Undo snapshots.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scope: {
          type: Type.STRING,
          description:
            'One of: all, duplicates, ordering, metadata, season, reconcile. Default all.',
        },
        includeRecheckUnavailable: { type: Type.BOOLEAN },
        includeRetryFailedSync: { type: Type.BOOLEAN },
      },
    },
  },
  {
    name: 'check_provider_uploads',
    description:
      'Checks real synced uploads, sync cursor status, and latest episodes for official YouTube providers like Muse India or Ani-One India. Can trigger an incremental sync when requested.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        providerName: {
          type: Type.STRING,
          description: 'Optional provider name such as "Muse India" or "Ani-One India".',
        },
        triggerSync: {
          type: Type.BOOLEAN,
          description: 'Set true if the admin asked to check for new updates or sync now.',
        },
      },
    },
  },
  {
    name: 'find_broken_links',
    description:
      'Lists broken/unavailable YouTube videos, embed-disabled videos, and unresolved Watch playback errors.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recheckLive: { type: Type.BOOLEAN },
      },
    },
  },
  {
    name: 'show_recent_discoveries',
    description: 'Lists recently discovered and published anime and episodes in ANIKORA WATCH.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.INTEGER },
      },
    },
  },
  {
    name: 'get_system_report',
    description:
      "Returns today's live ANIKORA CATALOGUE REPORT including health score, episode counts, issues needing approval, and unread alerts.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'get_activity_history',
    description:
      'Returns recent SENPAI activity history including commands, automatic scans, repairs, and undos.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.INTEGER },
      },
    },
  },
  {
    name: 'request_admin_confirmation',
    description:
      'Call this whenever the admin requests a destructive, risky, or ambiguous action (deleting episodes, replacing working URLs, overriding admin-locked records, running full backfill, or undoing a repair). Never execute destructive actions directly.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        actionType: {
          type: Type.STRING,
          description:
            'One of: delete_episode, replace_video_url, override_admin_locked, full_backfill_sync, undo_repair, bulk_destructive.',
        },
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        riskLevel: { type: Type.STRING, description: 'medium or high' },
      },
      required: ['actionType', 'title', 'description'],
    },
  },
];

export async function executeSenpaiAdminCommand(input: {
  command: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  adminEmail: string;
}): Promise<SenpaiAdminCommandResponse> {
  const cleanCommand = input.command.trim().slice(0, 600);
  if (!cleanCommand) {
    throw new Error('Command cannot be empty.');
  }

  // Always enforce hard destructive guard BEFORE calling any AI model
  const riskyConfirmation = detectRiskyDestructiveCommand(cleanCommand, input.adminEmail);
  if (riskyConfirmation) {
    recordSenpaiActivity({
      kind: 'admin_command',
      status: 'warning',
      actor: input.adminEmail,
      title: `Confirmation required for admin command`,
      details: `"${cleanCommand}" paused pending explicit admin approval (${riskyConfirmation.actionType}).`,
      anilistId: riskyConfirmation.anilistId,
      animeTitle: riskyConfirmation.animeTitle,
      seasonNumber: riskyConfirmation.seasonNumber,
      episodeNumber: riskyConfirmation.episodeNumber,
    });
    return {
      reply:
        `Before I proceed, this action requires your explicit confirmation: ${riskyConfirmation.description}`,
      model: null,
      actionsExecuted: [
        {
          tool: 'safety_guard',
          label: 'Confirmation Required',
          status: 'needs_confirmation',
          summary: riskyConfirmation.title,
          anilistId: riskyConfirmation.anilistId,
          animeTitle: riskyConfirmation.animeTitle,
          seasonNumber: riskyConfirmation.seasonNumber,
        },
      ],
      pendingConfirmation: riskyConfirmation,
      dashboard: getSenpaiManagerDashboardSnapshot(),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const actionsExecuted: SenpaiAdminCommandAction[] = [];
  let pendingConfirmation: SenpaiPendingConfirmation | null = null;
  let usedModel: string | null = null;
  let finalReply = '';

  if (apiKey) {
    try {
      const cfg = getSenpaiRuntimeConfig();
      const model = cfg.activeModel || 'gemini-4-hydrogen';
      usedModel = model;
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const systemInstruction =
        'You are SENPAI, the live administrative AI manager of ANIKORA WATCH. ' +
        'You MUST call the provided backend functions to inspect or repair the catalogue — NEVER invent, guess, or simulate action results. ' +
        'For safe requests (scanning, finding missing episodes, checking duplicates, fixing safe problems, ordering episodes, checking Muse India or Ani-One India uploads, showing recent discoveries, system reports, activity logs), call the matching tool immediately. ' +
        'For destructive or risky requests (deleting episodes, replacing working YouTube URLs, overriding admin locks, full backfill, undo), ALWAYS call request_admin_confirmation instead of executing directly. ' +
        'After tools return real JSON data, write a crisp, factual 2–5 sentence admin summary citing only the real numbers and titles returned by the tools.';

      const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
      for (const h of (input.history || []).slice(-6)) {
        contents.push({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content.slice(0, 600) }],
        });
      }
      contents.push({ role: 'user', parts: [{ text: cleanCommand }] });

      for (let round = 0; round < 3; round++) {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            temperature: 0.15,
            maxOutputTokens: 450,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            tools: [{ functionDeclarations: ADMIN_TOOLS }],
          },
        });

        const calls = response.functionCalls || [];
        if (calls.length === 0) {
          finalReply = (response.text || '').trim();
          break;
        }

        const modelParts: Array<Record<string, unknown>> = [];
        const responseParts: Array<Record<string, unknown>> = [];

        for (const call of calls) {
          const name = call.name || '';
          const args = (call.args || {}) as Record<string, unknown>;
          modelParts.push({ functionCall: { name, args } });

          let toolResult: Record<string, unknown> = {};
          try {
            if (name === 'scan_catalogue') {
              const out = await execScanCatalogue({
                autoRepairSafe: Boolean(args.autoRepairSafe),
                recheckBroken: Boolean(args.recheckBroken),
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'find_missing_episodes') {
              const out = await execFindMissingEpisodes({
                animeTitle: typeof args.animeTitle === 'string' ? args.animeTitle : undefined,
                seasonNumber: typeof args.seasonNumber === 'number' ? args.seasonNumber : undefined,
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'find_duplicate_videos') {
              const out = await execFindDuplicates();
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'fix_safe_issues') {
              const rawScope = typeof args.scope === 'string' ? args.scope : 'all';
              const scope =
                rawScope === 'duplicates' ||
                rawScope === 'ordering' ||
                rawScope === 'metadata' ||
                rawScope === 'season' ||
                rawScope === 'reconcile'
                  ? rawScope
                  : 'all';
              const out = await execFixSafeIssues({
                scope,
                includeRecheckUnavailable: Boolean(args.includeRecheckUnavailable),
                includeRetryFailedSync: Boolean(args.includeRetryFailedSync),
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'check_provider_uploads') {
              const out = await execCheckProviderUploads({
                providerName:
                  typeof args.providerName === 'string' ? args.providerName : undefined,
                triggerSync: Boolean(args.triggerSync),
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'find_broken_links') {
              const out = await execFindBrokenLinks({
                recheckLive: Boolean(args.recheckLive),
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'show_recent_discoveries') {
              const out = await execShowRecentDiscoveries({
                limit: typeof args.limit === 'number' ? args.limit : 8,
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'get_system_report') {
              const out = await execGetSystemReport();
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'get_activity_history') {
              const out = execGetActivityHistory({
                limit: typeof args.limit === 'number' ? args.limit : 10,
              });
              actionsExecuted.push(out.action);
              toolResult = out.data;
            } else if (name === 'request_admin_confirmation') {
              const actionTypeRaw = String(args.actionType || 'bulk_destructive');
              const actionType: SenpaiPendingConfirmation['actionType'] =
                actionTypeRaw === 'delete_episode' ||
                actionTypeRaw === 'replace_video_url' ||
                actionTypeRaw === 'override_admin_locked' ||
                actionTypeRaw === 'full_backfill_sync' ||
                actionTypeRaw === 'undo_repair'
                  ? actionTypeRaw
                  : 'bulk_destructive';
              pendingConfirmation = createPendingConfirmation(
                {
                  actionType,
                  title: String(args.title || 'Admin confirmation required').slice(0, 140),
                  description: String(
                    args.description || 'Please confirm before SENPAI performs this action.'
                  ).slice(0, 360),
                  riskLevel: args.riskLevel === 'medium' ? 'medium' : 'high',
                },
                input.adminEmail,
                cleanCommand
              );
              actionsExecuted.push({
                tool: 'request_admin_confirmation',
                label: 'Confirmation Required',
                status: 'needs_confirmation',
                summary: pendingConfirmation.title,
              });
              toolResult = {
                confirmationRequested: true,
                confirmationId: pendingConfirmation.id,
              };
            } else {
              toolResult = { error: `Unknown tool: ${name}` };
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Tool execution error.';
            actionsExecuted.push({
              tool: name,
              label: name.replace(/_/g, ' '),
              status: 'error',
              summary: msg,
            });
            toolResult = { error: msg };
          }

          responseParts.push({
            functionResponse: {
              name,
              response: toolResult,
            },
          });
        }

        contents.push({ role: 'model', parts: modelParts });
        contents.push({ role: 'user', parts: responseParts });
      }
    } catch {
      // Fallback cleanly to deterministic real tool execution below
      usedModel = null;
    }
  }

  // If Gemini wasn't configured, errored, or responded without executing a real backend tool,
  // run the deterministic real backend command router so commands are NEVER merely simulated!
  if (actionsExecuted.length === 0) {
    const det = await runDeterministicAdminCommand(cleanCommand, input.adminEmail);
    actionsExecuted.push(...det.actionsExecuted);
    pendingConfirmation = det.pendingConfirmation;
    if (!finalReply) finalReply = det.reply;
  } else if (!finalReply) {
    finalReply = actionsExecuted.map((a) => a.summary).join(' ');
  }

  const firstAction = actionsExecuted[0];
  recordSenpaiActivity({
    kind: 'admin_command',
    status: firstAction?.status === 'error' ? 'error' : 'success',
    actor: input.adminEmail,
    title: `Command: "${cleanCommand.slice(0, 90)}"`,
    details: firstAction?.summary || finalReply.slice(0, 300),
    anilistId: firstAction?.anilistId,
    animeTitle: firstAction?.animeTitle,
    seasonNumber: firstAction?.seasonNumber,
    repairId: firstAction?.repairId,
    canUndo: firstAction?.canUndo === true,
  });

  return {
    reply: finalReply.slice(0, 1600),
    model: usedModel,
    actionsExecuted,
    pendingConfirmation,
    dashboard: getSenpaiManagerDashboardSnapshot(),
  };
}

export async function confirmSenpaiAdminCommand(input: {
  confirmationId: string;
  approved: boolean;
  adminEmail: string;
}): Promise<SenpaiAdminCommandResponse> {
  pruneExpiredConfirmations();
  const stored = pendingConfirmations.get(input.confirmationId);
  if (!stored) {
    throw new Error('Confirmation request expired or was already processed.');
  }
  pendingConfirmations.delete(input.confirmationId);

  const conf = stored.confirmation;
  if (!input.approved) {
    recordSenpaiActivity({
      kind: 'admin_approved_change',
      status: 'info',
      actor: input.adminEmail,
      title: `Admin cancelled: ${conf.title}`,
      details: 'No catalogue changes were made.',
      anilistId: conf.anilistId,
      animeTitle: conf.animeTitle,
      seasonNumber: conf.seasonNumber,
    });
    return {
      reply: `Cancelled "${conf.title}". No changes were made to the ANIKORA catalogue.`,
      model: null,
      actionsExecuted: [],
      pendingConfirmation: null,
      dashboard: getSenpaiManagerDashboardSnapshot(),
    };
  }

  const actionsExecuted: SenpaiAdminCommandAction[] = [];
  let reply = '';

  if (conf.actionType === 'undo_repair' && conf.repairId) {
    const undone = undoSenpaiRepair(conf.repairId);
    await runSenpaiCatalogueScan({
      trigger: 'manual',
      autoRepairSafe: false,
      recheckBroken: false,
      useAiBriefing: false,
    });
    const summary = `Undid repair ${conf.repairId} and restored ${undone.restoredCount} record(s).`;
    actionsExecuted.push({
      tool: 'undo_repair',
      label: 'Repair Undone',
      status: 'executed',
      summary,
      affectedCount: undone.restoredCount,
    });
    reply = summary;
  } else if (conf.actionType === 'delete_episode' && conf.episodeId) {
    const removed = adminDeleteManualEpisode(conf.episodeId);
    await runSenpaiCatalogueScan({
      trigger: 'manual',
      autoRepairSafe: false,
      recheckBroken: false,
      useAiBriefing: false,
    });
    const summary = removed
      ? `Deleted manual episode ${conf.animeTitle || ''} S${conf.seasonNumber ?? 1} E${conf.episodeNumber ?? ''} as explicitly approved.`
      : 'Episode record was not found in manual storage (bundled/auto episodes cannot be permanently deleted from here).';
    recordSenpaiActivity({
      kind: 'admin_approved_change',
      status: removed ? 'success' : 'warning',
      actor: input.adminEmail,
      title: `Admin confirmed deletion: ${conf.title}`,
      details: summary,
      anilistId: conf.anilistId,
      animeTitle: conf.animeTitle,
      seasonNumber: conf.seasonNumber,
      episodeNumber: conf.episodeNumber,
    });
    actionsExecuted.push({
      tool: 'delete_episode',
      label: 'Manual Episode Deletion',
      status: removed ? 'executed' : 'error',
      summary,
    });
    reply = summary;
  } else if (conf.actionType === 'full_backfill_sync') {
    const job = await runWatchDiscoverySync({
      trigger: 'manual',
      mode: 'full_backfill',
      distributorId: conf.providerId,
    });
    const summary = `Full backfill sync finished (${job.status}): scanned ${job.videosScanned} videos, auto-published ${job.autoPublishedCount}, queued ${job.queuedForReviewCount}.`;
    recordSenpaiActivity({
      kind: 'admin_approved_change',
      status: job.status === 'failed' ? 'error' : 'success',
      actor: input.adminEmail,
      title: 'Admin approved full backfill sync',
      details: summary,
    });
    actionsExecuted.push({
      tool: 'full_backfill_sync',
      label: 'Full Backfill Sync',
      status: job.status === 'failed' ? 'error' : 'executed',
      summary,
      affectedCount: job.videosScanned,
    });
    reply = summary;
  } else {
    // bulk_destructive / replace_video_url / override_admin_locked: safe handoff to Manage Episodes
    const summary =
      'Confirmed acknowledgment. For catalogue safety, editing locked links or removing multiple episodes is performed directly inside Manage Episodes so every video URL stays verified.';
    recordSenpaiActivity({
      kind: 'admin_approved_change',
      status: 'info',
      actor: input.adminEmail,
      title: `Safe handoff to Manage Episodes: ${conf.title}`,
      details: summary,
      anilistId: conf.anilistId,
      animeTitle: conf.animeTitle,
    });
    actionsExecuted.push({
      tool: 'manage_episodes_handoff',
      label: 'Open Manage Episodes',
      status: 'executed',
      summary,
      anilistId: conf.anilistId,
      animeTitle: conf.animeTitle,
      seasonNumber: conf.seasonNumber,
    });
    reply = summary;
  }

  return {
    reply,
    model: null,
    actionsExecuted,
    pendingConfirmation: null,
    dashboard: getSenpaiManagerDashboardSnapshot(),
  };
}
