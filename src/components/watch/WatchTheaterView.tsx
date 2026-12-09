import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flag,
  Globe,
  Languages,
  Play,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useWatch } from '../../context/WatchContext';
import { submitWatchEpisodeReport } from '../../services/watchCatalogueService';
import {
  formatCompactViews,
  formatEpisodeDuration,
  getYouTubeThumbnailUrl,
  WatchEpisodeRecord,
  WatchEpisodeReport,
  WatchLanguageOption,
  WatchProvider,
} from '../../types/watch';
import { EpisodeDiscussionPanel } from './EpisodeDiscussionPanel';
import { YouTubeEpisodePlayer } from './YouTubeEpisodePlayer';

interface WatchTheaterViewProps {
  anilistId: number;
  animeTitle: string;
  coverImageUrl: string;
  episodes: WatchEpisodeRecord[];
  activeEpisode: WatchEpisodeRecord;
  providers: WatchProvider[];
  onSelectEpisode: (episode: WatchEpisodeRecord) => void;
  onCloseTheater: () => void;
  onEpisodeCompletedTracker?: (episode: WatchEpisodeRecord) => void;
}

const REPORT_REASONS: { value: WatchEpisodeReport['reason']; label: string }[] = [
  { value: 'unavailable', label: 'Video unavailable or removed' },
  { value: 'embed_disabled', label: 'Embedding disabled by publisher' },
  { value: 'region_blocked', label: 'Blocked in my region' },
  { value: 'wrong_episode', label: 'Wrong episode or season mapped' },
  { value: 'wrong_language', label: 'Wrong language or subtitle tag' },
];

