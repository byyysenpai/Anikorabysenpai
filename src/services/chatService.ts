import {
  arrayUnion,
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
  BlockedUserRecord,
  ChatMessage,
  ChatReadState,
  Conversation,
  DEFAULT_GROUP_PERMISSIONS,
  GroupInvite,
  GroupPermissions,
  INLINE_GROUP_ICON_TOKEN,
  MessageAttachment,
  MessageReplyRef,
  OFFICIAL_ANNOUNCEMENTS_ID,
  PublicMemberProfile,
  ReportTargetType,
} from '../types/chat';

import {
  clearCachedMediaByPrefix,
  getCachedMediaUrl,
  getDeduplicatedUpload,
  getOrFetchDiscoverableDirectory,
  getOrFetchPublicProfile,
  rememberUploadedHash,
  setCachedMediaUrl,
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

export const DEFAULT_MESSAGES_PAGE_SIZE = 25;
export const CHAT_MEDIA_ATTACHMENTS_ENABLED = false;
export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export function sanitizeHandle(raw: string, fallbackUid: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);

  if (cleaned.length >= 1) {
    return `@${cleaned}`;
  }
  const safeUid = fallbackUid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'member';
  return `@ani_${safeUid}`;
}

export function sanitizeUsername(raw: string, fallback = 'ANIKORA Member'): string {
  const trimmed = raw.trim().slice(0, 40);
  if (trimmed.length >= 2) return trimmed;
  return fallback;
}

export function buildDmConversationId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `dm_${first}_${second}`;
}

export function buildDmKey(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `${first}__${second}`;
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>()]+/gi);
  if (!matches) return [];
  return Array.from(new Set(matches.map((u) => u.slice(0, 300)))).slice(0, 5);
}

