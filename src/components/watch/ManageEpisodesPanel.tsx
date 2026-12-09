import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Film,
  Link2,
  ListVideo,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useWatch } from '../../context/WatchContext';
import { quickSearchAnime } from '../../services/anilistApi';
import {
  adminCommitPlaylistImport,
  adminDeleteWatchEpisode,
  adminPreviewYouTubePlaylist,
  adminResolveYouTubeVideo,
  adminSaveWatchEpisode,
  AdminSaveEpisodePayload,
} from '../../services/watchCatalogueService';
import { AnimeMedia } from '../../types/anime';
import {
  EpisodeEntryOrigin,
  extractYouTubePlaylistId,
  extractYouTubeVideoId,
  formatEpisodeDuration,
  getSafeYouTubeWatchUrl,
  getYouTubeThumbnailUrl,
  PlaylistImportPreviewItem,
  PlaylistImportPreviewResponse,
  ResolvedYouTubeVideoMetadata,
  WatchEpisodeRecord,
  WatchLanguageOption,
  WatchProvider,
} from '../../types/watch';

const LANGUAGES: WatchLanguageOption[] = [
  'Hindi',
  'English',
  'Japanese',
  'Tamil',
  'Telugu',
  'Other',
];

export interface SelectedAdminAnime {
  anilistId: number;
  title: string;
  coverImage?: string;
  seasonYear?: number | null;
  episodesCount?: number | null;
}

interface ManageEpisodesPanelProps {
  initialAnime?: SelectedAdminAnime | null;
  initialSeason?: number | null;
  providers: WatchProvider[];
  episodes: WatchEpisodeRecord[];
  onDataChanged: () => Promise<void>;
}

function OriginBadge({ origin, locked }: { origin?: EpisodeEntryOrigin; locked?: boolean }) {
  const effective: EpisodeEntryOrigin = origin || 'automatic';
  if (effective === 'manual') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[10px] font-bold text-amber-200">
        {locked !== false && <Lock className="w-2.5 h-2.5" />}
        Manual
      </span>
    );
  }
  if (effective === 'playlist_import') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-400/35 text-[10px] font-bold text-violet-200">
        {locked !== false && <Lock className="w-2.5 h-2.5" />}
        Playlist Import
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-200">
      <Sparkles className="w-2.5 h-2.5" />
      Automatic
    </span>
  );
}

interface EditablePlaylistRow extends PlaylistImportPreviewItem {
  selected: boolean;
  editEpisodeNumber: string;
  editEpisodeTitle: string;
  editLanguage: WatchLanguageOption;
  editProviderId: string;
}

