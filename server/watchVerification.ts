export type ServerVerificationStatus =
  | 'verified'
  | 'unverified'
  | 'unavailable'
  | 'embed_disabled'
  | 'region_restricted';

export interface ServerYouTubeVerificationResult {
  videoId: string;
  reachable: boolean;
  embeddable: boolean;
  status: ServerVerificationStatus;
  authorName: string | null;
  authorUrl: string | null;
  title: string | null;
  thumbnailUrl: string | null;
  allowedRegions: string[] | null;
  blockedRegions: string[] | null;
  checkedAt: string;
  method: 'youtube-data-api' | 'youtube-oembed';
  message: string;
}

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const verifyCache = new Map<string, { expiresAt: number; data: ServerYouTubeVerificationResult }>();

export function isValidYouTubeId(videoId: string): boolean {
  return VIDEO_ID_REGEX.test(videoId.trim());
}

export function isYouTubeDataApiConfigured(): boolean {
  return Boolean(process.env.YOUTUBE_DATA_API_KEY && process.env.YOUTUBE_DATA_API_KEY.trim().length > 10);
}

/**
 * Verifies a YouTube video ID strictly via official YouTube APIs (YouTube Data API v3 when
 * `YOUTUBE_DATA_API_KEY` is configured on the server, or official YouTube oEmbed API otherwise).
 *
 * Security: Strictly validates the 11-character video ID regex before constructing fixed
 * allowlisted YouTube URLs — never fetches arbitrary user-supplied URLs.
 */
