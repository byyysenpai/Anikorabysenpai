import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Flag,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useWatch } from '../../context/WatchContext';
import {
  adminDecideDiscoveryRecord,
  adminDeleteWatchEpisode,
  adminFetchWatchDashboard,
  adminFetchWatchReports,
  adminRecheckWatchEpisodes,
  adminSaveWatchEpisode,
  adminSaveWatchProvider,
  adminTriggerWatchSync,
  adminUpdateSchedulerConfig,
  adminUpdateWatchReportStatus,
  adminVerifyYouTubeVideos,
} from '../../services/watchCatalogueService';
import {
  DiscoveredVideoRecord,
  DistributorVerificationLevel,
  EpisodeVerificationStatus,
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  isValidYouTubeChannelId,
  WatchAccessType,
  WatchAdminDashboardData,
  WatchEpisodeRecord,
  WatchEpisodeReport,
  WatchLanguageOption,
  WatchProvider,
  YouTubeVerificationResult,
} from '../../types/watch';
import { ManageEpisodesPanel, SelectedAdminAnime } from './ManageEpisodesPanel';
import { SenpaiManagerPanel } from './SenpaiManagerPanel';

type AdminTab =
  | 'senpai_manager'
  | 'manage'
  | 'overview'
  | 'review'
  | 'distributors'
  | 'episodes'
  | 'reports';
type ReviewFilter = 'pending_review' | 'auto_published' | 'rejected' | 'ignored_non_episode';

const LANGUAGES: WatchLanguageOption[] = [
  'Hindi',
  'English',
  'Japanese',
  'Tamil',
  'Telugu',
  'Other',
];

const STATUSES: EpisodeVerificationStatus[] = [
  'verified',
  'available',
  'pending_review',
  'unverified',
  'temporarily_unavailable',
  'unavailable',
  'embed_disabled',
  'region_restricted',
  'removed',
];

const VERIFICATION_LEVELS: { value: DistributorVerificationLevel; label: string }[] = [
  { value: 'discovered', label: '1. Discovered' },
  { value: 'channel_verified', label: '2. Channel Verified' },
  { value: 'rights_verified', label: '3. Rights Verified' },
  { value: 'approved', label: '4. Approved for WATCH' },
];

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Not yet run';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not yet run';
  return d.toLocaleString();
}

