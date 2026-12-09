import {
  collection,
  deleteDoc,
  doc,
  DocumentSnapshot,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  SenpaiConversation,
  SenpaiMemory,
  SenpaiMemoryCategory,
  SenpaiMessage,
  SenpaiUserSettings,
  SubscriptionTierId,
} from '../types/senpai';
import { trackFirestoreRead, trackFirestoreWrite } from './resourceMonitor';

export const SENPAI_MESSAGES_PAGE_SIZE = 20;
export const SENPAI_CONVERSATIONS_PAGE_SIZE = 20;

function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function computeExpirationTimestamp(retentionDays: number): Timestamp {
  const safeDays = Math.max(1, Math.min(730, Math.round(retentionDays || 7)));
  return Timestamp.fromMillis(Date.now() + safeDays * 24 * 60 * 60 * 1000);
}

export async function fetchSenpaiConversations(
  uid: string,
  cursor?: DocumentSnapshot | null,
  pageSize = SENPAI_CONVERSATIONS_PAGE_SIZE
): Promise<{
  conversations: SenpaiConversation[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `users/${uid}/senpai_conversations`;
  try {
    const colRef = collection(db, 'users', uid, 'senpai_conversations');
    const q = cursor
      ? query(colRef, orderBy('lastActivityAt', 'desc'), startAfter(cursor), limit(pageSize + 1))
      : query(colRef, orderBy('lastActivityAt', 'desc'), limit(pageSize + 1));

    const snap = await getDocs(q);
    trackFirestoreRead('senpai:listConversations', Math.max(1, snap.size));

    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
    const nowMs = Date.now();

    const conversations = pageDocs
      .map((d) => d.data() as SenpaiConversation)
      .filter((c) => !c.expiresAt || c.expiresAt.toMillis() > nowMs);

    return {
      conversations,
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchSenpaiMessagesPage(
  uid: string,
  conversationId: string,
  beforeDoc?: DocumentSnapshot | null,
  pageSize = SENPAI_MESSAGES_PAGE_SIZE
): Promise<{
  messages: SenpaiMessage[];
  oldestDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `users/${uid}/senpai_conversations/${conversationId}/messages`;
  try {
    const colRef = collection(db, 'users', uid, 'senpai_conversations', conversationId, 'messages');
    const q = beforeDoc
      ? query(colRef, orderBy('createdAt', 'desc'), startAfter(beforeDoc), limit(pageSize + 1))
      : query(colRef, orderBy('createdAt', 'desc'), limit(pageSize + 1));

    const snap = await getDocs(q);
    trackFirestoreRead('senpai:listMessages', Math.max(1, snap.size));

    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
    const messages = pageDocs.map((d) => d.data() as SenpaiMessage).reverse();

    return {
      messages,
      oldestDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSenpaiConversation(
  uid: string,
  tier: SubscriptionTierId,
  retentionDays: number,
  initialTitle = 'New Conversation'
): Promise<SenpaiConversation> {
  const conversationId = generateSafeId('conv');
  const path = `users/${uid}/senpai_conversations/${conversationId}`;
  const cleanTitle = initialTitle.trim().slice(0, 100) || 'New Conversation';
  const expiresAt = computeExpirationTimestamp(retentionDays);

  try {
    const ref = doc(db, 'users', uid, 'senpai_conversations', conversationId);
    const payload = {
      id: conversationId,
      uid,
      title: cleanTitle,
      summary: '',
      summarizedUpToCount: 0,
      messageCount: 0,
      lastMessagePreview: '',
      subscriptionTier: tier,
      retentionType: 'conversation_ttl' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
      expiresAt,
    };

    await setDoc(ref, payload);
    trackFirestoreWrite('senpai:createConversation', 1);

    const nowTs = Timestamp.now();
    return {
      ...payload,
      createdAt: nowTs,
      updatedAt: nowTs,
      lastActivityAt: nowTs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function appendSenpaiMessage(
  uid: string,
  conversationId: string,
  retentionDays: number,
  input: {
    role: 'user' | 'assistant';
    content: string;
    nextMessageCount: number;
    model?: string;
    tokenCount?: number;
    toolsUsed?: string[];
    titleOverride?: string;
  }
): Promise<SenpaiMessage> {
  const messageId = generateSafeId('msg');
  const msgPath = `users/${uid}/senpai_conversations/${conversationId}/messages/${messageId}`;
  const cleanContent = input.content.trim().slice(0, 12000) || '...';
  const expiresAt = computeExpirationTimestamp(retentionDays);

  try {
    const batch = writeBatch(db);
    const msgRef = doc(db, 'users', uid, 'senpai_conversations', conversationId, 'messages', messageId);
    const convRef = doc(db, 'users', uid, 'senpai_conversations', conversationId);

    const msgPayload: Record<string, unknown> = {
      id: messageId,
      conversationId,
      uid,
      role: input.role,
      content: cleanContent,
      createdAt: serverTimestamp(),
      expiresAt,
    };
    if (input.model) msgPayload.model = input.model.slice(0, 80);
    if (typeof input.tokenCount === 'number' && input.tokenCount >= 0) {
      msgPayload.tokenCount = Math.min(200000, Math.round(input.tokenCount));
    }
    if (input.toolsUsed && input.toolsUsed.length > 0) {
      msgPayload.toolsUsed = input.toolsUsed.slice(0, 8);
    }

    const convPatch: Record<string, unknown> = {
      lastMessagePreview: cleanContent.replace(/\s+/g, ' ').slice(0, 220),
      messageCount: Math.max(0, Math.round(input.nextMessageCount)),
      lastActivityAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt,
    };
    if (input.titleOverride) {
      convPatch.title = input.titleOverride.trim().slice(0, 100);
    }

    batch.set(msgRef, msgPayload);
    batch.update(convRef, convPatch);
    await batch.commit();
    trackFirestoreWrite('senpai:appendMessage', 2);

    return {
      id: messageId,
      conversationId,
      uid,
      role: input.role,
      content: cleanContent,
      model: input.model,
      tokenCount: input.tokenCount,
      toolsUsed: input.toolsUsed,
      createdAt: Timestamp.now(),
      expiresAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, msgPath);
  }
}

export async function deleteSenpaiMessage(
  uid: string,
  conversationId: string,
  messageId: string
): Promise<void> {
  const path = `users/${uid}/senpai_conversations/${conversationId}/messages/${messageId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'senpai_conversations', conversationId, 'messages', messageId));
    trackFirestoreWrite('senpai:deleteMessage', 1);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function renameSenpaiConversation(
  uid: string,
  conversationId: string,
  newTitle: string
): Promise<string> {
  const clean = newTitle.trim().slice(0, 100);
  if (!clean) throw new Error('Title cannot be empty.');
  const path = `users/${uid}/senpai_conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'senpai_conversations', conversationId), {
      title: clean,
      updatedAt: serverTimestamp(),
    });
    trackFirestoreWrite('senpai:renameConversation', 1);
    return clean;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSenpaiConversationSummary(
  uid: string,
  conversationId: string,
  summary: string,
  summarizedUpToCount: number
): Promise<void> {
  const path = `users/${uid}/senpai_conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'senpai_conversations', conversationId), {
      summary: summary.trim().slice(0, 1500),
      summarizedUpToCount: Math.max(0, Math.round(summarizedUpToCount)),
      updatedAt: serverTimestamp(),
    });
    trackFirestoreWrite('senpai:updateSummary', 1);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Deletes every child message inside a conversation subcollection BEFORE deleting the parent conversation doc.
 */
export async function deleteSenpaiConversationCascade(
  uid: string,
  conversationId: string
): Promise<{ deletedMessages: number }> {
  const convPath = `users/${uid}/senpai_conversations/${conversationId}`;
  let deletedMessages = 0;

  try {
    const msgsCol = collection(db, 'users', uid, 'senpai_conversations', conversationId, 'messages');
    // Loop in bounded batches of 150 until subcollection is completely cleared
    while (true) {
      const snap = await getDocs(query(msgsCol, limit(150)));
      if (snap.empty) break;
      trackFirestoreRead('senpai:cascadeDeleteRead', snap.size);
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deletedMessages += snap.size;
      trackFirestoreWrite('senpai:cascadeDeleteMessages', snap.size);
      if (snap.size < 150) break;
    }

    await deleteDoc(doc(db, 'users', uid, 'senpai_conversations', conversationId));
    trackFirestoreWrite('senpai:deleteConversation', 1);
    return { deletedMessages };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, convPath);
  }
}

export async function clearAllSenpaiConversations(
  uid: string
): Promise<{ deletedConversations: number; deletedMessages: number }> {
  let deletedConversations = 0;
  let deletedMessages = 0;
  const colRef = collection(db, 'users', uid, 'senpai_conversations');

  while (true) {
    const snap = await getDocs(query(colRef, limit(25)));
    if (snap.empty) break;
    trackFirestoreRead('senpai:clearAllList', snap.size);
    for (const d of snap.docs) {
      const res = await deleteSenpaiConversationCascade(uid, d.id);
      deletedConversations += 1;
      deletedMessages += res.deletedMessages;
    }
    if (snap.size < 25) break;
  }

  return { deletedConversations, deletedMessages };
}

// --- User-Controlled Long-Term Memories ---

export async function fetchSenpaiMemories(uid: string): Promise<SenpaiMemory[]> {
  const path = `users/${uid}/senpai_memories`;
  try {
    const q = query(
      collection(db, 'users', uid, 'senpai_memories'),
      orderBy('createdAt', 'desc'),
      limit(120)
    );
    const snap = await getDocs(q);
    trackFirestoreRead('senpai:listMemories', Math.max(1, snap.size));
    return snap.docs.map((d) => d.data() as SenpaiMemory);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addSenpaiMemory(
  uid: string,
  content: string,
  category: SenpaiMemoryCategory = 'general',
  sourceConversationId?: string
): Promise<SenpaiMemory> {
  const clean = content.trim().slice(0, 240);
  if (clean.length < 2) {
    throw new Error('Memory text must be at least 2 characters.');
  }
  const memoryId = generateSafeId('mem');
  const path = `users/${uid}/senpai_memories/${memoryId}`;
  try {
    const payload: Record<string, unknown> = {
      id: memoryId,
      uid,
      content: clean,
      category,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (sourceConversationId) {
      payload.sourceConversationId = sourceConversationId.slice(0, 128);
    }
    await setDoc(doc(db, 'users', uid, 'senpai_memories', memoryId), payload);
    trackFirestoreWrite('senpai:addMemory', 1);

    const nowTs = Timestamp.now();
    return {
      id: memoryId,
      uid,
      content: clean,
      category,
      sourceConversationId,
      createdAt: nowTs,
      updatedAt: nowTs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteSenpaiMemory(uid: string, memoryId: string): Promise<void> {
  const path = `users/${uid}/senpai_memories/${memoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'senpai_memories', memoryId));
    trackFirestoreWrite('senpai:deleteMemory', 1);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function clearAllSenpaiMemories(uid: string): Promise<number> {
  const colRef = collection(db, 'users', uid, 'senpai_memories');
  const snap = await getDocs(query(colRef, limit(120)));
  if (snap.empty) return 0;
  trackFirestoreRead('senpai:clearMemoriesRead', snap.size);
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  trackFirestoreWrite('senpai:clearMemoriesDelete', snap.size);
  return snap.size;
}

// --- User SENPAI Preferences ---

export const DEFAULT_SENPAI_SETTINGS = (uid: string): SenpaiUserSettings => ({
  uid,
  memoryEnabled: true,
  shareWatchlist: true,
  responseStyle: 'balanced',
});

export async function fetchSenpaiSettings(uid: string): Promise<SenpaiUserSettings> {
  const path = `users/${uid}/senpai_settings/preferences`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'senpai_settings', 'preferences'));
    trackFirestoreRead('senpai:getSettings', 1);
    if (!snap.exists()) {
      return DEFAULT_SENPAI_SETTINGS(uid);
    }
    return snap.data() as SenpaiUserSettings;
  } catch {
    return DEFAULT_SENPAI_SETTINGS(uid);
  }
}

export async function saveSenpaiSettings(
  uid: string,
  next: Omit<SenpaiUserSettings, 'uid' | 'updatedAt'>
): Promise<SenpaiUserSettings> {
  const path = `users/${uid}/senpai_settings/preferences`;
  try {
    const ref = doc(db, 'users', uid, 'senpai_settings', 'preferences');
    const payload = {
      uid,
      memoryEnabled: Boolean(next.memoryEnabled),
      shareWatchlist: Boolean(next.shareWatchlist),
      responseStyle: next.responseStyle,
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    trackFirestoreWrite('senpai:saveSettings', 1);
    return {
      ...payload,
      updatedAt: Timestamp.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Compact Context Management Helper ---

export function buildCompactContextWindow(
  messages: SenpaiMessage[],
  maxRecentMessages = 10
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const valid = messages.filter((m) => !m.isError && !m.isStreaming && m.content.trim().length > 0);
  return valid.slice(-maxRecentMessages).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 2200),
  }));
}