function generateSecureCode(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function mapConversationDoc(snap: DocumentSnapshot): Conversation {
  const data = snap.data() as Record<string, unknown>;
  return {
    id: (data.id as string) || snap.id,
    type: (data.type as Conversation['type']) || 'dm',
    title: (data.title as string) || 'Conversation',
    description: (data.description as string) || '',
    avatarColor: (data.avatarColor as string) || '#FF6B00',
    iconUrl: (data.iconUrl as string) || '',
    iconStoragePath: (data.iconStoragePath as string) || '',
    iconUpdatedAt: (data.iconUpdatedAt as Timestamp | null) ?? null,
    isPermanent: Boolean(data.isPermanent),
    ownerId: (data.ownerId as string) || '',
    memberIds: Array.isArray(data.memberIds) ? (data.memberIds as string[]) : [],
    adminIds: Array.isArray(data.adminIds) ? (data.adminIds as string[]) : [],
    permissions: (data.permissions as GroupPermissions | undefined) ?? undefined,
    inviteCode: (data.inviteCode as string) || '',
    inviteEnabled: Boolean(data.inviteEnabled),
    dmKey: (data.dmKey as string) || '',
    lastMessageText: (data.lastMessageText as string) || '',
    lastSenderId: (data.lastSenderId as string) || '',
    lastSenderName: (data.lastSenderName as string) || '',
    lastMessageAt: (data.lastMessageAt as Timestamp | null) ?? null,
    createdAt: (data.createdAt as Timestamp | null) ?? null,
    updatedAt: (data.updatedAt as Timestamp | null) ?? null,
  };
}

function mapMessageDoc(snap: DocumentSnapshot): ChatMessage {
  const data = snap.data() as Record<string, unknown>;
  return {
    id: snap.id,
    conversationId: (data.conversationId as string) || '',
    senderId: (data.senderId as string) || '',
    senderName: (data.senderName as string) || 'Member',
    senderHandle: (data.senderHandle as string) || '@member',
    senderAvatarId: (data.senderAvatarId as string) || 'violet-pulse',
    text: (data.text as string) || '',
    isDeleted: Boolean(data.isDeleted),
    replyTo: (data.replyTo as MessageReplyRef | undefined) ?? undefined,
    reactions: (data.reactions as Record<string, string[]> | undefined) ?? undefined,
    attachment: (data.attachment as MessageAttachment | undefined) ?? undefined,
    links: Array.isArray(data.links) ? (data.links as string[]) : undefined,
    createdAt: (data.createdAt as Timestamp | null) ?? null,
    editedAt: (data.editedAt as Timestamp | null) ?? null,
  };
}

// --- Subscriptions ---

export function subscribeAnnouncementsChannel(
  onData: (channel: Conversation | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `conversations/${OFFICIAL_ANNOUNCEMENTS_ID}`;
  const refDoc = doc(db, 'conversations', OFFICIAL_ANNOUNCEMENTS_ID);
  const monitor = registerRealtimeListener('chat:announcements');
  const unsub = onSnapshot(
    refDoc,
    (snap) => {
      monitor.onDelivery(1);
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapConversationDoc(snap));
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

export function subscribeUserConversations(
  uid: string,
  onData: (conversations: Conversation[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = 'conversations';
  const q = query(
    collection(db, 'conversations'),
    where('memberIds', 'array-contains', uid),
    limit(40)
  );
  const monitor = registerRealtimeListener('chat:conversations');
  let initial = true;
  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const billedDocs = initial ? Math.max(1, snapshot.docs.length) : Math.max(1, snapshot.docChanges().length);
      initial = false;
      monitor.onDelivery(billedDocs);
      const list = snapshot.docs.map(mapConversationDoc);
      list.sort((a, b) => {
        const aTime = a.lastMessageAt?.toMillis() ?? a.updatedAt?.toMillis() ?? 0;
        const bTime = b.lastMessageAt?.toMillis() ?? b.updatedAt?.toMillis() ?? 0;
        return bTime - aTime;
      });
      onData(list);
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, path);
      onError?.(error);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

export function subscribeUserChatStates(
  uid: string,
  onData: (states: Record<string, ChatReadState>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `users/${uid}/chatStates`;
  const q = query(collection(db, 'users', uid, 'chatStates'), limit(60));
  const monitor = registerRealtimeListener('chat:readStates');
  let initial = true;
  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const billedDocs = initial ? Math.max(1, snapshot.docs.length) : Math.max(1, snapshot.docChanges().length);
      initial = false;
      monitor.onDelivery(billedDocs);
      const map: Record<string, ChatReadState> = {};
      snapshot.docs.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        map[docSnap.id] = {
          conversationId: (d.conversationId as string) || docSnap.id,
          lastReadAt: (d.lastReadAt as Timestamp | null) ?? null,
          muted: Boolean(d.muted),
          pinned: Boolean(d.pinned),
          archived: Boolean(d.archived),
          markedUnread: Boolean(d.markedUnread),
          deletedBeforeAt: (d.deletedBeforeAt as Timestamp | null) ?? null,
          updatedAt: (d.updatedAt as Timestamp | null) ?? null,
        };
      });
      onData(map);
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, path);
      onError?.(error);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

export function subscribeBlockedUsers(
  uid: string,
  onData: (blocked: Record<string, BlockedUserRecord>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `users/${uid}/blockedUsers`;
  const q = query(collection(db, 'users', uid, 'blockedUsers'), limit(50));
  const monitor = registerRealtimeListener('chat:blockedUsers');
  let initial = true;
  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const billedDocs = initial ? Math.max(1, snapshot.docs.length) : Math.max(1, snapshot.docChanges().length);
      initial = false;
      monitor.onDelivery(billedDocs);
      const map: Record<string, BlockedUserRecord> = {};
      snapshot.docs.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        map[docSnap.id] = {
          blockedUid: (d.blockedUid as string) || docSnap.id,
          blockedUsername: (d.blockedUsername as string) || 'User',
          blockedHandle: (d.blockedHandle as string) || '@user',
          createdAt: (d.createdAt as Timestamp | null) ?? null,
        };
      });
      onData(map);
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, path);
      onError?.(error);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

export function subscribeConversationMessages(
  conversationId: string,
  pageSize: number,
  onData: (payload: {
    messages: ChatMessage[];
    oldestDoc: DocumentSnapshot | null;
    hasMore: boolean;
  }) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `conversations/${conversationId}/messages`;
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(pageSize)
  );
  const monitor = registerRealtimeListener(`chat:messages:${conversationId.slice(0, 14)}`);
  let initial = true;

  const unsub = onSnapshot(
    q,
    (snapshot) => {
      const billedDocs = initial ? Math.max(1, snapshot.docs.length) : Math.max(1, snapshot.docChanges().length);
      initial = false;
      monitor.onDelivery(billedDocs);
      const oldestDoc =
        snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
      const messages = snapshot.docs.map(mapMessageDoc).reverse();
      onData({
        messages,
        oldestDoc,
        hasMore: snapshot.docs.length >= pageSize,
      });
    },
    (error) => {
      logFirestoreError(error, OperationType.LIST, path);
      onError?.(error);
    }
  );
  return () => {
    unsub();
    monitor.dispose();
  };
}

export async function loadOlderMessages(
  conversationId: string,
  oldestDoc: DocumentSnapshot,
  pageSize = DEFAULT_MESSAGES_PAGE_SIZE
): Promise<{
  messages: ChatMessage[];
  oldestDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      startAfter(oldestDoc),
      limit(pageSize)
    );
    const snapshot = await getDocs(q);
    trackFirestoreRead('chat:loadOlderMessages', Math.max(1, snapshot.docs.length));
    const nextOldest =
      snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
    const messages = snapshot.docs.map(mapMessageDoc).reverse();
    return {
      messages,
      oldestDoc: nextOldest,
      hasMore: snapshot.docs.length >= pageSize,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchConversationSharedItems(conversationId: string): Promise<ChatMessage[]> {
  const path = `conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    trackFirestoreRead('chat:sharedLinks', Math.max(1, snap.docs.length));
    return snap.docs
      .map(mapMessageDoc)
      .filter((m) => !m.isDeleted && ((m.links && m.links.length > 0) || extractUrlsFromText(m.text).length > 0));
  } catch (error) {
    logFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

// --- Profiles (Cached & Shared With Social Module) ---

export async function listDiscoverableUsers(forceRefresh = false): Promise<PublicMemberProfile[]> {
  const path = 'publicProfiles';
  try {
    return await getOrFetchDiscoverableDirectory(async () => {
      const q = query(
        collection(db, 'publicProfiles'),
        where('isDiscoverable', '==', true),
        limit(40)
      );
      const snapshot = await getDocs(q);
      trackFirestoreRead('directory:discoverableUsers', Math.max(1, snapshot.docs.length));
      return snapshot.docs.map((docSnap) => docSnap.data() as PublicMemberProfile);
    }, forceRefresh);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchPublicProfile(uid: string): Promise<PublicMemberProfile | null> {
  const path = `publicProfiles/${uid}`;
  try {
    return await getOrFetchPublicProfile(uid, async () => {
      const snap = await getDoc(doc(db, 'publicProfiles', uid));
      trackFirestoreRead('profile:getPublic', 1);
      return snap.exists() ? (snap.data() as PublicMemberProfile) : null;
    });
  } catch (error) {
    logFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

// --- Assets (Read-Only Historical Support + Optimized Group Icons) ---

export async function fetchConversationAssetDataUrl(
  conversationId: string,
  assetId: string,
  versionKey?: string | number
): Promise<string | null> {
  const cacheKey = `convAsset:${conversationId}:${assetId}:${versionKey ?? 'latest'}`;
  const cached = getCachedMediaUrl(cacheKey);
  if (cached) return cached;

  const path = `conversations/${conversationId}/assets/${assetId}`;
  try {
    const snap = await getDoc(doc(db, 'conversations', conversationId, 'assets', assetId));
    trackFirestoreRead('chat:assetFallbackRead', 1);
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

export async function uploadGroupIcon(
  conversation: Conversation,
  uploaderUid: string,
  croppedBlob: Blob,
  croppedDataUrl: string
): Promise<{ iconUrl: string; usedStorage: boolean }> {
  const mime = croppedBlob.type || 'image/jpeg';
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mime as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('Unsupported image format. Please choose JPG, PNG, WebP, or GIF.');
  }
  if (croppedBlob.size > MAX_IMAGE_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 5 MB size limit.');
  }

  // Compress & convert group icon to WebP (with JPEG fallback) + hash deduplication
  const optimized = await optimizeImageForUpload(croppedBlob, {
    maxDimension: 320,
    quality: 0.8,
    maxFallbackDataUrlChars: 160_000,
  });

  const convPath = `conversations/${conversation.id}`;
  const dedupKey = `groupIcon:${conversation.id}:${optimized.contentHash}`;
  const storagePath = `groupIcons/${conversation.id}/${optimized.contentHash}.${optimized.extension}`;
  let finalIconUrl = '';
  let finalStoragePath = '';
  let usedStorage = false;

  const dedupHit = getDeduplicatedUpload(dedupKey);
  if (dedupHit) {
    finalIconUrl = dedupHit.url;
    finalStoragePath = dedupHit.storagePath;
    usedStorage = Boolean(dedupHit.storagePath);
    trackStorageUpload(0, optimized.originalBytes, true);
  } else {
    // 1. Primary path: upload optimized WebP/JPEG to Firebase Storage with immutable CDN cache headers
    try {
      const storageRef = ref(storage, storagePath);
      await uploadBytes(storageRef, optimized.blob, {
        contentType: optimized.mimeType,
        cacheControl: IMMUTABLE_STORAGE_CACHE_CONTROL,
        customMetadata: {
          conversationId: conversation.id,
          uploadedBy: uploaderUid,
          contentHash: optimized.contentHash,
        },
      });
      finalIconUrl = await getDownloadURL(storageRef);
      finalStoragePath = storagePath;
      usedStorage = true;
      trackStorageUpload(optimized.optimizedBytes, optimized.originalBytes, false);
      rememberUploadedHash(dedupKey, { url: finalIconUrl, storagePath: finalStoragePath });
    } catch {
      // 2. Fallback path: compact optimized icon in authorized subcollection asset doc
      const fallbackDataUrl = optimized.dataUrl || croppedDataUrl;
      if (fallbackDataUrl.length > 215_000) {
        throw new Error('Cropped icon is too large to save. Try zooming slightly or using a smaller image.');
      }
      const assetPath = `conversations/${conversation.id}/assets/groupIcon`;
      try {
        await setDoc(doc(db, 'conversations', conversation.id, 'assets', 'groupIcon'), {
          assetId: 'groupIcon',
          kind: 'group-icon',
          dataUrl: fallbackDataUrl,
          mimeType: optimized.mimeType,
          sizeBytes: fallbackDataUrl.length,
          uploadedBy: uploaderUid,
          updatedAt: serverTimestamp(),
        });
        trackFirestoreWrite('chat:groupIconFallbackWrite', 1);
        finalIconUrl = INLINE_GROUP_ICON_TOKEN;
        finalStoragePath = '';
        clearCachedMediaByPrefix(`convAsset:${conversation.id}:groupIcon:`);
      } catch (assetErr) {
        handleFirestoreError(assetErr, OperationType.WRITE, assetPath);
      }
    }
  }

  // 3. Persist icon metadata on the parent conversation doc
  try {
    await updateDoc(doc(db, 'conversations', conversation.id), {
      iconUrl: finalIconUrl,
      iconStoragePath: finalStoragePath,
      iconUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    trackFirestoreWrite('chat:updateGroupIcon', 1);

    // Keep active invite preview synced if present
    if (conversation.inviteCode && conversation.inviteEnabled) {
      try {
        await updateDoc(doc(db, 'groupInvites', conversation.inviteCode), {
          iconUrl: finalIconUrl,
          updatedAt: serverTimestamp(),
        });
        trackFirestoreWrite('chat:syncInviteIcon', 1);
      } catch {
        // Non-fatal if invite was already revoked
      }
    }

    // Best-effort cleanup of replaced Firebase Storage object
    if (conversation.iconStoragePath && conversation.iconStoragePath !== finalStoragePath) {
      void deleteObject(ref(storage, conversation.iconStoragePath)).catch(() => {});
    }

    return { iconUrl: finalIconUrl, usedStorage };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function removeGroupIcon(conversation: Conversation): Promise<void> {
  const convPath = `conversations/${conversation.id}`;
  try {
    if (conversation.iconStoragePath) {
      void deleteObject(ref(storage, conversation.iconStoragePath)).catch(() => {});
    }
    if (conversation.iconUrl === INLINE_GROUP_ICON_TOKEN) {
      void deleteDoc(doc(db, 'conversations', conversation.id, 'assets', 'groupIcon')).catch(() => {});
      clearCachedMediaByPrefix(`convAsset:${conversation.id}:groupIcon:`);
    }

    await updateDoc(doc(db, 'conversations', conversation.id), {
      iconUrl: '',
      iconStoragePath: '',
      iconUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    trackFirestoreWrite('chat:removeGroupIcon', 1);

    if (conversation.inviteCode && conversation.inviteEnabled) {
      void updateDoc(doc(db, 'groupInvites', conversation.inviteCode), {
        iconUrl: '',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function uploadChatAttachment(
  _conversationId: string,
  _uploaderUid: string,
  _file: File
): Promise<MessageAttachment> {
  if (!CHAT_MEDIA_ATTACHMENTS_ENABLED) {
    throw new Error('Chat media and file attachments are temporarily disabled. Text messaging is active.');
  }
  throw new Error('Chat media uploads are disabled.');
}

// --- Conversations & Groups ---

export async function initializeAnnouncementsChannel(
  adminProfile: PublicMemberProfile
): Promise<Conversation> {
  const path = `conversations/${OFFICIAL_ANNOUNCEMENTS_ID}`;
  try {
    const convRef = doc(db, 'conversations', OFFICIAL_ANNOUNCEMENTS_ID);
    const existing = await getDoc(convRef);
    if (existing.exists()) {
      return mapConversationDoc(existing);
    }

    const welcomeText =
      'Welcome to ANIKORA Announcements! Official platform updates, seasonal anime drops, Arena tournaments, and community events are posted here.';

    await setDoc(convRef, {
      id: OFFICIAL_ANNOUNCEMENTS_ID,
      type: 'announcement',
      title: 'ANIKORA Announcements',
      description: 'Official broadcasts, patch notes, and seasonal events from the ANIKORA team.',
      avatarColor: '#FF6B00',
      isPermanent: true,
      ownerId: adminProfile.uid,
      memberIds: [],
      adminIds: [],
      dmKey: '',
      lastMessageText: welcomeText.slice(0, 240),
      lastSenderId: adminProfile.uid,
      lastSenderName: sanitizeUsername(adminProfile.username).slice(0, 60),
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const msgRef = doc(collection(db, 'conversations', OFFICIAL_ANNOUNCEMENTS_ID, 'messages'));
    await setDoc(msgRef, {
      conversationId: OFFICIAL_ANNOUNCEMENTS_ID,
      senderId: adminProfile.uid,
      senderName: sanitizeUsername(adminProfile.username).slice(0, 60),
      senderHandle: sanitizeHandle(adminProfile.handle, adminProfile.uid).slice(0, 40),
      senderAvatarId: (adminProfile.avatarId || 'violet-pulse').slice(0, 40),
      text: welcomeText,
      isDeleted: false,
      createdAt: serverTimestamp(),
    });

    const created = await getDoc(convRef);
    return mapConversationDoc(created);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getOrCreateDirectMessage(
  currentUser: PublicMemberProfile,
  targetUser: PublicMemberProfile
): Promise<Conversation> {
  if (currentUser.uid === targetUser.uid) {
    throw new Error('You cannot start a direct message with yourself.');
  }
  const conversationId = buildDmConversationId(currentUser.uid, targetUser.uid);
  const path = `conversations/${conversationId}`;
  try {
    const convRef = doc(db, 'conversations', conversationId);
    const snap = await getDoc(convRef);
    if (snap.exists()) {
      return mapConversationDoc(snap);
    }

    const sortedMembers = [currentUser.uid, targetUser.uid].sort();
    await setDoc(convRef, {
      id: conversationId,
      type: 'dm',
      title: `${sanitizeUsername(currentUser.username)} & ${sanitizeUsername(targetUser.username)}`.slice(
        0,
        80
      ),
      description: 'Direct message',
      avatarColor: '#22D3EE',
      isPermanent: false,
      ownerId: currentUser.uid,
      memberIds: sortedMembers,
      adminIds: [],
      dmKey: buildDmKey(currentUser.uid, targetUser.uid),
      lastMessageText: '',
      lastSenderId: '',
      lastSenderName: '',
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const created = await getDoc(convRef);
    return mapConversationDoc(created);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createGroupConversation(
  currentUser: PublicMemberProfile,
  input: {
    title: string;
    description: string;
    avatarColor: string;
    memberIds: string[];
  }
): Promise<Conversation> {
  const convRef = doc(collection(db, 'conversations'));
  const path = `conversations/${convRef.id}`;
  try {
    const uniqueMembers = Array.from(new Set([currentUser.uid, ...input.memberIds])).slice(0, 50);
    const cleanTitle = input.title.trim().slice(0, 80) || 'ANIKORA Squad';
    const cleanDesc = input.description.trim().slice(0, 240);
    const cleanColor = input.avatarColor.trim().slice(0, 20) || '#FF6B00';

    await setDoc(convRef, {
      id: convRef.id,
      type: 'group',
      title: cleanTitle,
      description: cleanDesc,
      avatarColor: cleanColor,
      iconUrl: '',
      iconStoragePath: '',
      isPermanent: false,
      ownerId: currentUser.uid,
      memberIds: uniqueMembers,
      adminIds: [currentUser.uid],
      permissions: DEFAULT_GROUP_PERMISSIONS,
      inviteCode: '',
      inviteEnabled: false,
      dmKey: '',
      lastMessageText: `${sanitizeUsername(currentUser.username)} created the group`.slice(0, 240),
      lastSenderId: currentUser.uid,
      lastSenderName: sanitizeUsername(currentUser.username).slice(0, 60),
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const created = await getDoc(convRef);
    return mapConversationDoc(created);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// --- Messages: Send, Reply, React, Edit, Soft-Delete ---

export async function sendChatMessage(
  conversation: Conversation,
  sender: PublicMemberProfile,
  rawText: string,
  options?: {
    replyTo?: MessageReplyRef | null;
    attachment?: MessageAttachment | null;
  }
): Promise<void> {
  const trimmed = rawText.trim().slice(0, 1000);
  const attachment = options?.attachment ?? null;
  const text = trimmed || (attachment ? (attachment.kind === 'image' ? 'Shared a photo' : `Shared ${attachment.name}`) : '');
  if (!text) return;

  const path = `conversations/${conversation.id}/messages`;
  try {
    const batch = writeBatch(db);
    const msgRef = doc(collection(db, 'conversations', conversation.id, 'messages'));
    const convRef = doc(db, 'conversations', conversation.id);
    const senderName = sanitizeUsername(sender.username).slice(0, 60);
    const links = extractUrlsFromText(text);

    const messagePayload: Record<string, unknown> = {
      conversationId: conversation.id,
      senderId: sender.uid,
      senderName,
      senderHandle: sanitizeHandle(sender.handle, sender.uid).slice(0, 40),
      senderAvatarId: (sender.avatarId || 'violet-pulse').slice(0, 40),
      text,
      isDeleted: false,
      createdAt: serverTimestamp(),
    };

    if (options?.replyTo) {
      messagePayload.replyTo = {
        messageId: options.replyTo.messageId,
        senderName: options.replyTo.senderName.slice(0, 60),
        text: options.replyTo.text.slice(0, 200) || 'Message',
      };
    }

    if (attachment) {
      messagePayload.attachment = attachment;
    }

    if (links.length > 0) {
      messagePayload.links = links;
    }

    batch.set(msgRef, messagePayload);

    const previewText = attachment
      ? `${attachment.kind === 'image' ? '📷' : '📎'} ${trimmed || attachment.name}`.slice(0, 240)
      : text.slice(0, 240);

    batch.update(convRef, {
      lastMessageText: previewText,
      lastSenderId: sender.uid,
      lastSenderName: senderName,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    trackFirestoreWrite('chat:sendMessage', 2);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function editChatMessage(
  conversationId: string,
  messageId: string,
  rawText: string
): Promise<void> {
  const text = rawText.trim().slice(0, 1000);
  if (!text) return;

  const path = `conversations/${conversationId}/messages/${messageId}`;
  try {
    const links = extractUrlsFromText(text);
    const patch: Record<string, unknown> = {
      text,
      editedAt: serverTimestamp(),
    };
    if (links.length > 0) {
      patch.links = links;
    }
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), patch);
    trackFirestoreWrite('chat:editMessage', 1);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function softDeleteChatMessage(
  conversationId: string,
  messageId: string
): Promise<void> {
  const path = `conversations/${conversationId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
      text: 'This message was deleted.',
      isDeleted: true,
      editedAt: serverTimestamp(),
    });
    trackFirestoreWrite('chat:deleteMessage', 1);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleMessageReaction(
  conversationId: string,
  message: ChatMessage,
  emoji: string,
  uid: string
): Promise<void> {
  if (message.isDeleted) return;
  const path = `conversations/${conversationId}/messages/${message.id}`;
  try {
    const current: Record<string, string[]> = { ...(message.reactions ?? {}) };
    const existingUsers = Array.isArray(current[emoji]) ? [...current[emoji]] : [];
    const hasReacted = existingUsers.includes(uid);

    if (hasReacted) {
      const filtered = existingUsers.filter((id) => id !== uid);
      if (filtered.length === 0) {
        delete current[emoji];
      } else {
        current[emoji] = filtered;
      }
    } else {
      if (!current[emoji] && Object.keys(current).length >= 12) {
        return; // Enforce max 12 unique reactions per message
      }
      current[emoji] = [...existingUsers, uid];
    }

    await updateDoc(doc(db, 'conversations', conversationId, 'messages', message.id), {
      reactions: current,
    });
    trackFirestoreWrite('chat:toggleReaction', 1);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Per-User Chat States (Read, Unread, Mute, Pin, Archive, Clear/Delete DM) ---

export async function upsertUserChatState(
  uid: string,
  conversationId: string,
  existing: ChatReadState | undefined,
  patch: Partial<{
    lastReadAt: Timestamp | 'now';
    muted: boolean;
    pinned: boolean;
    archived: boolean;
    markedUnread: boolean;
    deletedBeforeAt: 'now';
  }>
): Promise<void> {
  const path = `users/${uid}/chatStates/${conversationId}`;
  const stateRef = doc(db, 'users', uid, 'chatStates', conversationId);
  try {
    if (existing) {
      const partialUpdate: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (patch.lastReadAt !== undefined) {
        partialUpdate.lastReadAt = patch.lastReadAt === 'now' ? serverTimestamp() : patch.lastReadAt;
      }
      if (patch.muted !== undefined) partialUpdate.muted = patch.muted;
      if (patch.pinned !== undefined) partialUpdate.pinned = patch.pinned;
      if (patch.archived !== undefined) partialUpdate.archived = patch.archived;
      if (patch.markedUnread !== undefined) partialUpdate.markedUnread = patch.markedUnread;
      if (patch.deletedBeforeAt === 'now') partialUpdate.deletedBeforeAt = serverTimestamp();

      await updateDoc(stateRef, partialUpdate);
      trackFirestoreWrite('chat:updateReadState', 1);
      return;
    }

    const payload: Record<string, unknown> = {
      conversationId,
      lastReadAt:
        patch.lastReadAt === 'now'
          ? serverTimestamp()
          : patch.lastReadAt ?? serverTimestamp(),
      muted: Boolean(patch.muted),
      pinned: Boolean(patch.pinned),
      archived: Boolean(patch.archived),
      markedUnread: Boolean(patch.markedUnread),
      updatedAt: serverTimestamp(),
    };

    if (patch.deletedBeforeAt === 'now') {
      payload.deletedBeforeAt = serverTimestamp();
    }

    await setDoc(stateRef, payload);
    trackFirestoreWrite('chat:createReadState', 1);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markConversationRead(
  uid: string,
  conversationId: string,
  existing?: ChatReadState,
  lastMessageAtMs?: number
): Promise<void> {
  // Skip redundant writes if conversation is already marked read for this latest message
  if (
    existing &&
    !existing.markedUnread &&
    existing.lastReadAt &&
    lastMessageAtMs !== undefined &&
    lastMessageAtMs > 0 &&
    existing.lastReadAt.toMillis() >= lastMessageAtMs
  ) {
    return;
  }

  const path = `users/${uid}/chatStates/${conversationId}`;
  const stateRef = doc(db, 'users', uid, 'chatStates', conversationId);
  try {
    if (existing) {
      await updateDoc(stateRef, {
        lastReadAt: serverTimestamp(),
        markedUnread: false,
        updatedAt: serverTimestamp(),
      });
      trackFirestoreWrite('chat:markRead', 1);
      return;
    }
    const payload: Record<string, unknown> = {
      conversationId,
      lastReadAt: serverTimestamp(),
      muted: false,
      pinned: false,
      archived: false,
      markedUnread: false,
      updatedAt: serverTimestamp(),
    };
    await setDoc(stateRef, payload);
    trackFirestoreWrite('chat:markRead', 1);
  } catch (error) {
    logFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Group Management: Info, Members, Roles, Ownership Transfer, Permissions, Invites ---

export async function updateGroupDetails(
  conversation: Conversation,
  patch: { title: string; description: string; avatarColor: string }
): Promise<void> {
  const path = `conversations/${conversation.id}`;
  const cleanTitle = patch.title.trim().slice(0, 80) || 'ANIKORA Squad';
  const cleanDesc = patch.description.trim().slice(0, 240);
  const cleanColor = patch.avatarColor.trim().slice(0, 20) || '#FF6B00';
  try {
    await updateDoc(doc(db, 'conversations', conversation.id), {
      title: cleanTitle,
      description: cleanDesc,
      avatarColor: cleanColor,
      updatedAt: serverTimestamp(),
    });

    if (conversation.inviteCode && conversation.inviteEnabled) {
      void updateDoc(doc(db, 'groupInvites', conversation.inviteCode), {
        groupTitle: cleanTitle,
        groupDescription: cleanDesc,
        avatarColor: cleanColor,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateGroupPermissions(
  conversationId: string,
  permissions: GroupPermissions
): Promise<void> {
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      permissions,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function addGroupMember(
  conversation: Conversation,
  targetUid: string
): Promise<void> {
  const path = `conversations/${conversation.id}`;
  if (conversation.memberIds.includes(targetUid)) return;
  try {
    const nextMembers = [...conversation.memberIds, targetUid].slice(0, 50);
    await updateDoc(doc(db, 'conversations', conversation.id), {
      memberIds: nextMembers,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeGroupMember(
  conversation: Conversation,
  targetUid: string,
  callerIsOwner: boolean
): Promise<void> {
  const path = `conversations/${conversation.id}`;
  if (targetUid === conversation.ownerId) {
    throw new Error('The group owner cannot be removed.');
  }
  try {
    const nextMembers = conversation.memberIds.filter((id) => id !== targetUid);
    if (callerIsOwner) {
      const nextAdmins = conversation.adminIds.filter((id) => id !== targetUid);
      await updateDoc(doc(db, 'conversations', conversation.id), {
        memberIds: nextMembers,
        adminIds: nextAdmins,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'conversations', conversation.id), {
        memberIds: nextMembers,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleGroupAdmin(
  conversation: Conversation,
  targetUid: string,
  makeAdmin: boolean
): Promise<void> {
  const path = `conversations/${conversation.id}`;
  if (targetUid === conversation.ownerId) return;
  try {
    const nextAdmins = makeAdmin
      ? Array.from(new Set([...conversation.adminIds, targetUid])).slice(0, 20)
      : conversation.adminIds.filter((id) => id !== targetUid);

    await updateDoc(doc(db, 'conversations', conversation.id), {
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function transferGroupOwnership(
  conversation: Conversation,
  newOwnerUid: string
): Promise<void> {
  const path = `conversations/${conversation.id}`;
  if (newOwnerUid === conversation.ownerId) return;
  if (!conversation.memberIds.includes(newOwnerUid)) {
    throw new Error('New owner must already be a member of the group.');
  }
  try {
    const nextAdmins = Array.from(new Set([...conversation.adminIds, newOwnerUid])).slice(0, 20);
    await updateDoc(doc(db, 'conversations', conversation.id), {
      ownerId: newOwnerUid,
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function generateGroupInvite(
  conversation: Conversation,
  creatorUid: string
): Promise<string> {
  const code = generateSecureCode(16);
  const invitePath = `groupInvites/${code}`;
  try {
    // Revoke previous invite code if one existed
    if (conversation.inviteCode) {
      void updateDoc(doc(db, 'groupInvites', conversation.inviteCode), {
        revoked: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    const invitePayload: Record<string, unknown> = {
      code,
      conversationId: conversation.id,
      groupTitle: conversation.title.slice(0, 80),
      groupDescription: conversation.description.slice(0, 240),
      avatarColor: (conversation.avatarColor || '#FF6B00').slice(0, 20),
      createdBy: creatorUid,
      revoked: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (conversation.iconUrl) {
      invitePayload.iconUrl = conversation.iconUrl.slice(0, 500);
    }

    await setDoc(doc(db, 'groupInvites', code), invitePayload);

    await updateDoc(doc(db, 'conversations', conversation.id), {
      inviteCode: code,
      inviteEnabled: true,
      updatedAt: serverTimestamp(),
    });

    return code;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, invitePath);
  }
}

export async function revokeGroupInvite(conversation: Conversation): Promise<void> {
  const convPath = `conversations/${conversation.id}`;
  try {
    if (conversation.inviteCode) {
      await updateDoc(doc(db, 'groupInvites', conversation.inviteCode), {
        revoked: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    await updateDoc(doc(db, 'conversations', conversation.id), {
      inviteCode: '',
      inviteEnabled: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function lookupGroupInvite(rawCode: string): Promise<GroupInvite | null> {
  const code = rawCode.trim();
  if (code.length < 8 || code.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(code)) {
    return null;
  }
  const path = `groupInvites/${code}`;
  try {
    const snap = await getDoc(doc(db, 'groupInvites', code));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      code: (d.code as string) || snap.id,
      conversationId: (d.conversationId as string) || '',
      groupTitle: (d.groupTitle as string) || 'ANIKORA Group',
      groupDescription: (d.groupDescription as string) || '',
      avatarColor: (d.avatarColor as string) || '#FF6B00',
      iconUrl: (d.iconUrl as string) || '',
      createdBy: (d.createdBy as string) || '',
      revoked: Boolean(d.revoked),
      createdAt: (d.createdAt as Timestamp | null) ?? null,
      updatedAt: (d.updatedAt as Timestamp | null) ?? null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function joinGroupByInvite(invite: GroupInvite, uid: string): Promise<string> {
  if (invite.revoked) {
    throw new Error('This invitation link has been revoked.');
  }
  const path = `conversations/${invite.conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', invite.conversationId), {
      memberIds: arrayUnion(uid),
      updatedAt: serverTimestamp(),
    });
    return invite.conversationId;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function leaveGroupConversation(
  conversation: Conversation,
  currentUid: string
): Promise<void> {
  const path = `conversations/${conversation.id}`;
  if (conversation.ownerId === currentUid) {
    throw new Error('Group owners must transfer ownership or delete the group before leaving.');
  }
  try {
    const nextMembers = conversation.memberIds.filter((id) => id !== currentUid);
    const nextAdmins = conversation.adminIds.filter((id) => id !== currentUid);
    await updateDoc(doc(db, 'conversations', conversation.id), {
      memberIds: nextMembers,
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGroupConversation(conversation: Conversation): Promise<void> {
  if (conversation.isPermanent || conversation.type === 'announcement') {
    throw new Error('The official ANIKORA Announcements channel is permanent and cannot be deleted.');
  }
  const path = `conversations/${conversation.id}`;
  try {
    if (conversation.inviteCode) {
      void updateDoc(doc(db, 'groupInvites', conversation.inviteCode), {
        revoked: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    if (conversation.iconStoragePath) {
      void deleteObject(ref(storage, conversation.iconStoragePath)).catch(() => {});
    }
    await deleteDoc(doc(db, 'conversations', conversation.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Blocking & Reporting ---

export async function blockUser(
  currentUid: string,
  target: Pick<PublicMemberProfile, 'uid' | 'username' | 'handle'>
): Promise<void> {
  const path = `users/${currentUid}/blockedUsers/${target.uid}`;
  try {
    await setDoc(doc(db, 'users', currentUid, 'blockedUsers', target.uid), {
      blockedUid: target.uid,
      blockedUsername: sanitizeUsername(target.username).slice(0, 60),
      blockedHandle: sanitizeHandle(target.handle, target.uid).slice(0, 40),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function unblockUser(currentUid: string, targetUid: string): Promise<void> {
  const path = `users/${currentUid}/blockedUsers/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'users', currentUid, 'blockedUsers', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function submitModerationReport(input: {
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  conversationId?: string;
  reason: string;
  details: string;
}): Promise<void> {
  const reportRef = doc(collection(db, 'reports'));
  const path = `reports/${reportRef.id}`;
  try {
    const payload: Record<string, unknown> = {
      id: reportRef.id,
      reporterId: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId.slice(0, 128),
      reason: input.reason.trim().slice(0, 80) || 'Inappropriate content',
      details: input.details.trim().slice(0, 500),
      status: 'open',
      createdAt: serverTimestamp(),
    };
    if (input.conversationId) {
      payload.conversationId = input.conversationId.slice(0, 128);
    }
    await setDoc(reportRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