export const WatchAdminModal: React.FC = () => {
  const { isPlatformAdmin } = useAuth();
  const { pushToast } = useAniverse();
  const {
    providers,
    episodes,
    refreshCatalogue,
    adminModalOpen,
    setAdminModalOpen,
    adminTargetAnime,
    adminTargetSeason,
    adminRequestedTab,
  } = useWatch();

  const [tab, setTab] = useState<AdminTab>('senpai_manager');
  const [search, setSearch] = useState('');
  const [senpaiUnreadCount, setSenpaiUnreadCount] = useState(0);
  const [manageTargetOverride, setManageTargetOverride] = useState<{
    anime: SelectedAdminAnime;
    seasonNumber?: number;
  } | null>(null);

  // Server Automation Dashboard State
  const [dashboard, setDashboard] = useState<WatchAdminDashboardData | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [recheckingNow, setRecheckingNow] = useState(false);
  const [savingScheduler, setSavingScheduler] = useState(false);

  // Review Queue State
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('pending_review');
  const [reviewEdits, setReviewEdits] = useState<
    Record<
      string,
      {
        anilistId: string;
        animeTitle: string;
        seasonNumber: string;
        episodeNumber: string;
        language: WatchLanguageOption;
      }
    >
  >({});
  const [decidingId, setDecidingId] = useState<string | null>(null);

  // Episode Form State (Single + Bulk)
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkLines, setBulkLines] = useState('');
  const [editingEpisodeId, setEditingEpisodeId] = useState<string | null>(null);
  const [epAnilistId, setEpAnilistId] = useState('');
  const [epAnimeTitle, setEpAnimeTitle] = useState('');
  const [epProviderId, setEpProviderId] = useState(providers[0]?.id ?? 'muse-india');
  const [epSeason, setEpSeason] = useState('1');
  const [epNumber, setEpNumber] = useState('1');
  const [epTitle, setEpTitle] = useState('');
  const [epDescription, setEpDescription] = useState('');
  const [epVideoId, setEpVideoId] = useState('');
  const [epLanguage, setEpLanguage] = useState<WatchLanguageOption>('Hindi');
  const [epSubtitles, setEpSubtitles] = useState('English');
  const [epRegions, setEpRegions] = useState('IN');
  const [epAccessType, setEpAccessType] = useState<WatchAccessType>('free');
  const [epStatus, setEpStatus] = useState<EpisodeVerificationStatus>('verified');
  const [epEmbeddable, setEpEmbeddable] = useState(true);
  const [epPublished, setEpPublished] = useState(true);
  const [savingEpisode, setSavingEpisode] = useState(false);
  const [verifyingSingle, setVerifyingSingle] = useState(false);
  const [singleVerifyResult, setSingleVerifyResult] = useState<YouTubeVerificationResult | null>(
    null
  );

  // Distributor Form State
  const [provId, setProvId] = useState('');
  const [provName, setProvName] = useState('');
  const [provChannelId, setProvChannelId] = useState('');
  const [provHandle, setProvHandle] = useState('');
  const [provUrl, setProvUrl] = useState('');
  const [provWebsite, setProvWebsite] = useState('');
  const [provCategory, setProvCategory] = useState<WatchProvider['category']>('other');
  const [provRegions, setProvRegions] = useState('IN');
  const [provLanguages, setProvLanguages] = useState('Japanese, English');
  const [provLevel, setProvLevel] = useState<DistributorVerificationLevel>('approved');
  const [provRightsVerified, setProvRightsVerified] = useState(true);
  const [provEnabled, setProvEnabled] = useState(true);
  const [provNotes, setProvNotes] = useState('');
  const [savingProvider, setSavingProvider] = useState(false);

  // Reports & Batch Check State
  const [reports, setReports] = useState<WatchEpisodeReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchResults, setBatchResults] = useState<YouTubeVerificationResult[]>([]);
  const [batchHasDataApi, setBatchHasDataApi] = useState<boolean | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoadingDashboard(true);
    try {
      const data = await adminFetchWatchDashboard();
      setDashboard(data);
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to load automation dashboard.', 'error');
    } finally {
      setLoadingDashboard(false);
    }
  }, [pushToast]);

  useEffect(() => {
    if (!adminModalOpen || !isPlatformAdmin) return;
    if (adminRequestedTab) {
      setManageTargetOverride(null);
      setTab(adminRequestedTab);
    } else if (adminTargetAnime) {
      setManageTargetOverride(null);
      setTab('manage');
    }
    void loadDashboard();
  }, [adminModalOpen, isPlatformAdmin, adminTargetAnime, adminRequestedTab, loadDashboard]);

  useEffect(() => {
    if (!adminModalOpen || !isPlatformAdmin || tab !== 'reports') return;
    setLoadingReports(true);
    adminFetchWatchReports()
      .then(setReports)
      .finally(() => setLoadingReports(false));
  }, [adminModalOpen, isPlatformAdmin, tab]);

  const filteredEpisodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...episodes]
      .filter((ep) => {
        if (!q) return true;
        return (
          ep.animeTitle.toLowerCase().includes(q) ||
          ep.episodeTitle.toLowerCase().includes(q) ||
          ep.providerName.toLowerCase().includes(q) ||
          ep.youtubeVideoId.toLowerCase().includes(q) ||
          String(ep.anilistId).includes(q)
        );
      })
      .sort(
        (a, b) =>
          a.animeTitle.localeCompare(b.animeTitle) ||
          a.seasonNumber - b.seasonNumber ||
          a.episodeNumber - b.episodeNumber
      );
  }, [episodes, search]);

  const filteredDiscoveries = useMemo(() => {
    const list = dashboard?.discoveries ?? [];
    return list.filter((d) => {
      if (reviewFilter === 'auto_published') {
        return d.decision === 'auto_published' || d.decision === 'approved';
      }
      return d.decision === reviewFilter;
    });
  }, [dashboard?.discoveries, reviewFilter]);

  const totalUniqueCatalogueAnime = useMemo(
    () => new Set(episodes.map((e) => e.anilistId)).size,
    [episodes]
  );

  if (!adminModalOpen || !isPlatformAdmin) return null;

  const handleRunManualSync = async (
    distributorId?: string,
    mode: 'incremental' | 'full_backfill' | 'resume' = 'incremental'
  ) => {
    setSyncingNow(true);
    try {
      const { job, dashboard: nextDash } = await adminTriggerWatchSync({
        distributorId,
        mode,
      });
      setDashboard(nextDash);
      await refreshCatalogue();
      pushToast(
        `Sync (${mode}) ${job.status}: scanned ${job.videosScanned} videos (${job.pagesFetched ?? 1} pages), published ${job.autoPublishedCount}, queued ${job.queuedForReviewCount} for review.`,
        job.status === 'failed' ? 'error' : 'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Discovery sync failed.', 'error');
    } finally {
      setSyncingNow(false);
    }
  };

  const handleRecheckAvailability = async () => {
    setRecheckingNow(true);
    try {
      const { summary, dashboard: nextDash } = await adminRecheckWatchEpisodes();
      setDashboard(nextDash);
      await refreshCatalogue();
      pushToast(
        `Rechecked ${summary.checked} episodes: ${summary.healthy} healthy, ${summary.flagged} flagged.`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Availability recheck failed.', 'error');
    } finally {
      setRecheckingNow(false);
    }
  };

  const handleUpdateScheduler = async (patch: {
    enabled?: boolean;
    intervalHours?: number;
    autoPublishHighConfidence?: boolean;
    maxVideosPerChannel?: number;
  }) => {
    setSavingScheduler(true);
    try {
      const { dashboard: nextDash } = await adminUpdateSchedulerConfig(patch);
      setDashboard(nextDash);
      pushToast('Scheduler configuration updated.', 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to update scheduler.', 'error');
    } finally {
      setSavingScheduler(false);
    }
  };

  const getReviewEditState = (rec: DiscoveredVideoRecord) => {
    return (
      reviewEdits[rec.id] ?? {
        anilistId: rec.matchedAnilistId ? String(rec.matchedAnilistId) : '',
        animeTitle: rec.matchedAnimeTitle || rec.parsedAnimeQuery || '',
        seasonNumber: String(rec.seasonNumber ?? 1),
        episodeNumber: String(rec.episodeNumber ?? 1),
        language: rec.language,
      }
    );
  };

  const updateReviewEdit = (
    rec: DiscoveredVideoRecord,
    patch: Partial<{
      anilistId: string;
      animeTitle: string;
      seasonNumber: string;
      episodeNumber: string;
      language: WatchLanguageOption;
    }>
  ) => {
    setReviewEdits((prev) => ({
      ...prev,
      [rec.id]: {
        ...getReviewEditState(rec),
        ...patch,
      },
    }));
  };

  const handleDiscoveryDecision = async (
    rec: DiscoveredVideoRecord,
    action: 'approve' | 'reject'
  ) => {
    setDecidingId(rec.id);
    try {
      const edit = getReviewEditState(rec);
      const anilistIdNum = Number(edit.anilistId);
      const seasonNum = Number(edit.seasonNumber) || 1;
      const episodeNum = Number(edit.episodeNumber) || 1;

      if (action === 'approve') {
        if (!Number.isInteger(anilistIdNum) || anilistIdNum < 1 || !edit.animeTitle.trim()) {
          pushToast('Enter a valid AniList ID and Anime Title before approving.', 'error');
          setDecidingId(null);
          return;
        }
        // Persist permanently to Firestore so it survives container restarts
        await adminSaveWatchEpisode({
          anilistId: anilistIdNum,
          animeTitle: edit.animeTitle.trim(),
          providerId: rec.distributorId,
          providerName: rec.distributorName,
          channelId: rec.channelId,
          youtubeVideoId: rec.videoId,
          seasonNumber: seasonNum,
          episodeNumber: episodeNum,
          episodeTitle: rec.episodeTitle || `Episode ${episodeNum}`,
          description: rec.description,
          thumbnailUrl: rec.thumbnailUrl,
          publishedAt: rec.publishedAt,
          language: edit.language,
          subtitles: rec.subtitles,
          regions: rec.regions,
          availabilityType: 'free',
          verificationStatus: 'verified',
          embeddable: true,
          published: true,
          matchConfidence: 'manual',
        });
      }

      const { dashboard: nextDash } = await adminDecideDiscoveryRecord(rec.id, {
        action,
        anilistId: action === 'approve' ? anilistIdNum : undefined,
        animeTitle: action === 'approve' ? edit.animeTitle.trim() : undefined,
        seasonNumber: action === 'approve' ? seasonNum : undefined,
        episodeNumber: action === 'approve' ? episodeNum : undefined,
        language: action === 'approve' ? edit.language : undefined,
      });

      setDashboard(nextDash);
      await refreshCatalogue();
      pushToast(
        action === 'approve'
          ? `Approved & published S${seasonNum} E${episodeNum} of ${edit.animeTitle}.`
          : 'Discovery record marked rejected.',
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Unable to process review decision.', 'error');
    } finally {
      setDecidingId(null);
    }
  };

  const resetEpisodeForm = () => {
    setEditingEpisodeId(null);
    setEpAnilistId('');
    setEpAnimeTitle('');
    setEpProviderId(providers[0]?.id ?? 'muse-india');
    setEpSeason('1');
    setEpNumber('1');
    setEpTitle('');
    setEpDescription('');
    setEpVideoId('');
    setEpLanguage('Hindi');
    setEpSubtitles('English');
    setEpRegions('IN');
    setEpAccessType('free');
    setEpStatus('verified');
    setEpEmbeddable(true);
    setEpPublished(true);
    setSingleVerifyResult(null);
    setBulkLines('');
  };

  const loadEpisodeIntoForm = (ep: WatchEpisodeRecord) => {
    setBulkMode(false);
    setEditingEpisodeId(ep.id);
    setEpAnilistId(String(ep.anilistId));
    setEpAnimeTitle(ep.animeTitle);
    setEpProviderId(ep.providerId);
    setEpSeason(String(ep.seasonNumber));
    setEpNumber(String(ep.episodeNumber));
    setEpTitle(ep.episodeTitle);
    setEpDescription(ep.description ?? '');
    setEpVideoId(ep.youtubeVideoId);
    setEpLanguage(ep.language);
    setEpSubtitles(ep.subtitles ?? '');
    setEpRegions(ep.regions.join(', '));
    setEpAccessType(ep.availabilityType);
    setEpStatus(ep.verificationStatus);
    setEpEmbeddable(ep.embeddable);
    setEpPublished(ep.published !== false);
    setSingleVerifyResult(null);
  };

  const handleVerifySingleVideo = async () => {
    const cleanId = extractYouTubeVideoId(epVideoId);
    if (!cleanId) {
      pushToast('Enter a valid YouTube URL or 11-character Video ID first.', 'error');
      return;
    }
    setEpVideoId(cleanId);
    setVerifyingSingle(true);
    setSingleVerifyResult(null);
    try {
      const selectedProv = providers.find((p) => p.id === epProviderId);
      const { results } = await adminVerifyYouTubeVideos([cleanId], {
        expectedChannelId: selectedProv?.channelId,
        bypassCache: true,
      });
      const first = results[0] ?? null;
      setSingleVerifyResult(first);
      if (first) {
        setEpStatus(first.status);
        setEpEmbeddable(first.embeddable);
        if (!epTitle.trim() && first.title) {
          setEpTitle(first.title.slice(0, 120));
        }
        pushToast(first.message, first.reachable && first.embeddable ? 'success' : 'default');
      }
    } catch (err) {
      pushToast((err as Error)?.message || 'Verification check failed.', 'error');
    } finally {
      setVerifyingSingle(false);
    }
  };

  const handleSaveEpisode = async (e: React.FormEvent) => {
    e.preventDefault();
    const prov = providers.find((p) => p.id === epProviderId);
    if (!prov) {
      pushToast('Select a verified official provider.', 'error');
      return;
    }

    setSavingEpisode(true);
    try {
      if (bulkMode) {
        const rows = bulkLines
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        if (rows.length === 0) {
          throw new Error('Paste at least one line: Episode# | YouTube URL or ID | Optional Title');
        }
        let savedCount = 0;
        for (const row of rows.slice(0, 25)) {
          const parts = row.split('|').map((s) => s.trim());
          const num = Number(parts[0]);
          const vid = extractYouTubeVideoId(parts[1] || '');
          if (!Number.isInteger(num) || num < 0 || !vid) continue;
          const title = parts[2] || `Episode ${num}`;
          await adminSaveWatchEpisode({
            anilistId: Number(epAnilistId),
            animeTitle: epAnimeTitle,
            providerId: prov.id,
            providerName: prov.name,
            channelId: prov.channelId,
            youtubeVideoId: vid,
            seasonNumber: Number(epSeason),
            episodeNumber: num,
            episodeTitle: title,
            language: epLanguage,
            subtitles: epSubtitles,
            regions: epRegions.split(','),
            availabilityType: epAccessType,
            verificationStatus: epStatus,
            embeddable: epEmbeddable,
            published: epPublished,
          });
          savedCount++;
        }
        await refreshCatalogue();
        pushToast(`Bulk-saved ${savedCount} verified episodes to ANIKORA WATCH.`, 'success');
        resetEpisodeForm();
      } else {
        await adminSaveWatchEpisode({
          id: editingEpisodeId ?? undefined,
          anilistId: Number(epAnilistId),
          animeTitle: epAnimeTitle,
          providerId: prov.id,
          providerName: prov.name,
          channelId: prov.channelId,
          youtubeVideoId: epVideoId.trim(),
          seasonNumber: Number(epSeason),
          episodeNumber: Number(epNumber),
          episodeTitle: epTitle,
          description: epDescription,
          language: epLanguage,
          subtitles: epSubtitles,
          regions: epRegions.split(','),
          availabilityType: epAccessType,
          verificationStatus: epStatus,
          embeddable: epEmbeddable,
          published: epPublished,
        });
        await refreshCatalogue();
        pushToast('Verified episode saved to ANIKORA WATCH catalogue.', 'success');
        resetEpisodeForm();
      }
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to save episode.', 'error');
    } finally {
      setSavingEpisode(false);
    }
  };

  const handleDeleteEpisode = async (ep: WatchEpisodeRecord) => {
    if (ep.source !== 'firestore') {
      pushToast(
        'Bundled/auto episodes can be hidden by editing and unchecking "Published" or setting status to unavailable.',
        'default'
      );
      return;
    }
    try {
      await adminDeleteWatchEpisode(ep.id);
      await refreshCatalogue();
      pushToast(`Deleted Firestore episode record ${ep.id}.`, 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to delete episode.', 'error');
    }
  };

  const loadDistributorIntoForm = (d: WatchProvider) => {
    setProvId(d.id);
    setProvName(d.name);
    setProvChannelId(d.channelId);
    setProvHandle(d.channelHandle);
    setProvUrl(d.channelUrl);
    setProvWebsite(d.officialWebsite ?? '');
    setProvCategory(d.category);
    setProvRegions(d.supportedRegions.join(', '));
    setProvLanguages((d.supportedLanguages ?? ['Japanese', 'English']).join(', '));
    setProvLevel(d.verificationLevel ?? (d.verifiedOfficial ? 'approved' : 'discovered'));
    setProvRightsVerified(d.rightsVerified !== false);
    setProvEnabled(d.enabled !== false);
    setProvNotes(d.notes ?? '');
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidYouTubeChannelId(provChannelId)) {
      pushToast('Channel ID must be a 24-character YouTube ID starting with UC.', 'error');
      return;
    }
    setSavingProvider(true);
    try {
      const langs = provLanguages
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is WatchLanguageOption =>
          LANGUAGES.includes(s as WatchLanguageOption)
        );
      await adminSaveWatchProvider({
        id: provId,
        name: provName,
        channelId: provChannelId,
        channelHandle: provHandle,
        channelUrl: provUrl,
        officialWebsite: provWebsite,
        category: provCategory,
        supportedRegions: provRegions.split(','),
        supportedLanguages: langs.length > 0 ? langs : ['Japanese', 'English'],
        verifiedOfficial: provLevel !== 'discovered',
        verificationLevel: provLevel,
        rightsVerified: provRightsVerified,
        enabled: provEnabled,
        notes: provNotes,
      });
      await Promise.all([refreshCatalogue(), loadDashboard()]);
      pushToast(`Saved official distributor ${provName} (${provLevel}).`, 'success');
      setProvId('');
      setProvName('');
      setProvChannelId('');
      setProvHandle('');
      setProvUrl('');
      setProvWebsite('');
      setProvNotes('');
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to save distributor.', 'error');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleRunBatchVerification = async () => {
    const sampleIds = Array.from(new Set(episodes.map((e) => e.youtubeVideoId))).slice(0, 20);
    if (sampleIds.length === 0) return;
    setBatchRunning(true);
    try {
      const res = await adminVerifyYouTubeVideos(sampleIds, { bypassCache: true });
      setBatchResults(res.results);
      setBatchHasDataApi(res.youtubeDataApiConfigured);
      const okCount = res.results.filter((r) => r.reachable && r.embeddable).length;
      pushToast(
        `Verified ${sampleIds.length} catalogue videos: ${okCount} reachable & embeddable.`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Batch verification failed.', 'error');
    } finally {
      setBatchRunning(false);
    }
  };

  const handleReportStatus = async (reportId: string, status: WatchEpisodeReport['status']) => {
    try {
      await adminUpdateWatchReportStatus(reportId, status);
      setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, status } : r)));
      pushToast(`Marked report as ${status}.`, 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to update report status.', 'error');
    }
  };

  const pendingReviewCount = dashboard?.kpis.pendingApproval ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="ANIKORA WATCH Operations Center"
    >
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl border border-[#FF6B00]/40 bg-[#121218] shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-white/10 bg-[#171722] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FF6B00]/20 border border-[#FF6B00]/50 flex items-center justify-center text-[#FF8533] shrink-0">
              <Tv className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
                ANIKORA WATCH · Automated Discovery &amp; Operations Center
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Monitor automated YouTube discovery, AI episode matching, 4-tier distributor verification, scheduler, and catalogue health.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAdminModalOpen(false)}
            aria-label="Close operations center"
            className="w-9 h-9 rounded-xl bg-[#222232] hover:bg-[#2C2C40] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 py-2.5 border-b border-white/10 bg-[#14141D] flex flex-wrap items-center gap-2">
          {(
            [
              {
                id: 'senpai_manager',
                label: 'SENPAI AI Manager',
                badge: senpaiUnreadCount > 0 ? senpaiUnreadCount : undefined,
              },
              { id: 'manage', label: 'Manage Episodes' },
              { id: 'overview', label: 'Automation & Overview' },
              {
                id: 'review',
                label: `Review Queue (${pendingReviewCount})`,
              },
              {
                id: 'distributors',
                label: `Distributors (${dashboard?.distributors.length ?? providers.length})`,
              },
              { id: 'episodes', label: `All Episodes & Bulk (${episodes.length})` },
              { id: 'reports', label: 'User Reports' },
            ] as Array<{ id: AdminTab; label: string; badge?: number }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                tab === item.id
                  ? 'bg-[#FF6B00] text-[#121216]'
                  : 'bg-[#1D1D2A] text-slate-300 hover:text-white'
              }`}
            >
              {item.label}
              {item.badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-extrabold">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-6">
          {/* =============================================================== */}
          {/* TAB 0: SENPAI AI MANAGER (SCANNER, REPORTS, AUTO-REPAIR & UNDO) */}
          {/* =============================================================== */}
          {tab === 'senpai_manager' && (
            <SenpaiManagerPanel
              onUnreadCountChange={setSenpaiUnreadCount}
              onOpenInManageEpisodes={(anime, seasonNumber) => {
                setManageTargetOverride({ anime, seasonNumber });
                setTab('manage');
              }}
              onDataChanged={async () => {
                await Promise.all([refreshCatalogue(), loadDashboard()]);
              }}
            />
          )}

          {/* =============================================================== */}
          {/* TAB 1: MANAGE EPISODES (SIMPLE HYBRID ADMIN MANAGER + PLAYLIST) */}
          {/* =============================================================== */}
          {tab === 'manage' && (
            <ManageEpisodesPanel
              initialAnime={manageTargetOverride?.anime ?? adminTargetAnime}
              initialSeason={manageTargetOverride?.seasonNumber ?? adminTargetSeason ?? null}
              providers={dashboard?.distributors ?? providers}
              episodes={episodes}
              onDataChanged={async () => {
                await Promise.all([refreshCatalogue(), loadDashboard()]);
              }}
            />
          )}

          {/* =============================================================== */}
          {/* TAB 1: AUTOMATION & OVERVIEW                                    */}
          {/* =============================================================== */}
          {tab === 'overview' && (
            <div className="space-y-5">
              {/* Primary Action Deck */}
              <div className="rounded-2xl border border-[#FF6B00]/30 bg-gradient-to-r from-[#1D1622] via-[#171724] to-[#131926] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#FF8533]">
                    <Sparkles className="w-4 h-4" />
                    AUTOMATED YOUTUBE DISCOVERY &amp; AI MATCHING ENGINE
                  </div>
                  <p className="text-xs text-slate-300">
                    Scans approved official channels, filters out trailers/clips/recaps, matches episodes to AniList via Gemini AI, verifies embeddability, and auto-publishes high-confidence hits.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={syncingNow || dashboard?.scheduler.isRunning}
                    onClick={() => void handleRunManualSync(undefined, 'incremental')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-45 text-xs font-extrabold text-[#121216] transition-colors"
                  >
                    {syncingNow || dashboard?.scheduler.isRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {syncingNow ? 'Scanning...' : 'Incremental Sync'}
                  </button>
                  <button
                    type="button"
                    disabled={syncingNow || dashboard?.scheduler.isRunning}
                    onClick={() => void handleRunManualSync(undefined, 'full_backfill')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#22D3EE]/18 hover:bg-[#22D3EE]/28 border border-[#22D3EE]/45 text-xs font-bold text-cyan-200 disabled:opacity-45 transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Full Backfill
                  </button>
                  <button
                    type="button"
                    disabled={recheckingNow}
                    onClick={() => void handleRecheckAvailability()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1D2436] hover:bg-[#26314A] border border-white/15 text-xs font-bold text-slate-200 disabled:opacity-45 transition-colors"
                  >
                    {recheckingNow ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5" />
                    )}
                    Recheck Health
                  </button>
                </div>
              </div>

              {loadingDashboard && !dashboard ? (
                <div className="flex items-center gap-2 text-xs text-slate-400 py-6">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF8533]" />
                  Loading ANIKORA WATCH server metrics...
                </div>
              ) : dashboard ? (
                <>
                  {/* KPI Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      {
                        label: 'Playable Anime',
                        value: totalUniqueCatalogueAnime,
                        accent: 'text-[#FF8533]',
                      },
                      {
                        label: 'Approved Distributors',
                        value: `${dashboard.kpis.approvedDistributors}/${dashboard.kpis.totalDistributors}`,
                        accent: 'text-emerald-300',
                      },
                      {
                        label: 'Verified Episodes',
                        value: episodes.length,
                        accent: 'text-cyan-300',
                      },
                      {
                        label: 'Pending Approval',
                        value: dashboard.kpis.pendingApproval,
                        accent: 'text-amber-300',
                      },
                      {
                        label: 'Discovered Videos',
                        value: dashboard.kpis.discoveredVideos,
                        accent: 'text-white',
                      },
                      {
                        label: 'Unmatched / Low',
                        value: dashboard.kpis.unmatchedOrLowConfidence,
                        accent: 'text-slate-300',
                      },
                      {
                        label: 'Ignored Non-Episodes',
                        value: dashboard.kpis.ignoredNonEpisodes,
                        accent: 'text-violet-300',
                      },
                      {
                        label: 'Unavailable / Failures',
                        value: `${dashboard.kpis.unavailableEpisodes} / ${dashboard.kpis.recentFailures}`,
                        accent:
                          dashboard.kpis.unavailableEpisodes > 0 ||
                          dashboard.kpis.recentFailures > 0
                            ? 'text-rose-300'
                            : 'text-emerald-300',
                      },
                    ].map((kpi) => (
                      <div
                        key={kpi.label}
                        className="rounded-xl border border-white/10 bg-[#171722] p-3.5 space-y-1"
                      >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {kpi.label}
                        </div>
                        <div className={`text-xl font-extrabold font-mono tabular-nums ${kpi.accent}`}>
                          {kpi.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Scheduler Settings + Server Integration Status */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                          <Clock className="w-4 h-4 text-[#22D3EE]" />
                          Automatic Background Scheduler
                        </h3>
                        {savingScheduler && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#22D3EE]" />
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dashboard.scheduler.config.enabled}
                            onChange={(e) =>
                              void handleUpdateScheduler({ enabled: e.target.checked })
                            }
                            className="rounded border-white/25"
                          />
                          Background Auto-Sync
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={dashboard.scheduler.config.autoPublishHighConfidence}
                            onChange={(e) =>
                              void handleUpdateScheduler({
                                autoPublishHighConfidence: e.target.checked,
                              })
                            }
                            className="rounded border-white/25"
                          />
                          Auto-Publish High Confidence
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Check Frequency
                          </label>
                          <select
                            value={dashboard.scheduler.config.intervalHours}
                            onChange={(e) =>
                              void handleUpdateScheduler({ intervalHours: Number(e.target.value) })
                            }
                            className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                          >
                            <option value={6}>Every 6 hours (Recommended)</option>
                            <option value={8}>Every 8 hours</option>
                            <option value={12}>Every 12 hours</option>
                            <option value={24}>Every 24 hours (Daily)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Max Videos / Channel
                          </label>
                          <select
                            value={dashboard.scheduler.config.maxVideosPerChannel}
                            onChange={(e) =>
                              void handleUpdateScheduler({
                                maxVideosPerChannel: Number(e.target.value),
                              })
                            }
                            className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                          >
                            <option value={50}>50 uploads / run</option>
                            <option value={150}>150 uploads / run</option>
                            <option value={300}>300 uploads / run</option>
                            <option value={500}>500 uploads / run (Full API)</option>
                          </select>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-white/8 text-[11px] text-slate-400 space-y-1 font-mono">
                        <div>Last Sync: {formatDateTime(dashboard.scheduler.lastSyncAt)}</div>
                        <div>
                          Next Scheduled: {formatDateTime(dashboard.scheduler.nextScheduledSyncAt)}
                        </div>
                        <div>Last Health Recheck: {formatDateTime(dashboard.scheduler.lastRecheckAt)}</div>
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        Server Integration &amp; Discovery Status
                      </h3>

                      <div className="space-y-2 text-xs">
                        <div className="flex items-center justify-between rounded-xl bg-[#111119] px-3 py-2 border border-white/8">
                          <span className="text-slate-300">YouTube Discovery Source</span>
                          <span
                            className={`font-bold ${
                              dashboard.integrations.youtubeDataApiConfigured
                                ? 'text-emerald-300'
                                : 'text-cyan-300'
                            }`}
                          >
                            {dashboard.integrations.youtubeDataApiConfigured
                              ? 'YouTube Data API v3'
                              : 'Official Channel Atom/RSS + oEmbed'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between rounded-xl bg-[#111119] px-3 py-2 border border-white/8">
                          <span className="text-slate-300">Gemini AI Episode Matching</span>
                          <span
                            className={`font-bold ${
                              dashboard.integrations.geminiMatchingConfigured
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                            }`}
                          >
                            {dashboard.integrations.geminiMatchingConfigured
                              ? 'Active (gemini-4-hydrogen)'
                              : 'Deterministic Fallback Only'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between rounded-xl bg-[#111119] px-3 py-2 border border-white/8">
                          <span className="text-slate-300">Cloud Scheduler Cron Endpoint</span>
                          <span
                            className={`font-bold ${
                              dashboard.integrations.cronSecretConfigured
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                            }`}
                          >
                            {dashboard.integrations.cronSecretConfigured
                              ? 'Protected (POST /api/watch/cron/sync)'
                              : 'Set WATCH_CRON_SECRET in server env'}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        {dashboard.integrations.youtubeDataApiConfigured
                          ? 'YouTube Data API v3 is active with full nextPageToken uploads-playlist pagination and quota-pause resume.'
                          : 'Running on official YouTube Channel Atom/RSS + official Series Playlist RSS feeds. Add YOUTUBE_DATA_API_KEY to server environment to unlock unlimited historical channel pagination across all uploads.'}
                      </p>
                    </div>
                  </div>

                  {/* Per-Provider Pagination & Sync Cursor Status */}
                  {dashboard.syncCursors && dashboard.syncCursors.length > 0 && (
                    <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                          Per-Provider Pagination &amp; Sync Status
                        </h3>
                        <span className="text-[11px] text-slate-400">
                          {dashboard.integrations.youtubeDataApiConfigured
                            ? 'YouTube Data API v3 Pagination'
                            : 'Official RSS + Series Playlists'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {dashboard.syncCursors.map((cursor) => (
                          <div
                            key={cursor.providerId}
                            className="rounded-xl border border-white/10 bg-[#111119] p-3 space-y-1.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-white truncate">
                                {cursor.providerName}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  cursor.status === 'completed'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : cursor.status === 'quota_paused'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : cursor.status === 'error'
                                        ? 'bg-rose-500/20 text-rose-300'
                                        : 'bg-cyan-500/20 text-cyan-300'
                                }`}
                              >
                                {cursor.status.replace('_', ' ')}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                              Pages: {cursor.pagesFetched} · Scanned: {cursor.videosScannedTotal}
                              {cursor.totalVideosAvailable
                                ? ` / ${cursor.totalVideosAvailable}`
                                : ''}
                            </div>
                            {cursor.playlistsScanned > 0 && (
                              <div className="text-[10px] text-cyan-300">
                                {cursor.playlistsScanned} official series playlists scanned
                              </div>
                            )}
                            {cursor.message && (
                              <div className="text-[10px] text-slate-300 line-clamp-2">
                                {cursor.message}
                              </div>
                            )}
                            <div className="pt-1 flex items-center gap-2">
                              <button
                                type="button"
                                disabled={syncingNow}
                                onClick={() =>
                                  void handleRunManualSync(
                                    cursor.providerId,
                                    cursor.nextPageToken ? 'resume' : 'incremental'
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#1E2233] hover:bg-[#FF6B00]/25 text-[11px] font-bold text-[#FF9B4D]"
                              >
                                {cursor.nextPageToken ? 'Resume Page' : 'Sync Channel'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Recent Sync Logs */}
                  <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                      Recent Automated Sync History ({dashboard.syncLogs.length})
                    </h3>
                    {dashboard.syncLogs.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No discovery sync runs recorded yet. Click &ldquo;Sync All Channels Now&rdquo; above to run your first live scan across approved official YouTube distributors.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                        {dashboard.syncLogs.map((log) => (
                          <div
                            key={log.id}
                            className="rounded-xl border border-white/10 bg-[#111119] p-3 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-bold text-white">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] uppercase ${
                                    log.status === 'success'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : log.status === 'partial'
                                        ? 'bg-amber-500/20 text-amber-300'
                                        : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {log.status}
                                </span>
                                <span className="capitalize">{log.trigger} sync</span>
                                <span className="text-[11px] font-mono text-slate-400">
                                  ({log.discoveryMethod})
                                </span>
                              </div>
                              <span className="text-[11px] font-mono text-slate-400">
                                {formatDateTime(log.finishedAt)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-300 tabular-nums">
                              Channels: {log.channelsChecked} · Scanned: {log.videosScanned} · New:{' '}
                              {log.newVideosFound} ·{' '}
                              <span className="text-emerald-300">
                                Auto-Published: {log.autoPublishedCount}
                              </span>{' '}
                              ·{' '}
                              <span className="text-amber-300">
                                Review Queue: {log.queuedForReviewCount}
                              </span>{' '}
                              · Ignored: {log.ignoredNonEpisodeCount} · Dupes:{' '}
                              {log.duplicateSkippedCount}
                            </div>
                            {log.errors.length > 0 && (
                              <div className="text-[11px] text-rose-300 pt-0.5">
                                {log.errors.join(' | ')}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: REVIEW QUEUE & DISCOVERIES                               */}
          {/* =============================================================== */}
          {tab === 'review' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'pending_review', label: 'Pending Review' },
                      { id: 'auto_published', label: 'Published Matches' },
                      { id: 'rejected', label: 'Unmatched / Rejected' },
                      { id: 'ignored_non_episode', label: 'Ignored Trailers & Clips' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setReviewFilter(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                        reviewFilter === f.id
                          ? 'bg-[#22D3EE] text-slate-950'
                          : 'bg-[#1A1A26] text-slate-300 hover:text-white border border-white/10'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={syncingNow}
                  onClick={() => void handleRunManualSync()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-extrabold text-[#121216]"
                >
                  {syncingNow ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Scan For New Uploads
                </button>
              </div>

              {filteredDiscoveries.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-[#171722] p-6 text-center space-y-2">
                  <p className="text-sm font-bold text-white">No records in this bucket yet.</p>
                  <p className="text-xs text-slate-400">
                    Run a discovery sync to inspect newly uploaded official distributor videos and their AI confidence scores.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredDiscoveries.map((rec) => {
                    const edit = getReviewEditState(rec);
                    const isEditable =
                      rec.decision === 'pending_review' || rec.decision === 'rejected';
                    return (
                      <div
                        key={rec.id}
                        className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3"
                      >
                        <div className="flex flex-col md:flex-row gap-4">
                          <img
                            src={rec.thumbnailUrl || getYouTubeThumbnailUrl(rec.videoId)}
                            alt={rec.title}
                            className="w-full md:w-44 aspect-video rounded-xl object-cover border border-white/12 shrink-0 bg-black"
                          />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="px-2 py-0.5 rounded-md bg-white/10 font-bold text-white">
                                {rec.distributorName}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md font-bold uppercase ${
                                  rec.confidence === 'high'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : rec.confidence === 'medium'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                {rec.confidence} confidence
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-[#22D3EE]/15 text-[#22D3EE] font-mono">
                                {rec.contentType}
                              </span>
                              <span className="font-mono text-slate-400">YT: {rec.videoId}</span>
                            </div>

                            <div className="text-sm font-extrabold text-white">{rec.title}</div>
                            <p className="text-xs text-slate-300">{rec.reasoning}</p>

                            {rec.autoPublishBlockReasons.length > 0 && (
                              <div className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2.5 py-1.5">
                                Hold reason: {rec.autoPublishBlockReasons.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>

                        {isEditable && (
                          <div className="pt-3 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                AniList ID
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={edit.anilistId}
                                onChange={(e) =>
                                  updateReviewEdit(rec, { anilistId: e.target.value })
                                }
                                className="w-full h-8 px-2.5 rounded-lg bg-[#101017] border border-white/12 text-xs text-white"
                              />
                            </div>
                            <div className="lg:col-span-2">
                              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                Matched Anime Title
                              </label>
                              <input
                                type="text"
                                value={edit.animeTitle}
                                onChange={(e) =>
                                  updateReviewEdit(rec, { animeTitle: e.target.value })
                                }
                                className="w-full h-8 px-2.5 rounded-lg bg-[#101017] border border-white/12 text-xs text-white"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                  Season
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  value={edit.seasonNumber}
                                  onChange={(e) =>
                                    updateReviewEdit(rec, { seasonNumber: e.target.value })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                  Ep #
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={edit.episodeNumber}
                                  onChange={(e) =>
                                    updateReviewEdit(rec, { episodeNumber: e.target.value })
                                  }
                                  className="w-full h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-xs text-white"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                Language
                              </label>
                              <select
                                value={edit.language}
                                onChange={(e) =>
                                  updateReviewEdit(rec, {
                                    language: e.target.value as WatchLanguageOption,
                                  })
                                }
                                className="w-full h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-xs text-white"
                              >
                                {LANGUAGES.map((l) => (
                                  <option key={l} value={l}>
                                    {l}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={decidingId === rec.id}
                                onClick={() => void handleDiscoveryDecision(rec, 'approve')}
                                className="flex-1 h-8 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-xs font-extrabold text-slate-950 inline-flex items-center justify-center gap-1"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={decidingId === rec.id}
                                onClick={() => void handleDiscoveryDecision(rec, 'reject')}
                                className="h-8 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-xs font-bold text-rose-200"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: OFFICIAL DISTRIBUTORS (4-TIER VERIFICATION)              */}
          {/* =============================================================== */}
          {tab === 'distributors' && (
            <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-5 items-start">
              <form
                onSubmit={handleSaveProvider}
                className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3"
              >
                <h3 className="text-sm font-extrabold text-white">
                  Add / Verify Official Distributor
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={provId}
                    onChange={(e) => setProvId(e.target.value)}
                    placeholder="Slug ID (e.g. muse-asia)"
                    className="h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                  <input
                    type="text"
                    required
                    value={provName}
                    onChange={(e) => setProvName(e.target.value)}
                    placeholder="Display Name"
                    className="h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={provChannelId}
                  onChange={(e) => setProvChannelId(e.target.value)}
                  placeholder="Verified YouTube Channel ID (UC...)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 font-mono text-xs text-white"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={provHandle}
                    onChange={(e) => setProvHandle(e.target.value)}
                    placeholder="@ChannelHandle"
                    className="h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                  <select
                    value={provCategory}
                    onChange={(e) => setProvCategory(e.target.value as WatchProvider['category'])}
                    className="h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  >
                    <option value="muse-india">Muse India</option>
                    <option value="ani-one-india">Ani-One India</option>
                    <option value="muse-asia">Muse Asia</option>
                    <option value="ani-one-asia">Ani-One Asia</option>
                    <option value="other">Other Verified</option>
                  </select>
                </div>
                <input
                  type="url"
                  required
                  value={provUrl}
                  onChange={(e) => setProvUrl(e.target.value)}
                  placeholder="Official YouTube URL (https://www.youtube.com/@...)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <input
                  type="url"
                  value={provWebsite}
                  onChange={(e) => setProvWebsite(e.target.value)}
                  placeholder="Official Website URL (optional)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={provRegions}
                    onChange={(e) => setProvRegions(e.target.value)}
                    placeholder="Territories (IN, SG, GLOBAL)"
                    className="h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={provLanguages}
                    onChange={(e) => setProvLanguages(e.target.value)}
                    placeholder="Languages (Hindi, Japanese)"
                    className="h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Verification Level (4-Tier Governance)
                  </label>
                  <select
                    value={provLevel}
                    onChange={(e) =>
                      setProvLevel(e.target.value as DistributorVerificationLevel)
                    }
                    className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  >
                    {VERIFICATION_LEVELS.map((lvl) => (
                      <option key={lvl.value} value={lvl.value}>
                        {lvl.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-200">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={provRightsVerified}
                      onChange={(e) => setProvRightsVerified(e.target.checked)}
                    />
                    Rights Verified
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={provEnabled}
                      onChange={(e) => setProvEnabled(e.target.checked)}
                    />
                    Enabled for Discovery
                  </label>
                </div>
                <textarea
                  rows={2}
                  value={provNotes}
                  onChange={(e) => setProvNotes(e.target.value)}
                  placeholder="Licensing / territory verification notes..."
                  className="w-full px-3 py-2 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={savingProvider}
                  className="w-full h-10 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216]"
                >
                  {savingProvider ? 'Saving...' : 'Save Distributor Configuration'}
                </button>
              </form>

              <div className="space-y-3">
                {(dashboard?.distributors ?? providers).map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-white/10 bg-[#171722] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-2 flex-wrap">
                        <ShieldCheck
                          className={`w-4 h-4 ${
                            p.verificationLevel === 'approved' || p.verifiedOfficial
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        />
                        <span className="text-sm font-extrabold text-white">{p.name}</span>
                        <span className="text-xs text-[#22D3EE]">{p.channelHandle}</span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-200 uppercase">
                          {p.verificationLevel ?? (p.verifiedOfficial ? 'approved' : 'discovered')}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/8 text-[10px] font-mono text-slate-300">
                          {p.enabled === false ? 'disabled' : p.healthStatus ?? 'healthy'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={syncingNow}
                          onClick={() => void handleRunManualSync(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FF6B00]/20 hover:bg-[#FF6B00]/30 text-[11px] font-bold text-[#FF9B4D]"
                        >
                          <Play className="w-3 h-3" />
                          Sync
                        </button>
                        <button
                          type="button"
                          onClick={() => loadDistributorIntoForm(p)}
                          className="px-2.5 py-1 rounded-lg bg-[#232334] hover:bg-[#2F2F44] text-[11px] font-bold text-white"
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono text-slate-300">
                      Channel: {p.channelId} · Territories: {p.supportedRegions.join(', ')}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Rights Verified: {p.rightsVerified !== false ? 'Yes' : 'No'} · Last Check:{' '}
                      {formatDateTime(p.lastCheckedAt)}
                    </div>
                    {p.notes && <p className="text-xs text-slate-400">{p.notes}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 4: CATALOGUE & BULK ADD                                     */}
          {/* =============================================================== */}
          {tab === 'episodes' && (
            <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-5 items-start">
              <form
                onSubmit={handleSaveEpisode}
                className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-white">
                    {bulkMode
                      ? 'Bulk Add Episodes'
                      : editingEpisodeId
                        ? 'Edit Episode Mapping'
                        : 'Add Verified Episode'}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setBulkMode((prev) => !prev);
                        setEditingEpisodeId(null);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#232334] text-[11px] font-bold text-[#22D3EE]"
                    >
                      <Layers className="w-3 h-3" />
                      {bulkMode ? 'Single Mode' : 'Bulk Mode'}
                    </button>
                    {editingEpisodeId && (
                      <button
                        type="button"
                        onClick={resetEpisodeForm}
                        className="text-xs font-semibold text-slate-400 hover:text-white"
                      >
                        New
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      AniList ID
                    </label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={epAnilistId}
                      onChange={(e) => setEpAnilistId(e.target.value)}
                      placeholder="e.g. 100166"
                      className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Official Provider
                    </label>
                    <select
                      value={epProviderId}
                      onChange={(e) => setEpProviderId(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Anime Title
                  </label>
                  <input
                    type="text"
                    required
                    value={epAnimeTitle}
                    onChange={(e) => setEpAnimeTitle(e.target.value)}
                    placeholder="Official anime title"
                    className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                </div>

                {bulkMode ? (
                  <>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Season #
                      </label>
                      <input
                        type="number"
                        required
                        min={0}
                        max={99}
                        value={epSeason}
                        onChange={(e) => setEpSeason(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Lines: Ep# | YouTube URL or ID | Optional Title
                      </label>
                      <textarea
                        rows={5}
                        required
                        value={bulkLines}
                        onChange={(e) => setBulkLines(e.target.value)}
                        placeholder={
                          '1 | https://www.youtube.com/watch?v=wFByv9Wb8FA | Episode 1\n2 | gCvm8yAf4mo | Episode 2'
                        }
                        className="w-full rounded-xl bg-[#101017] border border-white/12 px-3 py-2 font-mono text-[11px] text-white"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        YouTube URL or 11-Char Video ID
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={epVideoId}
                          onChange={(e) => setEpVideoId(e.target.value)}
                          placeholder="https://youtu.be/... or wFByv9Wb8FA"
                          className="flex-1 h-9 px-3 rounded-xl bg-[#101017] border border-white/12 font-mono text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={verifyingSingle}
                          onClick={() => void handleVerifySingleVideo()}
                          className="px-3 h-9 rounded-xl bg-[#22D3EE]/15 hover:bg-[#22D3EE]/25 border border-[#22D3EE]/45 text-xs font-bold text-[#22D3EE] shrink-0"
                        >
                          {verifyingSingle ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            'Verify'
                          )}
                        </button>
                      </div>
                      {singleVerifyResult && (
                        <div
                          className={`mt-1.5 px-2.5 py-1.5 rounded-lg text-[11px] border ${
                            singleVerifyResult.reachable && singleVerifyResult.embeddable
                              ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200'
                              : 'bg-amber-500/12 border-amber-400/35 text-amber-200'
                          }`}
                        >
                          {singleVerifyResult.authorName
                            ? `${singleVerifyResult.authorName}: `
                            : ''}
                          {singleVerifyResult.message}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                          Season #
                        </label>
                        <input
                          type="number"
                          required
                          min={0}
                          max={99}
                          value={epSeason}
                          onChange={(e) => setEpSeason(e.target.value)}
                          className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                          Episode #
                        </label>
                        <input
                          type="number"
                          required
                          min={0}
                          max={9999}
                          value={epNumber}
                          onChange={(e) => setEpNumber(e.target.value)}
                          className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Episode Title
                      </label>
                      <input
                        type="text"
                        required
                        value={epTitle}
                        onChange={(e) => setEpTitle(e.target.value)}
                        placeholder="Official episode title"
                        className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Episode Description (Optional)
                      </label>
                      <textarea
                        rows={2}
                        value={epDescription}
                        onChange={(e) => setEpDescription(e.target.value)}
                        placeholder="Short episode synopsis..."
                        className="w-full rounded-xl bg-[#101017] border border-white/12 px-3 py-2 text-xs text-white"
                      />
                    </div>
                  </>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Language
                    </label>
                    <select
                      value={epLanguage}
                      onChange={(e) => setEpLanguage(e.target.value as WatchLanguageOption)}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Subtitles
                    </label>
                    <input
                      type="text"
                      value={epSubtitles}
                      onChange={(e) => setEpSubtitles(e.target.value)}
                      placeholder="English / Hindi / None"
                      className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Regions (CSV)
                    </label>
                    <input
                      type="text"
                      required
                      value={epRegions}
                      onChange={(e) => setEpRegions(e.target.value)}
                      placeholder="IN, BD, NP or GLOBAL"
                      className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Access Type
                    </label>
                    <select
                      value={epAccessType}
                      onChange={(e) => setEpAccessType(e.target.value as WatchAccessType)}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    >
                      <option value="free">Free</option>
                      <option value="paid">Paid</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 items-center">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Status
                    </label>
                    <select
                      value={epStatus}
                      onChange={(e) => setEpStatus(e.target.value as EpisodeVerificationStatus)}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5 pt-3 text-xs font-semibold text-slate-200">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={epEmbeddable}
                        onChange={(e) => setEpEmbeddable(e.target.checked)}
                      />
                      Embeddable
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={epPublished}
                        onChange={(e) => setEpPublished(e.target.checked)}
                      />
                      Published
                    </label>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingEpisode}
                  className="w-full h-10 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {savingEpisode
                    ? 'Saving...'
                    : bulkMode
                      ? 'Save Bulk Episodes'
                      : editingEpisodeId
                        ? 'Save Episode Changes'
                        : 'Add Episode to Catalogue'}
                </button>
              </form>

              <div className="space-y-3">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by anime, AniList ID, provider, or YouTube ID..."
                  className="w-full h-9 px-3.5 rounded-xl bg-[#171722] border border-white/12 text-xs text-white placeholder:text-slate-500"
                />
                <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                  {filteredEpisodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="rounded-xl border border-white/10 bg-[#171722] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-white truncate">
                            #{ep.anilistId} · {ep.animeTitle} · S{ep.seasonNumber}E{ep.episodeNumber}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                              ep.entryOrigin === 'manual'
                                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                                : ep.entryOrigin === 'playlist_import'
                                  ? 'bg-violet-500/20 text-violet-200 border border-violet-400/35'
                                  : 'bg-emerald-500/15 text-emerald-200 border border-emerald-400/30'
                            }`}
                          >
                            {ep.entryOrigin === 'manual'
                              ? 'Manual'
                              : ep.entryOrigin === 'playlist_import'
                                ? 'Playlist Import'
                                : 'Automatic'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-300 truncate">
                          {ep.episodeTitle} · <span className="text-[#22D3EE]">{ep.language}</span> ·{' '}
                          {ep.providerName}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          YT: {ep.youtubeVideoId} · {ep.regions.join(',')} · {ep.verificationStatus}
                          {ep.adminLocked ? ' · Admin Locked' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => loadEpisodeIntoForm(ep)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#232334] hover:bg-[#2F2F44] text-[11px] font-bold text-white"
                        >
                          Edit
                        </button>
                        {ep.source === 'firestore' && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteEpisode(ep)}
                            aria-label={`Delete ${ep.id}`}
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 5: REPORTS & HEALTH CHECK                                   */}
          {/* =============================================================== */}
          {tab === 'reports' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      Batch YouTube Availability Verification
                    </h3>
                    <p className="text-xs text-slate-400">
                      Re-checks catalogue video IDs against official YouTube APIs (up to 20 per run).
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={batchRunning}
                    onClick={() => void handleRunBatchVerification()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216]"
                  >
                    {batchRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {batchRunning ? 'Checking YouTube...' : 'Run Batch Check'}
                  </button>
                </div>

                {batchHasDataApi === false && (
                  <div className="text-[11px] text-amber-200 bg-amber-500/12 border border-amber-400/30 rounded-xl px-3 py-2">
                    YOUTUBE_DATA_API_KEY is not configured in server environment; using official YouTube oEmbed reachability verification. Add YOUTUBE_DATA_API_KEY in server secrets for full regionRestriction checks.
                  </div>
                )}

                {batchResults.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                    {batchResults.map((r) => (
                      <div
                        key={r.videoId}
                        className="rounded-xl border border-white/10 bg-[#111118] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-white truncate">
                            {r.videoId} · {r.authorName || 'Unknown'}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{r.message}</div>
                        </div>
                        {r.reachable && r.embeddable ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Flag className="w-4 h-4 text-rose-400" />
                  User Reported Episode Issues ({reports.length})
                </h3>
                {loadingReports ? (
                  <div className="text-xs text-slate-400">Loading reports...</div>
                ) : reports.length === 0 ? (
                  <div className="rounded-xl border border-white/10 bg-[#171722] p-4 text-xs text-slate-400">
                    No broken-link reports submitted yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {reports.map((rep) => (
                      <div
                        key={rep.id}
                        className="rounded-xl border border-white/10 bg-[#171722] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-xs font-bold text-white">
                            {rep.animeTitle} · <span className="text-rose-300">{rep.reason}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">
                            Ep: {rep.episodeId} · YT: {rep.youtubeVideoId} · {rep.providerName} ·
                            Status: <span className="text-[#22D3EE]">{rep.status}</span>
                          </div>
                          {rep.details && (
                            <p className="text-xs text-slate-300 pt-1">{rep.details}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleReportStatus(rep.id, 'reviewed')}
                            className="px-2.5 py-1.5 rounded-lg bg-[#222234] hover:bg-[#2E2E44] text-[11px] font-bold text-slate-200"
                          >
                            Mark Reviewed
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReportStatus(rep.id, 'resolved')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[11px] font-bold text-emerald-200"
                          >
                            Resolve
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
