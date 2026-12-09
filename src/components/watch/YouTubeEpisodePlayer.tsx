import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Flag,
  Loader2,
  RefreshCw,
  Shuffle,
} from 'lucide-react';
import { reportWatchClientError } from '../../services/senpaiManagerService';
import { verifyEpisodeAvailability } from '../../services/watchCatalogueService';
import {
  getSafeYouTubeWatchUrl,
  isValidYouTubeVideoId,
  WatchEpisodeRecord,
  YouTubeVerificationResult,
} from '../../types/watch';

interface YTPlayerInstance {
  destroy: () => void;
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getPlayerState?: () => number;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      videoId: string;
      host?: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number | undefined>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser environment.'));
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingCallback = window.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('Timed out while loading the official YouTube IFrame Player API.'));
    }, 12000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof existingCallback === 'function') {
        try {
          existingCallback();
        } catch {
          // Ignore prior callback error
        }
      }
      if (window.YT && typeof window.YT.Player === 'function') {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('YouTube IFrame Player API failed to initialize.'));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('Could not reach YouTube to load the official video player.'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

interface PlayerErrorState {
  code: number | 'unavailable' | 'embed_disabled' | 'api_load';
  title: string;
  description: string;
  allowExternalYouTubeLink: boolean;
}

function mapYouTubeErrorCode(code: number): PlayerErrorState {
  if (code === 101 || code === 150) {
    return {
      code,
      title: 'Embedded Playback Restricted by Official Channel',
      description:
        'The official publisher has disabled in-app embedding for this episode or restricted it in your region. You can try another verified provider/language below or open it directly on YouTube.',
      allowExternalYouTubeLink: true,
    };
  }
  if (code === 100) {
    return {
      code,
      title: 'Episode No Longer Available on YouTube',
      description:
        'This official YouTube video has been removed, made private, or expired from the publisher channel.',
      allowExternalYouTubeLink: false,
    };
  }
  if (code === 2) {
    return {
      code,
      title: 'Invalid YouTube Video Reference',
      description: 'This episode entry does not have a valid YouTube video identifier.',
      allowExternalYouTubeLink: false,
    };
  }
  return {
    code,
    title: 'Unable to Play Video Right Now',
    description:
      'Your browser or region could not start playback for this official YouTube stream. Please retry or switch to an alternative verified source.',
    allowExternalYouTubeLink: true,
  };
}

interface YouTubeEpisodePlayerProps {
  episode: WatchEpisodeRecord;
  initialStartSeconds?: number;
  alternatives: WatchEpisodeRecord[];
  onSelectAlternative: (ep: WatchEpisodeRecord) => void;
  onProgress: (seconds: number, duration: number, completed: boolean) => void;
  onEnded?: () => void;
  onOpenReport: () => void;
}

export const YouTubeEpisodePlayer: React.FC<YouTubeEpisodePlayerProps> = ({
  episode,
  initialStartSeconds = 0,
  alternatives,
  onSelectAlternative,
  onProgress,
  onEnded,
  onOpenReport,
}) => {
  const playerMountId = useId();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const onProgressRef = useRef(onProgress);
  const onEndedRef = useRef(onEnded);
  onProgressRef.current = onProgress;
  onEndedRef.current = onEnded;

  const [playerReady, setPlayerReady] = useState(false);
  const [playerError, setPlayerError] = useState<PlayerErrorState | null>(null);
  const [verification, setVerification] = useState<YouTubeVerificationResult | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  // Cached server verification check on episode load
  useEffect(() => {
    let cancelled = false;
    setVerification(null);

    if (!isValidYouTubeVideoId(episode.youtubeVideoId)) {
      setPlayerError(mapYouTubeErrorCode(2));
      return;
    }

    verifyEpisodeAvailability(episode.youtubeVideoId).then((result) => {
      if (cancelled || !result) return;
      setVerification(result);
      if (!result.reachable) {
        void reportWatchClientError({
          code: 'UNAVAILABLE',
          message: result.message || 'Episode unavailable on official YouTube channel.',
          anilistId: episode.seriesRootId ?? episode.anilistId,
          animeTitle: episode.animeTitle,
          seasonNumber: episode.seasonNumber,
          episodeNumber: episode.episodeNumber,
          episodeId: episode.id,
          youtubeVideoId: episode.youtubeVideoId,
          providerName: episode.providerName,
        });
        setPlayerError({
          code: 'unavailable',
          title: 'Episode Currently Unavailable',
          description:
            result.message ||
            'This episode is currently unavailable on its official YouTube channel.',
          allowExternalYouTubeLink: false,
        });
      } else if (!result.embeddable) {
        void reportWatchClientError({
          code: 'EMBED_DISABLED',
          message: result.message || 'Embedding disabled by publisher.',
          anilistId: episode.seriesRootId ?? episode.anilistId,
          animeTitle: episode.animeTitle,
          seasonNumber: episode.seasonNumber,
          episodeNumber: episode.episodeNumber,
          episodeId: episode.id,
          youtubeVideoId: episode.youtubeVideoId,
          providerName: episode.providerName,
        });
        setPlayerError({
          code: 'embed_disabled',
          title: 'In-App Embedding Disabled for This Episode',
          description:
            result.message ||
            'The publisher currently restricts embedded playback for this video. You can open it directly on YouTube or switch to another verified source.',
          allowExternalYouTubeLink: true,
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [episode.id, episode.youtubeVideoId, retryCounter]);

  // Mount official YouTube IFrame Player API instance (unobstructed controls, no overlays)
  useEffect(() => {
    let cancelled = false;
    setPlayerReady(false);
    setPlayerError(null);

    const stopPolling = () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const destroyPlayer = () => {
      stopPolling();
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore cleanup errors
        }
        playerRef.current = null;
      }
      if (mountRef.current) {
        mountRef.current.innerHTML = '';
      }
    };

    if (!isValidYouTubeVideoId(episode.youtubeVideoId)) {
      setPlayerError(mapYouTubeErrorCode(2));
      return destroyPlayer;
    }

    const reportSnapshot = (instance: YTPlayerInstance, forceCompleted = false) => {
      try {
        const current = Math.floor(instance.getCurrentTime?.() ?? 0);
        const duration = Math.floor(instance.getDuration?.() ?? 0);
        const pct = duration > 0 ? (current / duration) * 100 : 0;
        onProgressRef.current(current, duration, forceCompleted || pct >= 90);
      } catch {
        // Ignore transient API getter errors
      }
    };

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !mountRef.current) return;
        destroyPlayer();

        const targetDiv = document.createElement('div');
        targetDiv.className = 'w-full h-full';
        mountRef.current.appendChild(targetDiv);

        const startSec =
          initialStartSeconds && initialStartSeconds > 5 ? Math.floor(initialStartSeconds) : undefined;

        playerRef.current = new YT.Player(targetDiv, {
          videoId: episode.youtubeVideoId,
          host: 'https://www.youtube.com',
          width: '100%',
          height: '100%',
          playerVars: {
            controls: 1,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            ...(startSec ? { start: startSec } : {}),
          },
          events: {
            onReady: () => {
              if (!cancelled) setPlayerReady(true);
            },
            onStateChange: (event) => {
              if (cancelled) return;
              const PLAYING = YT.PlayerState?.PLAYING ?? 1;
              const PAUSED = YT.PlayerState?.PAUSED ?? 2;
              const ENDED = YT.PlayerState?.ENDED ?? 0;

              if (event.data === PLAYING) {
                stopPolling();
                pollTimerRef.current = window.setInterval(() => {
                  reportSnapshot(event.target, false);
                }, 15000);
              } else if (event.data === PAUSED) {
                stopPolling();
                reportSnapshot(event.target, false);
              } else if (event.data === ENDED) {
                stopPolling();
                reportSnapshot(event.target, true);
                onEndedRef.current?.();
              }
            },
            onError: (event) => {
              if (cancelled) return;
              stopPolling();
              const mapped = mapYouTubeErrorCode(event.data);
              void reportWatchClientError({
                code: `YT_${event.data}`,
                message: mapped.title,
                anilistId: episode.seriesRootId ?? episode.anilistId,
                animeTitle: episode.animeTitle,
                seasonNumber: episode.seasonNumber,
                episodeNumber: episode.episodeNumber,
                episodeId: episode.id,
                youtubeVideoId: episode.youtubeVideoId,
                providerName: episode.providerName,
              });
              setPlayerError(mapped);
            },
          },
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setPlayerError({
          code: 'api_load',
          title: 'Could Not Load Official YouTube Player',
          description:
            (err as Error)?.message ||
            'Please check your internet connection or browser privacy extensions and try again.',
          allowExternalYouTubeLink: true,
        });
      });

    return () => {
      cancelled = true;
      destroyPlayer();
    };
  }, [episode.id, episode.youtubeVideoId, initialStartSeconds, retryCounter]);

  const externalYouTubeUrl = getSafeYouTubeWatchUrl(episode.youtubeVideoId);

  if (playerError) {
    return (
      <div className="aspect-video w-full rounded-2xl border border-amber-400/30 bg-[#14141B] p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="max-w-lg space-y-1.5">
          <h3 className="font-display text-lg font-extrabold text-white">{playerError.title}</h3>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {playerError.description}
          </p>
          {verification?.blockedRegions && verification.blockedRegions.length > 0 && (
            <p className="text-[11px] text-slate-400">
              Regional restriction detected by official YouTube licensing rules.
            </p>
          )}
        </div>

        {/* Alternative verified provider or language options */}
        {alternatives.length > 0 && (
          <div className="w-full max-w-lg pt-1 space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#22D3EE]">
              <Shuffle className="w-3.5 h-3.5" />
              Switch to another verified source or language
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {alternatives.slice(0, 4).map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => onSelectAlternative(alt)}
                  className="px-3 py-1.5 rounded-xl bg-[#1E1E28] hover:bg-[#FF6B00]/20 border border-white/15 hover:border-[#FF6B00]/50 text-xs font-bold text-white transition-colors"
                >
                  {alt.providerName} · {alt.language}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => setRetryCounter((c) => c + 1)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E1E2A] hover:bg-[#262636] border border-white/15 text-xs font-bold text-white transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Player
          </button>

          {playerError.allowExternalYouTubeLink && externalYouTubeUrl && (
            <a
              href={externalYouTubeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-extrabold text-[#121216] transition-colors"
            >
              Watch on YouTube
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}

          <button
            type="button"
            onClick={onOpenReport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-bold text-rose-200 transition-colors"
          >
            <Flag className="w-3.5 h-3.5" />
            Report Issue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative aspect-video w-full rounded-2xl overflow-hidden border border-white/15 bg-black shadow-2xl">
      {/* Unobstructed YouTube IFrame Player mount */}
      <div id={playerMountId} ref={mountRef} className="w-full h-full" />

      {/* Loading indicator shown ONLY before YouTube reports onReady, never blocking controls */}
      {!playerReady && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0E0E13]">
          <Loader2 className="w-7 h-7 text-[#FF6B00] animate-spin" />
          <span className="text-xs font-semibold text-slate-300">
            Loading official YouTube player ({episode.providerName})...
          </span>
        </div>
      )}
    </div>
  );
};