export async function verifyYouTubeVideoAvailability(
  rawVideoId: string,
  options: { bypassCache?: boolean; expectedChannelId?: string } = {}
): Promise<ServerYouTubeVerificationResult> {
  const videoId = rawVideoId.trim();
  const checkedAt = new Date().toISOString();

  if (!isValidYouTubeId(videoId)) {
    return {
      videoId,
      reachable: false,
      embeddable: false,
      status: 'unavailable',
      authorName: null,
      authorUrl: null,
      title: null,
      thumbnailUrl: null,
      allowedRegions: null,
      blockedRegions: null,
      checkedAt,
      method: 'youtube-oembed',
      message: 'Invalid YouTube video ID format (must be 11 valid characters).',
    };
  }

  const now = Date.now();
  if (!options.bypassCache) {
    const cached = verifyCache.get(videoId);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const apiKey = process.env.YOUTUBE_DATA_API_KEY?.trim();

  // Path A: Official YouTube Data API v3 (provides channelId, privacyStatus, embeddable, regionRestriction)
  if (apiKey && apiKey.length > 10) {
    try {
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      apiUrl.searchParams.set('part', 'snippet,status,contentDetails');
      apiUrl.searchParams.set('id', videoId);
      apiUrl.searchParams.set('key', apiKey);

      const response = await fetch(apiUrl.toString(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });

      if (response.ok) {
        const json = (await response.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              channelId?: string;
              channelTitle?: string;
              thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
            };
            status?: {
              privacyStatus?: string;
              embeddable?: boolean;
              uploadStatus?: string;
            };
            contentDetails?: {
              regionRestriction?: {
                allowed?: string[];
                blocked?: string[];
              };
            };
          }>;
        };

        const item = json.items?.[0];
        if (!item) {
          const result: ServerYouTubeVerificationResult = {
            videoId,
            reachable: false,
            embeddable: false,
            status: 'unavailable',
            authorName: null,
            authorUrl: null,
            title: null,
            thumbnailUrl: null,
            allowedRegions: null,
            blockedRegions: null,
            checkedAt,
            method: 'youtube-data-api',
            message: 'Video was not found, deleted, or set to private on YouTube.',
          };
          verifyCache.set(videoId, { expiresAt: now + CACHE_TTL_MS, data: result });
          return result;
        }

        const isPublic = item.status?.privacyStatus === 'public';
        const embeddable = Boolean(item.status?.embeddable);
        const channelId = item.snippet?.channelId ?? null;
        const channelMatches =
          !options.expectedChannelId ||
          !channelId ||
          channelId === options.expectedChannelId;
        const allowedRegions = item.contentDetails?.regionRestriction?.allowed ?? null;
        const blockedRegions = item.contentDetails?.regionRestriction?.blocked ?? null;

        let status: ServerVerificationStatus = 'verified';
        let message = 'Verified public, embeddable YouTube video via YouTube Data API v3.';
        if (!isPublic) {
          status = 'unavailable';
          message = 'Video is no longer public on YouTube.';
        } else if (!embeddable) {
          status = 'embed_disabled';
          message = 'The video owner has disabled embedded playback.';
        } else if (!channelMatches) {
          status = 'unverified';
          message = `Video channel (${channelId}) does not match expected official provider channel.`;
        }

        const result: ServerYouTubeVerificationResult = {
          videoId,
          reachable: isPublic,
          embeddable: isPublic && embeddable,
          status,
          authorName: item.snippet?.channelTitle ?? null,
          authorUrl: channelId ? `https://www.youtube.com/channel/${channelId}` : null,
          title: item.snippet?.title ?? null,
          thumbnailUrl:
            item.snippet?.thumbnails?.high?.url ??
            item.snippet?.thumbnails?.medium?.url ??
            null,
          allowedRegions,
          blockedRegions,
          checkedAt,
          method: 'youtube-data-api',
          message,
        };
        verifyCache.set(videoId, { expiresAt: now + CACHE_TTL_MS, data: result });
        return result;
      }
    } catch {
      // Fall through cleanly to official YouTube oEmbed API
    }
  }

  // Path B: Official YouTube oEmbed API (verifies public accessibility, embeddability, and author)
  try {
    const oembedUrl = new URL('https://www.youtube.com/oembed');
    oembedUrl.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
    oembedUrl.searchParams.set('format', 'json');

    const response = await fetch(oembedUrl.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });

    if (response.status === 401 || response.status === 403) {
      const result: ServerYouTubeVerificationResult = {
        videoId,
        reachable: true,
        embeddable: false,
        status: 'embed_disabled',
        authorName: null,
        authorUrl: null,
        title: null,
        thumbnailUrl: null,
        allowedRegions: null,
        blockedRegions: null,
        checkedAt,
        method: 'youtube-oembed',
        message: 'Embedding is disabled for this video by the rights holder on YouTube.',
      };
      verifyCache.set(videoId, { expiresAt: now + CACHE_TTL_MS, data: result });
      return result;
    }

    if (response.status === 404 || response.status === 400) {
      const result: ServerYouTubeVerificationResult = {
        videoId,
        reachable: false,
        embeddable: false,
        status: 'unavailable',
        authorName: null,
        authorUrl: null,
        title: null,
        thumbnailUrl: null,
        allowedRegions: null,
        blockedRegions: null,
        checkedAt,
        method: 'youtube-oembed',
        message: 'Video is private, deleted, or unavailable on YouTube.',
      };
      verifyCache.set(videoId, { expiresAt: now + CACHE_TTL_MS, data: result });
      return result;
    }

    if (!response.ok) {
      return {
        videoId,
        reachable: false,
        embeddable: false,
        status: 'unverified',
        authorName: null,
        authorUrl: null,
        title: null,
        thumbnailUrl: null,
        allowedRegions: null,
        blockedRegions: null,
        checkedAt,
        method: 'youtube-oembed',
        message: `YouTube verification returned HTTP ${response.status}. Try again shortly.`,
      };
    }

    const oe = (await response.json()) as {
      title?: string;
      author_name?: string;
      author_url?: string;
      thumbnail_url?: string;
    };

    const result: ServerYouTubeVerificationResult = {
      videoId,
      reachable: true,
      embeddable: true,
      status: 'verified',
      authorName: oe.author_name ?? null,
      authorUrl: oe.author_url ?? null,
      title: oe.title ?? null,
      thumbnailUrl: oe.thumbnail_url ?? null,
      allowedRegions: null,
      blockedRegions: null,
      checkedAt,
      method: 'youtube-oembed',
      message:
        'Verified public & embeddable via YouTube oEmbed. Regional playback is enforced by YouTube based on viewer location.',
    };
    verifyCache.set(videoId, { expiresAt: now + CACHE_TTL_MS, data: result });
    return result;
  } catch {
    return {
      videoId,
      reachable: false,
      embeddable: false,
      status: 'unverified',
      authorName: null,
      authorUrl: null,
      title: null,
      thumbnailUrl: null,
      allowedRegions: null,
      blockedRegions: null,
      checkedAt,
      method: 'youtube-oembed',
      message: 'Could not reach YouTube verification endpoint right now.',
    };
  }
}
