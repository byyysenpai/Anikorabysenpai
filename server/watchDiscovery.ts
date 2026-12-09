import type {
  DiscoveredVideoContentType,
  EpisodeVerificationStatus,
  WatchLanguageOption,
  WatchProvider,
} from '../src/types/watch.ts';
import { parseDistributorVideoTitle } from './watchMatcher.ts';
import { verifyYouTubeVideoAvailability } from './watchVerification.ts';

const CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;
const PLAYLIST_ID_REGEX = /^(?:PL|UU)[a-zA-Z0-9_-]{14,48}$/;
const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export interface RawDiscoveredYouTubeVideo {
  videoId: string;
  channelId: string;
  channelTitle: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnailUrl: string;
  discoveryMethod: 'youtube-data-api' | 'youtube-rss';
  durationSeconds?: number | null;
  viewCount?: number | null;
  likeCount?: number | null;
  privacyStatus?: string | null;
  embeddable?: boolean | null;
  allowedRegions?: string[] | null;
  blockedRegions?: string[] | null;
  playlistId?: string;
  playlistTitle?: string;
}

export interface ChannelDiscoveryOptions {
  mode?: 'incremental' | 'full_backfill' | 'resume';
  /** Resume token from a previous paginated run (YouTube Data API v3) */
  pageToken?: string | null;
  /** Maximum pages to fetch in one sync batch (50 items/page in Data API v3; default 20 = 1000/batch, unlimited across resumable runs) */
  maxPages?: number;
  /** Legacy per-channel item cap when running quick incremental checks */
  maxResults?: number;
  /** Known video IDs for incremental early-stop so we never re-download the entire channel unnecessarily */
  knownVideoIds?: ReadonlySet<string>;
  /** Verified official YouTube playlist IDs (PL...) to also scan in RSS or API mode */
  knownPlaylistIds?: string[];
  /** Whether to also auto-scan official playlists referenced in RSS descriptions */
  discoverReferencedPlaylists?: boolean;
}

export interface ChannelDiscoveryResult {
  channelId: string;
  uploadsPlaylistId?: string | null;
  method: 'youtube-data-api' | 'youtube-rss';
  videos: RawDiscoveredYouTubeVideo[];
  pagesFetched: number;
  totalResultsAvailable: number | null;
  nextPageToken: string | null;
  hasMorePages: boolean;
  quotaExceeded: boolean;
  playlistsScanned: number;
  discoveredPlaylistIds: string[];
  error?: string;
}

export function isValidChannelId(channelId: string): boolean {
  return CHANNEL_ID_REGEX.test(channelId.trim());
}

export function isValidPlaylistId(playlistId: string): boolean {
  return PLAYLIST_ID_REGEX.test(playlistId.trim());
}

export function extractYouTubePlaylistIdFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (PLAYLIST_ID_REGEX.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'www.youtu.be'
    ) {
      const list = parsed.searchParams.get('list')?.trim() || '';
      if (PLAYLIST_ID_REGEX.test(list)) return list;
    }
  } catch {
    // Fall through
  }
  return null;
}

export function extractYouTubeVideoIdFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (VIDEO_ID_REGEX.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return VIDEO_ID_REGEX.test(seg) ? seg : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'www.youtube-nocookie.com'
    ) {
      const vParam = parsed.searchParams.get('v')?.trim() || '';
      if (VIDEO_ID_REGEX.test(vParam)) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
        return VIDEO_ID_REGEX.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // Fall through
  }
  return null;
}

function getYouTubeApiKey(): string | null {
  const key = process.env.YOUTUBE_DATA_API_KEY?.trim();
  return key && key.length > 10 ? key : null;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .trim();
}

export function parseIso8601DurationSeconds(iso?: string): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  return hours * 3600 + mins * 60 + secs;
}

function extractPlaylistIdsFromText(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const matches = text.matchAll(/[?&]list=(PL[a-zA-Z0-9_-]{16,42})/g);
  for (const m of matches) {
    if (m[1] && isValidPlaylistId(m[1])) {
      found.add(m[1]);
    }
  }
  return Array.from(found);
}

/**
 * Classifies a YouTube distributor upload so trailers, PVs, previews, clips, highlights,
 * shorts, recaps, openings/endings, and livestreams are strictly excluded from episode matching.
 */
