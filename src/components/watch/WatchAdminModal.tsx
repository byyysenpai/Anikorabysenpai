import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useWatch } from '../../context/WatchContext';
import {
  adminDeleteWatchEpisode,
  adminFetchWatchReports,
  adminSaveWatchEpisode,
  adminSaveWatchProvider,
  adminUpdateWatchReportStatus,
  adminVerifyYouTubeVideos,
} from '../../services/watchCatalogueService';
import {
  EpisodeVerificationStatus,
  isValidYouTubeChannelId,
  isValidYouTubeVideoId,
  WatchAccessType,
  WatchEpisodeRecord,
  WatchEpisodeReport,
  WatchLanguageOption,
  WatchProvider,
  YouTubeVerificationResult,
} from '../../types/watch';

type AdminTab = 'episodes' | 'providers' | 'reports';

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
  'unverified',
  'unavailable',
  'embed_disabled',
  'region_restricted',
];

export const WatchAdminModal: React.FC = () => {
  const { isPlatformAdmin } = useAuth();
  const { pushToast } = useAniverse();
  const {
    providers,
    episodes,
    refreshCatalogue,
    adminModalOpen,
    setAdminModalOpen,
  } = useWatch();

  const [tab, setTab] = useState<AdminTab>('episodes');
  const [search, setSearch] = useState('');

  // Episode Form State
  const [editingEpisodeId, setEditingEpisodeId] = useState<string | null>(null);
  const [epAnilistId, setEpAnilistId] = useState('');
  const [epAnimeTitle, setEpAnimeTitle] = useState('');
  const [epProviderId, setEpProviderId] = useState(providers[0]?.id ?? 'muse-india');
  const [epSeason, setEpSeason] = useState('1');
  const [epNumber, setEpNumber] = useState('1');
  const [epTitle, setEpTitle] = useState('');
  const [epVideoId, setEpVideoId] = useState('');
  const [epLanguage, setEpLanguage] = useState<WatchLanguageOption>('Hindi');
  const [epSubtitles, setEpSubtitles] = useState('English');
  const [epRegions, setEpRegions] = useState('IN');
  const [epAccessType, setEpAccessType] = useState<WatchAccessType>('free');
  const [epStatus, setEpStatus] = useState<EpisodeVerificationStatus>('verified');
  const [epEmbeddable, setEpEmbeddable] = useState(true);
  const [savingEpisode, setSavingEpisode] = useState(false);
  const [verifyingSingle, setVerifyingSingle] = useState(false);
  const [singleVerifyResult, setSingleVerifyResult] = useState<YouTubeVerificationResult | null>(null);

  // Provider Form State
  const [provId, setProvId] = useState('');
  const [provName, setProvName] = useState('');
  const [provChannelId, setProvChannelId] = useState('');
  const [provHandle, setProvHandle] = useState('');
  const [provUrl, setProvUrl] = useState('');
  const [provCategory, setProvCategory] = useState<WatchProvider['category']>('other');
  const [provRegions, setProvRegions] = useState('IN');
  const [provNotes, setProvNotes] = useState('');
  const [savingProvider, setSavingProvider] = useState(false);

  // Reports & Batch Check State
  const [reports, setReports] = useState<WatchEpisodeReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchResults, setBatchResults] = useState<YouTubeVerificationResult[]>([]);
  const [batchHasDataApi, setBatchHasDataApi] = useState<boolean | null>(null);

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
      .sort((a, b) => a.animeTitle.localeCompare(b.animeTitle) || a.episodeNumber - b.episodeNumber);
  }, [episodes, search]);

  if (!adminModalOpen || !isPlatformAdmin) return null;

  const resetEpisodeForm = () => {
    setEditingEpisodeId(null);
    setEpAnilistId('');
    setEpAnimeTitle('');
    setEpProviderId(providers[0]?.id ?? 'muse-india');
    setEpSeason('1');
    setEpNumber('1');
    setEpTitle('');
    setEpVideoId('');
    setEpLanguage('Hindi');
    setEpSubtitles('English');
    setEpRegions('IN');
    setEpAccessType('free');
    setEpStatus('verified');
    setEpEmbeddable(true);
    setSingleVerifyResult(null);
  };

  const loadEpisodeIntoForm = (ep: WatchEpisodeRecord) => {
    setEditingEpisodeId(ep.id);
    setEpAnilistId(String(ep.anilistId));
    setEpAnimeTitle(ep.animeTitle);
    setEpProviderId(ep.providerId);
    setEpSeason(String(ep.seasonNumber));
    setEpNumber(String(ep.episodeNumber));
    setEpTitle(ep.episodeTitle);
    setEpVideoId(ep.youtubeVideoId);
    setEpLanguage(ep.language);
    setEpSubtitles(ep.subtitles ?? '');
    setEpRegions(ep.regions.join(', '));
    setEpAccessType(ep.availabilityType);
    setEpStatus(ep.verificationStatus);
    setEpEmbeddable(ep.embeddable);
    setSingleVerifyResult(null);
  };

  const handleVerifySingleVideo = async () => {
    const cleanId = epVideoId.trim();
    if (!isValidYouTubeVideoId(cleanId)) {
      pushToast('Enter a valid 11-character YouTube Video ID first.', 'error');
      return;
    }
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
        language: epLanguage,
        subtitles: epSubtitles,
        regions: epRegions.split(','),
        availabilityType: epAccessType,
        verificationStatus: epStatus,
        embeddable: epEmbeddable,
      });
      await refreshCatalogue();
      pushToast('Verified episode saved to ANIKORA WATCH catalogue.', 'success');
      resetEpisodeForm();
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to save episode.', 'error');
    } finally {
      setSavingEpisode(false);
    }
  };

  const handleDeleteEpisode = async (ep: WatchEpisodeRecord) => {
    if (ep.source !== 'firestore') {
      pushToast(
        'Bundled starter episodes can be overridden by editing & saving their status to "unavailable".',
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

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidYouTubeChannelId(provChannelId)) {
      pushToast('Channel ID must be a 24-character YouTube ID starting with UC.', 'error');
      return;
    }
    setSavingProvider(true);
    try {
      await adminSaveWatchProvider({
        id: provId,
        name: provName,
        channelId: provChannelId,
        channelHandle: provHandle,
        channelUrl: provUrl,
        category: provCategory,
        supportedRegions: provRegions.split(','),
        verifiedOfficial: true,
        notes: provNotes,
      });
      await refreshCatalogue();
      pushToast(`Saved official provider ${provName}.`, 'success');
      setProvId('');
      setProvName('');
      setProvChannelId('');
      setProvHandle('');
      setProvUrl('');
      setProvNotes('');
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to save provider.', 'error');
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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="ANIKORA WATCH Catalogue Manager"
    >
      <div className="w-full max-w-5xl max-h-[90vh] rounded-2xl border border-[#FF6B00]/40 bg-[#121218] shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-white/10 bg-[#171722] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#FF6B00]/20 border border-[#FF6B00]/50 flex items-center justify-center text-[#FF8533] shrink-0">
              <Tv className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
                ANIKORA WATCH · Admin Catalogue &amp; Verification
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Manage official YouTube channels, verified episode mappings, health checks, and broken-link reports.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAdminModalOpen(false)}
            aria-label="Close catalogue manager"
            className="w-9 h-9 rounded-xl bg-[#222232] hover:bg-[#2C2C40] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 py-2.5 border-b border-white/10 bg-[#14141D] flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'episodes', label: `Episodes (${episodes.length})` },
              { id: 'providers', label: `Official Providers (${providers.length})` },
              { id: 'reports', label: 'Reports & Health Check' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                tab === item.id
                  ? 'bg-[#FF6B00] text-[#121216]'
                  : 'bg-[#1D1D2A] text-slate-300 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-6">
          {tab === 'episodes' && (
            <div className="grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-5 items-start">
              {/* Add / Edit Verified Episode Form */}
              <form
                onSubmit={handleSaveEpisode}
                className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-white">
                    {editingEpisodeId ? 'Edit Episode Mapping' : 'Add Verified Episode'}
                  </h3>
                  {editingEpisodeId && (
                    <button
                      type="button"
                      onClick={resetEpisodeForm}
                      className="text-xs font-semibold text-slate-400 hover:text-white"
                    >
                      New Entry
                    </button>
                  )}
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

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    YouTube Video ID (11 chars)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={epVideoId}
                      onChange={(e) => setEpVideoId(e.target.value)}
                      placeholder="e.g. wFByv9Wb8FA"
                      className="flex-1 h-9 px-3 rounded-xl bg-[#101017] border border-white/12 font-mono text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={verifyingSingle}
                      onClick={() => void handleVerifySingleVideo()}
                      className="px-3 h-9 rounded-xl bg-[#22D3EE]/15 hover:bg-[#22D3EE]/25 border border-[#22D3EE]/45 text-xs font-bold text-[#22D3EE] shrink-0"
                    >
                      {verifyingSingle ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Verify'}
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
                      {singleVerifyResult.authorName ? `${singleVerifyResult.authorName}: ` : ''}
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
                      Verification Status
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
                  <label className="inline-flex items-center gap-2 pt-4 text-xs font-semibold text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={epEmbeddable}
                      onChange={(e) => setEpEmbeddable(e.target.checked)}
                      className="rounded border-white/25"
                    />
                    Embeddable on web
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingEpisode}
                  className="w-full h-10 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {savingEpisode
                    ? 'Saving...'
                    : editingEpisodeId
                      ? 'Save Episode Changes'
                      : 'Add Episode to Catalogue'}
                </button>
              </form>

              {/* Existing Episodes Table */}
              <div className="space-y-3">
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by anime, AniList ID, provider, or YouTube ID..."
                  className="w-full h-9 px-3.5 rounded-xl bg-[#171722] border border-white/12 text-xs text-white placeholder:text-slate-500"
                />
                <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                  {filteredEpisodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="rounded-xl border border-white/10 bg-[#171722] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-bold text-white truncate">
                          #{ep.anilistId} · {ep.animeTitle} · S{ep.seasonNumber}E{ep.episodeNumber}
                        </div>
                        <div className="text-[11px] text-slate-300 truncate">
                          {ep.episodeTitle} · <span className="text-[#22D3EE]">{ep.language}</span> ·{' '}
                          {ep.providerName}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          YT: {ep.youtubeVideoId} · {ep.regions.join(',')} · {ep.verificationStatus}{' '}
                          ({ep.source})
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

          {tab === 'providers' && (
            <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-5 items-start">
              <form
                onSubmit={handleSaveProvider}
                className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3"
              >
                <h3 className="text-sm font-extrabold text-white">Add / Update Official Provider</h3>
                <input
                  type="text"
                  required
                  value={provId}
                  onChange={(e) => setProvId(e.target.value)}
                  placeholder="Provider slug ID (e.g. muse-asia)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <input
                  type="text"
                  required
                  value={provName}
                  onChange={(e) => setProvName(e.target.value)}
                  placeholder="Display Name (e.g. Muse Asia)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <input
                  type="text"
                  required
                  value={provChannelId}
                  onChange={(e) => setProvChannelId(e.target.value)}
                  placeholder="YouTube Channel ID (UC...)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 font-mono text-xs text-white"
                />
                <input
                  type="text"
                  required
                  value={provHandle}
                  onChange={(e) => setProvHandle(e.target.value)}
                  placeholder="Handle (e.g. @MuseAsia)"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <input
                  type="url"
                  required
                  value={provUrl}
                  onChange={(e) => setProvUrl(e.target.value)}
                  placeholder="https://www.youtube.com/@MuseAsia"
                  className="w-full h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={provCategory}
                    onChange={(e) => setProvCategory(e.target.value as WatchProvider['category'])}
                    className="h-9 px-2.5 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  >
                    <option value="muse-india">Muse India</option>
                    <option value="ani-one-india">Ani-One India</option>
                    <option value="other">Other Verified</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={provRegions}
                    onChange={(e) => setProvRegions(e.target.value)}
                    placeholder="Regions (IN, GLOBAL)"
                    className="h-9 px-3 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                  />
                </div>
                <textarea
                  rows={2}
                  value={provNotes}
                  onChange={(e) => setProvNotes(e.target.value)}
                  placeholder="Optional licensing / verification notes..."
                  className="w-full px-3 py-2 rounded-xl bg-[#101017] border border-white/12 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={savingProvider}
                  className="w-full h-10 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216]"
                >
                  {savingProvider ? 'Saving...' : 'Save Official Provider'}
                </button>
              </form>

              <div className="space-y-3">
                {providers.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-white/10 bg-[#171722] p-4 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span className="text-sm font-extrabold text-white">{p.name}</span>
                        <span className="text-xs text-[#22D3EE]">{p.channelHandle}</span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400">{p.source}</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-300">
                      Channel ID: {p.channelId} · Regions: {p.supportedRegions.join(', ')}
                    </div>
                    {p.notes && <p className="text-xs text-slate-400">{p.notes}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'reports' && (
            <div className="space-y-6">
              {/* Batch YouTube Verification */}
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
                    YOUTUBE_DATA_API_KEY is not configured in server environment; using official YouTube oEmbed reachability verification. Add YOUTUBE_DATA_API_KEY for full regionRestriction metadata checks.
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

              {/* User Broken-Link Reports */}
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
                            Ep: {rep.episodeId} · YT: {rep.youtubeVideoId} · {rep.providerName} · Status:{' '}
                            <span className="text-[#22D3EE]">{rep.status}</span>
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
