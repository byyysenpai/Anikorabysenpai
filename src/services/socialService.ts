import {
  collection,
  deleteDoc,
  doc,
  DocumentSnapshot,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  db,
  handleFirestoreError,
  logFirestoreError,
  OperationType,
  storage,
} from '../lib/firebase';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  sanitizeHandle,
  sanitizeUsername,
} from './chatService';
import {
  clearCachedMediaByPrefix,
  getCachedMediaUrl,
  getCachedPostList,
  getDeduplicatedUpload,
  getOrFetchDiscoverableDirectory,
  getOrFetchPublicProfile,
  invalidateDiscoverableDirectory,
  invalidatePostListCaches,
  invalidatePublicProfile,
  rememberUploadedHash,
  setCachedMediaUrl,
  setCachedPostList,
  setCachedPublicProfile,
} from './cacheService';
import {
  IMMUTABLE_STORAGE_CACHE_CONTROL,
  optimizeImageForUpload,
} from './mediaOptimizationService';
import {
  registerRealtimeListener,
  trackFirestoreRead,
  trackFirestoreWrite,
  trackStorageUpload,
} from './resourceMonitor';
import {
  FavoriteAnimeSummary,
  FollowRequestRecord,
  INLINE_POST_MEDIA_PREFIX,
  INLINE_PROFILE_AVATAR_TOKEN,
  INLINE_PROFILE_BANNER_TOKEN,
  OutgoingFollowRequestRecord,
  SocialPost,
  SocialPostComment,
  SocialPostMedia,
  SocialProfile,
} from '../types/social';

// --- Parsing & Handle Helpers ---

export function toHandleKey(rawHandle: string): string {
  return rawHandle
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 31);
}

export function extractHashtags(text: string): string[] {
  const matches = text.match(/#[a-zA-Z0-9_]{1,32}/g);
  if (!matches) return [];
  return Array.from(new Set(matches.map((tag) => tag.toLowerCase()))).slice(0, 15);
}

export function extractMentions(text: string): string[] {
  const matches = text.match(/@[a-zA-Z0-9_]{1,31}/g);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase()))).slice(0, 15);
}

function mapSocialProfileDoc(snap: DocumentSnapshot): SocialProfile {
  const d = snap.data() as Record<string, unknown>;
  return {
    uid: (d.uid as string) || snap.id,
    username: (d.username as string) || 'ANIKORA Member',
    usernameLower: (d.usernameLower as string) || 'anikora member',
    handle: (d.handle as string) || '@member',
    handleLower: (d.handleLower as string) || '@member',
    avatarId: (d.avatarId as string) || 'violet-pulse',
    photoURL: (d.photoURL as string) || undefined,
    avatarStoragePath: (d.avatarStoragePath as string) || undefined,
    avatarUpdatedAt: (d.avatarUpdatedAt as Timestamp | null) ?? null,
    bannerURL: (d.bannerURL as string) || undefined,
    bannerStoragePath: (d.bannerStoragePath as string) || undefined,
    bannerUpdatedAt: (d.bannerUpdatedAt as Timestamp | null) ?? null,
    bio: (d.bio as string) || '',
    location: (d.location as string) || '',
    showLocation: Boolean(d.showLocation),
    interests: Array.isArray(d.interests) ? (d.interests as string[]) : [],
    favoriteAnime: Array.isArray(d.favoriteAnime)
      ? (d.favoriteAnime as FavoriteAnimeSummary[])
      : [],
    isPrivate: Boolean(d.isPrivate),
    isDiscoverable: d.isDiscoverable !== false,
    onboardingCompleted: Boolean(d.onboardingCompleted),
    followersCount: typeof d.followersCount === 'number' ? Math.max(0, d.followersCount) : 0,
    followingCount: typeof d.followingCount === 'number' ? Math.max(0, d.followingCount) : 0,
    postsCount: typeof d.postsCount === 'number' ? Math.max(0, d.postsCount) : 0,
    joinedAt: (d.joinedAt as Timestamp | null) ?? null,
    updatedAt: (d.updatedAt as Timestamp | null) ?? null,
  };
}

function mapSocialPostDoc(snap: DocumentSnapshot): SocialPost {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: (d.id as string) || snap.id,
    authorId: (d.authorId as string) || '',
    authorUsername: (d.authorUsername as string) || 'ANIKORA Member',
    authorHandle: (d.authorHandle as string) || '@member',
    authorAvatarId: (d.authorAvatarId as string) || 'violet-pulse',
    authorPhotoURL: (d.authorPhotoURL as string) || undefined,
    authorIsPrivate: Boolean(d.authorIsPrivate),
    kind: (d.kind as SocialPost['kind']) || 'text',
    text: (d.text as string) || '',
    media: Array.isArray(d.media) ? (d.media as SocialPostMedia[]) : undefined,
    hashtags: Array.isArray(d.hashtags) ? (d.hashtags as string[]) : undefined,
    mentions: Array.isArray(d.mentions) ? (d.mentions as string[]) : undefined,
    likesCount: typeof d.likesCount === 'number' ? Math.max(0, d.likesCount) : 0,
    commentsCount: typeof d.commentsCount === 'number' ? Math.max(0, d.commentsCount) : 0,
    repostsCount: typeof d.repostsCount === 'number' ? Math.max(0, d.repostsCount) : 0,
    bookmarksCount: typeof d.bookmarksCount === 'number' ? Math.max(0, d.bookmarksCount) : 0,
    createdAt: (d.createdAt as Timestamp | null) ?? null,
    updatedAt: (d.updatedAt as Timestamp | null) ?? null,
  };
}

function mapCommentDoc(snap: DocumentSnapshot): SocialPostComment {
  const d = snap.data() as Record<string, unknown>;
  return {
    id: (d.id as string) || snap.id,
    postId: (d.postId as string) || '',
    authorId: (d.authorId as string) || '',
    authorUsername: (d.authorUsername as string) || 'ANIKORA Member',
    authorHandle: (d.authorHandle as string) || '@member',
    authorAvatarId: (d.authorAvatarId as string) || 'violet-pulse',
    authorPhotoURL: (d.authorPhotoURL as string) || undefined,
    text: (d.text as string) || '',
    createdAt: (d.createdAt as Timestamp | null) ?? null,
  };
}

// --- Handle Registry & Unified Profile Management ---

export async function checkHandleAvailability(
  rawHandle: string,
  currentUid: string
): Promise<{ available: boolean; normalizedHandle: string; handleKey: string }> {
  const handleKey = toHandleKey(rawHandle);
  if (handleKey.length < 2) {
    return { available: false, normalizedHandle: `@${handleKey}`, handleKey };
  }
  const normalizedHandle = `@${handleKey}`;
  const path = `handles/${handleKey}`;
  try {
    const snap = await getDoc(doc(db, 'handles', handleKey));
    if (!snap.exists()) {
      return { available: true, normalizedHandle, handleKey };
    }
    const ownerUid = (snap.data() as { uid?: string }).uid;
    return { available: ownerUid === currentUid, normalizedHandle, handleKey };
  } catch (error) {
    logFirestoreError(error, OperationType.GET, path);
    return { available: true, normalizedHandle, handleKey };
  }
}