export const ManageEpisodesPanel: React.FC<ManageEpisodesPanelProps> = ({
  initialAnime,
  initialSeason,
  providers,
  episodes,
  onDataChanged,
}) => {
  const { pushToast, contentFilter } = useAniverse();
  const { getEpisodesForAnime } = useWatch();

  // Step 1 & 2: Search & Select Anime
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AnimeMedia[]>([]);
  const [searchingAnime, setSearchingAnime] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<SelectedAdminAnime | null>(
    initialAnime ?? null
  );

  // Step 3: Select Season & Language View
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [customSeasons, setCustomSeasons] = useState<number[]>([]);
  const [languageFilter, setLanguageFilter] = useState<'all' | WatchLanguageOption>('all');

  // Active sub-mode inside selected anime: Episode List / Add-Edit Link / Playlist Import
  const [panelMode, setPanelMode] = useState<'list' | 'add_edit' | 'playlist'>('list');

  // Step 4–7: Single Add / Edit Video Link State
  const [editingEpisodeId, setEditingEpisodeId] = useState<string | null>(null);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [resolvingVideo, setResolvingVideo] = useState(false);
  const [resolvedVideo, setResolvedVideo] = useState<ResolvedYouTubeVideoMetadata | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [formEpisodeNumber, setFormEpisodeNumber] = useState('1');
  const [formEpisodeTitle, setFormEpisodeTitle] = useState('');
  const [formProviderId, setFormProviderId] = useState(
    providers.find((p) => p.id === 'ani-one-india')?.id || providers[0]?.id || 'ani-one-india'
  );
  const [formLanguage, setFormLanguage] = useState<WatchLanguageOption>('Hindi');
  const [formSubtitles, setFormSubtitles] = useState('Hindi Audio');
  const [formRegions, setFormRegions] = useState('IN');
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);
  const [savingSingle, setSavingSingle] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Playlist Import State
  const [playlistUrlInput, setPlaylistUrlInput] = useState('');
  const [playlistDefaultProviderId, setPlaylistDefaultProviderId] = useState(
    providers.find((p) => p.id === 'ani-one-india')?.id || providers[0]?.id || 'ani-one-india'
  );
  const [playlistDefaultLang, setPlaylistDefaultLang] = useState<WatchLanguageOption>('Japanese');
  const [supplementFromChannel, setSupplementFromChannel] = useState(true);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [playlistPreview, setPlaylistPreview] = useState<PlaylistImportPreviewResponse | null>(
    null
  );
  const [playlistRows, setPlaylistRows] = useState<EditablePlaylistRow[]>([]);
  const [committingPlaylist, setCommittingPlaylist] = useState(false);

  const searchAbortRef = useRef<AbortController | null>(null);

  // Sync initialAnime & initialSeason if modal opened from a specific anime detail page or SENPAI Report
  useEffect(() => {
    if (initialAnime) {
      setSelectedAnime(initialAnime);
      setCustomSeasons(initialSeason && initialSeason > 1 ? [initialSeason] : []);
      if (initialSeason && initialSeason >= 1) {
        setSelectedSeason(initialSeason);
      }
      setPanelMode('list');
    }
  }, [initialAnime, initialSeason]);

  // Existing anime grouped from current catalogue for instant 1-tap selection
  const existingCatalogueAnime = useMemo(() => {
    const map = new Map<
      number,
      {
        anilistId: number;
        title: string;
        episodeCount: number;
        seasons: Set<number>;
        thumbnail?: string;
        hasManual: boolean;
      }
    >();
    for (const ep of episodes) {
      const rootId = ep.seriesRootId ?? ep.anilistId;
      let entry = map.get(rootId);
      if (!entry) {
        entry = {
          anilistId: rootId,
          title: ep.animeTitle,
          episodeCount: 0,
          seasons: new Set(),
          thumbnail: ep.thumbnailUrl,
          hasManual: false,
        };
        map.set(rootId, entry);
      }
      entry.episodeCount++;
      entry.seasons.add(ep.seasonNumber);
      if (ep.entryOrigin === 'manual' || ep.entryOrigin === 'playlist_import') {
        entry.hasManual = true;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.episodeCount - a.episodeCount);
  }, [episodes]);

  // Live AniList Search (debounced 280ms)
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchingAnime(false);
      return;
    }

    const timer = setTimeout(() => {
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSearchingAnime(true);

      quickSearchAnime(q, contentFilter, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setSearchResults(res);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSearchResults([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearchingAnime(false);
          }
        });
    }, 280);

    return () => clearTimeout(timer);
  }, [searchQuery, contentFilter]);

  // Episodes belonging to the selected anime (all seasons, including unavailable for admin visibility)
  const animeEpisodes = useMemo(() => {
    if (!selectedAnime) return [];
    return getEpisodesForAnime(selectedAnime.anilistId, true);
  }, [selectedAnime, getEpisodesForAnime]);

  // Available seasons (numerically sorted)
  const availableSeasons = useMemo(() => {
    const s = new Set<number>([1, ...customSeasons]);
    for (const ep of animeEpisodes) s.add(ep.seasonNumber);
    return Array.from(s).sort((a, b) => a - b);
  }, [animeEpisodes, customSeasons]);

  // Keep selectedSeason valid when switching anime
  useEffect(() => {
    if (!selectedAnime) return;
    const seasonsForAnime = Array.from(new Set(animeEpisodes.map((e) => e.seasonNumber))).sort(
      (a, b) => a - b
    );
    if (seasonsForAnime.length > 0 && !seasonsForAnime.includes(selectedSeason)) {
      setSelectedSeason(seasonsForAnime[0]);
    } else if (seasonsForAnime.length === 0) {
      setSelectedSeason(1);
    }
    setLanguageFilter('all');
  }, [selectedAnime?.anilistId]);

  // Episodes in the selected season (numerically sorted!)
  const seasonEpisodes = useMemo(() => {
    return animeEpisodes
      .filter((ep) => ep.seasonNumber === selectedSeason)
      .filter((ep) => languageFilter === 'all' || ep.language === languageFilter)
      .sort((a, b) => {
        if (a.episodeNumber !== b.episodeNumber) return a.episodeNumber - b.episodeNumber;
        if (a.language !== b.language) return a.language.localeCompare(b.language);
        return a.providerName.localeCompare(b.providerName);
      });
  }, [animeEpisodes, selectedSeason, languageFilter]);

  const seasonLanguages = useMemo(() => {
    const langs = new Set<WatchLanguageOption>();
    for (const ep of animeEpisodes) {
      if (ep.seasonNumber === selectedSeason) langs.add(ep.language);
    }
    return Array.from(langs);
  }, [animeEpisodes, selectedSeason]);

  const nextEpisodeNumber = useMemo(() => {
    const inSeason = animeEpisodes.filter((e) => e.seasonNumber === selectedSeason);
    if (inSeason.length === 0) return 1;
    return Math.max(...inSeason.map((e) => e.episodeNumber)) + 1;
  }, [animeEpisodes, selectedSeason]);

  const handleSelectAnime = (anime: SelectedAdminAnime) => {
    setSelectedAnime(anime);
    setCustomSeasons([]);
    setPanelMode('list');
    setSearchQuery('');
    setSearchResults([]);
    setPlaylistPreview(null);
    setPlaylistRows([]);
  };

  const handleAddSeason = () => {
    const nextSeason = availableSeasons.length > 0 ? Math.max(...availableSeasons) + 1 : 2;
    setCustomSeasons((prev) => Array.from(new Set([...prev, nextSeason])));
    setSelectedSeason(nextSeason);
    setPanelMode('list');
    pushToast(`Added Season ${nextSeason}. You can now add episodes or import a playlist.`, 'success');
  };

  const openAddNewEpisode = () => {
    setEditingEpisodeId(null);
    setLinkUrlInput('');
    setResolvedVideo(null);
    setResolveError(null);
    setFormEpisodeNumber(String(nextEpisodeNumber));
    setFormEpisodeTitle(`Episode ${nextEpisodeNumber}`);
    const defaultProv =
      providers.find((p) => p.id === 'ani-one-india') || providers[0];
    setFormProviderId(defaultProv?.id || 'ani-one-india');
    setFormLanguage('Hindi');
    setFormSubtitles('Hindi Audio');
    setFormRegions((defaultProv?.supportedRegions || ['IN']).join(', '));
    setShowAdvancedFields(false);
    setPanelMode('add_edit');
  };

  const openEditExistingEpisode = (ep: WatchEpisodeRecord) => {
    setEditingEpisodeId(ep.id);
    setLinkUrlInput(getSafeYouTubeWatchUrl(ep.youtubeVideoId) || ep.youtubeVideoId);
    setResolvedVideo(null);
    setResolveError(null);
    setFormEpisodeNumber(String(ep.episodeNumber));
    setFormEpisodeTitle(ep.episodeTitle);
    setFormProviderId(ep.providerId);
    setFormLanguage(ep.language);
    setFormSubtitles(ep.subtitles || '');
    setFormRegions(ep.regions.join(', '));
    setShowAdvancedFields(false);
    setPanelMode('add_edit');
  };

  const handleResolveVideoUrl = useCallback(
    async (rawInput?: string) => {
      const value = (rawInput ?? linkUrlInput).trim();
      const extracted = extractYouTubeVideoId(value);
      if (!extracted) {
        setResolveError('Please paste a valid official YouTube video URL (youtube.com/watch?v=... or youtu.be/...).');
        setResolvedVideo(null);
        return;
      }

      setResolvingVideo(true);
      setResolveError(null);
      try {
        const meta = await adminResolveYouTubeVideo(value);
        setResolvedVideo(meta);

        // Auto-fill detected provider, language, episode number, and title intelligently
        if (meta.detectedProviderId) {
          setFormProviderId(meta.detectedProviderId);
          const matchedProv = providers.find((p) => p.id === meta.detectedProviderId);
          if (matchedProv) {
            setFormRegions(matchedProv.supportedRegions.join(', '));
          }
        }
        setFormLanguage(meta.detectedLanguage);
        setFormSubtitles(
          meta.detectedSubtitles ||
            (meta.detectedLanguage === 'Japanese'
              ? 'English Subtitles'
              : `${meta.detectedLanguage} Audio`)
        );
        if (!editingEpisodeId && meta.detectedEpisodeNumber !== null) {
          setFormEpisodeNumber(String(meta.detectedEpisodeNumber));
        }
        if (meta.detectedEpisodeTitle) {
          setFormEpisodeTitle(meta.detectedEpisodeTitle);
        } else if (meta.detectedEpisodeNumber !== null) {
          setFormEpisodeTitle(`Episode ${meta.detectedEpisodeNumber}`);
        }
      } catch (err) {
        setResolveError((err as Error)?.message || 'Failed to inspect YouTube video link.');
        setResolvedVideo(null);
      } finally {
        setResolvingVideo(false);
      }
    },
    [linkUrlInput, providers, editingEpisodeId]
  );

  const handleSaveSingleEpisode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAnime) return;

    const videoId = extractYouTubeVideoId(linkUrlInput);
    if (!videoId) {
      pushToast('Please paste a valid official YouTube video URL or 11-character ID.', 'error');
      return;
    }

    const provider = providers.find((p) => p.id === formProviderId);
    if (!provider) {
      pushToast('Please select an official provider channel.', 'error');
      return;
    }

    if (resolvedVideo && (!resolvedVideo.reachable || !resolvedVideo.embeddable)) {
      pushToast(
        'This video is unavailable or has embedding disabled on YouTube and cannot be marked playable.',
        'error'
      );
      return;
    }

    const epNum = Math.max(0, Math.floor(Number(formEpisodeNumber) || 1));
    setSavingSingle(true);
    try {
      await adminSaveWatchEpisode({
        id: editingEpisodeId ?? undefined,
        anilistId: selectedAnime.anilistId,
        seriesRootId: selectedAnime.anilistId,
        animeTitle: selectedAnime.title,
        providerId: provider.id,
        providerName: provider.name,
        channelId: resolvedVideo?.channelId || provider.channelId,
        youtubeVideoId: videoId,
        seasonNumber: selectedSeason,
        episodeNumber: epNum,
        episodeTitle: formEpisodeTitle.trim() || `Episode ${epNum}`,
        description: resolvedVideo?.description || undefined,
        thumbnailUrl: resolvedVideo?.thumbnailUrl || getYouTubeThumbnailUrl(videoId),
        publishedAt: resolvedVideo?.publishedAt || new Date().toISOString(),
        durationSeconds: resolvedVideo?.durationSeconds ?? null,
        viewCount: resolvedVideo?.viewCount ?? null,
        language: formLanguage,
        subtitles:
          formSubtitles.trim() ||
          (formLanguage === 'Japanese' ? 'English Subtitles' : `${formLanguage} Audio`),
        regions: formRegions
          .split(',')
          .map((r) => r.trim().toUpperCase())
          .filter(Boolean),
        availabilityType: 'free',
        verificationStatus: 'verified',
        embeddable: true,
        published: true,
        matchConfidence: 'manual',
        entryOrigin: 'manual',
        adminLocked: true,
        allowReplaceExistingVideoId: Boolean(editingEpisodeId),
      });

      await onDataChanged();
      pushToast(
        `${editingEpisodeId ? 'Updated' : 'Saved'} ${selectedAnime.title} S${selectedSeason} E${epNum} (${formLanguage})!`,
        'success'
      );
      setPanelMode('list');
      setEditingEpisodeId(null);
      setResolvedVideo(null);
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to save episode.', 'error');
    } finally {
      setSavingSingle(false);
    }
  };

  const handleDeleteEpisode = async (ep: WatchEpisodeRecord) => {
    setDeletingId(ep.id);
    try {
      await adminDeleteWatchEpisode(ep.id);
      await onDataChanged();
      pushToast(`Removed S${ep.seasonNumber} E${ep.episodeNumber} (${ep.language}).`, 'default');
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to delete episode.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleFetchPlaylistPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAnime) return;
    const plId = extractYouTubePlaylistId(playlistUrlInput);
    if (!plId) {
      pushToast(
        'Please paste a valid YouTube playlist URL (e.g. youtube.com/playlist?list=PL...).',
        'error'
      );
      return;
    }

    setLoadingPlaylist(true);
    setPlaylistPreview(null);
    setPlaylistRows([]);
    try {
      const preview = await adminPreviewYouTubePlaylist({
        playlistUrlOrId: playlistUrlInput.trim(),
        anilistId: selectedAnime.anilistId,
        seriesRootId: selectedAnime.anilistId,
        animeTitle: selectedAnime.title,
        seasonNumber: selectedSeason,
        defaultProviderId: playlistDefaultProviderId,
        defaultLanguage: playlistDefaultLang,
        supplementFromChannelUploads: supplementFromChannel,
      });
      setPlaylistPreview(preview);
      setPlaylistRows(
        preview.items.map((item, idx) => ({
          ...item,
          selected: item.selectedByDefault,
          editEpisodeNumber:
            item.episodeNumber !== null ? String(item.episodeNumber) : String(idx + 1),
          editEpisodeTitle: item.episodeTitle,
          editLanguage: item.language,
          editProviderId: item.providerId,
        }))
      );
      pushToast(
        `Loaded ${preview.items.length} videos from "${preview.playlistTitle}" (${preview.method}).`,
        'success'
      );
    } catch (err) {
      pushToast((err as Error)?.message || 'Failed to load YouTube playlist.', 'error');
    } finally {
      setLoadingPlaylist(false);
    }
  };

  const handleCommitPlaylistImport = async () => {
    if (!selectedAnime || !playlistPreview) return;
    const chosen = playlistRows.filter((r) => r.selected);
    if (chosen.length === 0) {
      pushToast('Select at least one verified episode to import.', 'error');
      return;
    }

    setCommittingPlaylist(true);
    try {
      const payloads: AdminSaveEpisodePayload[] = chosen.map((row) => {
        const prov =
          providers.find((p) => p.id === row.editProviderId) ||
          providers.find((p) => p.id === playlistDefaultProviderId) ||
          providers[0];
        const epNum = Math.max(0, Math.floor(Number(row.editEpisodeNumber) || 1));
        return {
          anilistId: selectedAnime.anilistId,
          seriesRootId: selectedAnime.anilistId,
          animeTitle: selectedAnime.title,
          providerId: prov.id,
          providerName: prov.name,
          channelId: row.channelId || prov.channelId,
          youtubeVideoId: row.videoId,
          seasonNumber: selectedSeason,
          episodeNumber: epNum,
          episodeTitle: row.editEpisodeTitle.trim() || `Episode ${epNum}`,
          thumbnailUrl: row.thumbnailUrl,
          publishedAt: row.publishedAt,
          durationSeconds: row.durationSeconds,
          viewCount: row.viewCount,
          playlistId: playlistPreview.playlistId,
          playlistTitle: playlistPreview.playlistTitle,
          language: row.editLanguage,
          subtitles:
            row.editLanguage === 'Japanese'
              ? 'English Subtitles'
              : `${row.editLanguage} Audio`,
          regions: prov.supportedRegions || ['IN'],
          availabilityType: 'free',
          verificationStatus: 'verified',
          embeddable: true,
          published: true,
          matchConfidence: 'manual',
          entryOrigin: 'playlist_import',
          adminLocked: true,
        };
      });

      const result = await adminCommitPlaylistImport(payloads);
      await onDataChanged();
      pushToast(
        `Playlist import complete: added ${result.importedCount} episode(s), skipped ${result.skippedDuplicateCount} duplicate(s).`,
        'success'
      );
      setPanelMode('list');
      setPlaylistPreview(null);
      setPlaylistRows([]);
      setPlaylistUrlInput('');
    } catch (err) {
      pushToast((err as Error)?.message || 'Playlist import failed.', 'error');
    } finally {
      setCommittingPlaylist(false);
    }
  };

  const selectedPlaylistCount = useMemo(
    () => playlistRows.filter((r) => r.selected).length,
    [playlistRows]
  );

  return (
    <div className="space-y-4">
      {/* STEP 1 & 2: SEARCH & SELECT ANIME */}
      <div className="rounded-2xl border border-white/10 bg-[#171722] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF8533]">
              Step 1 · Search &amp; Select Anime
            </div>
            <h3 className="text-sm font-extrabold text-white">
              Manage Episodes &amp; Playlist Import
            </h3>
          </div>
          {selectedAnime && (
            <button
              type="button"
              onClick={() => {
                setSelectedAnime(null);
                setPanelMode('list');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#232334] hover:bg-[#2E2E42] text-[11px] font-bold text-slate-300"
            >
              Change Anime
            </button>
          )}
        </div>

        {/* Live AniList Search Bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search any anime by title (e.g. Reincarnated as a Sword, Classroom of the Elite, Spy x Family)..."
            className="w-full h-11 pl-10 pr-10 rounded-xl bg-[#101017] border border-white/12 focus:border-[#FF6B00]/60 focus:outline-none text-xs sm:text-sm text-white placeholder:text-slate-500"
          />
          {searchingAnime && (
            <Loader2 className="w-4 h-4 text-[#FF8533] animate-spin absolute right-3.5 top-1/2 -translate-y-1/2" />
          )}
          {!searchingAnime && searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults([]);
              }}
              aria-label="Clear anime search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Live AniList Search Results Dropdown */}
        {searchResults.length > 0 && (
          <div className="rounded-xl border border-[#FF6B00]/30 bg-[#101017] divide-y divide-white/8 max-h-72 overflow-y-auto">
            {searchResults.map((anime) => {
              const title = anime.title.english || anime.title.romaji;
              const existingCount = getEpisodesForAnime(anime.id, true).length;
              return (
                <button
                  key={anime.id}
                  type="button"
                  onClick={() =>
                    handleSelectAnime({
                      anilistId: anime.id,
                      title,
                      coverImage: anime.coverImage?.medium || anime.coverImage?.large || undefined,
                      seasonYear: anime.seasonYear,
                      episodesCount: anime.episodes,
                    })
                  }
                  className="w-full p-2.5 hover:bg-white/6 flex items-center gap-3 text-left transition-colors"
                >
                  {anime.coverImage?.medium ? (
                    <img
                      src={anime.coverImage.medium}
                      alt={title}
                      className="w-10 h-14 rounded-lg object-cover shrink-0 bg-[#1E1E2B]"
                    />
                  ) : (
                    <div className="w-10 h-14 rounded-lg bg-[#1E1E2B] flex items-center justify-center text-slate-500 shrink-0">
                      <Film className="w-4 h-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-bold text-white truncate">{title}</div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2 mt-0.5">
                      <span>AniList #{anime.id}</span>
                      {anime.seasonYear && <span>· {anime.seasonYear}</span>}
                      {anime.episodes && <span>· {anime.episodes} eps</span>}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                      existingCount > 0
                        ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-200'
                        : 'bg-[#FF6B00]/15 border border-[#FF6B00]/35 text-[#FF9B4D]'
                    }`}
                  >
                    {existingCount > 0 ? `${existingCount} eps live` : 'Select'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Quick-Select Existing Catalogue Anime when none selected */}
        {!selectedAnime && searchResults.length === 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-bold text-slate-400">
              Or tap an anime already in ANIKORA WATCH ({existingCatalogueAnime.length}):
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {existingCatalogueAnime.slice(0, 12).map((item) => (
                <button
                  key={item.anilistId}
                  type="button"
                  onClick={() =>
                    handleSelectAnime({
                      anilistId: item.anilistId,
                      title: item.title,
                      coverImage: item.thumbnail,
                    })
                  }
                  className="p-2.5 rounded-xl border border-white/10 bg-[#111119] hover:border-[#FF6B00]/50 flex items-center gap-2.5 text-left transition-colors"
                >
                  {item.thumbnail && (
                    <img
                      src={item.thumbnail}
                      alt={item.title}
                      className="w-12 h-9 rounded-lg object-cover shrink-0 bg-[#1E1E2B]"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-white truncate">{item.title}</div>
                    <div className="text-[10px] text-slate-400">
                      {item.seasons.size} season{item.seasons.size === 1 ? '' : 's'} ·{' '}
                      {item.episodeCount} ep{item.episodeCount === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SELECTED ANIME WORKSPACE */}
      {selectedAnime && (
        <div className="rounded-2xl border border-[#FF6B00]/30 bg-[#171722] p-4 space-y-4">
          {/* Selected Anime Banner + Primary Action Buttons */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center gap-3 min-w-0">
              {selectedAnime.coverImage ? (
                <img
                  src={selectedAnime.coverImage}
                  alt={selectedAnime.title}
                  className="w-12 h-16 rounded-xl object-cover shrink-0 border border-white/10"
                />
              ) : (
                <div className="w-12 h-16 rounded-xl bg-[#222232] flex items-center justify-center text-[#FF8533] shrink-0">
                  <Film className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                  Selected Anime · AniList #{selectedAnime.anilistId}
                </div>
                <h4 className="text-base sm:text-lg font-extrabold text-white truncate">
                  {selectedAnime.title}
                </h4>
                <div className="text-xs text-slate-400">
                  {animeEpisodes.length} verified episode{animeEpisodes.length === 1 ? '' : 's'}{' '}
                  across {availableSeasons.length} season{availableSeasons.length === 1 ? '' : 's'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openAddNewEpisode}
                className={`inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-extrabold transition-colors ${
                  panelMode === 'add_edit'
                    ? 'bg-[#FF6B00] text-[#121216]'
                    : 'bg-[#FF6B00] hover:bg-[#FF8533] text-[#121216]'
                }`}
              >
                <Plus className="w-4 h-4" />
                Add / Edit Video Link
              </button>
              <button
                type="button"
                onClick={() => {
                  setPanelMode(panelMode === 'playlist' ? 'list' : 'playlist');
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl text-xs font-extrabold border transition-colors ${
                  panelMode === 'playlist'
                    ? 'bg-violet-500 text-white border-violet-400'
                    : 'bg-violet-500/15 hover:bg-violet-500/25 border-violet-400/40 text-violet-200'
                }`}
              >
                <ListVideo className="w-4 h-4" />
                Import Playlist
              </button>
            </div>
          </div>

          {/* STEP 3: SEASON SELECTOR + LANGUAGE FILTER */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase text-slate-400 mr-1">
                  Season:
                </span>
                {availableSeasons.map((sNum) => {
                  const count = animeEpisodes.filter((e) => e.seasonNumber === sNum).length;
                  return (
                    <button
                      key={sNum}
                      type="button"
                      onClick={() => setSelectedSeason(sNum)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                        selectedSeason === sNum
                          ? 'bg-[#FF6B00] text-[#121216]'
                          : 'bg-[#101017] text-slate-300 border border-white/10 hover:text-white'
                      }`}
                    >
                      Season {sNum} ({count})
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleAddSeason}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#222232] hover:bg-[#2D2D42] text-xs font-bold text-[#22D3EE]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Season
                </button>
              </div>

              {seasonLanguages.length > 1 && panelMode === 'list' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLanguageFilter('all')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                      languageFilter === 'all'
                        ? 'bg-[#22D3EE] text-[#121216]'
                        : 'bg-[#101017] text-slate-300'
                    }`}
                  >
                    All Editions
                  </button>
                  {seasonLanguages.map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setLanguageFilter(lang)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                        languageFilter === lang
                          ? 'bg-[#22D3EE] text-[#121216]'
                          : 'bg-[#101017] text-slate-300'
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* =============================================================== */}
          {/* MODE A: ADD / EDIT SINGLE EPISODE VIDEO LINK (Steps 4-7)        */}
          {/* =============================================================== */}
          {panelMode === 'add_edit' && (
            <form
              onSubmit={handleSaveSingleEpisode}
              className="rounded-2xl border border-[#FF6B00]/40 bg-[#111119] p-4 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#FF8533]">
                    {editingEpisodeId ? 'Edit Existing Episode Link' : 'Add Official Episode Link'}
                  </div>
                  <h5 className="text-sm font-extrabold text-white">
                    {selectedAnime.title} · Season {selectedSeason}
                  </h5>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPanelMode('list');
                    setEditingEpisodeId(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#222232] text-xs font-bold text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
              </div>

              {/* Paste Official YouTube URL */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-200">
                  Official YouTube Video URL
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={linkUrlInput}
                      onChange={(e) => setLinkUrlInput(e.target.value)}
                      onPaste={(e) => {
                        const pasted = e.clipboardData.getData('text');
                        if (pasted && extractYouTubeVideoId(pasted)) {
                          setTimeout(() => void handleResolveVideoUrl(pasted), 40);
                        }
                      }}
                      placeholder="Paste https://www.youtube.com/watch?v=... or youtu.be/..."
                      className="w-full h-11 pl-9 pr-3 rounded-xl bg-[#181824] border border-white/15 focus:border-[#FF6B00]/60 focus:outline-none text-xs sm:text-sm font-mono text-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={resolvingVideo || !linkUrlInput.trim()}
                    onClick={() => void handleResolveVideoUrl()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-11 rounded-xl bg-[#22D3EE]/20 hover:bg-[#22D3EE]/30 border border-[#22D3EE]/40 disabled:opacity-40 text-xs font-extrabold text-[#67E8F9] shrink-0"
                  >
                    {resolvingVideo ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    Fetch &amp; Verify
                  </button>
                </div>
                {resolveError && (
                  <p className="text-xs text-rose-300 font-semibold">{resolveError}</p>
                )}
              </div>

              {/* Resolved Video Preview Card */}
              {resolvedVideo && (
                <div
                  className={`rounded-xl border p-3 space-y-2.5 ${
                    resolvedVideo.reachable && resolvedVideo.embeddable
                      ? 'border-emerald-400/35 bg-emerald-500/8'
                      : 'border-rose-400/40 bg-rose-500/10'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row gap-3">
                    <img
                      src={resolvedVideo.thumbnailUrl}
                      alt={resolvedVideo.title}
                      className="w-full sm:w-36 h-24 sm:h-20 rounded-lg object-cover bg-black/40 shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {resolvedVideo.reachable && resolvedVideo.embeddable ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 text-[10px] font-extrabold text-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            Playable &amp; Embeddable
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/25 text-[10px] font-extrabold text-rose-200">
                            <AlertTriangle className="w-3 h-3" />
                            {resolvedVideo.verificationStatus}
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-slate-300">
                          ID: {resolvedVideo.videoId}
                        </span>
                        {formatEpisodeDuration(resolvedVideo.durationSeconds) && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-slate-300">
                            <Clock className="w-3 h-3" />
                            {formatEpisodeDuration(resolvedVideo.durationSeconds)}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-bold text-white line-clamp-2">
                        {resolvedVideo.title}
                      </div>
                      <div className="text-[11px] text-slate-300">
                        Channel: {resolvedVideo.channelTitle || 'Unknown'} · Detected Provider:{' '}
                        <span className="font-bold text-[#22D3EE]">
                          {resolvedVideo.detectedProviderName || 'Please confirm below'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Duplicate Warning */}
                  {resolvedVideo.duplicateCheck.videoIdExists &&
                    resolvedVideo.duplicateCheck.existingEpisodeId !== editingEpisodeId && (
                      <div className="rounded-lg border border-rose-400/40 bg-rose-500/15 p-2.5 text-xs text-rose-100 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                        <div>
                          <strong>Duplicate YouTube Video Detected:</strong> This video is already
                          in the catalogue
                          {resolvedVideo.duplicateCheck.existingAnimeTitle
                            ? ` under "${resolvedVideo.duplicateCheck.existingAnimeTitle}" S${resolvedVideo.duplicateCheck.existingSeasonNumber} E${resolvedVideo.duplicateCheck.existingEpisodeNumber} (${resolvedVideo.duplicateCheck.existingLanguage}, ${resolvedVideo.duplicateCheck.existingProviderName})`
                            : ''}
                          . Saving will be blocked to prevent duplicates.
                        </div>
                      </div>
                    )}

                  {/* Uncertain Language / Provider Confirmation Prompt */}
                  {(resolvedVideo.needsLanguageConfirmation ||
                    resolvedVideo.needsProviderConfirmation) && (
                    <div className="rounded-lg border border-amber-400/35 bg-amber-500/12 p-2.5 text-xs text-amber-100 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                      <div>
                        {resolvedVideo.needsProviderConfirmation && (
                          <div>
                            Provider channel could not be matched automatically — please select the
                            official provider below.
                          </div>
                        )}
                        {resolvedVideo.needsLanguageConfirmation && (
                          <div>
                            Language edition wasn&apos;t explicitly tagged in the YouTube title —
                            please confirm or select the language below.
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Non-episode warning */}
                  {resolvedVideo.contentWarning && (
                    <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                      Note: {resolvedVideo.contentWarning}
                    </div>
                  )}
                </div>
              )}

              {/* Simple Zero-Jargon Default Fields: ONLY Episode Number + Auto-Detected Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-bold text-slate-200 mb-1">
                    Episode Number
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    max={5000}
                    value={formEpisodeNumber}
                    onChange={(e) => setFormEpisodeNumber(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-[#181824] border border-white/15 focus:border-[#FF6B00]/60 focus:outline-none text-sm font-bold text-white"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#181824] border border-white/10 px-3.5 py-2.5 min-h-[44px]">
                  <div className="text-xs text-slate-300">
                    <span className="text-slate-400">Detected:</span>{' '}
                    <strong className="text-white">
                      {providers.find((p) => p.id === formProviderId)?.name || 'Official Channel'}
                    </strong>{' '}
                    · <strong className="text-[#22D3EE]">{formLanguage}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedFields((v) => !v)}
                    className="text-[11px] font-bold text-[#FF9B4D] hover:underline"
                  >
                    {showAdvancedFields
                      ? 'Hide Options'
                      : 'Change Language / Provider / Title'}
                  </button>
                </div>
              </div>

              {/* Show Provider & Language automatically if uncertain, or full options when expanded */}
              {(showAdvancedFields ||
                resolvedVideo?.needsProviderConfirmation ||
                resolvedVideo?.needsLanguageConfirmation) && (
                <div className="rounded-xl border border-white/10 bg-[#151520] p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">
                        Official Provider Channel
                      </label>
                      <select
                        value={formProviderId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setFormProviderId(nextId);
                          const found = providers.find((p) => p.id === nextId);
                          if (found) setFormRegions(found.supportedRegions.join(', '));
                        }}
                        className="w-full h-10 px-3 rounded-xl bg-[#101018] border border-white/12 text-xs text-white"
                      >
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1">
                        Language Edition
                      </label>
                      <select
                        value={formLanguage}
                        onChange={(e) => {
                          const nextLang = e.target.value as WatchLanguageOption;
                          setFormLanguage(nextLang);
                          setFormSubtitles(
                            nextLang === 'Japanese' ? 'English Subtitles' : `${nextLang} Audio`
                          );
                        }}
                        className="w-full h-10 px-3 rounded-xl bg-[#101018] border border-white/12 text-xs text-white"
                      >
                        {LANGUAGES.map((l) => (
                          <option key={l} value={l}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {showAdvancedFields && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 mb-1">
                          Episode Title (optional)
                        </label>
                        <input
                          type="text"
                          value={formEpisodeTitle}
                          onChange={(e) => setFormEpisodeTitle(e.target.value)}
                          placeholder={`Episode ${formEpisodeNumber}`}
                          className="w-full h-10 px-3 rounded-xl bg-[#101018] border border-white/12 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 mb-1">
                          Subtitles Label (optional)
                        </label>
                        <input
                          type="text"
                          value={formSubtitles}
                          onChange={(e) => setFormSubtitles(e.target.value)}
                          placeholder="English Subtitles / Hindi Audio"
                          className="w-full h-10 px-3 rounded-xl bg-[#101018] border border-white/12 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 mb-1">
                          Available Regions
                        </label>
                        <input
                          type="text"
                          value={formRegions}
                          onChange={(e) => setFormRegions(e.target.value)}
                          placeholder="IN"
                          className="w-full h-10 px-3 rounded-xl bg-[#101018] border border-white/12 text-xs text-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  Protected from automatic overwrite — future syncs will recognize this video ID
                  without duplicating or resetting it.
                </p>
                <button
                  type="submit"
                  disabled={savingSingle}
                  className="inline-flex items-center justify-center gap-1.5 px-5 h-11 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216] shrink-0"
                >
                  {savingSingle ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  {savingSingle
                    ? 'Saving...'
                    : editingEpisodeId
                      ? 'Save Changes'
                      : 'Save Episode'}
                </button>
              </div>
            </form>
          )}

          {/* =============================================================== */}
          {/* MODE B: PLAYLIST IMPORT (Official YouTube Playlist Importer)    */}
          {/* =============================================================== */}
          {panelMode === 'playlist' && (
            <div className="rounded-2xl border border-violet-400/35 bg-[#111119] p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-violet-300">
                    Official YouTube Playlist Import
                  </div>
                  <h5 className="text-sm font-extrabold text-white">
                    Import into {selectedAnime.title} · Season {selectedSeason}
                  </h5>
                </div>
                <button
                  type="button"
                  onClick={() => setPanelMode('list')}
                  className="px-2.5 py-1 rounded-lg bg-[#222232] text-xs font-bold text-slate-300 hover:text-white"
                >
                  Close
                </button>
              </div>

              <form onSubmit={handleFetchPlaylistPreview} className="space-y-3">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={playlistUrlInput}
                    onChange={(e) => setPlaylistUrlInput(e.target.value)}
                    placeholder="Paste official YouTube playlist URL (e.g. https://www.youtube.com/playlist?list=PL...)"
                    className="flex-1 h-11 px-3.5 rounded-xl bg-[#181824] border border-white/15 focus:border-violet-400/60 focus:outline-none text-xs sm:text-sm font-mono text-white"
                  />
                  <button
                    type="submit"
                    disabled={loadingPlaylist || !playlistUrlInput.trim()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-11 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-xs font-extrabold text-white shrink-0"
                  >
                    {loadingPlaylist ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ListVideo className="w-4 h-4" />
                    )}
                    {loadingPlaylist ? 'Loading Playlist...' : 'Fetch & Preview'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Fallback Provider (if channel unknown)
                    </label>
                    <select
                      value={playlistDefaultProviderId}
                      onChange={(e) => setPlaylistDefaultProviderId(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl bg-[#181824] border border-white/12 text-xs text-white"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Fallback Language (if untagged)
                    </label>
                    <select
                      value={playlistDefaultLang}
                      onChange={(e) =>
                        setPlaylistDefaultLang(e.target.value as WatchLanguageOption)
                      }
                      className="w-full h-9 px-3 rounded-xl bg-[#181824] border border-white/12 text-xs text-white"
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={supplementFromChannel}
                    onChange={(e) => setSupplementFromChannel(e.target.checked)}
                    className="rounded border-white/20 bg-[#181824]"
                  />
                  Also check verified channel uploads to show missing episodes already discovered
                  for this season
                </label>
              </form>

              {/* Playlist Preview Table */}
              {playlistPreview && (
                <div className="space-y-3 pt-2 border-t border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-xs font-extrabold text-white">
                        {playlistPreview.playlistTitle}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {playlistPreview.totalItemsFetched} fetched ({playlistPreview.pagesFetched}{' '}
                        page{playlistPreview.pagesFetched === 1 ? '' : 's'} via{' '}
                        {playlistPreview.method}) · Sorted numerically ·{' '}
                        {playlistPreview.detectedProviderName || 'Select provider per row'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPlaylistRows((prev) =>
                            prev.map((r) => ({
                              ...r,
                              selected: r.status === 'ready',
                            }))
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#222232] text-[11px] font-bold text-slate-200"
                      >
                        Select Ready Only
                      </button>
                      <button
                        type="button"
                        disabled={committingPlaylist || selectedPlaylistCount === 0}
                        onClick={() => void handleCommitPlaylistImport()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] disabled:opacity-40 text-xs font-extrabold text-[#121216]"
                      >
                        {committingPlaylist ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        Approve &amp; Import ({selectedPlaylistCount})
                      </button>
                    </div>
                  </div>

                  {playlistPreview.warning && (
                    <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                      {playlistPreview.warning}
                    </div>
                  )}

                  <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                    {playlistRows.map((row, idx) => {
                      const statusColors =
                        row.status === 'ready'
                          ? 'border-emerald-400/25 bg-[#161622]'
                          : row.status === 'already_exists'
                            ? 'border-slate-500/25 bg-[#14141D] opacity-75'
                            : row.status === 'possible_duplicate'
                              ? 'border-amber-400/40 bg-amber-500/8'
                              : row.status === 'channel_supplement'
                                ? 'border-cyan-400/30 bg-cyan-500/8'
                                : 'border-rose-400/30 bg-rose-500/8 opacity-75';

                      return (
                        <div
                          key={row.videoId}
                          className={`rounded-xl border p-3 space-y-2 ${statusColors}`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              disabled={
                                row.status === 'already_exists' ||
                                row.status === 'unavailable' ||
                                row.status === 'channel_supplement'
                              }
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setPlaylistRows((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, selected: checked } : item
                                  )
                                );
                              }}
                              className="mt-1 rounded border-white/20 bg-[#101017]"
                            />
                            <img
                              src={row.thumbnailUrl}
                              alt={row.title}
                              className="w-20 h-12 rounded-lg object-cover bg-black/40 shrink-0"
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-extrabold text-white">
                                  EP {row.editEpisodeNumber}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    row.status === 'ready'
                                      ? 'bg-emerald-500/20 text-emerald-200'
                                      : row.status === 'already_exists'
                                        ? 'bg-slate-600/40 text-slate-200'
                                        : row.status === 'possible_duplicate'
                                          ? 'bg-amber-500/25 text-amber-200'
                                          : row.status === 'channel_supplement'
                                            ? 'bg-cyan-500/20 text-cyan-200'
                                            : 'bg-rose-500/25 text-rose-200'
                                  }`}
                                >
                                  {row.status.replace('_', ' ')}
                                </span>
                                <span className="text-[10px] font-mono text-slate-400">
                                  {row.videoId}
                                </span>
                                {formatEpisodeDuration(row.durationSeconds) && (
                                  <span className="text-[10px] text-slate-400">
                                    {formatEpisodeDuration(row.durationSeconds)}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-bold text-white line-clamp-1">
                                {row.title}
                              </div>
                              <div className="text-[11px] text-slate-400">{row.statusReason}</div>
                            </div>
                          </div>

                          {/* Editable inline fields for selectable rows */}
                          {row.status !== 'already_exists' &&
                            row.status !== 'unavailable' &&
                            row.status !== 'channel_supplement' && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pl-6">
                                <input
                                  type="number"
                                  min={0}
                                  value={row.editEpisodeNumber}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPlaylistRows((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, editEpisodeNumber: val } : item
                                      )
                                    );
                                  }}
                                  aria-label="Episode number"
                                  className="h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-[11px] text-white"
                                />
                                <input
                                  type="text"
                                  value={row.editEpisodeTitle}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPlaylistRows((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, editEpisodeTitle: val } : item
                                      )
                                    );
                                  }}
                                  aria-label="Episode title"
                                  className="h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-[11px] text-white"
                                />
                                <select
                                  value={row.editLanguage}
                                  onChange={(e) => {
                                    const val = e.target.value as WatchLanguageOption;
                                    setPlaylistRows((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, editLanguage: val } : item
                                      )
                                    );
                                  }}
                                  aria-label="Language"
                                  className="h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-[11px] text-white"
                                >
                                  {LANGUAGES.map((l) => (
                                    <option key={l} value={l}>
                                      {l}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  value={row.editProviderId}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPlaylistRows((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, editProviderId: val } : item
                                      )
                                    );
                                  }}
                                  aria-label="Provider"
                                  className="h-8 px-2 rounded-lg bg-[#101017] border border-white/12 text-[11px] text-white"
                                >
                                  {providers.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 4: EPISODES LIST FOR SELECTED SEASON (Numerically Ordered) */}
          {/* =============================================================== */}
          {panelMode === 'list' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-slate-200">
                  Season {selectedSeason} Episodes ({seasonEpisodes.length}) · Sorted Numerically
                </div>
                <div className="flex items-center gap-2 text-[10px] text-slate-400">
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <Sparkles className="w-3 h-3" /> Automatic
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <Lock className="w-3 h-3" /> Manual
                  </span>
                  <span className="inline-flex items-center gap-1 text-violet-300">
                    <ListVideo className="w-3 h-3" /> Playlist Import
                  </span>
                </div>
              </div>

              {seasonEpisodes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/15 bg-[#101017] p-6 text-center space-y-2.5">
                  <p className="text-xs sm:text-sm font-semibold text-slate-300">
                    No episodes added to Season {selectedSeason} yet.
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Click <strong>Add / Edit Video Link</strong> to paste a single official YouTube
                    URL, or click <strong>Import Playlist</strong> to import an entire official
                    season playlist in seconds.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={openAddNewEpisode}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF6B00] text-xs font-extrabold text-[#121216]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Episode 1
                    </button>
                    <button
                      type="button"
                      onClick={() => setPanelMode('playlist')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/20 border border-violet-400/40 text-xs font-extrabold text-violet-200"
                    >
                      <ListVideo className="w-3.5 h-3.5" />
                      Import Official Playlist
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {seasonEpisodes.map((ep) => {
                    const ytUrl = getSafeYouTubeWatchUrl(ep.youtubeVideoId);
                    const duration = formatEpisodeDuration(ep.durationSeconds);
                    return (
                      <div
                        key={ep.id}
                        className="rounded-xl border border-white/10 bg-[#111119] hover:border-white/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={ep.thumbnailUrl || getYouTubeThumbnailUrl(ep.youtubeVideoId)}
                            alt={ep.episodeTitle}
                            className="w-24 h-14 rounded-lg object-cover bg-black/40 shrink-0"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-md bg-[#FF6B00]/20 text-[10px] font-extrabold text-[#FF9B4D]">
                                S{ep.seasonNumber} · EP {ep.episodeNumber}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-[#22D3EE]/15 text-[10px] font-bold text-[#67E8F9]">
                                {ep.language}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-white/8 text-[10px] font-semibold text-slate-200">
                                {ep.providerName}
                              </span>
                              <OriginBadge origin={ep.entryOrigin} locked={ep.adminLocked} />
                              {duration && (
                                <span className="text-[10px] text-slate-400">{duration}</span>
                              )}
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-white truncate">
                              {ep.episodeTitle}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 flex flex-wrap items-center gap-2">
                              <span>YT: {ep.youtubeVideoId}</span>
                              <span>· Status: {ep.verificationStatus}</span>
                              {ytUrl && (
                                <a
                                  href={ytUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[#22D3EE] hover:underline"
                                >
                                  Watch on YouTube <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => openEditExistingEpisode(ep)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#232334] hover:bg-[#313148] text-xs font-bold text-white"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit Link
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === ep.id}
                            onClick={() => void handleDeleteEpisode(ep)}
                            aria-label={`Delete Episode ${ep.episodeNumber}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 disabled:opacity-40"
                          >
                            {deletingId === ep.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
