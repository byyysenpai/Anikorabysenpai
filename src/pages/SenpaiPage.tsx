import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Brain,
  Compass,
  Crown,
  Instagram,
  Loader2,
  LogIn,
  PanelLeft,
  Send,
  Settings,
  Sparkles,
  Square,
  Swords,
  Tv,
  Wand2,
} from 'lucide-react';
import { SenpaiMessageBubble } from '../components/senpai/SenpaiMessageBubble';
import { SenpaiSettingsModal } from '../components/senpai/SenpaiSettingsModal';
import { SenpaiSidebar } from '../components/senpai/SenpaiSidebar';
import { useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import {
  clearSenpaiLocalCache,
  fetchSenpaiStatus,
  getLastActiveSenpaiConversationId,
  loadCachedConversationSummaries,
  requestSenpaiSummary,
  requestSenpaiTitle,
  saveCachedConversationSummaries,
  SenpaiApiError,
  setLastActiveSenpaiConversationId,
  streamSenpaiMessage,
} from '../services/senpaiApi';
import { purgeExpiredSenpaiConversations } from '../services/senpaiCleanupService';
import {
  addSenpaiMemory,
  appendSenpaiMessage,
  buildCompactContextWindow,
  clearAllSenpaiConversations,
  clearAllSenpaiMemories,
  createSenpaiConversation,
  DEFAULT_SENPAI_SETTINGS,
  deleteSenpaiConversationCascade,
  deleteSenpaiMemory,
  deleteSenpaiMessage,
  fetchSenpaiConversations,
  fetchSenpaiMemories,
  fetchSenpaiMessagesPage,
  fetchSenpaiSettings,
  renameSenpaiConversation,
  saveSenpaiSettings,
  SENPAI_MESSAGES_PAGE_SIZE,
  updateSenpaiConversationSummary,
} from '../services/senpaiFirestoreService';
import { getDisplayTitle } from '../types/anime';
import type {
  SenpaiConversation,
  SenpaiMemory,
  SenpaiMemoryCategory,
  SenpaiMessage,
  SenpaiQuotaSnapshot,
  SenpaiStatusResponse,
  SenpaiUserSettings,
  SenpaiWatchlistContext,
} from '../types/senpai';

const STARTER_PROMPTS = [
  {
    icon: Tv,
    accent: 'text-[#FF8533]',
    title: 'ANIKORA WATCH Guide',
    prompt:
      'Which anime episodes are available in Hindi on ANIKORA WATCH right now, and where can I watch Reincarnated as a Sword Season 2?',
  },
  {
    icon: Swords,
    accent: 'text-[#EC4899]',
    title: 'Verified Arena Results',
    prompt: 'Who won the latest Arena tournament, and what are the verified standings?',
  },
  {
    icon: Wand2,
    accent: 'text-[#22D3EE]',
    title: 'Personalized Anime Pick',
    prompt:
      'Recommend 3 top-rated anime I should watch next based on my watchlist, avoiding anything I already completed.',
  },
  {
    icon: Compass,
    accent: 'text-[#8B5CF6]',
    title: 'ANIKORA Platform Guide',
    prompt:
      'How do I update my profile privacy, start a group chat, and filter anime by Isekai on ANIKORA?',
  },
];

const ADMIN_INSTAGRAM_PROMPT =
  "Create an official ANIKORA Instagram announcement draft for this week's Arena winner using verified Arena results, including headline, caption, and hashtags for admin review.";

const TOOL_STATUS_LABELS: Record<string, string> = {
  query_anikora_watch_catalogue: 'Checking ANIKORA WATCH catalogue...',
  get_senpai_admin_catalogue_report: 'Loading SENPAI Manager health report...',
  search_anilist_anime: 'Searching AniList catalog...',
  get_anilist_anime_details: 'Fetching verified anime metadata...',
  get_verified_arena_results: 'Checking verified Arena records...',
  get_verified_community_highlights: 'Checking verified Communities...',
};

export const SenpaiPage: React.FC = () => {
  const { user, signingIn, isPlatformAdmin, myPublicProfile, signInWithGoogle } = useAuth();
  const { state, stats, pushToast, navigateTo } = useAniverse();

  const [status, setStatus] = useState<SenpaiStatusResponse | null>(null);
  const [quota, setQuota] = useState<SenpaiQuotaSnapshot | null>(null);
  const [settings, setSettings] = useState<SenpaiUserSettings>(() =>
    DEFAULT_SENPAI_SETTINGS(user?.uid || '')
  );
  const [memories, setMemories] = useState<SenpaiMemory[]>([]);

  const [conversations, setConversations] = useState<SenpaiConversation[]>([]);
  const [convCursor, setConvCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMoreConvs, setHasMoreConvs] = useState(false);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [loadingMoreConvs, setLoadingMoreConvs] = useState(false);

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SenpaiMessage[]>([]);
  const [oldestMsgDoc, setOldestMsgDoc] = useState<DocumentSnapshot | null>(null);
  const [hasMoreMsgs, setHasMoreMsgs] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadingOlderMsgs, setLoadingOlderMsgs] = useState(false);

  const [inputText, setInputText] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [activeToolText, setActiveToolText] = useState<string | null>(null);
  const [limitBanner, setLimitBanner] = useState<string | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: 'memory' | 'preferences' | 'plans' | 'admin';
  }>({ open: false, tab: 'memory' });

  const abortRef = useRef<AbortController | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastFailedUserTextRef = useRef<string | null>(null);
  const skipNextConvLoadRef = useRef<string | null>(null);

  const dedupeMessagesById = useCallback((list: SenpaiMessage[]): SenpaiMessage[] => {
    const seen = new Set<string>();
    const out: SenpaiMessage[] = [];
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  // Build optional user-authorized watchlist snapshot (sent ONLY if user enabled shareWatchlist)
  const watchlistContext = useMemo<SenpaiWatchlistContext | null>(() => {
    if (!settings.shareWatchlist) return null;
    const entries = Object.values(state.watchlist);
    const completedTitles = entries
      .filter((e) => e.status === 'Completed')
      .map((e) => getDisplayTitle(e.anime.title))
      .slice(0, 60);
    const watchingTitles = entries
      .filter((e) => e.status === 'Currently Watching')
      .map((e) => getDisplayTitle(e.anime.title))
      .slice(0, 20);
    return {
      completedTitles,
      watchingTitles,
      favoriteGenres: stats.preferredGenres,
    };
  }, [settings.shareWatchlist, state.watchlist, stats.preferredGenres]);

  const refreshServerStatus = useCallback(async () => {
    if (!user) return;
    try {
      const nextStatus = await fetchSenpaiStatus();
      setStatus(nextStatus);
      setQuota(nextStatus.usage);
    } catch {
      // Non-fatal: SENPAI keeps local UI usable if status probe hiccups
    }
  }, [user]);

  // Initial load when authenticated user opens SENPAI
  useEffect(() => {
    if (!user) {
      setConversations([]);
      setMessages([]);
      setActiveConvId(null);
      setStatus(null);
      setQuota(null);
      setMemories([]);
      return;
    }

    let cancelled = false;
    const uid = user.uid;

    // 1. Hydrate instant preview from local device cache while Firestore loads
    const cachedSummaries = loadCachedConversationSummaries(uid);
    if (cachedSummaries.length > 0 && conversations.length === 0) {
      setConversations(
        cachedSummaries.map((c) => ({
          id: c.id,
          uid,
          title: c.title,
          summary: '',
          summarizedUpToCount: 0,
          messageCount: c.messageCount,
          lastMessagePreview: c.lastMessagePreview,
          subscriptionTier: c.subscriptionTier,
          retentionType: 'conversation_ttl',
        }))
      );
    }

    setLoadingConvs(true);

    void Promise.all([
      refreshServerStatus(),
      fetchSenpaiSettings(uid),
      fetchSenpaiMemories(uid),
      purgeExpiredSenpaiConversations(uid, false).then(() => fetchSenpaiConversations(uid)),
    ])
      .then(([, loadedSettings, loadedMemories, convPage]) => {
        if (cancelled) return;
        setSettings(loadedSettings);
        setMemories(loadedMemories);
        setConversations(convPage.conversations);
        setConvCursor(convPage.lastDoc);
        setHasMoreConvs(convPage.hasMore);
        saveCachedConversationSummaries(uid, convPage.conversations);

        const lastActive = getLastActiveSenpaiConversationId(uid);
        if (lastActive && convPage.conversations.some((c) => c.id === lastActive)) {
          setActiveConvId(lastActive);
        }
      })
      .catch(() => {
        if (!cancelled) {
          pushToast('Could not load SENPAI conversation history right now.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingConvs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // Load latest 20 messages when active conversation changes
  useEffect(() => {
    if (!user || !activeConvId) {
      setMessages([]);
      setOldestMsgDoc(null);
      setHasMoreMsgs(false);
      return;
    }

    setLastActiveSenpaiConversationId(user.uid, activeConvId);

    // Skip redundant initial load when executeSend just created this conversation,
    // avoiding a race with appendSenpaiMessage that could duplicate keys or clobber streaming.
    if (skipNextConvLoadRef.current === activeConvId) {
      skipNextConvLoadRef.current = null;
      setLoadingMsgs(false);
      setOldestMsgDoc(null);
      setHasMoreMsgs(false);
      return;
    }

    let cancelled = false;
    setLoadingMsgs(true);
    setOldestMsgDoc(null);
    setHasMoreMsgs(false);

    void fetchSenpaiMessagesPage(user.uid, activeConvId, null, SENPAI_MESSAGES_PAGE_SIZE)
      .then((res) => {
        if (cancelled) return;
        setMessages(dedupeMessagesById(res.messages));
        setOldestMsgDoc(res.oldestDoc);
        setHasMoreMsgs(res.hasMore);
        window.requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
        });
      })
      .catch(() => {
        if (!cancelled) {
          pushToast('Could not load messages for this conversation.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMsgs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, activeConvId]);

  // Cleanup active stream abort on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleLoadOlderMessages = useCallback(async () => {
    if (!user || !activeConvId || !hasMoreMsgs || !oldestMsgDoc || loadingOlderMsgs) return;
    const container = messagesContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;

    setLoadingOlderMsgs(true);
    try {
      const res = await fetchSenpaiMessagesPage(
        user.uid,
        activeConvId,
        oldestMsgDoc,
        SENPAI_MESSAGES_PAGE_SIZE
      );
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !seen.has(m.id));
        return [...older, ...prev];
      });
      setOldestMsgDoc(res.oldestDoc);
      setHasMoreMsgs(res.hasMore);

      window.requestAnimationFrame(() => {
        if (container) {
          const delta = container.scrollHeight - prevScrollHeight;
          container.scrollTop += delta;
        }
      });
    } finally {
      setLoadingOlderMsgs(false);
    }
  }, [user, activeConvId, hasMoreMsgs, oldestMsgDoc, loadingOlderMsgs]);

  const handleMessageScroll = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    if (container.scrollTop <= 72 && hasMoreMsgs && !loadingOlderMsgs && !loadingMsgs) {
      void handleLoadOlderMessages();
    }
  }, [hasMoreMsgs, loadingOlderMsgs, loadingMsgs, handleLoadOlderMessages]);

  const handleLoadMoreConversations = async () => {
    if (!user || !hasMoreConvs || !convCursor || loadingMoreConvs) return;
    setLoadingMoreConvs(true);
    try {
      const page = await fetchSenpaiConversations(user.uid, convCursor);
      setConversations((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev, ...page.conversations.filter((c) => !seen.has(c.id))];
        saveCachedConversationSummaries(user.uid, merged);
        return merged;
      });
      setConvCursor(page.lastDoc);
      setHasMoreConvs(page.hasMore);
    } finally {
      setLoadingMoreConvs(false);
    }
  };

  const handleNewConversation = () => {
    abortRef.current?.abort();
    setIsGenerating(false);
    setActiveToolText(null);
    setActiveConvId(null);
    setMessages([]);
    setLimitBanner(null);
    if (user) setLastActiveSenpaiConversationId(user.uid, null);
    textareaRef.current?.focus();
  };

  const handleStopGenerating = () => {
    abortRef.current?.abort();
  };

  const executeSend = async (
    rawPrompt: string,
    options?: { isRegenerate?: boolean; overrideHistory?: SenpaiMessage[] }
  ) => {
    if (!user || isGenerating) return;
    const text = rawPrompt.trim();
    if (!text) return;

    const tier = quota?.tier ?? status?.user.tier ?? 'free';
    const retentionDays = quota?.retentionDays ?? 7;
    const maxContext = status?.config.tiers[tier]?.maxContextMessages ?? 10;

    setLimitBanner(null);
    setIsGenerating(true);
    setActiveToolText(null);
    lastFailedUserTextRef.current = null;

    let targetConv = activeConversation;
    let convId = activeConvId;
    let isFirstExchange = false;

    try {
      // 1. Create a fresh conversation record on first send
      if (!convId || !targetConv) {
        isFirstExchange = true;
        const created = await createSenpaiConversation(
          user.uid,
          tier,
          retentionDays,
          text.slice(0, 56) || 'New Conversation'
        );
        targetConv = created;
        convId = created.id;
        setConversations((prev) => {
          const next = [created, ...prev.filter((c) => c.id !== created.id)];
          saveCachedConversationSummaries(user.uid, next);
          return next;
        });
        skipNextConvLoadRef.current = created.id;
        setActiveConvId(created.id);
      }

      const baseMessages = options?.overrideHistory ?? messages;
      const compactHistory = buildCompactContextWindow(baseMessages, maxContext);

      // 2. Persist user message unless regenerating an existing turn
      let nextMsgCount = targetConv.messageCount;
      if (!options?.isRegenerate) {
        nextMsgCount += 1;
        const savedUserMsg = await appendSenpaiMessage(user.uid, convId, retentionDays, {
          role: 'user',
          content: text,
          nextMessageCount: nextMsgCount,
        });
        setMessages((prev) =>
          prev.some((m) => m.id === savedUserMsg.id) ? prev : [...prev, savedUserMsg]
        );
        setInputText('');
      }

      // 3. Insert transient streaming assistant placeholder
      const streamTempId = `stream_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id: streamTempId,
          conversationId: convId!,
          uid: user.uid,
          role: 'assistant',
          content: '',
          isStreaming: true,
        },
      ]);

      window.requestAnimationFrame(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      });

      const controller = new AbortController();
      abortRef.current = controller;
      let streamedText = '';

      const activeMemories = settings.memoryEnabled
        ? memories.map((m) => m.content).slice(0, quota?.maxMemories ?? 10)
        : [];

      const doneData = await streamSenpaiMessage(
        {
          message: text,
          history: compactHistory,
          conversationSummary: targetConv.summary || undefined,
          memories: activeMemories,
          responseStyle: settings.responseStyle,
          watchlist: watchlistContext,
          userDisplayName: myPublicProfile?.username || state.profile.username,
        },
        {
          signal: controller.signal,
          onTool: (evt) => {
            if (evt.status === 'running') {
              setActiveToolText(TOOL_STATUS_LABELS[evt.name] || `Using ${evt.name}...`);
            } else {
              setActiveToolText(null);
            }
          },
          onChunk: (chunk) => {
            streamedText += chunk;
            setMessages((prev) =>
              prev.map((m) => (m.id === streamTempId ? { ...m, content: streamedText } : m))
            );
          },
        }
      );

      setQuota(doneData.usage);
      setActiveToolText(null);

      const finalReply =
        streamedText.trim() ||
        (doneData.aborted ? '(Generation stopped)' : 'I could not generate a reply. Please try again.');

      // 4. Persist completed assistant reply to Firestore
      nextMsgCount += 1;
      const savedAssistant = await appendSenpaiMessage(user.uid, convId, retentionDays, {
        role: 'assistant',
        content: finalReply,
        nextMessageCount: nextMsgCount,
        model: doneData.model,
        tokenCount: doneData.tokens.totalTokens,
        toolsUsed: doneData.toolsUsed,
      });

      setMessages((prev) => {
        const withoutDup = prev.filter((m) => m.id !== savedAssistant.id);
        const hasPlaceholder = withoutDup.some((m) => m.id === streamTempId);
        const finalMsg: SenpaiMessage = {
          ...savedAssistant,
          suggestedMemory: doneData.suggestedMemory,
        };
        if (hasPlaceholder) {
          return withoutDup.map((m) => (m.id === streamTempId ? finalMsg : m));
        }
        return [...withoutDup, finalMsg];
      });

      // Update local conversation metadata
      setConversations((prev) => {
        const updated = prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                messageCount: nextMsgCount,
                lastMessagePreview: finalReply.replace(/\s+/g, ' ').slice(0, 220),
              }
            : c
        );
        const currentItem = updated.find((c) => c.id === convId);
        const reordered = currentItem
          ? [currentItem, ...updated.filter((c) => c.id !== convId)]
          : updated;
        saveCachedConversationSummaries(user.uid, reordered);
        return reordered;
      });

      // 5. Auto-generate clean conversation title after first exchange
      if (isFirstExchange && finalReply && !doneData.aborted) {
        void requestSenpaiTitle(text, finalReply).then(async (generatedTitle) => {
          if (!convId || !generatedTitle) return;
          try {
            const saved = await renameSenpaiConversation(user.uid, convId, generatedTitle);
            setConversations((prev) => {
              const next = prev.map((c) => (c.id === convId ? { ...c, title: saved } : c));
              saveCachedConversationSummaries(user.uid, next);
              return next;
            });
          } catch {
            // Keep initial fallback title
          }
        });
      }

      // 6. Trigger compact rolling summary update every 12 unsummarized messages
      const unsummarizedCount = nextMsgCount - (targetConv.summarizedUpToCount || 0);
      if (unsummarizedCount >= 12 && !doneData.aborted) {
        const recentSlice = [...compactHistory, { role: 'user' as const, content: text }, { role: 'assistant' as const, content: finalReply }].slice(-12);
        void requestSenpaiSummary(targetConv.summary || '', recentSlice).then(async (nextSummary) => {
          if (!convId || !nextSummary || nextSummary === targetConv?.summary) return;
          try {
            await updateSenpaiConversationSummary(user.uid, convId, nextSummary, nextMsgCount);
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? { ...c, summary: nextSummary, summarizedUpToCount: nextMsgCount }
                  : c
              )
            );
          } catch {
            // Non-blocking summary optimization
          }
        });
      }
    } catch (err) {
      setActiveToolText(null);
      if (err instanceof DOMException && err.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.isStreaming
              ? { ...m, isStreaming: false, content: m.content || '(Generation stopped)' }
              : m
          )
        );
        return;
      }

      const apiErr = err instanceof SenpaiApiError ? err : null;
      if (apiErr?.usage) {
        setQuota(apiErr.usage);
      }

      if (apiErr?.code === 'DAILY_LIMIT_REACHED' || apiErr?.code === 'RATE_LIMITED') {
        // Keep user's message intact and display friendly limit notice
        setInputText(text);
        setLimitBanner(apiErr.message);
        setMessages((prev) => prev.filter((m) => !m.isStreaming));
        return;
      }

      lastFailedUserTextRef.current = text;
      const errMsg =
        apiErr?.message ||
        (err instanceof Error
          ? err.message
          : 'SENPAI encountered an unexpected error. Please retry.');

      setMessages((prev) => {
        const hasStreaming = prev.some((m) => m.isStreaming);
        if (hasStreaming) {
          return prev.map((m) =>
            m.isStreaming ? { ...m, isStreaming: false, isError: true, content: errMsg } : m
          );
        }
        return [
          ...prev,
          {
            id: `err_${Date.now()}`,
            conversationId: convId || 'draft',
            uid: user.uid,
            role: 'assistant',
            content: errMsg,
            isError: true,
          },
        ];
      });
    } finally {
      abortRef.current = null;
      setIsGenerating(false);
    }
  };

  const handleRegenerateLatest = async () => {
    if (!user || !activeConvId || isGenerating) return;
    const validMsgs = messages.filter((m) => !m.isStreaming);
    const lastMsg = validMsgs[validMsgs.length - 1];
    const prevUserMsg = [...validMsgs].reverse().find((m) => m.role === 'user');
    if (!prevUserMsg) return;

    let trimmedMsgs = validMsgs;
    if (lastMsg && lastMsg.role === 'assistant') {
      trimmedMsgs = validMsgs.slice(0, -1);
      setMessages(trimmedMsgs);
      if (!lastMsg.isError && !lastMsg.id.startsWith('err_')) {
        void deleteSenpaiMessage(user.uid, activeConvId, lastMsg.id).catch(() => {});
      }
    }

    const historyBeforeUser = trimmedMsgs.slice(
      0,
      Math.max(0, trimmedMsgs.findIndex((m) => m.id === prevUserMsg.id))
    );
    await executeSend(prevUserMsg.content, {
      isRegenerate: true,
      overrideHistory: historyBeforeUser,
    });
  };

  const handleRetryError = async () => {
    const failedText = lastFailedUserTextRef.current;
    setMessages((prev) => prev.filter((m) => !m.isError));
    if (failedText) {
      await executeSend(failedText, { isRegenerate: true });
    }
  };

  const handleApproveMemory = async (content: string, category: SenpaiMemoryCategory = 'general') => {
    if (!user) return;
    const maxMems = quota?.maxMemories ?? 10;
    if (memories.length >= maxMems) {
      pushToast(`Memory limit reached (${maxMems}). Remove an old memory first.`, 'error');
      return;
    }
    const created = await addSenpaiMemory(user.uid, content, category, activeConvId || undefined);
    setMemories((prev) => [created, ...prev]);
    pushToast('Saved to SENPAI memory.', 'success');
  };

  const handleRenameConversation = async (conversationId: string, title: string) => {
    if (!user) return;
    const clean = await renameSenpaiConversation(user.uid, conversationId, title);
    setConversations((prev) => {
      const next = prev.map((c) => (c.id === conversationId ? { ...c, title: clean } : c));
      saveCachedConversationSummaries(user.uid, next);
      return next;
    });
  };

  const handleDeleteConversation = async (conversationId: string) => {
    if (!user) return;
    await deleteSenpaiConversationCascade(user.uid, conversationId);
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== conversationId);
      saveCachedConversationSummaries(user.uid, next);
      return next;
    });
    if (activeConvId === conversationId) {
      setActiveConvId(null);
      setMessages([]);
      setLastActiveSenpaiConversationId(user.uid, null);
    }
    pushToast('Conversation deleted.');
  };

  const handleClearAllConversations = async () => {
    if (!user) return;
    await clearAllSenpaiConversations(user.uid);
    clearSenpaiLocalCache(user.uid);
    setConversations([]);
    setActiveConvId(null);
    setMessages([]);
    pushToast('All SENPAI conversations cleared.');
  };

  if (!user) {
    return (
      <section className="max-w-3xl mx-auto py-8">
        <div className="relative rounded-3xl overflow-hidden border border-white/12 bg-[#1A1A22] p-8 sm:p-10 space-y-6 shadow-2xl">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 ani-accent-bar" />
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#FF6B00] via-[#8B5CF6] to-[#22D3EE] p-[2px]">
              <div className="w-full h-full rounded-[14px] bg-[#14141B] flex items-center justify-center">
                <Sparkles className="w-6 h-6 text-[#FF8533]" />
              </div>
            </div>
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#22D3EE]">
                ANIKORA AI Companion
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                Meet SENPAI
              </h1>
            </div>
          </div>

          <p className="text-sm sm:text-base text-[#B8B8C7] leading-relaxed">
            Sign in with your unified ANIKORA account to chat with SENPAI—your Gemini-powered AI companion for personalized AniList anime recommendations, verified Arena insights, social post ideas, learning, and private conversation history with user-controlled memory.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void signInWithGoogle()}
              className="ani-btn-primary inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-bold min-h-[44px] disabled:opacity-60"
            >
              <LogIn className="w-4 h-4" />
              {signingIn ? 'Signing in...' : 'Sign In with Google'}
            </button>
            <button
              type="button"
              onClick={() => navigateTo('discover')}
              className="px-5 py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-sm font-semibold text-[#E8E8F0] transition-colors min-h-[44px]"
            >
              Browse Anime Catalog
            </button>
          </div>
        </div>
      </section>
    );
  }

  const tierName = quota
    ? status?.config.tiers[quota.tier]?.name || 'ANIKORA Free'
    : 'ANIKORA Free';
  const latestAssistantId = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && !m.isError)?.id;

  return (
    <div className="h-[calc(100vh-148px)] min-h-[560px] rounded-3xl overflow-hidden border border-white/[0.1] bg-[#14141B] shadow-2xl flex relative">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[290px] shrink-0 border-r border-white/[0.08]">
        <SenpaiSidebar
          conversations={conversations}
          activeConversationId={activeConvId}
          loadingConversations={loadingConvs}
          hasMoreConversations={hasMoreConvs}
          loadingMoreConversations={loadingMoreConvs}
          quota={quota}
          tierName={tierName}
          onNewConversation={handleNewConversation}
          onSelectConversation={(id) => setActiveConvId(id)}
          onLoadMoreConversations={() => void handleLoadMoreConversations()}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onClearAllConversations={handleClearAllConversations}
          onOpenSettings={(tab = 'memory') => setSettingsModal({ open: true, tab })}
        />
      </aside>

      {/* Mobile / Tablet Slide-Over Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div
          className="lg:hidden fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex"
          onClick={() => setMobileSidebarOpen(false)}
        >
          <div
            className="w-[300px] max-w-[85vw] h-full border-r border-white/12 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <SenpaiSidebar
              conversations={conversations}
              activeConversationId={activeConvId}
              loadingConversations={loadingConvs}
              hasMoreConversations={hasMoreConvs}
              loadingMoreConversations={loadingMoreConvs}
              quota={quota}
              tierName={tierName}
              onNewConversation={handleNewConversation}
              onSelectConversation={(id) => setActiveConvId(id)}
              onLoadMoreConversations={() => void handleLoadMoreConversations()}
              onRenameConversation={handleRenameConversation}
              onDeleteConversation={handleDeleteConversation}
              onClearAllConversations={handleClearAllConversations}
              onOpenSettings={(tab = 'memory') => {
                setMobileSidebarOpen(false);
                setSettingsModal({ open: true, tab });
              }}
              onCloseMobile={() => setMobileSidebarOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Main SENPAI Workspace */}
      <section className="flex-1 min-w-0 flex flex-col bg-[#121216]">
        {/* Top Bar */}
        <header className="px-4 sm:px-5 py-3 border-b border-white/[0.08] bg-[#16161E]/95 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open SENPAI conversation history"
              className="lg:hidden p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-[#E8E8F0]"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
                {activeConversation ? activeConversation.title : 'SENPAI AI Companion'}
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-[#9C9CB0]">
                <span>Powered by Gemini</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#22D3EE] font-medium">
                  {settings.memoryEnabled
                    ? `${memories.length} ${memories.length === 1 ? 'memory' : 'memories'}`
                    : 'Memory off'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsModal({ open: true, tab: 'memory' })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-[#D6D6E4]"
            >
              <Brain className="w-3.5 h-3.5 text-[#8B5CF6]" />
              <span className="hidden sm:inline">Memory</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSettingsModal({ open: true, tab: isPlatformAdmin ? 'admin' : 'plans' })
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-[#D6D6E4]"
            >
              {isPlatformAdmin ? (
                <Settings className="w-3.5 h-3.5 text-[#FF8533]" />
              ) : (
                <Crown className="w-3.5 h-3.5 text-[#FACC15]" />
              )}
              <span className="hidden sm:inline">
                {isPlatformAdmin ? 'Settings & Admin' : 'Settings'}
              </span>
            </button>
          </div>
        </header>

        {/* Maintenance Notice if active */}
        {status?.config.maintenanceMode && !isPlatformAdmin && (
          <div className="px-4 py-2.5 bg-amber-500/15 border-b border-amber-400/30 text-xs text-amber-100 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            <span>{status.config.maintenanceMessage}</span>
          </div>
        )}

        {/* Messages or Landing Screen */}
        <div
          ref={messagesContainerRef}
          onScroll={handleMessageScroll}
          className="flex-1 overflow-y-auto px-4 sm:px-6 py-6"
        >
          {loadingMsgs ? (
            <div className="h-full flex items-center justify-center gap-2.5 text-sm text-[#9C9CB0]">
              <Loader2 className="w-5 h-5 animate-spin text-[#FF6B00]" />
              Loading conversation...
            </div>
          ) : messages.length === 0 ? (
            /* SENPAI Landing Screen */
            <div className="max-w-2xl mx-auto py-4 sm:py-8 space-y-7">
              <div className="text-center space-y-3">
                <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-[#FF6B00] via-[#8B5CF6] to-[#22D3EE] p-[2px] shadow-[0_0_36px_-8px_rgba(255,107,0,0.6)]">
                  <div className="w-full h-full rounded-[14px] bg-[#14141B] flex items-center justify-center">
                    <Sparkles className="w-8 h-8 text-[#FF8533]" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                    Hey {myPublicProfile?.username || state.profile.username}, I&apos;m SENPAI.
                  </h2>
                  <p className="text-sm text-[#B8B8C7] max-w-lg mx-auto leading-relaxed">
                    Ask me anything—from AniList-backed anime recommendations and storyline breakdowns to coding, learning, social post ideas, or ANIKORA Arena insights.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {STARTER_PROMPTS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => void executeSend(item.prompt)}
                      className="text-left rounded-2xl bg-[#1A1A22] hover:bg-[#22222D] border border-white/[0.09] hover:border-[#FF6B00]/45 p-4 space-y-1.5 transition-all group"
                    >
                      <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                        <Icon className={`w-4 h-4 ${item.accent}`} />
                        <span className="group-hover:text-[#FF8533] transition-colors">
                          {item.title}
                        </span>
                      </div>
                      <p className="text-xs text-[#9C9CB0] leading-relaxed line-clamp-2">
                        {item.prompt}
                      </p>
                    </button>
                  );
                })}
              </div>

              {isPlatformAdmin && (
                <button
                  type="button"
                  onClick={() => void executeSend(ADMIN_INSTAGRAM_PROMPT)}
                  className="w-full text-left rounded-2xl bg-gradient-to-r from-[#FF6B00]/12 via-[#EC4899]/10 to-[#8B5CF6]/12 hover:brightness-110 border border-[#EC4899]/35 p-4 flex items-center justify-between gap-3 transition-all"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Instagram className="w-5 h-5 text-[#EC4899] shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="text-xs font-extrabold text-white">
                        Admin Studio: Draft Official ANIKORA Instagram Announcement
                      </div>
                      <p className="text-[11px] text-[#B8B8C7]">
                        Pulls verified Arena results and writes a headline, caption &amp; hashtags for admin review (never auto-publishes).
                      </p>
                    </div>
                  </div>
                </button>
              )}
            </div>
          ) : (
            /* Active Conversation Thread */
            <div className="max-w-3xl mx-auto space-y-5">
              {hasMoreMsgs && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={loadingOlderMsgs}
                    onClick={() => void handleLoadOlderMessages()}
                    className="px-3.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-semibold text-[#D6D6E4] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {loadingOlderMsgs ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#22D3EE]" />
                        Loading older messages...
                      </>
                    ) : (
                      'Load older messages'
                    )}
                  </button>
                </div>
              )}

              {messages.map((msg) => (
                <SenpaiMessageBubble
                  key={msg.id}
                  message={msg}
                  isLatestAssistant={msg.id === latestAssistantId}
                  isGenerating={isGenerating}
                  memoryEnabled={settings.memoryEnabled}
                  onRegenerate={() => void handleRegenerateLatest()}
                  onRetry={() => void handleRetryError()}
                  onApproveMemory={(text) => handleApproveMemory(text, 'preference')}
                  onDismissMemory={(msgId) =>
                    setMessages((prev) =>
                      prev.map((m) => (m.id === msgId ? { ...m, suggestedMemory: null } : m))
                    )
                  }
                />
              ))}

              {activeToolText && (
                <div className="flex items-center gap-2 pl-11 text-xs text-[#22D3EE] font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{activeToolText}</span>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* Friendly Limit / Rate-Limit Banner (preserves unsent message!) */}
        {limitBanner && (
          <div className="mx-4 sm:mx-6 mb-2 rounded-2xl bg-[#25181C] border border-[#FF6B00]/45 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 min-w-0 flex-1">
              <div className="font-bold text-white">{limitBanner}</div>
              {quota && (
                <div className="text-[11px] text-[#B8B8C7] tabular-nums">
                  Usage: {quota.messagesUsed}/{quota.dailyLimit} today · Resets{' '}
                  {new Date(quota.resetsAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  UTC
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSettingsModal({ open: true, tab: 'plans' })}
              className="px-3 py-1.5 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-[#121216] font-bold text-xs shrink-0"
            >
              View Plans
            </button>
          </div>
        )}

        {/* Composer Input Footer */}
        <div className="p-3.5 sm:p-4 border-t border-white/[0.08] bg-[#15151C]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeSend(inputText);
            }}
            className="max-w-3xl mx-auto flex items-end gap-2.5"
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void executeSend(inputText);
                }
              }}
              placeholder="Ask SENPAI anything about anime, ANIKORA, writing, tech, or ideas..."
              className="flex-1 min-h-[44px] max-h-36 resize-none px-4 py-3 rounded-2xl bg-[#111117] border border-white/12 text-sm text-white placeholder:text-[#7E7E94] focus:border-[#FF6B00] focus:outline-none leading-relaxed"
            />

            {isGenerating ? (
              <button
                type="button"
                onClick={handleStopGenerating}
                className="h-[44px] px-4 rounded-2xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/45 text-xs font-bold text-rose-100 inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!inputText.trim()}
                aria-label="Send message to SENPAI"
                className="ani-btn-primary h-[44px] px-4 rounded-2xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </form>

          <div className="max-w-3xl mx-auto mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#7E7E94] px-1">
            <span>
              SENPAI can make mistakes—double-check important details. Conversations expire after{' '}
              {quota?.retentionDays ?? 7} days.
            </span>
            {quota && (
              <span className="font-mono tabular-nums text-[#9C9CB0]">
                {quota.remaining} / {quota.dailyLimit} left today
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Settings, Memory, Plans & Admin Modal */}
      <SenpaiSettingsModal
        open={settingsModal.open}
        initialTab={settingsModal.tab}
        isAdmin={isPlatformAdmin}
        status={status}
        settings={settings}
        memories={memories}
        onClose={() => setSettingsModal((prev) => ({ ...prev, open: false }))}
        onSaveSettings={async (next) => {
          const saved = await saveSenpaiSettings(user.uid, next);
          setSettings(saved);
          pushToast('SENPAI preferences saved.', 'success');
        }}
        onAddMemory={async (content, cat) => {
          await handleApproveMemory(content, cat);
        }}
        onDeleteMemory={async (memoryId) => {
          await deleteSenpaiMemory(user.uid, memoryId);
          setMemories((prev) => prev.filter((m) => m.id !== memoryId));
          pushToast('Memory removed.');
        }}
        onClearAllMemories={async () => {
          await clearAllSenpaiMemories(user.uid);
          setMemories([]);
          pushToast('All SENPAI memories cleared.');
        }}
        onRunExpiredCleanup={async () => {
          const res = await purgeExpiredSenpaiConversations(user.uid, true);
          if (res.deletedConversations > 0) {
            const refreshed = await fetchSenpaiConversations(user.uid);
            setConversations(refreshed.conversations);
            setConvCursor(refreshed.lastDoc);
            setHasMoreConvs(refreshed.hasMore);
            saveCachedConversationSummaries(user.uid, refreshed.conversations);
          }
          return {
            deletedConversations: res.deletedConversations,
            deletedMessages: res.deletedMessages,
          };
        }}
        onStatusRefresh={refreshServerStatus}
      />
    </div>
  );
};