export async function ensureHandleClaimed(uid: string, currentHandle: string): Promise<string> {
  const baseKey = toHandleKey(currentHandle) || `ani_${uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)}`;
  const claimRef = doc(db, 'handles', baseKey);
  try {
    const snap = await getDoc(claimRef);
    if (!snap.exists()) {
      await setDoc(claimRef, {
        handleKey: baseKey,
        uid,
        updatedAt: serverTimestamp(),
      });
      return `@${baseKey}`;
    }
    const existingOwner = (snap.data() as { uid?: string }).uid;
    if (existingOwner === uid) {
      return `@${baseKey}`;
    }
    // Collision with another user's handle: reserve deterministic unique variant
    const suffix = uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4) || '1';
    const altKey = `${baseKey.slice(0, 26)}_${suffix}`;
    const altRef = doc(db, 'handles', altKey);
    const altSnap = await getDoc(altRef);
    if (!altSnap.exists()) {
      await setDoc(altRef, {
        handleKey: altKey,
        uid,
        updatedAt: serverTimestamp(),
      });
    }
    return `@${altKey}`;
  } catch (error) {
    logFirestoreError(error, OperationType.WRITE, `handles/${baseKey}`);
    return currentHandle;
  }
}

export async function updateUnifiedSocialProfile(
  uid: string,
  previousHandle: string,
  patch: {
    username?: string;
    handle?: string;
    bio?: string;
    avatarId?: string;
    location?: string;
    showLocation?: boolean;
    isPrivate?: boolean;
    isDiscoverable?: boolean;
    interests?: string[];
    onboardingCompleted?: boolean;
    favoriteAnime?: FavoriteAnimeSummary[];
  }
): Promise<SocialProfile> {
  const pubRef = doc(db, 'publicProfiles', uid);
  const userRef = doc(db, 'users', uid);

  const prevKey = toHandleKey(previousHandle);
  const nextHandle = patch.handle !== undefined ? sanitizeHandle(patch.handle, uid) : undefined;
  const nextKey = nextHandle ? toHandleKey(nextHandle) : prevKey;
  const handleChanged = Boolean(nextHandle && nextKey !== prevKey);

  try {
    let privacyChangedTo: boolean | null = null;

    await runTransaction(db, async (tx) => {
      const pubSnap = await tx.get(pubRef);
      if (!pubSnap.exists()) {
        throw new Error('Profile not initialized yet.');
      }
      const existingPub = pubSnap.data() as Record<string, unknown>;
      const userSnap = await tx.get(userRef);

      if (handleChanged) {
        const newHandleRef = doc(db, 'handles', nextKey);
        const newHandleSnap = await tx.get(newHandleRef);
        if (newHandleSnap.exists() && (newHandleSnap.data() as { uid?: string }).uid !== uid) {
          throw new Error(`@${nextKey} is already taken. Please pick a unique handle.`);
        }
        tx.set(newHandleRef, {
          handleKey: nextKey,
          uid,
          updatedAt: serverTimestamp(),
        });
        if (prevKey && prevKey !== nextKey) {
          const oldHandleRef = doc(db, 'handles', prevKey);
          const oldHandleSnap = await tx.get(oldHandleRef);
          if (oldHandleSnap.exists() && (oldHandleSnap.data() as { uid?: string }).uid === uid) {
            tx.delete(oldHandleRef);
          }
        }
      }

      const pubUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };
      const privateUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };

      if (patch.username !== undefined) {
        const cleanUsername = sanitizeUsername(patch.username);
        pubUpdate.username = cleanUsername;
        pubUpdate.usernameLower = cleanUsername.toLowerCase();
        privateUpdate.username = cleanUsername;
      }

      if (nextHandle) {
        pubUpdate.handle = nextHandle;
        pubUpdate.handleLower = nextHandle.toLowerCase();
        privateUpdate.handle = nextHandle;
      }

      if (patch.bio !== undefined) {
        pubUpdate.bio = patch.bio.trim().slice(0, 240);
      }

      if (patch.avatarId !== undefined) {
        const cleanAvatar = (patch.avatarId || 'violet-pulse').slice(0, 40);
        pubUpdate.avatarId = cleanAvatar;
        privateUpdate.avatarId = cleanAvatar;
      }

      if (patch.location !== undefined || patch.showLocation !== undefined) {
        const nextShow =
          patch.showLocation !== undefined
            ? patch.showLocation
            : Boolean(existingPub.showLocation);
        const existingPrivateLoc = userSnap.exists()
          ? ((userSnap.data() as { location?: string }).location ?? '')
          : ((existingPub.location as string) ?? '');
        const nextPrivateLoc =
          patch.location !== undefined ? patch.location.trim().slice(0, 80) : existingPrivateLoc;

        privateUpdate.location = nextPrivateLoc;
        privateUpdate.showLocation = nextShow;
        pubUpdate.showLocation = nextShow;
        // Enforce location privacy at database layer: empty on public profile when hidden
        pubUpdate.location = nextShow ? nextPrivateLoc : '';
      }

      if (patch.isPrivate !== undefined) {
        pubUpdate.isPrivate = patch.isPrivate;
        privateUpdate.isPrivate = patch.isPrivate;
        if (Boolean(existingPub.isPrivate) !== patch.isPrivate) {
          privacyChangedTo = patch.isPrivate;
        }
      }

      if (patch.isDiscoverable !== undefined) {
        pubUpdate.isDiscoverable = patch.isDiscoverable;
      }

      if (patch.interests !== undefined) {
        const cleanInterests = Array.from(new Set(patch.interests.map((i) => i.slice(0, 40)))).slice(
          0,
          20
        );
        pubUpdate.interests = cleanInterests;
        privateUpdate.interests = cleanInterests;
      }

      if (patch.onboardingCompleted !== undefined) {
        pubUpdate.onboardingCompleted = patch.onboardingCompleted;
        privateUpdate.onboardingCompleted = patch.onboardingCompleted;
      }

      if (patch.favoriteAnime !== undefined) {
        pubUpdate.favoriteAnime = patch.favoriteAnime.slice(0, 10).map((item) => ({
          id: item.id,
          title: item.title.slice(0, 120),
          coverUrl: (item.coverUrl || '').slice(0, 500),
          year: item.year ?? null,
        }));
      }

      tx.update(pubRef, pubUpdate);
      if (userSnap.exists()) {
        tx.update(userRef, privateUpdate);
      }
    });

    // If privacy setting toggled, sync authorIsPrivate on user's recent posts in background
    if (privacyChangedTo !== null) {
      void syncAuthorPrivacyOnPosts(uid, privacyChangedTo);
    }

    trackFirestoreWrite('profile:updateUnified', 2);
    invalidatePublicProfile(uid);
    invalidateDiscoverableDirectory();

    const updatedSnap = await getDoc(pubRef);
    trackFirestoreRead('profile:readAfterUpdate', 1);
    const updatedProfile = mapSocialProfileDoc(updatedSnap);
    setCachedPublicProfile(updatedProfile);
    return updatedProfile;
  } catch (error) {
    if (error instanceof Error && error.message.includes('already taken')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `publicProfiles/${uid}`);
  }
}