export function classifyYouTubeUploadContent(
  title: string,
  description: string,
  durationSeconds?: number | null
): {
  contentType: DiscoveredVideoContentType;
  isEpisodeCandidate: boolean;
  reason: string;
} {
  const t = title.trim();
  const lower = t.toLowerCase();
  const descLower = description.slice(0, 600).toLowerCase();

  // 1. YouTube Shorts & ultra-short clips
  if (/#shorts?\b/i.test(t) || /\b60 seconds\b/i.test(lower)) {
    return { contentType: 'shorts', isEpisodeCandidate: false, reason: 'Tagged as YouTube Short.' };
  }
  if (typeof durationSeconds === 'number' && durationSeconds > 0 && durationSeconds < 300) {
    if (/(opening|ending|theme song|\bop\b|\bed\b|creditless)/i.test(lower)) {
      return {
        contentType: 'opening_ending',
        isEpisodeCandidate: false,
        reason: `Short duration (${Math.round(durationSeconds)}s) opening/ending video.`,
      };
    }
    return {
      contentType: 'clip',
      isEpisodeCandidate: false,
      reason: `Video duration (${Math.round(durationSeconds)}s) is too short for a full episode.`,
    };
  }

  // 2. Previews, trailers, PVs, teasers, announcements
  if (
    /\b(preview\s+of\s+episode|episode\s*\d+\s*preview|next\s+episode\s+preview|official\s+trailer|main\s+trailer|teaser\s+trailer|teaser|trailer|\bpv\s*\d*\b|promo\s+video|promotional\s+video|character\s+pv|commercial|\bcm\b|dub\s+announcement|announcement\s+pv)\b/i.test(
      lower
    ) ||
    /\bpreview\b/i.test(lower) ||
    /前導預告|正式預告|預告/u.test(t)
  ) {
    const isPv = /\bpv\b|promo|teaser|預告/i.test(t);
    return {
      contentType: isPv ? 'pv' : 'trailer',
      isEpisodeCandidate: false,
      reason: 'Title indicates trailer, PV, or episode preview rather than full episode.',
    };
  }

  // 3. Recaps / Look back / Digest
  if (
    /\b(look\s+back\s+on|recap|summary|digest|story\s+so\s+far|in\s+\d+\s+minutes|catch\s+up)\b/i.test(
      lower
    )
  ) {
    return {
      contentType: 'recap',
      isEpisodeCandidate: false,
      reason: 'Title indicates recap or look-back video.',
    };
  }

  // 4. Highlights, clips, scenes, best-of compilations, memes
  if (
    /\b(anime\s+highlight|highlights?|official\s+clip|clip\b|best\s+moments?|funny\s+moments?|scene\b|compilation|top\s+\d+|behind\s+the\s+scenes|interview|voice\s+actor|cast\s+talk|event\s+report)\b/i.test(
      lower
    )
  ) {
    return {
      contentType: 'clip',
      isEpisodeCandidate: false,
      reason: 'Title indicates highlight clip, scene, or promotional featurette.',
    };
  }

  // 5. Openings, Endings, Theme songs, OST, Music Videos
  if (
    /\b(creditless\s+opening|creditless\s+ending|non-credit|opening\s+theme|ending\s+theme|theme\s+song|music\s+video|\bop\s*\d*\b|\bed\s*\d*\b|\bost\b|soundtrack)\b/i.test(
      lower
    )
  ) {
    return {
      contentType: 'opening_ending',
      isEpisodeCandidate: false,
      reason: 'Title indicates opening/ending sequence or music video.',
    };
  }

  // 6. Marathons / 24/7 livestreams / multi-episode omnibus streams
  if (
    /\b(24\/7|livestream|live\s+stream|marathon|full\s+season\s+marathon|episodes?\s+\d+\s*[-~–]\s*\d+)\b/i.test(
      lower
    )
  ) {
    return {
      contentType: 'livestream',
      isEpisodeCandidate: false,
      reason: 'Title indicates marathon, multi-episode compilation, or livestream.',
    };
  }

  // 7. Positive episode signal check: require explicit episode indicator so random uploads are ignored
  const hasEpisodePattern =
    /\b(?:episode|ep\.?)\s*[-:#]?\s*\d{1,4}[a-z]?\b/i.test(t) ||
    /\bS\d{1,2}\s*E\d{1,4}[a-z]?\b/i.test(t) ||
    /(?:^|\s|》|⟫|】)#\s*\d{1,4}(?:\s|$|\(|\[|【|\|)/i.test(t) ||
    /第\s*\d{1,4}\s*[話话集]/u.test(t) ||
    /\bepisode\s*[-:#]?\s*\d{1,4}\b/i.test(descLower);

  if (!hasEpisodePattern) {
    return {
      contentType: 'other',
      isEpisodeCandidate: false,
      reason: 'No explicit single-episode number indicator found in title.',
    };
  }

  return {
    contentType: 'full_episode',
    isEpisodeCandidate: true,
    reason: 'Matches official single-episode upload pattern.',
  };
}

/**
 * Fetches rich video metadata in batches of 50 IDs (YouTube Data API v3 max per request)
 * including duration, viewCount, likeCount, privacyStatus, embeddable, and regionRestriction.
 */
async function hydrateVideoDetailsBatch(
  videos: RawDiscoveredYouTubeVideo[],
  apiKey: string
): Promise<{ quotaExceeded: boolean }> {
  const BATCH_SIZE = 50;
  for (let i = 0; i < videos.length; i += BATCH_SIZE) {
    const chunk = videos.slice(i, i + BATCH_SIZE);
    const idsParam = chunk.map((v) => v.videoId).join(',');
    const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,status,statistics&id=${encodeURIComponent(
      idsParam
    )}&key=${encodeURIComponent(apiKey)}`;

    const resp = await fetch(url, { signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (!resp) continue;

    if (resp.status === 403 || resp.status === 429) {
      const errBody = await resp.text().catch(() => '');
      if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(errBody) || resp.status === 429) {
        return { quotaExceeded: true };
      }
      continue;
    }
    if (!resp.ok) continue;

    const json = (await resp.json()) as {
      items?: Array<{
        id?: string;
        contentDetails?: {
          duration?: string;
          regionRestriction?: { allowed?: string[]; blocked?: string[] };
        };
        status?: {
          privacyStatus?: string;
          embeddable?: boolean;
        };
        statistics?: {
          viewCount?: string;
          likeCount?: string;
        };
      }>;
    };

    const byId = new Map((json.items || []).filter((x) => x.id).map((x) => [x.id!, x]));
    for (const item of chunk) {
      const details = byId.get(item.videoId);
      if (!details) continue;
      item.durationSeconds = parseIso8601DurationSeconds(details.contentDetails?.duration);
      item.privacyStatus = details.status?.privacyStatus ?? null;
      item.embeddable =
        typeof details.status?.embeddable === 'boolean' ? details.status.embeddable : null;
      item.allowedRegions = details.contentDetails?.regionRestriction?.allowed ?? null;
      item.blockedRegions = details.contentDetails?.regionRestriction?.blocked ?? null;
      const views = Number(details.statistics?.viewCount);
      const likes = Number(details.statistics?.likeCount);
      item.viewCount = Number.isFinite(views) ? views : null;
      item.likeCount = Number.isFinite(likes) ? likes : null;
    }
  }
  return { quotaExceeded: false };
}

/**
 * Path A: Official YouTube Data API v3 channel uploads discovery with FULL `nextPageToken` pagination.
 *
 * Uses:
 *   1. `channels.list?part=contentDetails,snippet` -> official uploads playlist (`UU...`)
 *   2. `playlistItems.list?part=snippet,contentDetails&maxResults=50&pageToken=...` in a loop
 *   3. `videos.list?part=contentDetails,status,statistics` in batches of 50
 *
 * Imposes NO arbitrary 807-video or 1,000-video catalogue ceiling — follows `nextPageToken` across
 * resumable batches and saves cursor state cleanly if YouTube API quota pauses a sync.
 */
async function discoverViaYouTubeDataApi(
  channelId: string,
  options: ChannelDiscoveryOptions,
  apiKey: string
): Promise<ChannelDiscoveryResult> {
  const mode = options.mode ?? 'incremental';
  // YouTube Data API v3 maxResults per request is 50
  const maxPages =
    typeof options.maxPages === 'number' && options.maxPages > 0
      ? Math.min(200, Math.floor(options.maxPages))
      : mode === 'full_backfill' || mode === 'resume'
        ? 25 // Up to 1,250 videos per batch; resumable seamlessly with nextPageToken until 100% complete
        : 3; // Incremental check fetches up to 150 newest videos (stops early once known IDs reached)

  let uploadsPlaylistId: string | null = null;
  let channelTitle = '';

  try {
    const chanUrl = `https://www.googleapis.com/youtube/v3/channels?part=contentDetails,snippet&id=${encodeURIComponent(
      channelId
    )}&key=${encodeURIComponent(apiKey)}`;
    const chanResp = await fetch(chanUrl, { signal: AbortSignal.timeout(10000) });

    if (chanResp.status === 403 || chanResp.status === 429) {
      const errText = await chanResp.text().catch(() => '');
      const isQuota = /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(errText) || chanResp.status === 429;
      return {
        channelId,
        uploadsPlaylistId: null,
        method: 'youtube-data-api',
        videos: [],
        pagesFetched: 0,
        totalResultsAvailable: null,
        nextPageToken: options.pageToken ?? null,
        hasMorePages: true,
        quotaExceeded: isQuota,
        playlistsScanned: 0,
        discoveredPlaylistIds: [],
        error: isQuota
          ? 'YouTube Data API daily quota exceeded. Sync paused safely and can resume later.'
          : `YouTube Data API channels error (HTTP ${chanResp.status})`,
      };
    }

    if (!chanResp.ok) {
      return {
        channelId,
        uploadsPlaylistId: null,
        method: 'youtube-data-api',
        videos: [],
        pagesFetched: 0,
        totalResultsAvailable: null,
        nextPageToken: options.pageToken ?? null,
        hasMorePages: false,
        quotaExceeded: false,
        playlistsScanned: 0,
        discoveredPlaylistIds: [],
        error: `YouTube Data API channels error (HTTP ${chanResp.status})`,
      };
    }

    const chanJson = (await chanResp.json()) as {
      items?: Array<{
        snippet?: { title?: string };
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }>;
    };
    uploadsPlaylistId = chanJson.items?.[0]?.contentDetails?.relatedPlaylists?.uploads ?? null;
    channelTitle = chanJson.items?.[0]?.snippet?.title || '';
    if (!uploadsPlaylistId) {
      return {
        channelId,
        uploadsPlaylistId: null,
        method: 'youtube-data-api',
        videos: [],
        pagesFetched: 0,
        totalResultsAvailable: null,
        nextPageToken: null,
        hasMorePages: false,
        quotaExceeded: false,
        playlistsScanned: 0,
        discoveredPlaylistIds: [],
        error: 'Channel uploads playlist not found via YouTube Data API.',
      };
    }

    const allVideos: RawDiscoveredYouTubeVideo[] = [];
    const seenInRun = new Set<string>();
    const discoveredPlaylists = new Set<string>();
    let currentPageToken: string | null = options.pageToken ?? null;
    let pagesFetched = 0;
    let totalResultsAvailable: number | null = null;
    let quotaExceeded = false;
    let reachedKnownBoundary = false;

    while (pagesFetched < maxPages) {
      const listUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
      listUrl.searchParams.set('part', 'snippet,contentDetails');
      listUrl.searchParams.set('playlistId', uploadsPlaylistId);
      listUrl.searchParams.set('maxResults', '50');
      listUrl.searchParams.set('key', apiKey);
      if (currentPageToken) {
        listUrl.searchParams.set('pageToken', currentPageToken);
      }

      const listResp = await fetch(listUrl.toString(), { signal: AbortSignal.timeout(12000) });

      if (listResp.status === 403 || listResp.status === 429) {
        const errText = await listResp.text().catch(() => '');
        quotaExceeded =
          /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(errText) ||
          listResp.status === 429;
        break;
      }

      if (!listResp.ok) {
        return {
          channelId,
          uploadsPlaylistId,
          method: 'youtube-data-api',
          videos: allVideos,
          pagesFetched,
          totalResultsAvailable,
          nextPageToken: currentPageToken,
          hasMorePages: Boolean(currentPageToken),
          quotaExceeded: false,
          playlistsScanned: 1,
          discoveredPlaylistIds: Array.from(discoveredPlaylists),
          error: `YouTube Data API playlistItems error (HTTP ${listResp.status}) after ${pagesFetched} pages.`,
        };
      }

      const listJson = (await listResp.json()) as {
        nextPageToken?: string;
        pageInfo?: { totalResults?: number; resultsPerPage?: number };
        items?: Array<{
          snippet?: {
            title?: string;
            description?: string;
            publishedAt?: string;
            channelTitle?: string;
            thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
            resourceId?: { videoId?: string };
          };
          contentDetails?: { videoId?: string; videoPublishedAt?: string };
        }>;
      };

      pagesFetched++;
      if (typeof listJson.pageInfo?.totalResults === 'number') {
        totalResultsAvailable = listJson.pageInfo.totalResults;
      }

      let newOnThisPage = 0;
      const pageItems = listJson.items || [];
      for (const item of pageItems) {
        const videoId = (
          item.contentDetails?.videoId ||
          item.snippet?.resourceId?.videoId ||
          ''
        ).trim();
        const title = (item.snippet?.title || '').trim();
        if (!VIDEO_ID_REGEX.test(videoId) || !title) continue;
        if (title === 'Deleted video' || title === 'Private video') continue;
        if (seenInRun.has(videoId)) continue;
        seenInRun.add(videoId);

        const desc = (item.snippet?.description || '').trim().slice(0, 1200);
        for (const plId of extractPlaylistIdsFromText(desc)) {
          discoveredPlaylists.add(plId);
        }

        if (!options.knownVideoIds?.has(videoId)) {
          newOnThisPage++;
        }

        allVideos.push({
          videoId,
          channelId,
          channelTitle: item.snippet?.channelTitle || channelTitle,
          title,
          description: desc,
          publishedAt:
            item.contentDetails?.videoPublishedAt ||
            item.snippet?.publishedAt ||
            new Date().toISOString(),
          thumbnailUrl:
            item.snippet?.thumbnails?.high?.url ||
            item.snippet?.thumbnails?.medium?.url ||
            `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          discoveryMethod: 'youtube-data-api',
          durationSeconds: null,
          viewCount: null,
          likeCount: null,
          playlistId: uploadsPlaylistId,
        });
      }

      currentPageToken = listJson.nextPageToken ?? null;

      // Incremental mode stops cleanly once an entire page contains only previously indexed videos
      if (mode === 'incremental' && options.knownVideoIds && pageItems.length > 0 && newOnThisPage === 0) {
        reachedKnownBoundary = true;
        break;
      }

      if (!currentPageToken) {
        break;
      }
    }

    // Batch-hydrate durations, view/like statistics, privacyStatus, embeddable, and regionRestriction
    if (allVideos.length > 0 && !quotaExceeded) {
      const hydrate = await hydrateVideoDetailsBatch(allVideos, apiKey);
      if (hydrate.quotaExceeded) {
        quotaExceeded = true;
      }
    }

    const hasMorePages = Boolean(currentPageToken) && !reachedKnownBoundary;

    return {
      channelId,
      uploadsPlaylistId,
      method: 'youtube-data-api',
      videos: allVideos,
      pagesFetched,
      totalResultsAvailable,
      nextPageToken: hasMorePages ? currentPageToken : null,
      hasMorePages,
      quotaExceeded,
      playlistsScanned: 1,
      discoveredPlaylistIds: Array.from(discoveredPlaylists),
      error: quotaExceeded
        ? `YouTube Data API quota limit reached after ${pagesFetched} pages (${allVideos.length} videos). Saved resume token.`
        : undefined,
    };
  } catch (err) {
    return {
      channelId,
      uploadsPlaylistId,
      method: 'youtube-data-api',
      videos: [],
      pagesFetched: 0,
      totalResultsAvailable: null,
      nextPageToken: options.pageToken ?? null,
      hasMorePages: Boolean(options.pageToken),
      quotaExceeded: false,
      playlistsScanned: 0,
      discoveredPlaylistIds: [],
      error: err instanceof Error ? err.message : 'YouTube Data API request failed.',
    };
  }
}

