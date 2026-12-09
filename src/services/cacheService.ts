// Security-partitioned public cache for ANIKORA.
// IMPORTANT: ONLY caches non-sensitive public data (public profiles, public profile media URLs,
// discoverable user directory, public post pages). NEVER stores private messages, /users/{uid} PII,
// or private chat states in shared/persistent caches.

import { SocialPost, SocialProfile } from '../types/social';
import { trackCacheHit, trackCacheMiss } from './resourceMonitor';

interface TimedEntry<T> {
  value: T;
  expiresAt: number;
}

const PUBLIC_PROFILE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DIRECTORY_TTL_MS = 3 * 60 * 1000; // 3 minutes
const FEED_CACHE_TTL_MS = 90 * 1000; // 90 seconds
const MAX_MEDIA_CACHE_ENTRIES = 120;

const profileCache = new Map<string, TimedEntry<SocialProfile>>();
const inflightProfileFetches = new Map<string, Promise<SocialProfile | null>>();

let directoryCache: TimedEntry<SocialProfile[]> | null = null;
let inflightDirectoryFetch: Promise<SocialProfile[]> | null = null;

const postListCache = new Map<string, TimedEntry<SocialPost[]>>();
const mediaDataUrlCache = new Map<string, string>();
const uploadedHashUrlCache = new Map<string, { url: string; storagePath: string; thumbnailUrl?: string }>();

// --- Public Profile Cache ---

export function getCachedPublicProfile(uid: string): SocialProfile | null {
  const entry = profileCache.get(uid);
  if (!entry) return null;
  if (entry.expiresAt > Date.now()) {
    trackCacheHit();
    return entry.value;
  }
  profileCache.delete(uid);
  return null;
}

export function setCachedPublicProfile(profile: SocialProfile): void {
  profileCache.set(profile.uid, {
    value: profile,
    expiresAt: Date.now() + PUBLIC_PROFILE_TTL_MS,
  });
}

export function setCachedPublicProfiles(profiles: SocialProfile[]): void {
  const expiresAt = Date.now() + PUBLIC_PROFILE_TTL_MS;
  profiles.forEach((p) => {
    profileCache.set(p.uid, { value: p, expiresAt });
  });
}

export function invalidatePublicProfile(uid: string): void {
  profileCache.delete(uid);
}

export async function getOrFetchPublicProfile(
  uid: string,
  fetcher: () => Promise<SocialProfile | null>
): Promise<SocialProfile | null> {
  const cached = getCachedPublicProfile(uid);
  if (cached) return cached;

  const inflight = inflightProfileFetches.get(uid);
  if (inflight) return inflight;

  trackCacheMiss();
  const promise = fetcher()
    .then((prof) => {
      if (prof) setCachedPublicProfile(prof);
      return prof;
    })
    .finally(() => {
      inflightProfileFetches.delete(uid);
    });

  inflightProfileFetches.set(uid, promise);
  return promise;
}

// --- Shared Discoverable Directory Cache (Eliminates ChatContext vs SocialContext Duplicate Reads) ---

export async function getOrFetchDiscoverableDirectory(
  fetcher: () => Promise<SocialProfile[]>,
  forceRefresh = false
): Promise<SocialProfile[]> {
  if (!forceRefresh && directoryCache && directoryCache.expiresAt > Date.now()) {
    trackCacheHit();
    return directoryCache.value;
  }

  if (!forceRefresh && inflightDirectoryFetch) {
    return inflightDirectoryFetch;
  }

  trackCacheMiss();
  const promise = fetcher()
    .then((list) => {
      directoryCache = {
        value: list,
        expiresAt: Date.now() + DIRECTORY_TTL_MS,
      };
      setCachedPublicProfiles(list);
      return list;
    })
    .finally(() => {
      inflightDirectoryFetch = null;
    });

  inflightDirectoryFetch = promise;
  return promise;
}

export function invalidateDiscoverableDirectory(): void {
  directoryCache = null;
}

// --- Short-TTL Post List Cache (Feed & Public Profile Posts) ---

export function getCachedPostList(cacheKey: string): SocialPost[] | null {
  const entry = postListCache.get(cacheKey);
  if (!entry) return null;
  if (entry.expiresAt > Date.now()) {
    trackCacheHit();
    return entry.value;
  }
  postListCache.delete(cacheKey);
  return null;
}

export function setCachedPostList(cacheKey: string, posts: SocialPost[]): void {
  postListCache.set(cacheKey, {
    value: posts,
    expiresAt: Date.now() + FEED_CACHE_TTL_MS,
  });
}

export function invalidatePostListCaches(): void {
  postListCache.clear();
}

// --- LRU-Bounded Media Data URL Cache (Profile Avatars / Banners / Post Media) ---

export function getCachedMediaUrl(key: string): string | null {
  const val = mediaDataUrlCache.get(key);
  if (!val) return null;
  // Refresh LRU recency
  mediaDataUrlCache.delete(key);
  mediaDataUrlCache.set(key, val);
  trackCacheHit();
  return val;
}

export function setCachedMediaUrl(key: string, dataUrl: string): void {
  if (mediaDataUrlCache.size >= MAX_MEDIA_CACHE_ENTRIES) {
    const oldestKey = mediaDataUrlCache.keys().next().value;
    if (oldestKey) mediaDataUrlCache.delete(oldestKey);
  }
  mediaDataUrlCache.set(key, dataUrl);
}

export function clearCachedMediaByPrefix(prefix: string): void {
  for (const key of mediaDataUrlCache.keys()) {
    if (key.startsWith(prefix)) {
      mediaDataUrlCache.delete(key);
    }
  }
}

// --- Content-Hash Deduplication Cache for Storage Uploads ---

export function getDeduplicatedUpload(
  hashKey: string
): { url: string; storagePath: string; thumbnailUrl?: string } | null {
  const hit = uploadedHashUrlCache.get(hashKey);
  if (hit) {
    trackCacheHit();
    return hit;
  }
  return null;
}

export function rememberUploadedHash(
  hashKey: string,
  meta: { url: string; storagePath: string; thumbnailUrl?: string }
): void {
  if (uploadedHashUrlCache.size >= 80) {
    const firstKey = uploadedHashUrlCache.keys().next().value;
    if (firstKey) uploadedHashUrlCache.delete(firstKey);
  }
  uploadedHashUrlCache.set(hashKey, meta);
}

// Clear all session caches on sign-out to prevent cross-account stale state
export function clearAllPublicCaches(): void {
  profileCache.clear();
  directoryCache = null;
  postListCache.clear();
  mediaDataUrlCache.clear();
  uploadedHashUrlCache.clear();
}