async function syncAuthorPrivacyOnPosts(uid: string, isPrivate: boolean): Promise<void> {
  try {
    const q = query(collection(db, 'posts'), where('authorId', '==', uid), limit(50));
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => {
      batch.update(d.ref, {
        authorIsPrivate: isPrivate,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    logFirestoreError(error, OperationType.UPDATE, 'posts');
  }
}

// --- Profile Media Uploads (Avatar & Cover Banner: Firebase Storage + Firestore Fallback) ---

export async function fetchProfileMediaDataUrl(
  uid: string,
  assetId: 'avatar' | 'banner',
  versionKey?: string | number
): Promise<string | null> {
  const cacheKey = `profileMedia:${uid}:${assetId}:${versionKey ?? 'latest'}`;
  const cached = getCachedMediaUrl(cacheKey);
  if (cached) return cached;

  const path = `publicProfiles/${uid}/media/${assetId}`;
  try {
    const snap = await getDoc(doc(db, 'publicProfiles', uid, 'media', assetId));
    trackFirestoreRead('profile:mediaFallbackRead', 1);
    if (!snap.exists()) return null;
    const dataUrl = (snap.data() as { dataUrl?: string }).dataUrl ?? null;
    if (dataUrl) {
      setCachedMediaUrl(cacheKey, dataUrl);
    }
    return dataUrl;
  } catch (error) {
    logFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

export async function uploadProfileImage(
  uid: string,
  kind: 'avatar' | 'banner',
  croppedBlob: Blob,
  croppedDataUrl: string,
  previousStoragePath?: string
): Promise<{ url: string; storagePath: string; usedStorage: boolean }> {
  const mime = croppedBlob.type || 'image/jpeg';
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mime as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('Unsupported image format. Please choose JPG, PNG, WebP, or GIF.');
  }
  if (croppedBlob.size > MAX_IMAGE_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 5 MB size limit.');
  }

  // Resize, compress to WebP (JPEG fallback), and compute SHA-256 hash to prevent duplicate uploads
  const optimized = await optimizeImageForUpload(croppedBlob, {
    maxDimension: kind === 'avatar' ? 400 : 1200,
    quality: 0.82,
    maxFallbackDataUrlChars: 190_000,
  });

  const folder = kind === 'avatar' ? 'profileAvatars' : 'profileBanners';
  const dedupKey = `${folder}:${uid}:${optimized.contentHash}`;
  const storagePath = `${folder}/${uid}/${optimized.contentHash}.${optimized.extension}`;
  let finalUrl = '';
  let finalStoragePath = '';
  let usedStorage = false;

  const dedupHit = getDeduplicatedUpload(dedupKey);
  if (dedupHit) {
    finalUrl = dedupHit.url;
    finalStoragePath = dedupHit.storagePath;
    usedStorage = Boolean(dedupHit.storagePath);
    trackStorageUpload(0, optimized.originalBytes, true);
  } else {
    // 1. Primary path: Firebase Storage with immutable CDN cache headers
    try {
      const storageRef = ref(storage, storagePath);
      await uploadBytes(storageRef, optimized.blob, {
        contentType: optimized.mimeType,
        cacheControl: IMMUTABLE_STORAGE_CACHE_CONTROL,
        customMetadata: { uid, kind, contentHash: optimized.contentHash },
      });
      finalUrl = await getDownloadURL(storageRef);
      finalStoragePath = storagePath;
      usedStorage = true;
      trackStorageUpload(optimized.optimizedBytes, optimized.originalBytes, false);
      rememberUploadedHash(dedupKey, { url: finalUrl, storagePath: finalStoragePath });
    } catch {
      // 2. Fallback path: compact optimized asset doc under /publicProfiles/{uid}/media/{kind}
      const fallbackDataUrl = optimized.dataUrl || croppedDataUrl;
      if (fallbackDataUrl.length > 215_000) {
        throw new Error('Image is too large to save. Please try zooming slightly or choosing a smaller photo.');
      }
      const assetPath = `publicProfiles/${uid}/media/${kind}`;
      try {
        await setDoc(doc(db, 'publicProfiles', uid, 'media', kind), {
          assetId: kind,
          dataUrl: fallbackDataUrl,
          mimeType: optimized.mimeType,
          sizeBytes: fallbackDataUrl.length,
          uploadedBy: uid,
          updatedAt: serverTimestamp(),
        });
        trackFirestoreWrite('profile:mediaFallbackWrite', 1);
        finalUrl = kind === 'avatar' ? INLINE_PROFILE_AVATAR_TOKEN : INLINE_PROFILE_BANNER_TOKEN;
        finalStoragePath = '';
        clearCachedMediaByPrefix(`profileMedia:${uid}:${kind}:`);
      } catch (assetErr) {
        handleFirestoreError(assetErr, OperationType.WRITE, assetPath);
      }
    }
  }

  // 3. Persist URL on publicProfiles/{uid} (and users/{uid} for avatar)
  const pubPath = `publicProfiles/${uid}`;
  try {
    if (kind === 'avatar') {
      await updateDoc(doc(db, 'publicProfiles', uid), {
        photoURL: finalUrl,
        avatarStoragePath: finalStoragePath,
        avatarUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      trackFirestoreWrite('profile:updateAvatar', 1);
      void updateDoc(doc(db, 'users', uid), {
        photoURL: finalUrl,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      await updateDoc(doc(db, 'publicProfiles', uid), {
        bannerURL: finalUrl,
        bannerStoragePath: finalStoragePath,
        bannerUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      trackFirestoreWrite('profile:updateBanner', 1);
    }

    invalidatePublicProfile(uid);

    if (previousStoragePath && previousStoragePath !== finalStoragePath) {
      void deleteObject(ref(storage, previousStoragePath)).catch(() => {});
    }

    return { url: finalUrl, storagePath: finalStoragePath, usedStorage };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pubPath);
  }
}

export async function removeProfileImage(
  uid: string,
  kind: 'avatar' | 'banner',
  existingUrl?: string,
  existingStoragePath?: string
): Promise<void> {
  const pubPath = `publicProfiles/${uid}`;
  try {
    if (existingStoragePath) {
      void deleteObject(ref(storage, existingStoragePath)).catch(() => {});
    }
    const inlineToken = kind === 'avatar' ? INLINE_PROFILE_AVATAR_TOKEN : INLINE_PROFILE_BANNER_TOKEN;
    if (existingUrl === inlineToken) {
      void deleteDoc(doc(db, 'publicProfiles', uid, 'media', kind)).catch(() => {});
      clearCachedMediaByPrefix(`profileMedia:${uid}:${kind}:`);
    }

    if (kind === 'avatar') {
      await updateDoc(doc(db, 'publicProfiles', uid), {
        photoURL: '',
        avatarStoragePath: '',
        avatarUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      void updateDoc(doc(db, 'users', uid), {
        photoURL: '',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      await updateDoc(doc(db, 'publicProfiles', uid), {
        bannerURL: '',
        bannerStoragePath: '',
        bannerUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    trackFirestoreWrite('profile:removeMedia', 1);
    invalidatePublicProfile(uid);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pubPath);
  }
}

// --- Profile Queries & Subscriptions (Cached + Instrumented) ---

export async function fetchSocialProfile(uid: string): Promise<SocialProfile | null> {
  const path = `publicProfiles/${uid}`;
  try {
    return await getOrFetchPublicProfile(uid, async () => {
      const snap = await getDoc(doc(db, 'publicProfiles', uid));
      trackFirestoreRead('profile:getSocial', 1);
      return snap.exists() ? mapSocialProfileDoc(snap) : null;
    });
  } catch (error) {
    logFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

export function subscribeSocialProfile(
  uid: string,
  onData: (profile: SocialProfile | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `publicProfiles/${uid}`;
  const monitor = registerRealtimeListener(`profile:${uid.slice(0, 10)}`);
  const unsub = onSnapshot(
    doc(db, 'publicProfiles', uid),
    (snap) => {
      monitor.onDelivery(1);
      const prof = snap.exists() ? mapSocialProfileDoc(snap) : null;
      if (prof) setCachedPublicProfile(prof);
      onData(prof);
    },
    (error) => {
      logFirestoreError(error, OperationType.GET, path);
      onError?.(error);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

export async function fetchDiscoverableSocialProfiles(
  forceRefresh = false
): Promise<SocialProfile[]> {
  const path = 'publicProfiles';
  try {
    return await getOrFetchDiscoverableDirectory(async () => {
      const q = query(
        collection(db, 'publicProfiles'),
        where('isDiscoverable', '==', true),
        limit(40)
      );
      const snap = await getDocs(q);
      trackFirestoreRead('directory:discoverableUsers', Math.max(1, snap.docs.length));
      return snap.docs.map(mapSocialProfileDoc);
    }, forceRefresh);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// --- Atomic Follow & Follow Request System ---

export function subscribeMyFollowingIds(
  myUid: string,
  onData: (followingUids: string[]) => void
): Unsubscribe {
  const path = `publicProfiles/${myUid}/following`;
  const q = query(collection(db, 'publicProfiles', myUid, 'following'), limit(150));
  const monitor = registerRealtimeListener('social:myFollowing');
  let initial = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      const billedDocs = initial ? Math.max(1, snap.docs.length) : Math.max(1, snap.docChanges().length);
      initial = false;
      monitor.onDelivery(billedDocs);
      onData(snap.docs.map((d) => d.id));
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, path);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

export function subscribeIncomingFollowRequests(
  myUid: string,
  onData: (requests: FollowRequestRecord[]) => void
): Unsubscribe {
  const path = `publicProfiles/${myUid}/followRequests`;
  const q = query(collection(db, 'publicProfiles', myUid, 'followRequests'), limit(40));
  const monitor = registerRealtimeListener('social:incomingFollowRequests');
  let initial = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      const billedDocs = initial ? Math.max(1, snap.docs.length) : Math.max(1, snap.docChanges().length);
      initial = false;
      monitor.onDelivery(billedDocs);
      const list = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          requesterUid: (data.requesterUid as string) || d.id,
          targetUid: (data.targetUid as string) || myUid,
          requesterUsername: (data.requesterUsername as string) || 'ANIKORA Member',
          requesterHandle: (data.requesterHandle as string) || '@member',
          requesterAvatarId: (data.requesterAvatarId as string) || 'violet-pulse',
          requesterPhotoURL: (data.requesterPhotoURL as string) || undefined,
          createdAt: (data.createdAt as Timestamp | null) ?? null,
        };
      });
      list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      onData(list);
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, path);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

// One-time read instead of permanent real-time listener (reduces always-on listeners per user)
export async function fetchOutgoingFollowRequestsOnce(
  myUid: string
): Promise<Record<string, OutgoingFollowRequestRecord>> {
  const path = `users/${myUid}/outgoingFollowRequests`;
  try {
    const q = query(collection(db, 'users', myUid, 'outgoingFollowRequests'), limit(60));
    const snap = await getDocs(q);
    trackFirestoreRead('social:outgoingFollowRequests', Math.max(1, snap.docs.length));
    const map: Record<string, OutgoingFollowRequestRecord> = {};
    snap.docs.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      map[d.id] = {
        requesterUid: (data.requesterUid as string) || myUid,
        targetUid: (data.targetUid as string) || d.id,
        targetUsername: (data.targetUsername as string) || 'ANIKORA Member',
        targetHandle: (data.targetHandle as string) || '@member',
        createdAt: (data.createdAt as Timestamp | null) ?? null,
      };
    });
    return map;
  } catch (error) {
    logFirestoreError(error, OperationType.LIST, path);
    return {};
  }
}

export async function followOrRequestUser(
  currentUser: SocialProfile,
  targetUser: SocialProfile
): Promise<'following' | 'requested'> {
  if (currentUser.uid === targetUser.uid) {
    throw new Error('You cannot follow yourself.');
  }

  const myUid = currentUser.uid;
  const targetUid = targetUser.uid;
  const targetPubRef = doc(db, 'publicProfiles', targetUid);
  const myPubRef = doc(db, 'publicProfiles', myUid);
  const targetFollowerRef = doc(db, 'publicProfiles', targetUid, 'followers', myUid);
  const myFollowingRef = doc(db, 'publicProfiles', myUid, 'following', targetUid);
  const incomingReqRef = doc(db, 'publicProfiles', targetUid, 'followRequests', myUid);
  const outgoingReqRef = doc(db, 'users', myUid, 'outgoingFollowRequests', targetUid);

  try {
    return await runTransaction(db, async (tx) => {
      const [targetSnap, mySnap, existingEdgeSnap, existingReqSnap] = await Promise.all([
        tx.get(targetPubRef),
        tx.get(myPubRef),
        tx.get(targetFollowerRef),
        tx.get(incomingReqRef),
      ]);

      if (!targetSnap.exists() || !mySnap.exists()) {
        throw new Error('Account could not be found.');
      }
      if (existingEdgeSnap.exists()) {
        return 'following';
      }

      const targetData = targetSnap.data() as Record<string, unknown>;
      const myData = mySnap.data() as Record<string, unknown>;
      const isPrivate = Boolean(targetData.isPrivate);

      if (isPrivate) {
        if (existingReqSnap.exists()) {
          return 'requested';
        }
        const reqPayload: Record<string, unknown> = {
          requesterUid: myUid,
          targetUid,
          requesterUsername: sanitizeUsername(currentUser.username).slice(0, 40),
          requesterHandle: sanitizeHandle(currentUser.handle, myUid).slice(0, 32),
          requesterAvatarId: (currentUser.avatarId || 'violet-pulse').slice(0, 40),
          createdAt: serverTimestamp(),
        };
        if (currentUser.photoURL) {
          reqPayload.requesterPhotoURL = currentUser.photoURL.slice(0, 500);
        }
        tx.set(incomingReqRef, reqPayload);
        tx.set(outgoingReqRef, {
          requesterUid: myUid,
          targetUid,
          targetUsername: sanitizeUsername((targetData.username as string) || targetUser.username).slice(0, 40),
          targetHandle: sanitizeHandle((targetData.handle as string) || targetUser.handle, targetUid).slice(0, 32),
          createdAt: serverTimestamp(),
        });
        return 'requested';
      }

      const nextTargetFollowers =
        (typeof targetData.followersCount === 'number' ? targetData.followersCount : 0) + 1;
      const nextMyFollowing =
        (typeof myData.followingCount === 'number' ? myData.followingCount : 0) + 1;

      tx.set(targetFollowerRef, { uid: myUid, createdAt: serverTimestamp() });
      tx.set(myFollowingRef, { uid: targetUid, createdAt: serverTimestamp() });
      tx.update(targetPubRef, { followersCount: nextTargetFollowers });
      tx.update(myPubRef, { followingCount: nextMyFollowing });
      return 'following';
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicProfiles/${targetUid}/followers/${myUid}`);
  }
}

export async function unfollowUser(myUid: string, targetUid: string): Promise<void> {
  if (myUid === targetUid) return;
  const targetPubRef = doc(db, 'publicProfiles', targetUid);
  const myPubRef = doc(db, 'publicProfiles', myUid);
  const targetFollowerRef = doc(db, 'publicProfiles', targetUid, 'followers', myUid);
  const myFollowingRef = doc(db, 'publicProfiles', myUid, 'following', targetUid);

  try {
    await runTransaction(db, async (tx) => {
      const [targetSnap, mySnap, edgeSnap] = await Promise.all([
        tx.get(targetPubRef),
        tx.get(myPubRef),
        tx.get(targetFollowerRef),
      ]);
      if (!edgeSnap.exists()) return;

      const targetData = targetSnap.exists() ? (targetSnap.data() as Record<string, unknown>) : {};
      const myData = mySnap.exists() ? (mySnap.data() as Record<string, unknown>) : {};
      const prevTargetFollowers =
        typeof targetData.followersCount === 'number' ? targetData.followersCount : 0;
      const prevMyFollowing =
        typeof myData.followingCount === 'number' ? myData.followingCount : 0;

      tx.delete(targetFollowerRef);
      tx.delete(myFollowingRef);
      if (targetSnap.exists() && prevTargetFollowers > 0) {
        tx.update(targetPubRef, { followersCount: prevTargetFollowers - 1 });
      }
      if (mySnap.exists() && prevMyFollowing > 0) {
        tx.update(myPubRef, { followingCount: prevMyFollowing - 1 });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `publicProfiles/${targetUid}/followers/${myUid}`);
  }
}

export async function cancelFollowRequest(myUid: string, targetUid: string): Promise<void> {
  const incomingReqRef = doc(db, 'publicProfiles', targetUid, 'followRequests', myUid);
  const outgoingReqRef = doc(db, 'users', myUid, 'outgoingFollowRequests', targetUid);
  try {
    const batch = writeBatch(db);
    batch.delete(incomingReqRef);
    batch.delete(outgoingReqRef);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `publicProfiles/${targetUid}/followRequests/${myUid}`);
  }
}

export async function acceptFollowRequest(myUid: string, requesterUid: string): Promise<void> {
  if (myUid === requesterUid) return;
  const myPubRef = doc(db, 'publicProfiles', myUid);
  const reqPubRef = doc(db, 'publicProfiles', requesterUid);
  const incomingReqRef = doc(db, 'publicProfiles', myUid, 'followRequests', requesterUid);
  const outgoingReqRef = doc(db, 'users', requesterUid, 'outgoingFollowRequests', myUid);
  const myFollowerRef = doc(db, 'publicProfiles', myUid, 'followers', requesterUid);
  const reqFollowingRef = doc(db, 'publicProfiles', requesterUid, 'following', myUid);

  try {
    await runTransaction(db, async (tx) => {
      const [mySnap, reqPubSnap, reqSnap, existingEdgeSnap] = await Promise.all([
        tx.get(myPubRef),
        tx.get(reqPubRef),
        tx.get(incomingReqRef),
        tx.get(myFollowerRef),
      ]);
      if (!reqSnap.exists()) return;

      tx.delete(incomingReqRef);
      tx.delete(outgoingReqRef);

      if (existingEdgeSnap.exists() || !mySnap.exists() || !reqPubSnap.exists()) {
        return;
      }

      const myData = mySnap.data() as Record<string, unknown>;
      const reqData = reqPubSnap.data() as Record<string, unknown>;
      const nextMyFollowers =
        (typeof myData.followersCount === 'number' ? myData.followersCount : 0) + 1;
      const nextReqFollowing =
        (typeof reqData.followingCount === 'number' ? reqData.followingCount : 0) + 1;

      tx.set(myFollowerRef, { uid: requesterUid, createdAt: serverTimestamp() });
      tx.set(reqFollowingRef, { uid: myUid, createdAt: serverTimestamp() });
      tx.update(myPubRef, { followersCount: nextMyFollowers });
      tx.update(reqPubRef, { followingCount: nextReqFollowing });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicProfiles/${myUid}/followRequests/${requesterUid}`);
  }
}

export async function rejectFollowRequest(myUid: string, requesterUid: string): Promise<void> {
  const incomingReqRef = doc(db, 'publicProfiles', myUid, 'followRequests', requesterUid);
  const outgoingReqRef = doc(db, 'users', requesterUid, 'outgoingFollowRequests', myUid);
  try {
    const batch = writeBatch(db);
    batch.delete(incomingReqRef);
    batch.delete(outgoingReqRef);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `publicProfiles/${myUid}/followRequests/${requesterUid}`);
  }
}

export async function removeFollower(myUid: string, followerUid: string): Promise<void> {
  if (myUid === followerUid) return;
  const myPubRef = doc(db, 'publicProfiles', myUid);
  const followerPubRef = doc(db, 'publicProfiles', followerUid);
  const myFollowerRef = doc(db, 'publicProfiles', myUid, 'followers', followerUid);
  const followerFollowingRef = doc(db, 'publicProfiles', followerUid, 'following', myUid);

  try {
    await runTransaction(db, async (tx) => {
      const [mySnap, followerSnap, edgeSnap] = await Promise.all([
        tx.get(myPubRef),
        tx.get(followerPubRef),
        tx.get(myFollowerRef),
      ]);
      if (!edgeSnap.exists()) return;

      const myData = mySnap.exists() ? (mySnap.data() as Record<string, unknown>) : {};
      const followerData = followerSnap.exists()
        ? (followerSnap.data() as Record<string, unknown>)
        : {};
      const prevMyFollowers =
        typeof myData.followersCount === 'number' ? myData.followersCount : 0;
      const prevFollowerFollowing =
        typeof followerData.followingCount === 'number' ? followerData.followingCount : 0;

      tx.delete(myFollowerRef);
      tx.delete(followerFollowingRef);
      if (mySnap.exists() && prevMyFollowers > 0) {
        tx.update(myPubRef, { followersCount: prevMyFollowers - 1 });
      }
      if (followerSnap.exists() && prevFollowerFollowing > 0) {
        tx.update(followerPubRef, { followingCount: prevFollowerFollowing - 1 });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `publicProfiles/${myUid}/followers/${followerUid}`);
  }
}

export async function fetchFollowListProfiles(
  targetUid: string,
  listKind: 'followers' | 'following',
  cursor?: DocumentSnapshot | null,
  pageSize = 24
): Promise<{
  profiles: SocialProfile[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `publicProfiles/${targetUid}/${listKind}`;
  try {
    const q = cursor
      ? query(
          collection(db, 'publicProfiles', targetUid, listKind),
          startAfter(cursor),
          limit(pageSize)
        )
      : query(collection(db, 'publicProfiles', targetUid, listKind), limit(pageSize));
    const snap = await getDocs(q);
    trackFirestoreRead(`social:${listKind}Page`, Math.max(1, snap.docs.length));
    const uids = snap.docs.map((d) => d.id);
    if (uids.length === 0) {
      return { profiles: [], lastDoc: null, hasMore: false };
    }
    const profiles = await Promise.all(uids.map((id) => fetchSocialProfile(id)));
    return {
      profiles: profiles.filter((p): p is SocialProfile => p !== null),
      lastDoc: snap.docs[snap.docs.length - 1] ?? null,
      hasMore: snap.docs.length >= pageSize,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// --- Social Home Feed & Posts (Optimized WebP Images, Deduplication, Caching, Pagination) ---

export async function fetchPostMediaDataUrl(
  postId: string,
  assetId: string
): Promise<string | null> {
  const cacheKey = `postMedia:${postId}:${assetId}`;
  const cached = getCachedMediaUrl(cacheKey);
  if (cached) return cached;

  const path = `posts/${postId}/media/${assetId}`;
  try {
    const snap = await getDoc(doc(db, 'posts', postId, 'media', assetId));
    trackFirestoreRead('social:postMediaFallbackRead', 1);
    if (!snap.exists()) return null;
    const dataUrl = (snap.data() as { dataUrl?: string }).dataUrl ?? null;
    if (dataUrl) {
      setCachedMediaUrl(cacheKey, dataUrl);
    }
    return dataUrl;
  } catch (error) {
    logFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

export async function createSocialPost(
  author: SocialProfile,
  input: {
    text: string;
    imageFile?: File | null;
  }
): Promise<SocialPost> {
  const cleanText = input.text.trim().slice(0, 2000);
  if (!cleanText && !input.imageFile) {
    throw new Error('Add some text or an image before publishing.');
  }

  const postRef = doc(collection(db, 'posts'));
  const postId = postRef.id;
  const path = `posts/${postId}`;

  let mediaItems: SocialPostMedia[] | undefined;
  let inlineAssetPayload: { assetId: string; dataUrl: string; mimeType: string; sizeBytes: number } | null = null;

  if (input.imageFile) {
    const file = input.imageFile;
    if (
      !ALLOWED_IMAGE_MIME_TYPES.includes(
        file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
      )
    ) {
      throw new Error('Please choose a JPG, PNG, WebP, or GIF image.');
    }
    if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
      throw new Error('Image must be 5 MB or smaller.');
    }

    // Resize, compress to WebP (JPEG fallback), generate lightweight 320px thumbnail, and compute SHA-256 hash
    const optimized = await optimizeImageForUpload(file, {
      maxDimension: 1280,
      quality: 0.8,
      maxFallbackDataUrlChars: 205_000,
      generateThumbnail: true,
      thumbnailMaxDimension: 320,
    });

    const assetId = `img_${optimized.contentHash.slice(0, 14)}`;
    const dedupKey = `postMedia:${author.uid}:${optimized.contentHash}`;
    const storagePath = `postMedia/${author.uid}/${optimized.contentHash}.${optimized.extension}`.slice(0, 240);
    const thumbPath = `postMedia/${author.uid}/thumbs/${optimized.contentHash}.${optimized.extension}`.slice(0, 240);

    const dedupHit = getDeduplicatedUpload(dedupKey);
    if (dedupHit) {
      trackStorageUpload(0, optimized.originalBytes, true);
      mediaItems = [
        {
          kind: 'image',
          url: dedupHit.url,
          ...(dedupHit.thumbnailUrl ? { thumbnailUrl: dedupHit.thumbnailUrl } : {}),
          contentHash: optimized.contentHash,
          storagePath: dedupHit.storagePath,
          alt: (cleanText || `Photo by ${author.username}`).slice(0, 120),
        },
      ];
    } else {
      try {
        const storageRef = ref(storage, storagePath);
        await uploadBytes(storageRef, optimized.blob, {
          contentType: optimized.mimeType,
          cacheControl: IMMUTABLE_STORAGE_CACHE_CONTROL,
          customMetadata: {
            postId,
            uploadedBy: author.uid,
            contentHash: optimized.contentHash,
          },
        });
        const url = await getDownloadURL(storageRef);

        let thumbnailUrl: string | undefined;
        let totalUploaded = optimized.optimizedBytes;
        if (optimized.thumbnail) {
          try {
            const thumbRef = ref(storage, thumbPath);
            await uploadBytes(thumbRef, optimized.thumbnail.blob, {
              contentType: optimized.mimeType,
              cacheControl: IMMUTABLE_STORAGE_CACHE_CONTROL,
              customMetadata: { postId, uploadedBy: author.uid, variant: 'thumb' },
            });
            thumbnailUrl = await getDownloadURL(thumbRef);
            totalUploaded += optimized.thumbnail.blob.size;
          } catch {
            // Non-fatal if thumbnail upload fails
          }
        }

        trackStorageUpload(totalUploaded, optimized.originalBytes, false);
        rememberUploadedHash(dedupKey, { url, storagePath, thumbnailUrl });

        mediaItems = [
          {
            kind: 'image',
            url,
            ...(thumbnailUrl ? { thumbnailUrl } : {}),
            contentHash: optimized.contentHash,
            storagePath,
            alt: (cleanText || `Photo by ${author.username}`).slice(0, 120),
          },
        ];
      } catch {
        if (optimized.dataUrl.length > 215_000) {
          throw new Error('Image could not be compressed under limit. Please pick a smaller image.');
        }
        inlineAssetPayload = {
          assetId,
          dataUrl: optimized.dataUrl,
          mimeType: optimized.mimeType,
          sizeBytes: optimized.dataUrl.length,
        };
        mediaItems = [
          {
            kind: 'image',
            url: `${INLINE_POST_MEDIA_PREFIX}${assetId}`,
            assetId,
            contentHash: optimized.contentHash,
            alt: (cleanText || `Photo by ${author.username}`).slice(0, 120),
          },
        ];
      }
    }
  }

  const hashtags = extractHashtags(cleanText);
  const mentions = extractMentions(cleanText);

  const postPayload: Record<string, unknown> = {
    id: postId,
    authorId: author.uid,
    authorUsername: sanitizeUsername(author.username).slice(0, 40),
    authorHandle: sanitizeHandle(author.handle, author.uid).slice(0, 32),
    authorAvatarId: (author.avatarId || 'violet-pulse').slice(0, 40),
    authorIsPrivate: Boolean(author.isPrivate),
    kind: mediaItems && mediaItems.length > 0 ? 'image' : 'text',
    text: cleanText,
    likesCount: 0,
    commentsCount: 0,
    repostsCount: 0,
    bookmarksCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (author.photoURL) {
    postPayload.authorPhotoURL = author.photoURL.slice(0, 500);
  }
  if (mediaItems && mediaItems.length > 0) {
    postPayload.media = mediaItems;
  }
  if (hashtags.length > 0) {
    postPayload.hashtags = hashtags;
  }
  if (mentions.length > 0) {
    postPayload.mentions = mentions;
  }

  try {
    const pubRef = doc(db, 'publicProfiles', author.uid);
    await runTransaction(db, async (tx) => {
      const pubSnap = await tx.get(pubRef);
      const prevCount =
        pubSnap.exists() && typeof (pubSnap.data() as { postsCount?: number }).postsCount === 'number'
          ? (pubSnap.data() as { postsCount: number }).postsCount
          : 0;

      tx.set(postRef, postPayload);
      if (inlineAssetPayload) {
        const assetRef = doc(db, 'posts', postId, 'media', inlineAssetPayload.assetId);
        tx.set(assetRef, {
          assetId: inlineAssetPayload.assetId,
          dataUrl: inlineAssetPayload.dataUrl,
          mimeType: inlineAssetPayload.mimeType,
          sizeBytes: inlineAssetPayload.sizeBytes,
          uploadedBy: author.uid,
          updatedAt: serverTimestamp(),
        });
      }
      if (pubSnap.exists()) {
        tx.update(pubRef, { postsCount: prevCount + 1 });
      }
    });

    trackFirestoreWrite('social:createPost', inlineAssetPayload ? 3 : 2);
    invalidatePostListCaches();

    const createdSnap = await getDoc(postRef);
    trackFirestoreRead('social:readCreatedPost', 1);
    return mapSocialPostDoc(createdSnap);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSocialPost(post: SocialPost): Promise<void> {
  const postRef = doc(db, 'posts', post.id);
  const pubRef = doc(db, 'publicProfiles', post.authorId);

  try {
    await runTransaction(db, async (tx) => {
      const [postSnap, pubSnap] = await Promise.all([tx.get(postRef), tx.get(pubRef)]);
      if (!postSnap.exists()) return;
      tx.delete(postRef);
      if (pubSnap.exists()) {
        const prevCount =
          typeof (pubSnap.data() as { postsCount?: number }).postsCount === 'number'
            ? (pubSnap.data() as { postsCount: number }).postsCount
            : 0;
        if (prevCount > 0) {
          tx.update(pubRef, { postsCount: prevCount - 1 });
        }
      }
    });
    trackFirestoreWrite('social:deletePost', 2);
    invalidatePostListCaches();

    // Best-effort cleanup of post media (skip shared hash-deduped storage objects unless uniquely named)
    if (post.media) {
      post.media.forEach((m) => {
        if (m.assetId) {
          void deleteDoc(doc(db, 'posts', post.id, 'media', m.assetId)).catch(() => {});
        }
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `posts/${post.id}`);
  }
}

export async function fetchFollowingFeed(
  myUid: string,
  followingUids: string[],
  profileMap: Record<string, SocialProfile>,
  forceRefresh = false
): Promise<SocialPost[]> {
  const sortedFollowing = [...new Set(followingUids)].sort();
  const cacheKey = `feed:${myUid}:${sortedFollowing.join(',')}`;
  if (!forceRefresh) {
    const cached = getCachedPostList(cacheKey);
    if (cached) return cached;
  }

  const postsById = new Map<string, SocialPost>();

  try {
    const queries: Promise<void>[] = [];

    // 1. Load current user's recent posts (bounded to 20)
    queries.push(
      getDocs(query(collection(db, 'posts'), where('authorId', '==', myUid), limit(20)))
        .then((snap) => {
          trackFirestoreRead('social:feedSelfPosts', Math.max(1, snap.docs.length));
          snap.docs.forEach((d) => postsById.set(d.id, mapSocialPostDoc(d)));
        })
        .catch((err) => {
          logFirestoreError(err, OperationType.LIST, 'posts(self)');
        })
    );

    const others = sortedFollowing.filter((id) => id !== myUid);
    const publicUids: string[] = [];
    const privateUids: string[] = [];

    others.forEach((uid) => {
      const prof = profileMap[uid];
      if (prof?.isPrivate) {
        privateUids.push(uid);
      } else {
        publicUids.push(uid);
      }
    });

    // 2. Public followed accounts: batched IN queries (0 extra rule reads, bounded to 25/batch)
    for (let i = 0; i < publicUids.length; i += 10) {
      const chunk = publicUids.slice(i, i + 10);
      queries.push(
        getDocs(
          query(
            collection(db, 'posts'),
            where('authorId', 'in', chunk),
            where('authorIsPrivate', '==', false),
            limit(25)
          )
        )
          .then((snap) => {
            trackFirestoreRead('social:feedPublicFollowing', Math.max(1, snap.docs.length));
            snap.docs.forEach((d) => postsById.set(d.id, mapSocialPostDoc(d)));
          })
          .catch((err) => {
            logFirestoreError(err, OperationType.LIST, 'posts(public-following)');
          })
      );
    }

    // 3. Private followed accounts: individual author queries (bounded to 15/author)
    privateUids.slice(0, 15).forEach((uid) => {
      queries.push(
        getDocs(query(collection(db, 'posts'), where('authorId', '==', uid), limit(15)))
          .then((snap) => {
            trackFirestoreRead('social:feedPrivateFollowing', Math.max(1, snap.docs.length));
            snap.docs.forEach((d) => postsById.set(d.id, mapSocialPostDoc(d)));
          })
          .catch((err) => {
            logFirestoreError(err, OperationType.LIST, `posts(private-following:${uid})`);
          })
      );
    });

    await Promise.all(queries);

    const sorted = Array.from(postsById.values()).sort(
      (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)
    );
    setCachedPostList(cacheKey, sorted);
    return sorted;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'posts');
  }
}

export async function fetchUserPosts(
  targetUid: string,
  viewerUid: string | null,
  isTargetPrivate: boolean,
  viewerFollowsTarget: boolean,
  forceRefresh = false
): Promise<SocialPost[]> {
  if (isTargetPrivate && targetUid !== viewerUid && !viewerFollowsTarget) {
    return [];
  }
  const cacheKey = `profilePosts:${targetUid}:${targetUid === viewerUid || viewerFollowsTarget ? 'full' : 'pub'}`;
  if (!forceRefresh) {
    const cached = getCachedPostList(cacheKey);
    if (cached) return cached;
  }

  const path = `posts(author:${targetUid})`;
  try {
    const q =
      targetUid === viewerUid || viewerFollowsTarget
        ? query(collection(db, 'posts'), where('authorId', '==', targetUid), limit(25))
        : query(
            collection(db, 'posts'),
            where('authorId', '==', targetUid),
            where('authorIsPrivate', '==', false),
            limit(25)
          );
    const snap = await getDocs(q);
    trackFirestoreRead('social:profilePosts', Math.max(1, snap.docs.length));
    const sorted = snap.docs
      .map(mapSocialPostDoc)
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
    setCachedPostList(cacheKey, sorted);
    return sorted;
  } catch (error) {
    logFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function toggleSocialPostLike(
  postId: string,
  uid: string
): Promise<{ liked: boolean; likesCount: number }> {
  const postRef = doc(db, 'posts', postId);
  const likeRef = doc(db, 'posts', postId, 'likes', uid);

  try {
    const res = await runTransaction(db, async (tx) => {
      const [postSnap, likeSnap] = await Promise.all([tx.get(postRef), tx.get(likeRef)]);
      if (!postSnap.exists()) {
        throw new Error('Post no longer exists.');
      }
      const prevLikes =
        typeof (postSnap.data() as { likesCount?: number }).likesCount === 'number'
          ? (postSnap.data() as { likesCount: number }).likesCount
          : 0;

      if (likeSnap.exists()) {
        const nextLikes = Math.max(0, prevLikes - 1);
        tx.delete(likeRef);
        tx.update(postRef, { likesCount: nextLikes });
        return { liked: false, likesCount: nextLikes };
      } else {
        const nextLikes = prevLikes + 1;
        tx.set(likeRef, { uid, createdAt: serverTimestamp() });
        tx.update(postRef, { likesCount: nextLikes });
        return { liked: true, likesCount: nextLikes };
      }
    });
    trackFirestoreRead('social:likeTxRead', 2);
    trackFirestoreWrite('social:likeTxWrite', 2);
    return res;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `posts/${postId}/likes/${uid}`);
  }
}

export async function fetchLikedPostIds(postIds: string[], uid: string): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  if (!uid || postIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(postIds)).slice(0, 24);
  await Promise.all(
    uniqueIds.map(async (postId) => {
      try {
        const snap = await getDoc(doc(db, 'posts', postId, 'likes', uid));
        result[postId] = snap.exists();
      } catch {
        result[postId] = false;
      }
    })
  );
  trackFirestoreRead('social:checkLikedBatch', uniqueIds.length);
  return result;
}

export async function fetchPostComments(
  postId: string,
  cursor?: DocumentSnapshot | null,
  pageSize = 20
): Promise<{
  comments: SocialPostComment[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `posts/${postId}/comments`;
  try {
    const q = cursor
      ? query(
          collection(db, 'posts', postId, 'comments'),
          orderBy('createdAt', 'asc'),
          startAfter(cursor),
          limit(pageSize)
        )
      : query(
          collection(db, 'posts', postId, 'comments'),
          orderBy('createdAt', 'asc'),
          limit(pageSize)
        );
    const snap = await getDocs(q);
    trackFirestoreRead('social:commentsPage', Math.max(1, snap.docs.length));
    return {
      comments: snap.docs.map(mapCommentDoc),
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length >= pageSize,
    };
  } catch (error) {
    logFirestoreError(error, OperationType.LIST, path);
    return { comments: [], lastDoc: null, hasMore: false };
  }
}

export async function addPostComment(
  postId: string,
  author: SocialProfile,
  rawText: string
): Promise<SocialPostComment> {
  const text = rawText.trim().slice(0, 600);
  if (!text) {
    throw new Error('Comment cannot be empty.');
  }

  const postRef = doc(db, 'posts', postId);
  const commentRef = doc(collection(db, 'posts', postId, 'comments'));
  const commentId = commentRef.id;

  const payload: Record<string, unknown> = {
    id: commentId,
    postId,
    authorId: author.uid,
    authorUsername: sanitizeUsername(author.username).slice(0, 40),
    authorHandle: sanitizeHandle(author.handle, author.uid).slice(0, 32),
    authorAvatarId: (author.avatarId || 'violet-pulse').slice(0, 40),
    text,
    createdAt: serverTimestamp(),
  };
  if (author.photoURL) {
    payload.authorPhotoURL = author.photoURL.slice(0, 500);
  }

  try {
    await runTransaction(db, async (tx) => {
      const postSnap = await tx.get(postRef);
      if (!postSnap.exists()) {
        throw new Error('Post no longer exists.');
      }
      const prevCount =
        typeof (postSnap.data() as { commentsCount?: number }).commentsCount === 'number'
          ? (postSnap.data() as { commentsCount: number }).commentsCount
          : 0;
      tx.set(commentRef, payload);
      tx.update(postRef, { commentsCount: prevCount + 1 });
    });
    trackFirestoreWrite('social:addComment', 2);

    const createdSnap = await getDoc(commentRef);
    trackFirestoreRead('social:readCreatedComment', 1);
    return mapCommentDoc(createdSnap);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `posts/${postId}/comments/${commentId}`);
  }
}

export async function deletePostComment(postId: string, commentId: string): Promise<void> {
  const postRef = doc(db, 'posts', postId);
  const commentRef = doc(db, 'posts', postId, 'comments', commentId);
  try {
    await runTransaction(db, async (tx) => {
      const [postSnap, commentSnap] = await Promise.all([tx.get(postRef), tx.get(commentRef)]);
      if (!commentSnap.exists()) return;
      tx.delete(commentRef);
      if (postSnap.exists()) {
        const prevCount =
          typeof (postSnap.data() as { commentsCount?: number }).commentsCount === 'number'
            ? (postSnap.data() as { commentsCount: number }).commentsCount
            : 0;
        if (prevCount > 0) {
          tx.update(postRef, { commentsCount: prevCount - 1 });
        }
      }
    });
    trackFirestoreWrite('social:deleteComment', 2);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `posts/${postId}/comments/${commentId}`);
  }
}