/**
 * Parses an official YouTube Atom/RSS feed XML (`channel_id=UC...` or `playlist_id=PL...`),
 * extracting videoId, title, description, publishedAt, thumbnailUrl, and real `<media:statistics views="..."/>`.
 */
function parseYouTubeRssXml(
  xml: string,
  expectedChannelId: string,
  playlistMeta?: { playlistId: string }
): { videos: RawDiscoveredYouTubeVideo[]; feedTitle: string; referencedPlaylists: string[] } {
  const feedTitleMatch = xml.match(/<title>([\s\S]*?)<\/title>/);
  const feedTitle = feedTitleMatch ? decodeXmlEntities(feedTitleMatch[1]) : '';
  const feedAuthorMatch = xml.match(/<author>\s*<name>([\s\S]*?)<\/name>/);
  const fallbackChannelTitle = feedAuthorMatch ? decodeXmlEntities(feedAuthorMatch[1]) : '';

  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  const videos: RawDiscoveredYouTubeVideo[] = [];
  const referencedPlaylists = new Set<string>();

  for (const match of entries) {
    const block = match[1];
    const videoIdRaw = (block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1]?.trim() || '';
    if (!VIDEO_ID_REGEX.test(videoIdRaw)) continue;

    const entryChannelId =
      (block.match(/<yt:channelId>([^<]+)<\/yt:channelId>/) || [])[1]?.trim() || expectedChannelId;

    // Security & attribution guard: when scanning a playlist, only keep videos uploaded by this distributor channel
    if (expectedChannelId && entryChannelId && entryChannelId !== expectedChannelId) {
      continue;
    }

    const titleRaw = (block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
    const publishedRaw = (block.match(/<published>([^<]+)<\/published>/) || [])[1]?.trim() || '';
    const descRaw = (block.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1] || '';
    const authorRaw =
      (block.match(/<author>\s*<name>([\s\S]*?)<\/name>/) || [])[1] || fallbackChannelTitle;
    const thumbAttr =
      (block.match(/<media:thumbnail[^>]+url="([^"]+)"/) || [])[1] ||
      `https://i.ytimg.com/vi/${videoIdRaw}/hqdefault.jpg`;
    const viewsRaw = (block.match(/<media:statistics[^>]+views="(\d+)"/) || [])[1];
    const parsedViews = viewsRaw ? Number(viewsRaw) : null;

    const title = decodeXmlEntities(titleRaw);
    if (!title) continue;

    const description = decodeXmlEntities(descRaw).slice(0, 1200);
    for (const plId of extractPlaylistIdsFromText(description)) {
      referencedPlaylists.add(plId);
    }

    videos.push({
      videoId: videoIdRaw,
      channelId: entryChannelId || expectedChannelId,
      channelTitle: decodeXmlEntities(authorRaw),
      title,
      description,
      publishedAt: publishedRaw || new Date().toISOString(),
      thumbnailUrl: thumbAttr.startsWith('https://')
        ? thumbAttr
        : `https://i.ytimg.com/vi/${videoIdRaw}/hqdefault.jpg`,
      discoveryMethod: 'youtube-rss',
      durationSeconds: null,
      viewCount: parsedViews !== null && Number.isFinite(parsedViews) ? parsedViews : null,
      likeCount: null,
      playlistId: playlistMeta?.playlistId,
      playlistTitle: playlistMeta ? feedTitle : undefined,
    });
  }

  return {
    videos,
    feedTitle,
    referencedPlaylists: Array.from(referencedPlaylists),
  };
}

/**
 * Fetches an official YouTube Playlist Atom/RSS feed (`playlist_id=PL...`).
 */
export async function discoverPlaylistViaRssFeed(
  playlistId: string,
  expectedChannelId: string
): Promise<{ videos: RawDiscoveredYouTubeVideo[]; playlistTitle: string; error?: string }> {
  const cleanPl = playlistId.trim();
  if (!isValidPlaylistId(cleanPl)) {
    return { videos: [], playlistTitle: '', error: 'Invalid YouTube playlist ID.' };
  }
  try {
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(
      cleanPl
    )}`;
    const resp = await fetch(feedUrl, {
      headers: {
        'User-Agent': 'ANIKORA-Watch-Discovery/2.0',
        Accept: 'application/atom+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) {
      return {
        videos: [],
        playlistTitle: '',
        error: `Playlist RSS returned HTTP ${resp.status}.`,
      };
    }
    const xml = await resp.text();
    const parsed = parseYouTubeRssXml(xml, expectedChannelId, { playlistId: cleanPl });
    return { videos: parsed.videos, playlistTitle: parsed.feedTitle };
  } catch (err) {
    return {
      videos: [],
      playlistTitle: '',
      error: err instanceof Error ? err.message : 'Playlist RSS fetch failed.',
    };
  }
}

/**
 * Path B: Official public YouTube Channel Atom/RSS Feed (`channel_id=UC...`)
 * + automatic official series Playlist RSS expansion (`playlist_id=PL...`) discovered from
 * official episode descriptions and registered distributor playlists.
 */
async function discoverViaYouTubeRssFeed(
  channelId: string,
  options: ChannelDiscoveryOptions
): Promise<ChannelDiscoveryResult> {
  try {
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(
      channelId
    )}`;
    const resp = await fetch(feedUrl, {
      headers: {
        'User-Agent': 'ANIKORA-Watch-Discovery/2.0',
        Accept: 'application/atom+xml, application/xml, text/xml',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!resp.ok) {
      return {
        channelId,
        uploadsPlaylistId: null,
        method: 'youtube-rss',
        videos: [],
        pagesFetched: 0,
        totalResultsAvailable: null,
        nextPageToken: null,
        hasMorePages: false,
        quotaExceeded: false,
        playlistsScanned: 0,
        discoveredPlaylistIds: [],
        error: `YouTube channel RSS feed returned HTTP ${resp.status}.`,
      };
    }

    const xml = await resp.text();
    const channelParsed = parseYouTubeRssXml(xml, channelId);

    const videosById = new Map<string, RawDiscoveredYouTubeVideo>();
    for (const v of channelParsed.videos) {
      videosById.set(v.videoId, v);
    }

    // Collect official playlists from both distributor config & official video descriptions
    const playlistQueue = new Set<string>();
    for (const pl of options.knownPlaylistIds || []) {
      if (isValidPlaylistId(pl)) playlistQueue.add(pl);
    }
    if (options.discoverReferencedPlaylists !== false) {
      for (const pl of channelParsed.referencedPlaylists) {
        playlistQueue.add(pl);
      }
    }

    let playlistsScanned = 0;
    const maxPlaylistsToScan = options.mode === 'full_backfill' ? 12 : 6;
    for (const plId of Array.from(playlistQueue).slice(0, maxPlaylistsToScan)) {
      const plRes = await discoverPlaylistViaRssFeed(plId, channelId);
      if (!plRes.error) {
        playlistsScanned++;
        for (const pv of plRes.videos) {
          const existing = videosById.get(pv.videoId);
          if (existing) {
            // Attach playlist context onto already-seen upload
            if (!existing.playlistId && pv.playlistId) existing.playlistId = pv.playlistId;
            if (!existing.playlistTitle && pv.playlistTitle) existing.playlistTitle = pv.playlistTitle;
            if (existing.viewCount == null && pv.viewCount != null) existing.viewCount = pv.viewCount;
          } else {
            videosById.set(pv.videoId, pv);
          }
        }
      }
    }

    const allVideos = Array.from(videosById.values());
    const sliced =
      typeof options.maxResults === 'number' && options.maxResults > 0 && options.mode !== 'full_backfill'
        ? allVideos.slice(0, options.maxResults)
        : allVideos;

    return {
      channelId,
      uploadsPlaylistId: null,
      method: 'youtube-rss',
      videos: sliced,
      pagesFetched: 1,
      totalResultsAvailable: null,
      nextPageToken: null,
      hasMorePages: false,
      quotaExceeded: false,
      playlistsScanned,
      discoveredPlaylistIds: Array.from(playlistQueue),
    };
  } catch (err) {
    return {
      channelId,
      uploadsPlaylistId: null,
      method: 'youtube-rss',
      videos: [],
      pagesFetched: 0,
      totalResultsAvailable: null,
      nextPageToken: null,
      hasMorePages: false,
      quotaExceeded: false,
      playlistsScanned: 0,
      discoveredPlaylistIds: [],
      error: err instanceof Error ? err.message : 'YouTube RSS feed fetch failed.',
    };
  }
}

/**
 * Discovers uploads for an approved official YouTube distributor channel.
 *
 * - When `YOUTUBE_DATA_API_KEY` is configured: runs full `nextPageToken` paginated sync via
 *   official YouTube Data API v3 (`channels.list` -> `playlistItems.list(maxResults=50)` ->
 *   batched `videos.list(50)`), supporting unlimited pages and quota-safe resumption.
 * - When `YOUTUBE_DATA_API_KEY` is absent or quota-paused: uses official YouTube Channel Atom/RSS
 *   feeds PLUS automatic official series Playlist RSS expansion (`playlist_id=PL...`).
 */
export async function discoverChannelUploads(
  channelId: string,
  optionsOrMax: number | ChannelDiscoveryOptions = 15
): Promise<ChannelDiscoveryResult> {
  const cleanId = channelId.trim();
  if (!isValidChannelId(cleanId)) {
    return {
      channelId: cleanId,
      uploadsPlaylistId: null,
      method: 'youtube-rss',
      videos: [],
      pagesFetched: 0,
      totalResultsAvailable: null,
      nextPageToken: null,
      hasMorePages: false,
      quotaExceeded: false,
      playlistsScanned: 0,
      discoveredPlaylistIds: [],
      error: 'Invalid YouTube channel ID (must be 24 characters starting with UC).',
    };
  }

  const options: ChannelDiscoveryOptions =
    typeof optionsOrMax === 'number' ? { maxResults: optionsOrMax } : optionsOrMax;

  const apiKey = getYouTubeApiKey();
  if (apiKey) {
    const apiResult = await discoverViaYouTubeDataApi(cleanId, options, apiKey);
    if (!apiResult.error || apiResult.videos.length > 0 || apiResult.quotaExceeded) {
      return apiResult;
    }
    const rssFallback = await discoverViaYouTubeRssFeed(cleanId, options);
    if (!rssFallback.error) {
      return rssFallback;
    }
    return {
      ...apiResult,
      error: `${apiResult.error}; RSS fallback also failed: ${rssFallback.error}`,
    };
  }

  return discoverViaYouTubeRssFeed(cleanId, options);
}

export interface PaginatedPlaylistFetchResult {
  playlistId: string;
  playlistTitle: string;
  playlistChannelId: string | null;
  playlistChannelTitle: string | null;
  method: 'youtube-data-api' | 'youtube-rss';
  videos: RawDiscoveredYouTubeVideo[];
  pagesFetched: number;
  totalResultsAvailable: number | null;
  hasMorePages: boolean;
  quotaExceeded: boolean;
  error?: string;
}

/**
 * Fetches ALL accessible items from a YouTube playlist using YouTube Data API v3 pagination
 * (`playlists.list` + `playlistItems.list(maxResults=50)` + batched `videos.list(50)`) when
 * `YOUTUBE_DATA_API_KEY` is configured, or falls back to the official YouTube Playlist Atom/RSS
 * feed (`playlist_id=PL...`) when no Data API key is set.
 *
 * Security: strictly validates playlistId against `PLAYLIST_ID_REGEX` and only connects to
 * hardcoded `googleapis.com` / `youtube.com` endpoints (zero SSRF).
 */
export async function fetchYouTubePlaylistPaginated(
  playlistInput: string,
  options: { maxPages?: number } = {}
): Promise<PaginatedPlaylistFetchResult> {
  const playlistId = extractYouTubePlaylistIdFromInput(playlistInput);
  if (!playlistId) {
    return {
      playlistId: playlistInput.trim(),
      playlistTitle: '',
      playlistChannelId: null,
      playlistChannelTitle: null,
      method: 'youtube-rss',
      videos: [],
      pagesFetched: 0,
      totalResultsAvailable: null,
      hasMorePages: false,
      quotaExceeded: false,
      error: 'Invalid YouTube playlist URL or playlist ID (expected PL... or UU...).',
    };
  }

  const apiKey = getYouTubeApiKey();
  const maxPages =
    typeof options.maxPages === 'number' && options.maxPages > 0
      ? Math.min(100, Math.floor(options.maxPages))
      : 20;

  if (apiKey) {
    try {
      let playlistTitle = '';
      let playlistChannelId: string | null = null;
      let playlistChannelTitle: string | null = null;

      // 1. Fetch playlist title & owner channel
      const metaUrl = `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(
        playlistId
      )}&key=${encodeURIComponent(apiKey)}`;
      const metaResp = await fetch(metaUrl, { signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (metaResp && metaResp.ok) {
        const metaJson = (await metaResp.json()) as {
          items?: Array<{ snippet?: { title?: string; channelId?: string; channelTitle?: string } }>;
        };
        const snip = metaJson.items?.[0]?.snippet;
        playlistTitle = (snip?.title || '').trim();
        playlistChannelId = snip?.channelId || null;
        playlistChannelTitle = snip?.channelTitle || null;
      }

      // 2. Paginate all playlist items via nextPageToken
      const allVideos: RawDiscoveredYouTubeVideo[] = [];
      const seen = new Set<string>();
      let pageToken: string | null = null;
      let pagesFetched = 0;
      let totalResultsAvailable: number | null = null;
      let quotaExceeded = false;

      while (pagesFetched < maxPages) {
        const listUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
        listUrl.searchParams.set('part', 'snippet,contentDetails');
        listUrl.searchParams.set('playlistId', playlistId);
        listUrl.searchParams.set('maxResults', '50');
        listUrl.searchParams.set('key', apiKey);
        if (pageToken) listUrl.searchParams.set('pageToken', pageToken);

        const listResp = await fetch(listUrl.toString(), { signal: AbortSignal.timeout(12000) });
        if (listResp.status === 403 || listResp.status === 429) {
          const errText = await listResp.text().catch(() => '');
          quotaExceeded =
            /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(errText) ||
            listResp.status === 429;
          break;
        }
        if (!listResp.ok) {
          return {
            playlistId,
            playlistTitle,
            playlistChannelId,
            playlistChannelTitle,
            method: 'youtube-data-api',
            videos: allVideos,
            pagesFetched,
            totalResultsAvailable,
            hasMorePages: Boolean(pageToken),
            quotaExceeded: false,
            error: `YouTube Data API playlistItems returned HTTP ${listResp.status}.`,
          };
        }

        const listJson = (await listResp.json()) as {
          nextPageToken?: string;
          pageInfo?: { totalResults?: number };
          items?: Array<{
            snippet?: {
              title?: string;
              description?: string;
              publishedAt?: string;
              videoOwnerChannelId?: string;
              videoOwnerChannelTitle?: string;
              channelId?: string;
              channelTitle?: string;
              thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
              resourceId?: { videoId?: string };
            };
            contentDetails?: { videoId?: string; videoPublishedAt?: string };
          }>;
        };

        pagesFetched++;
        if (typeof listJson.pageInfo?.totalResults === 'number') {
          totalResultsAvailable = listJson.pageInfo.totalResults;
        }

        for (const item of listJson.items || []) {
          const videoId = (
            item.contentDetails?.videoId ||
            item.snippet?.resourceId?.videoId ||
            ''
          ).trim();
          const title = (item.snippet?.title || '').trim();
          if (!VIDEO_ID_REGEX.test(videoId) || !title) continue;
          if (title === 'Deleted video' || title === 'Private video') continue;
          if (seen.has(videoId)) continue;
          seen.add(videoId);

          const chId =
            item.snippet?.videoOwnerChannelId ||
            item.snippet?.channelId ||
            playlistChannelId ||
            '';
          const chTitle =
            item.snippet?.videoOwnerChannelTitle ||
            item.snippet?.channelTitle ||
            playlistChannelTitle ||
            '';

          allVideos.push({
            videoId,
            channelId: chId,
            channelTitle: chTitle,
            title,
            description: (item.snippet?.description || '').trim().slice(0, 1200),
            publishedAt:
              item.contentDetails?.videoPublishedAt ||
              item.snippet?.publishedAt ||
              new Date().toISOString(),
            thumbnailUrl:
              item.snippet?.thumbnails?.high?.url ||
              item.snippet?.thumbnails?.medium?.url ||
              `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            discoveryMethod: 'youtube-data-api',
            durationSeconds: null,
            viewCount: null,
            likeCount: null,
            playlistId,
            playlistTitle: playlistTitle || undefined,
          });
        }

        pageToken = listJson.nextPageToken ?? null;
        if (!pageToken) break;
      }

      if (allVideos.length > 0 && !quotaExceeded) {
        const hydrate = await hydrateVideoDetailsBatch(allVideos, apiKey);
        if (hydrate.quotaExceeded) quotaExceeded = true;
      }

      return {
        playlistId,
        playlistTitle,
        playlistChannelId,
        playlistChannelTitle,
        method: 'youtube-data-api',
        videos: allVideos,
        pagesFetched,
        totalResultsAvailable,
        hasMorePages: Boolean(pageToken),
        quotaExceeded,
        error: quotaExceeded
          ? 'YouTube Data API quota limit reached while reading playlist.'
          : undefined,
      };
    } catch (err) {
      // Fall back to RSS if Data API call fails transiently
      const rss = await discoverPlaylistViaRssFeed(playlistId, '');
      if (!rss.error) {
        return {
          playlistId,
          playlistTitle: rss.playlistTitle,
          playlistChannelId: rss.videos[0]?.channelId || null,
          playlistChannelTitle: rss.videos[0]?.channelTitle || null,
          method: 'youtube-rss',
          videos: rss.videos,
          pagesFetched: 1,
          totalResultsAvailable: rss.videos.length,
          hasMorePages: false,
          quotaExceeded: false,
        };
      }
      return {
        playlistId,
        playlistTitle: '',
        playlistChannelId: null,
        playlistChannelTitle: null,
        method: 'youtube-data-api',
        videos: [],
        pagesFetched: 0,
        totalResultsAvailable: null,
        hasMorePages: false,
        quotaExceeded: false,
        error: err instanceof Error ? err.message : 'Failed to load YouTube playlist.',
      };
    }
  }

  // Fallback without API key: Official YouTube Playlist Atom/RSS feed (up to 15 latest items)
  const rss = await discoverPlaylistViaRssFeed(playlistId, '');
  if (rss.error) {
    return {
      playlistId,
      playlistTitle: '',
      playlistChannelId: null,
      playlistChannelTitle: null,
      method: 'youtube-rss',
      videos: [],
      pagesFetched: 0,
      totalResultsAvailable: null,
      hasMorePages: false,
      quotaExceeded: false,
      error: rss.error,
    };
  }
  return {
    playlistId,
    playlistTitle: rss.playlistTitle,
    playlistChannelId: rss.videos[0]?.channelId || null,
    playlistChannelTitle: rss.videos[0]?.channelTitle || null,
    method: 'youtube-rss',
    videos: rss.videos,
    pagesFetched: 1,
    totalResultsAvailable: rss.videos.length,
    hasMorePages: false,
    quotaExceeded: false,
  };
}

/**
 * Matches a YouTube channel ID, handle/URL, or channel title against registered official distributors.
 */
export function matchChannelToDistributor(
  info: { channelId?: string | null; authorUrl?: string | null; channelTitle?: string | null },
  distributors: WatchProvider[]
): WatchProvider | null {
  const chId = (info.channelId || '').trim();
  if (chId) {
    const exact = distributors.find((d) => d.channelId === chId);
    if (exact) return exact;
  }

  const authorUrlLower = (info.authorUrl || '').trim().toLowerCase();
  if (authorUrlLower) {
    for (const d of distributors) {
      const handle = (d.channelHandle || '').trim().toLowerCase();
      if (handle && authorUrlLower.includes(handle)) return d;
      if (d.channelId && authorUrlLower.includes(d.channelId.toLowerCase())) return d;
    }
  }

  const nameLower = (info.channelTitle || '').trim().toLowerCase();
  if (nameLower) {
    for (const d of distributors) {
      const dName = d.name.toLowerCase().replace(/\s*\(official\)/g, '').trim();
      if (nameLower === dName || nameLower.includes(dName) || dName.includes(nameLower)) {
        return d;
      }
    }
    if (nameLower.includes('ani-one india') || nameLower.includes('anione india')) {
      return distributors.find((d) => d.id === 'ani-one-india') || null;
    }
    if (nameLower.includes('muse india')) {
      return distributors.find((d) => d.id === 'muse-india') || null;
    }
    if (nameLower.includes('ani-one asia')) {
      return distributors.find((d) => d.id === 'ani-one-asia') || null;
    }
    if (nameLower.includes('muse asia')) {
      return distributors.find((d) => d.id === 'muse-asia') || null;
    }
    if (nameLower.includes('gundaminfo')) {
      return distributors.find((d) => d.id === 'gundam-info') || null;
    }
  }

  return null;
}

/**
 * Detects whether the language in a video title/description was explicitly tagged vs defaulted.
 */
export function hasExplicitLanguageTag(title: string, description = ''): boolean {
  const combined = `${title} ${description.slice(0, 300)}`;
  return /\b(hindi|tamil|telugu|english\s+dub|eng\s+dub|english\s+sub|eng\s+sub|multi[-\s]?sub|japanese\s+audio|japanese\s+dub|subbed|dubbed)\b/i.test(
    combined
  );
}

/**
 * Fetches complete metadata, playback verification, detected provider, detected language,
 * and parsed episode info for a single YouTube video URL or 11-char video ID.
 */
export async function resolveSingleYouTubeVideo(
  videoInput: string,
  distributors: WatchProvider[],
  cachedHints?: {
    durationSeconds?: number | null;
    viewCount?: number | null;
    publishedAt?: string | null;
    channelId?: string | null;
    description?: string | null;
  }
): Promise<{
  videoId: string;
  watchUrl: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  publishedAt: string | null;
  durationSeconds: number | null;
  viewCount: number | null;
  channelId: string | null;
  channelTitle: string | null;
  authorUrl: string | null;
  reachable: boolean;
  embeddable: boolean;
  verificationStatus: EpisodeVerificationStatus;
  verificationMessage: string;
  method: 'youtube-data-api' | 'youtube-oembed';
  detectedProviderId: string | null;
  detectedProviderName: string | null;
  detectedLanguage: WatchLanguageOption;
  detectedSubtitles: string;
  detectedSeasonNumber: number | null;
  detectedEpisodeNumber: number | null;
  detectedEpisodeTitle: string | null;
  needsLanguageConfirmation: boolean;
  needsProviderConfirmation: boolean;
  contentType: DiscoveredVideoContentType;
  isEpisodeCandidate: boolean;
  contentWarning: string | null;
}> {
  const videoId = extractYouTubeVideoIdFromInput(videoInput);
  if (!videoId) {
    throw new Error('Invalid YouTube URL or 11-character video ID.');
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  let title = '';
  let description = cachedHints?.description || '';
  let thumbnailUrl = defaultThumb;
  let publishedAt: string | null = cachedHints?.publishedAt ?? null;
  let durationSeconds: number | null = cachedHints?.durationSeconds ?? null;
  let viewCount: number | null = cachedHints?.viewCount ?? null;
  let channelId: string | null = cachedHints?.channelId ?? null;
  let channelTitle: string | null = null;
  let authorUrl: string | null = null;
  let reachable = false;
  let embeddable = false;
  let verificationStatus: EpisodeVerificationStatus = 'unverified';
  let verificationMessage = '';
  let method: 'youtube-data-api' | 'youtube-oembed' = 'youtube-oembed';

  const apiKey = getYouTubeApiKey();
  let usedApi = false;

  if (apiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status,statistics&id=${encodeURIComponent(
        videoId
      )}&key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(9000) });
      if (resp.ok) {
        const json = (await resp.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              description?: string;
              publishedAt?: string;
              channelId?: string;
              channelTitle?: string;
              thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
            };
            contentDetails?: { duration?: string };
            status?: { privacyStatus?: string; embeddable?: boolean };
            statistics?: { viewCount?: string };
          }>;
        };
        const item = json.items?.[0];
        usedApi = true;
        method = 'youtube-data-api';
        if (!item) {
          reachable = false;
          embeddable = false;
          verificationStatus = 'removed';
          verificationMessage = 'Video was not found or is private/deleted on YouTube.';
        } else {
          const isPublic = item.status?.privacyStatus === 'public';
          const canEmbed = item.status?.embeddable !== false;
          title = (item.snippet?.title || '').trim();
          description = (item.snippet?.description || '').trim().slice(0, 1200);
          thumbnailUrl =
            item.snippet?.thumbnails?.high?.url ||
            item.snippet?.thumbnails?.medium?.url ||
            defaultThumb;
          publishedAt = item.snippet?.publishedAt || publishedAt;
          durationSeconds =
            parseIso8601DurationSeconds(item.contentDetails?.duration) ?? durationSeconds;
          const parsedViews = Number(item.statistics?.viewCount);
          viewCount = Number.isFinite(parsedViews) ? parsedViews : viewCount;
          channelId = item.snippet?.channelId || channelId;
          channelTitle = item.snippet?.channelTitle || null;
          reachable = isPublic;
          embeddable = isPublic && canEmbed;
          verificationStatus = !isPublic
            ? 'unavailable'
            : !canEmbed
              ? 'embed_disabled'
              : 'verified';
          verificationMessage = !isPublic
            ? 'Video is not public on YouTube.'
            : !canEmbed
              ? 'Video owner disabled embedding on YouTube.'
              : 'Verified public and embeddable via YouTube Data API v3.';
        }
      }
    } catch {
      usedApi = false;
    }
  }

  if (!usedApi) {
    const verify = await verifyYouTubeVideoAvailability(videoId, { bypassCache: true });
    method = verify.method;
    reachable = verify.reachable;
    embeddable = verify.embeddable;
    verificationStatus = verify.status;
    verificationMessage = verify.message;
    title = (verify.title || '').trim();
    thumbnailUrl = verify.thumbnailUrl || defaultThumb;
    channelTitle = verify.authorName || null;
    authorUrl = verify.authorUrl || null;
  }

  const matchedProvider = matchChannelToDistributor(
    { channelId, authorUrl, channelTitle },
    distributors
  );
  if (matchedProvider && !channelId) {
    channelId = matchedProvider.channelId;
  }

  const parsed = parseDistributorVideoTitle(title || `YouTube Video ${videoId}`, description);
  const classified = classifyYouTubeUploadContent(title || '', description, durationSeconds);
  const explicitLang = hasExplicitLanguageTag(title, description);

  return {
    videoId,
    watchUrl,
    title: title || `YouTube Video (${videoId})`,
    description: description.slice(0, 500),
    thumbnailUrl,
    publishedAt,
    durationSeconds,
    viewCount,
    channelId,
    channelTitle,
    authorUrl,
    reachable,
    embeddable,
    verificationStatus,
    verificationMessage,
    method,
    detectedProviderId: matchedProvider?.id ?? null,
    detectedProviderName: matchedProvider?.name ?? null,
    detectedLanguage: parsed.language,
    detectedSubtitles: parsed.subtitles,
    detectedSeasonNumber: parsed.seasonNumber,
    detectedEpisodeNumber: parsed.episodeNumber,
    detectedEpisodeTitle: parsed.episodeSubtitle,
    needsLanguageConfirmation: !explicitLang,
    needsProviderConfirmation: !matchedProvider,
    contentType: classified.contentType,
    isEpisodeCandidate: classified.isEpisodeCandidate,
    contentWarning: classified.isEpisodeCandidate ? null : classified.reason,
  };
}

