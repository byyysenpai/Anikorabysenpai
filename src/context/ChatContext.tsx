import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchPublicProfile,
  listDiscoverableUsers,
  markConversationRead,
  subscribeAnnouncementsChannel,
  subscribeBlockedUsers,
  subscribeUserChatStates,
  subscribeUserConversations,
} from '../services/chatService';
import {
  BlockedUserRecord,
  ChatReadState,
  Conversation,
  OFFICIAL_ANNOUNCEMENTS_ID,
  PublicMemberProfile,
} from '../types/chat';
import { useAniverse } from './AniverseContext';
import { useAuth } from './AuthContext';

interface ChatContextValue {
  announcementsChannel: Conversation | null;
  conversations: Conversation[];
  chatStates: Record<string, ChatReadState>;
  blockedUsers: Record<string, BlockedUserRecord>;
  memberProfiles: Record<string, PublicMemberProfile>;
  discoverableUsers: PublicMemberProfile[];
  loadingDirectory: boolean;
  activeConversationId: string | null;
  setActiveConversationId: React.Dispatch<React.SetStateAction<string | null>>;
  pendingInviteCode: string | null;
  clearPendingInviteCode: () => void;
  unreadMap: Record<string, boolean>;
  totalUnreadCount: number;
  refreshDirectory: (forceRefresh?: boolean) => Promise<void>;
  ensureProfilesLoaded: (uids: string[]) => Promise<void>;
  markAsRead: (conversationId: string, lastMessageAtMs?: number) => Promise<void>;
  getConversationDisplayName: (conv: Conversation) => string;
  getDmPartnerProfile: (conv: Conversation) => PublicMemberProfile | null;
  getDmPartnerUid: (conv: Conversation) => string | null;
  isConversationHiddenByDelete: (conv: Conversation) => boolean;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady, myPublicProfile } = useAuth();
  const { activeTab, navigateTo, pushToast } = useAniverse();

  const [announcementsChannel, setAnnouncementsChannel] = useState<Conversation | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [chatStates, setChatStates] = useState<Record<string, ChatReadState>>({});
  const [blockedUsers, setBlockedUsers] = useState<Record<string, BlockedUserRecord>>({});
  const [memberProfiles, setMemberProfiles] = useState<Record<string, PublicMemberProfile>>({});
  const [discoverableUsers, setDiscoverableUsers] = useState<PublicMemberProfile[]>([]);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);

  const seenMessageTimestampsRef = useRef<Record<string, number>>({});
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const fetchedUidsRef = useRef<Set<string>>(new Set());

  // Detect ?invite=CODE query param on initial load so invite links work across accounts & devices!
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('invite')?.trim();
      if (code && code.length >= 8 && /^[a-zA-Z0-9_-]+$/.test(code)) {
        setPendingInviteCode(code);
        navigateTo('chats');
      }
    } catch {
      // Ignore URL parsing issues
    }
  }, [navigateTo]);

  const clearPendingInviteCode = useCallback(() => {
    setPendingInviteCode(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // Ignore history API issues
    }
  }, []);

  useEffect(() => {
    if (myPublicProfile) {
      setMemberProfiles((prev) => ({ ...prev, [myPublicProfile.uid]: myPublicProfile }));
      fetchedUidsRef.current.add(myPublicProfile.uid);
    }
  }, [myPublicProfile]);

  const ensureProfilesLoaded = useCallback(async (uids: string[]) => {
    const missing = Array.from(new Set(uids)).filter(
      (id) => id && !fetchedUidsRef.current.has(id)
    );
    if (missing.length === 0) return;

    missing.forEach((id) => fetchedUidsRef.current.add(id));
    const results = await Promise.all(missing.map((id) => fetchPublicProfile(id)));
    const updates: Record<string, PublicMemberProfile> = {};
    results.forEach((prof) => {
      if (prof) {
        updates[prof.uid] = prof;
      }
    });
    if (Object.keys(updates).length > 0) {
      setMemberProfiles((prev) => ({ ...prev, ...updates }));
    }
  }, []);

  const refreshDirectory = useCallback(
    async (forceRefresh = false) => {
      if (!user) return;
      setLoadingDirectory(true);
      try {
        const users = await listDiscoverableUsers(forceRefresh);
        setDiscoverableUsers(users);
        const mapUpdates: Record<string, PublicMemberProfile> = {};
        users.forEach((u) => {
          mapUpdates[u.uid] = u;
          fetchedUidsRef.current.add(u.uid);
        });
        setMemberProfiles((prev) => ({ ...prev, ...mapUpdates }));
      } catch {
        // Logged in chatService
      } finally {
        setLoadingDirectory(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (!authReady || !user) {
      setAnnouncementsChannel(null);
      setConversations([]);
      setChatStates({});
      setBlockedUsers({});
      setDiscoverableUsers([]);
      setActiveConversationId(null);
      seenMessageTimestampsRef.current = {};
      notifiedKeysRef.current = new Set();
      initializedRef.current = false;
      fetchedUidsRef.current = new Set();
      return;
    }

    const unsubAnnouncements = subscribeAnnouncementsChannel((channel) => {
      setAnnouncementsChannel(channel);
    });

    const unsubConversations = subscribeUserConversations(user.uid, (list) => {
      setConversations(list);
      const allMemberUids = list.flatMap((c) => c.memberIds);
      void ensureProfilesLoaded(allMemberUids);
    });

    const unsubChatStates = subscribeUserChatStates(user.uid, (states) => {
      setChatStates(states);
    });

    const unsubBlocked = subscribeBlockedUsers(user.uid, (blocked) => {
      setBlockedUsers(blocked);
    });

    return () => {
      unsubAnnouncements();
      unsubConversations();
      unsubChatStates();
      unsubBlocked();
    };
  }, [authReady, user, ensureProfilesLoaded]);

  // Subtle toast alerts on new incoming messages (respects mute & block lists)
  useEffect(() => {
    if (!user) return;
    const allThreads = announcementsChannel
      ? [announcementsChannel, ...conversations]
      : conversations;

    if (!initializedRef.current) {
      allThreads.forEach((conv) => {
        const ms = conv.lastMessageAt?.toMillis() ?? 0;
        if (ms > 0) seenMessageTimestampsRef.current[conv.id] = ms;
      });
      if (allThreads.length > 0) {
        initializedRef.current = true;
      }
      return;
    }

    allThreads.forEach((conv) => {
      const ms = conv.lastMessageAt?.toMillis() ?? 0;
      const prevMs = seenMessageTimestampsRef.current[conv.id] ?? 0;
      if (ms > prevMs) {
        seenMessageTimestampsRef.current[conv.id] = ms;
        const dedupKey = `${conv.id}:${ms}`;
        if (notifiedKeysRef.current.has(dedupKey)) return;
        notifiedKeysRef.current.add(dedupKey);
        if (notifiedKeysRef.current.size > 200) {
          const oldest = notifiedKeysRef.current.values().next().value;
          if (oldest) notifiedKeysRef.current.delete(oldest);
        }
        const isSelf = conv.lastSenderId === user.uid;
        const isBlockedSender = Boolean(conv.lastSenderId && blockedUsers[conv.lastSenderId]);
        const isViewingNow = activeTab === 'chats' && activeConversationId === conv.id;
        const isMuted = Boolean(chatStates[conv.id]?.muted);
        const isArchived = Boolean(chatStates[conv.id]?.archived);
        if (!isSelf && !isBlockedSender && !isViewingNow && !isMuted && !isArchived && conv.lastMessageText) {
          const prefix =
            conv.id === OFFICIAL_ANNOUNCEMENTS_ID
              ? 'ANIKORA Announcements'
              : conv.lastSenderName || conv.title;
          const snippet =
            conv.lastMessageText.length > 52
              ? `${conv.lastMessageText.slice(0, 52)}...`
              : conv.lastMessageText;
          pushToast(`${prefix}: ${snippet}`, 'default');
        }
      }
    });
  }, [
    announcementsChannel,
    conversations,
    user,
    activeTab,
    activeConversationId,
    chatStates,
    blockedUsers,
    pushToast,
  ]);

  const isConversationHiddenByDelete = useCallback(
    (conv: Conversation): boolean => {
      if (conv.type !== 'dm') return false;
      const st = chatStates[conv.id];
      const deletedMs = st?.deletedBeforeAt?.toMillis() ?? 0;
      if (!deletedMs) return false;
      const lastMsgMs = conv.lastMessageAt?.toMillis() ?? 0;
      return lastMsgMs <= deletedMs;
    },
    [chatStates]
  );

  const unreadMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    if (!user) return map;

    const allThreads = announcementsChannel
      ? [announcementsChannel, ...conversations]
      : conversations;

    allThreads.forEach((conv) => {
      if (isConversationHiddenByDelete(conv)) {
        map[conv.id] = false;
        return;
      }
      const readState = chatStates[conv.id];
      if (readState?.markedUnread) {
        map[conv.id] = true;
        return;
      }
      const lastMsgMs = conv.lastMessageAt?.toMillis() ?? 0;
      if (!lastMsgMs || !conv.lastMessageText) {
        map[conv.id] = false;
        return;
      }
      if (conv.lastSenderId === user.uid) {
        map[conv.id] = false;
        return;
      }
      if (conv.lastSenderId && blockedUsers[conv.lastSenderId]) {
        map[conv.id] = false;
        return;
      }
      const lastReadMs = readState?.lastReadAt?.toMillis() ?? 0;
      map[conv.id] = lastMsgMs > lastReadMs;
    });

    return map;
  }, [announcementsChannel, conversations, chatStates, blockedUsers, user, isConversationHiddenByDelete]);

  const totalUnreadCount = useMemo(() => {
    return Object.entries(unreadMap).reduce((count, [convId, isUnread]) => {
      if (!isUnread) return count;
      const st = chatStates[convId];
      if (st?.muted || st?.archived) return count;
      return count + 1;
    }, 0);
  }, [unreadMap, chatStates]);

  const markAsRead = useCallback(
    async (conversationId: string, lastMessageAtMs?: number) => {
      if (!user) return;
      await markConversationRead(user.uid, conversationId, chatStates[conversationId], lastMessageAtMs);
    },
    [user, chatStates]
  );

  const getDmPartnerUid = useCallback(
    (conv: Conversation): string | null => {
      if (conv.type !== 'dm' || !user) return null;
      return conv.memberIds.find((id) => id !== user.uid) ?? null;
    },
    [user]
  );

  const getDmPartnerProfile = useCallback(
    (conv: Conversation): PublicMemberProfile | null => {
      const partnerId = getDmPartnerUid(conv);
      if (!partnerId) return null;
      return memberProfiles[partnerId] ?? null;
    },
    [getDmPartnerUid, memberProfiles]
  );

  const getConversationDisplayName = useCallback(
    (conv: Conversation): string => {
      if (conv.type === 'dm') {
        const partner = getDmPartnerProfile(conv);
        if (partner) return partner.username;
      }
      if (conv.id === OFFICIAL_ANNOUNCEMENTS_ID && conv.title === 'ANIVERSE Announcements') {
        return 'ANIKORA Announcements';
      }
      return conv.title;
    },
    [getDmPartnerProfile]
  );

  return (
    <ChatContext.Provider
      value={{
        announcementsChannel,
        conversations,
        chatStates,
        blockedUsers,
        memberProfiles,
        discoverableUsers,
        loadingDirectory,
        activeConversationId,
        setActiveConversationId,
        pendingInviteCode,
        clearPendingInviteCode,
        unreadMap,
        totalUnreadCount,
        refreshDirectory,
        ensureProfilesLoaded,
        markAsRead,
        getConversationDisplayName,
        getDmPartnerProfile,
        getDmPartnerUid,
        isConversationHiddenByDelete,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error('useChat must be used inside ChatProvider');
  }
  return ctx;
}