export const WatchTheaterView: React.FC<WatchTheaterViewProps> = ({
  anilistId,
  animeTitle,
  coverImageUrl,
  episodes,
  activeEpisode,
  providers,
  onSelectEpisode,
  onCloseTheater,
  onEpisodeCompletedTracker,
}) => {
  const { pushToast } = useAniverse();
  const { user } = useAuth();
  const {
    getHistoryForAnime,
    recordWatchProgress,
    toggleEpisodeCompleted,
    setPreferredLanguage,
  } = useWatch();

  const [selectedSeason, setSelectedSeason] = useState<number>(activeEpisode.seasonNumber);
  const [showAllVersions, setShowAllVersions] = useState(false);
  const [episodeEnded, setEpisodeEnded] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<WatchEpisodeReport['reason']>('unavailable');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  useEffect(() => {
    setSelectedSeason(activeEpisode.seasonNumber);
    setEpisodeEnded(false);
  }, [activeEpisode.id, activeEpisode.seasonNumber]);

  const history = getHistoryForAnime(anilistId);
  const completedSet = useMemo(
    () => new Set(history?.completedEpisodeIds ?? []),
    [history?.completedEpisodeIds]
  );
  const isCurrentCompleted = completedSet.has(activeEpisode.id);

  const initialStartSeconds = useMemo(() => {
    if (!history || history.lastEpisodeId !== activeEpisode.id) return 0;
    if (
      history.durationSeconds > 0 &&
      history.progressSeconds >= history.durationSeconds * 0.92
    ) {
      return 0;
    }
    return history.progressSeconds;
  }, [history, activeEpisode.id]);

  const activeProvider = useMemo(
    () => providers.find((p) => p.id === activeEpisode.providerId),
    [providers, activeEpisode.providerId]
  );

  // Seasons available for this anime
  const seasons = useMemo(
    () =>
      Array.from(new Set(episodes.map((e) => e.seasonNumber))).sort((a, b) => a - b),
    [episodes]
  );

  // Distinct languages available across verified episodes for this anime
  const availableLanguages = useMemo(
    () => Array.from(new Set(episodes.map((e) => e.language))) as WatchLanguageOption[],
    [episodes]
  );

  // Distinct providers available across verified episodes for this anime
  const availableProviders = useMemo(() => {
    const map = new Map<string, string>();
    for (const ep of episodes) {
      if (!map.has(ep.providerId)) map.set(ep.providerId, ep.providerName);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [episodes]);

  // Same-stream ordered list (same provider + language) for Prev/Next episode navigation
  const currentStreamEpisodes = useMemo(() => {
    const sameStream = episodes.filter(
      (ep) =>
        ep.providerId === activeEpisode.providerId && ep.language === activeEpisode.language
    );
    const list = sameStream.length > 0 ? sameStream : episodes;
    return [...list].sort((a, b) => {
      if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
      return a.episodeNumber - b.episodeNumber;
    });
  }, [episodes, activeEpisode.providerId, activeEpisode.language]);

  const currentIdx = currentStreamEpisodes.findIndex((ep) => ep.id === activeEpisode.id);
  const prevEpisode = currentIdx > 0 ? currentStreamEpisodes[currentIdx - 1] : null;
  const nextEpisode =
    currentIdx >= 0 && currentIdx < currentStreamEpisodes.length - 1
      ? currentStreamEpisodes[currentIdx + 1]
      : null;

  // Alternatives for error fallback (other languages/providers of same episode, or same season)
  const alternativeSources = useMemo(() => {
    const exactOther = episodes.filter(
      (ep) =>
        ep.id !== activeEpisode.id &&
        ep.seasonNumber === activeEpisode.seasonNumber &&
        ep.episodeNumber === activeEpisode.episodeNumber
    );
    if (exactOther.length > 0) return exactOther;
    return episodes.filter(
      (ep) =>
        ep.id !== activeEpisode.id &&
        (ep.providerId !== activeEpisode.providerId || ep.language !== activeEpisode.language)
    );
  }, [episodes, activeEpisode]);

  // Sidebar episode list
  const sidebarEpisodes = useMemo(() => {
    return episodes
      .filter((ep) => {
        if (ep.seasonNumber !== selectedSeason) return false;
        if (showAllVersions) return true;
        return (
          ep.language === activeEpisode.language && ep.providerId === activeEpisode.providerId
        );
      })
      .sort((a, b) => {
        if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
        return a.language.localeCompare(b.language);
      });
  }, [episodes, selectedSeason, showAllVersions, activeEpisode.language, activeEpisode.providerId]);

  const handleSwitchLanguage = (lang: WatchLanguageOption) => {
    setPreferredLanguage(lang);
    const exact = episodes.find(
      (ep) =>
        ep.language === lang &&
        ep.seasonNumber === activeEpisode.seasonNumber &&
        ep.episodeNumber === activeEpisode.episodeNumber
    );
    const sameSeason = episodes.find(
      (ep) => ep.language === lang && ep.seasonNumber === activeEpisode.seasonNumber
    );
    const anyLang = episodes.find((ep) => ep.language === lang);
    const target = exact ?? sameSeason ?? anyLang;
    if (target) {
      setSelectedSeason(target.seasonNumber);
      onSelectEpisode(target);
    }
  };

  const handleSwitchProvider = (providerId: string) => {
    const exact = episodes.find(
      (ep) =>
        ep.providerId === providerId &&
        ep.seasonNumber === activeEpisode.seasonNumber &&
        ep.episodeNumber === activeEpisode.episodeNumber
    );
    const sameLang = episodes.find(
      (ep) => ep.providerId === providerId && ep.language === activeEpisode.language
    );
    const anyProv = episodes.find((ep) => ep.providerId === providerId);
    const target = exact ?? sameLang ?? anyProv;
    if (target) {
      setSelectedSeason(target.seasonNumber);
      onSelectEpisode(target);
    }
  };

  const handleToggleComplete = async () => {
    const markingDone = !isCurrentCompleted;
    await toggleEpisodeCompleted({
      anilistId,
      animeTitle,
      coverImageUrl,
      episode: activeEpisode,
    });
    if (markingDone && onEpisodeCompletedTracker) {
      onEpisodeCompletedTracker(activeEpisode);
    }
    pushToast(
      markingDone
        ? `Marked S${activeEpisode.seasonNumber} E${activeEpisode.episodeNumber} as completed & synced to My Anime.`
        : `Unmarked S${activeEpisode.seasonNumber} E${activeEpisode.episodeNumber} as completed.`,
      'success'
    );
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('Please sign in with your ANIKORA account to report an issue.', 'default');
      return;
    }
    setSubmittingReport(true);
    try {
      await submitWatchEpisodeReport({
        episode: activeEpisode,
        reason: reportReason,
        details: reportDetails,
      });
      pushToast('Issue reported. Our catalogue moderators will review this episode.', 'success');
      setReportDetails('');
      setReportOpen(false);
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to submit episode report.', 'error');
    } finally {
      setSubmittingReport(false);
    }
  };

  const safeChannelUrl =
    activeProvider?.channelUrl && activeProvider.channelUrl.startsWith('https://www.youtube.com/')
      ? activeProvider.channelUrl
      : null;

  return (
    <section className="rounded-2xl border border-[#FF6B00]/30 bg-[#121218] p-4 sm:p-6 space-y-5 shadow-2xl shadow-black/50">
      {/* Top Theater Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onCloseTheater}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1B1B25] hover:bg-[#252534] border border-white/12 text-xs font-bold text-slate-200 transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Details
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[#FF8533]">
              <span className="inline-flex items-center gap-1">
                <Tv className="w-3.5 h-3.5" />
                ANIKORA WATCH
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-slate-300 tabular-nums">
                Season {activeEpisode.seasonNumber} · Episode {activeEpisode.episodeNumber}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-[#22D3EE]">{activeEpisode.language}</span>
            </div>
            <h2 className="font-display text-base sm:text-lg font-extrabold text-white truncate">
              {animeTitle} — {activeEpisode.episodeTitle}
            </h2>
          </div>
        </div>

        {/* Official Channel Attribution */}
        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs font-bold text-emerald-200">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
            {activeEpisode.providerName}
          </span>
          {safeChannelUrl && (
            <a
              href={safeChannelUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={`Visit official ${activeEpisode.providerName} YouTube channel`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#1B1B25] hover:bg-[#252534] border border-white/12 text-xs font-semibold text-slate-300 hover:text-white transition-colors"
            >
              Channel
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>

      {/* Main 2-Column Theater Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        {/* Player + Controls Below Player */}
        <div className="space-y-4">
          <YouTubeEpisodePlayer
            episode={activeEpisode}
            initialStartSeconds={initialStartSeconds}
            alternatives={alternativeSources}
            onSelectAlternative={(alt) => {
              setSelectedSeason(alt.seasonNumber);
              onSelectEpisode(alt);
            }}
            onProgress={(seconds, duration, completed) => {
              void recordWatchProgress({
                anilistId,
                animeTitle,
                coverImageUrl,
                episode: activeEpisode,
                progressSeconds: seconds,
                durationSeconds: duration,
                markCompleted: completed,
              });
              if (completed && !isCurrentCompleted && onEpisodeCompletedTracker) {
                onEpisodeCompletedTracker(activeEpisode);
              }
            }}
            onEnded={() => {
              setEpisodeEnded(true);
            }}
            onOpenReport={() => setReportOpen(true)}
          />

          {/* Inline Up Next Banner Below Video Player (Zero Overlays on YouTube IFrame) */}
          {episodeEnded && nextEpisode && (
            <div className="rounded-2xl border border-[#FF6B00]/50 bg-gradient-to-r from-[#24161A] via-[#1B1726] to-[#131C2A] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#FF8533]">
                  Episode Finished · Up Next in Season {nextEpisode.seasonNumber} ({nextEpisode.language})
                </div>
                <div className="text-sm font-extrabold text-white truncate">
                  Episode {String(nextEpisode.episodeNumber).padStart(2, '0')}:{' '}
                  {nextEpisode.episodeTitle}
                </div>
                <div className="text-[11px] text-slate-400">
                  {nextEpisode.providerName}
                  {formatEpisodeDuration(nextEpisode.durationSeconds)
                    ? ` · ${formatEpisodeDuration(nextEpisode.durationSeconds)}`
                    : ''}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setEpisodeEnded(false)}
                  className="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-semibold text-slate-300"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEpisodeEnded(false);
                    setSelectedSeason(nextEpisode.seasonNumber);
                    onSelectEpisode(nextEpisode);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-extrabold text-[#121216]"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play Next Episode
                </button>
              </div>
            </div>
          )}

          {/* Controls Bar Below Video (Zero Overlays on Video) */}
          <div className="rounded-2xl border border-white/10 bg-[#181822] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Prev / Next Episode */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!prevEpisode}
                  onClick={() => {
                    if (prevEpisode) {
                      setSelectedSeason(prevEpisode.seasonNumber);
                      onSelectEpisode(prevEpisode);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#111118] hover:bg-[#222230] border border-white/12 text-xs font-bold text-slate-100 disabled:opacity-35 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Previous Ep
                </button>
                <button
                  type="button"
                  disabled={!nextEpisode}
                  onClick={() => {
                    if (nextEpisode) {
                      setSelectedSeason(nextEpisode.seasonNumber);
                      onSelectEpisode(nextEpisode);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:bg-[#111118] disabled:text-slate-400 disabled:opacity-40 text-xs font-extrabold text-[#121216] transition-colors"
                >
                  Next Ep
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Mark Completed + Report Issue */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleComplete()}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                    isCurrentCompleted
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-[#111118] border-white/12 text-slate-200 hover:border-emerald-400/45 hover:text-emerald-200'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {isCurrentCompleted ? 'Completed' : 'Mark Completed'}
                </button>

                <button
                  type="button"
                  onClick={() => setReportOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#111118] hover:bg-rose-500/15 border border-white/12 hover:border-rose-400/40 text-xs font-semibold text-slate-300 hover:text-rose-200 transition-colors"
                >
                  <Flag className="w-3.5 h-3.5" />
                  Report Issue
                </button>
              </div>
            </div>

            {/* Language & Provider Switchers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-white/10">
              <div className="space-y-1">
                <label
                  htmlFor="theater-language-select"
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400"
                >
                  <Languages className="w-3 h-3 text-[#22D3EE]" />
                  Audio Language
                </label>
                <select
                  id="theater-language-select"
                  value={activeEpisode.language}
                  onChange={(e) => handleSwitchLanguage(e.target.value as WatchLanguageOption)}
                  className="w-full h-9 px-3 rounded-xl bg-[#111118] border border-white/12 text-xs font-semibold text-white focus:border-[#22D3EE]"
                >
                  {availableLanguages.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="theater-provider-select"
                  className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400"
                >
                  <Globe className="w-3 h-3 text-[#FF8533]" />
                  Official Streaming Source
                </label>
                <select
                  id="theater-provider-select"
                  value={activeEpisode.providerId}
                  onChange={(e) => handleSwitchProvider(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-[#111118] border border-white/12 text-xs font-semibold text-white focus:border-[#FF6B00]"
                >
                  {availableProviders.map((prov) => (
                    <option key={prov.id} value={prov.id}>
                      {prov.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Subtitles & Regional Metadata */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
              <span>
                {activeEpisode.subtitles ? `Subtitles: ${activeEpisode.subtitles} · ` : ''}
                {formatEpisodeDuration(activeEpisode.durationSeconds)
                  ? `Runtime: ${formatEpisodeDuration(activeEpisode.durationSeconds)} · `
                  : ''}
                {formatCompactViews(activeEpisode.viewCount)
                  ? `${formatCompactViews(activeEpisode.viewCount)} · `
                  : ''}
                Regions: {activeEpisode.regions.join(', ')} ·{' '}
                {activeEpisode.availabilityType === 'free' ? 'Free Official Stream' : 'Paid / Membership'}
                {activeEpisode.publishedAt
                  ? ` · Uploaded ${new Date(activeEpisode.publishedAt).toLocaleDateString()}`
                  : ''}
              </span>
              <span>Official YouTube IFrame Player</span>
            </div>

            {activeEpisode.description && (
              <p className="text-xs text-slate-300 leading-relaxed pt-2 border-t border-white/8 line-clamp-3">
                {activeEpisode.description}
              </p>
            )}
          </div>

          {/* Inline Report Broken Episode Drawer */}
          {reportOpen && (
            <form
              onSubmit={handleSubmitReport}
              className="rounded-2xl border border-rose-400/35 bg-[#1B141D] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-rose-200 flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5" />
                  Report Playback or Catalogue Issue
                </div>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  aria-label="Close report form"
                  className="text-slate-400 hover:text-white p-0.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {!user ? (
                <p className="text-xs text-slate-300">
                  Please sign in with your ANIKORA account (via Profile) to submit a broken link report.
                </p>
              ) : (
                <>
                  <select
                    value={reportReason}
                    onChange={(e) =>
                      setReportReason(e.target.value as WatchEpisodeReport['reason'])
                    }
                    className="w-full h-9 px-3 rounded-xl bg-[#111118] border border-white/15 text-xs font-semibold text-white"
                  >
                    {REPORT_REASONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={2}
                    value={reportDetails}
                    onChange={(e) => setReportDetails(e.target.value)}
                    placeholder="Optional note (e.g. country/region or error message shown by YouTube)..."
                    className="w-full rounded-xl bg-[#111118] border border-white/15 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReportOpen(false)}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submittingReport}
                      className="px-4 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-xs font-bold text-white"
                    >
                      {submittingReport ? 'Submitting...' : 'Submit Report'}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          {/* Spoiler-Protected Episode Discussions */}
          <EpisodeDiscussionPanel episode={activeEpisode} />
        </div>

        {/* Episode Selector Sidebar */}
        <aside className="rounded-2xl border border-white/10 bg-[#171721] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                Verified Episodes
              </h3>
              <p className="text-[11px] text-slate-400">
                {showAllVersions
                  ? 'All official languages & providers'
                  : `${activeEpisode.providerName} · ${activeEpisode.language}`}
              </p>
            </div>
            {episodes.length > sidebarEpisodes.length || showAllVersions ? (
              <button
                type="button"
                onClick={() => setShowAllVersions((prev) => !prev)}
                className="px-2 py-1 rounded-lg bg-[#222232] hover:bg-[#2C2C40] text-[10px] font-bold text-[#22D3EE] transition-colors shrink-0"
              >
                {showAllVersions ? 'Current Lang' : `All (${episodes.length})`}
              </button>
            ) : null}
          </div>

          {seasons.length > 0 && (
            <div className="space-y-1">
              <label
                htmlFor="theater-season-select"
                className="block text-[10px] font-bold uppercase tracking-wider text-slate-400"
              >
                Season Selector
              </label>
              <select
                id="theater-season-select"
                value={selectedSeason}
                onChange={(e) => {
                  const nextSeason = Number(e.target.value);
                  setSelectedSeason(nextSeason);
                  const firstInSeason =
                    episodes.find(
                      (ep) =>
                        ep.seasonNumber === nextSeason &&
                        ep.language === activeEpisode.language &&
                        ep.providerId === activeEpisode.providerId
                    ) ??
                    episodes.find((ep) => ep.seasonNumber === nextSeason);
                  if (firstInSeason && firstInSeason.id !== activeEpisode.id) {
                    onSelectEpisode(firstInSeason);
                  }
                }}
                className="w-full h-9 px-2.5 rounded-xl bg-[#111118] border border-[#FF6B00]/40 text-xs font-bold text-white focus:border-[#FF6B00]"
              >
                {seasons.map((s) => {
                  const countInSeason = new Set(
                    episodes.filter((ep) => ep.seasonNumber === s).map((ep) => ep.episodeNumber)
                  ).size;
                  return (
                    <option key={s} value={s}>
                      Season {s} · {countInSeason} {countInSeason === 1 ? 'ep' : 'eps'}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div className="max-h-[420px] overflow-y-auto space-y-1.5 pr-0.5">
            {sidebarEpisodes.map((ep) => {
              const isActive = ep.id === activeEpisode.id;
              const isDone = completedSet.has(ep.id);
              const thumb = ep.thumbnailUrl || getYouTubeThumbnailUrl(ep.youtubeVideoId);
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => onSelectEpisode(ep)}
                  className={`w-full p-2 rounded-xl border text-left flex items-center gap-2.5 transition-all ${
                    isActive
                      ? 'bg-[#FF6B00]/16 border-[#FF6B00]/65 shadow-sm shadow-orange-500/20'
                      : 'bg-[#111118] border-white/8 hover:border-white/25 hover:bg-[#1C1C28]'
                  }`}
                >
                  <div className="w-16 h-10 rounded-lg overflow-hidden bg-black relative shrink-0 border border-white/10">
                    <img
                      src={thumb}
                      alt={`Ep ${ep.episodeNumber}`}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                      {isActive ? (
                        <Play className="w-3.5 h-3.5 text-[#FF8533] fill-[#FF8533]" />
                      ) : isDone ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300 stroke-[2.5]" />
                      ) : (
                        <span className="font-mono text-[10px] font-extrabold text-white">
                          E{ep.episodeNumber}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs font-bold truncate ${
                        isActive ? 'text-[#FF9B4D]' : 'text-white'
                      }`}
                    >
                      Ep {ep.episodeNumber}: {ep.episodeTitle}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {ep.language}
                      {formatEpisodeDuration(ep.durationSeconds)
                        ? ` · ${formatEpisodeDuration(ep.durationSeconds)}`
                        : ''}
                      {' · '}
                      {ep.providerName}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </section>
  );
};
