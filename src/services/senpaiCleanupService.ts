import { collection, getDocs, limit, query, Timestamp, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { trackFirestoreRead } from './resourceMonitor';
import { reportSenpaiCleanup } from './senpaiApi';
import { deleteSenpaiConversationCascade } from './senpaiFirestoreService';

const LAST_SWEEP_KEY_PREFIX = 'anikora:senpai:last_cleanup:v1:';
const SWEEP_INTERVAL_MS = 15 * 60 * 1000; // At most once every 15 minutes automatically

export interface SenpaiCleanupResult {
  ran: boolean;
  deletedConversations: number;
  deletedMessages: number;
}

/**
 * Cleans up expired SENPAI conversations AND their child `messages` subcollections for the signed-in user.
 * Never touches `senpai_memories`, permanent ANIKORA posts, chats, or user profiles.
 */
export async function purgeExpiredSenpaiConversations(
  uid: string,
  force = false
): Promise<SenpaiCleanupResult> {
  if (!uid) {
    return { ran: false, deletedConversations: 0, deletedMessages: 0 };
  }

  const key = LAST_SWEEP_KEY_PREFIX + uid;
  if (!force && typeof window !== 'undefined') {
    try {
      const lastMs = Number(window.localStorage.getItem(key) || '0');
      if (lastMs && Date.now() - lastMs < SWEEP_INTERVAL_MS) {
        return { ran: false, deletedConversations: 0, deletedMessages: 0 };
      }
    } catch {
      // Ignore storage access errors
    }
  }

  let deletedConversations = 0;
  let deletedMessages = 0;

  try {
    const colRef = collection(db, 'users', uid, 'senpai_conversations');
    const expiredQuery = query(colRef, where('expiresAt', '<=', Timestamp.now()), limit(20));
    const snap = await getDocs(expiredQuery);
    trackFirestoreRead('senpai:cleanupExpiredScan', Math.max(1, snap.size));

    for (const d of snap.docs) {
      const res = await deleteSenpaiConversationCascade(uid, d.id);
      deletedConversations += 1;
      deletedMessages += res.deletedMessages;
    }

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(key, String(Date.now()));
      } catch {
        // Ignore
      }
    }

    if (deletedConversations > 0 || deletedMessages > 0) {
      void reportSenpaiCleanup(deletedConversations, deletedMessages);
    }

    return {
      ran: true,
      deletedConversations,
      deletedMessages,
    };
  } catch {
    return { ran: false, deletedConversations: 0, deletedMessages: 0 };
  }
}
