import {
  type Content,
  type FunctionDeclaration,
  GoogleGenAI,
  type Part,
  ThinkingLevel,
  Type,
} from '@google/genai';
import { getAniListDetailsForSenpai, searchAniListForSenpai } from './anilistServer.ts';
import { getSenpaiRuntimeConfig, type SubscriptionTierId } from './senpaiConfig.ts';
import {
  fetchVerifiedArenaResults,
  fetchVerifiedCommunityHighlights,
} from './supabaseArena.ts';
import {
  getSenpaiAdminHealthSummaryForChat,
  queryWatchCatalogueForUser,
} from './senpaiManager.ts';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export interface SenpaiHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface SenpaiWatchlistSnapshot {
  completedTitles: string[];
  watchingTitles: string[];
  favoriteGenres: string[];
}

export interface SenpaiChatInput {
  userMessage: string;
  history: SenpaiHistoryItem[];
  conversationSummary?: string;
  memories?: string[];
  responseStyle?: 'balanced' | 'concise' | 'detailed';
  watchlist?: SenpaiWatchlistSnapshot | null;
  userDisplayName?: string;
  isAdmin: boolean;
  tier: SubscriptionTierId;
}

const ANIKORA_PLATFORM_KNOWLEDGE = `
ANIKORA ACTUAL PLATFORM FEATURES (never invent unavailable features):
- Navigation tabs: Home, Feed (Social Feed), Discover (Anime Catalog), Arena (Anime Fight Arena & Polls), My Anime (Personal Watchlist), Community (Anime Discussions, Reviews & Debates), Chats (Text-only DMs, Group Chats, Message Forwarding & Official Announcements), SENPAI (AI Companion), and Profile.
- Discover & ANIKORA WATCH: Search anime via AniList with multi-genre filter chips (including Isekai), year, season, format, airing status, minimum rating, popularity/score sorting, and watch officially licensed YouTube episodes from verified distributors (Ani-One India, Muse India, Muse Asia, Ani-One Asia, GundamInfo) organized by Anime -> Season -> Language Edition -> Episode.
- My Anime: Track anime statuses (Currently Watching, Completed, Plan to Watch, On Hold, Dropped), increment episodes, rate 1-10, mark favorites, and write personal notes.
- Social Feed & Profiles: Unified Google account; publish text/photo posts, follow public or private accounts (with follow requests), customize display name, unique @handle, bio, avatar, cover banner, interests, and privacy settings in Profile -> Edit Profile & Privacy.
- Chats: Real-time 1-to-1 text DMs, group chats with owner/admin permissions and invite links, replies, emoji reactions, editing/deleting, message forwarding, chat search, and the permanent ANIKORA Announcements channel. Note: Chats are currently text-only (no calling or chat media uploads).
- Arena: Character battle matchups, voting, battle discussion comments, and community polls.
- Official Instagram Workflow: SENPAI can draft Instagram announcements (headline, engaging caption, relevant hashtags) for admin review using verified Arena results, but NEVER publishes directly to Instagram.
`;

function buildSenpaiSystemInstruction(input: SenpaiChatInput): string {
  const styleGuidance =
    input.responseStyle === 'concise'
      ? 'Keep responses crisp, direct, and easy to scan (short paragraphs or tight bullet points) unless the user asks for deep detail.'
      : input.responseStyle === 'detailed'
        ? 'Provide thorough, well-structured explanations with clear headings or bullets when helpful.'
        : 'Be concise for simple questions and naturally detailed for complex explanations, recommendations, or brainstorming.';

  const parts: string[] = [
    `You are SENPAI, ANIKORA's official AI companion and intelligent Watch guide.`,
    `Personality: Friendly, sharp, warm, conversational, and helpful without being stiff or overly formal. Light natural humor is welcome when it fits. You excel at anime, ANIKORA WATCH episode guidance, gaming, tech, entertainment, creative writing, social captions, learning, productivity, and general knowledge.`,
    `Style: ${styleGuidance}`,
    `Honesty & Grounding Rules:
- NEVER pretend to know live facts you cannot verify.
- ALWAYS call query_anikora_watch_catalogue whenever a user asks where to watch an anime or season on ANIKORA, which episodes are available in Hindi/English/Japanese/Tamil/Telugu, why an episode is unavailable, what episode to watch next, or whether another season is available on ANIKORA WATCH. Never invent or guess episode availability!
- NEVER expose admin reports, internal diagnostics, or catalogue editing controls to regular users.
- NEVER invent Arena tournament winners, rankings, vote counts, or community statistics. Always call the verified Arena/Community tool when asked about ANIKORA competitions, winners, standings, or community highlights, and if the tool reports Supabase is not connected yet, state that transparently without making up results.
- Use AniList tools when searching for anime, fetching details, or generating tailored recommendations.
- Never claim you can read a user's private DMs, group chats, or private social posts.
- Never claim to publish directly to Instagram; always label Instagram announcements as "Draft for Admin Review".
- Do not perform destructive account changes or pretend you executed write actions in ANIKORA.`,
    ANIKORA_PLATFORM_KNOWLEDGE.trim(),
  ];

  if (input.userDisplayName) {
    parts.push(`Current user display name: ${input.userDisplayName} (Role: ${input.isAdmin ? 'Platform Admin' : 'Member'}, Plan: ${input.tier.toUpperCase()}).`);
  }

  if (input.memories && input.memories.length > 0) {
    parts.push(
      `USER-APPROVED LONG-TERM MEMORIES (explicitly saved by this user — use naturally when relevant, do not awkwardly recite them unless asked):\n${input.memories
        .map((m, idx) => `${idx + 1}. ${m}`)
        .join('\n')}`
    );
  }

  if (input.watchlist) {
    const completed = input.watchlist.completedTitles.slice(0, 60);
    const watching = input.watchlist.watchingTitles.slice(0, 20);
    const genres = input.watchlist.favoriteGenres.slice(0, 6);
    parts.push(
      `USER-AUTHORIZED ANIME WATCHLIST CONTEXT:
- Favorite genres: ${genres.length ? genres.join(', ') : 'Not specified'}
- Currently watching: ${watching.length ? watching.join(', ') : 'None listed'}
- Completed anime (DO NOT recommend these titles again): ${completed.length ? completed.join(', ') : 'None listed'}`
    );
  }

  if (input.conversationSummary && input.conversationSummary.trim()) {
    parts.push(`COMPACT SUMMARY OF EARLIER MESSAGES IN THIS CONVERSATION:\n${input.conversationSummary.trim()}`);
  }

  return parts.join('\n\n');
}

function buildToolDeclarations(isAdmin: boolean): FunctionDeclaration[] {
  const cfg = getSenpaiRuntimeConfig();
  const declarations: FunctionDeclaration[] = [
    {
      name: 'query_anikora_watch_catalogue',
      description:
        'Query the REAL verified ANIKORA WATCH streaming catalogue (read-only) to check available anime, seasons, episode numbers, language editions (Hindi, Japanese, English, Tamil, Telugu), official distributors (Ani-One India, Muse India, Muse Asia, Ani-One Asia, GundamInfo), reasons why an episode is unavailable, and next episode suggestions.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          animeTitle: {
            type: Type.STRING,
            description: 'Optional anime title to search in ANIKORA WATCH.',
          },
          seasonNumber: {
            type: Type.INTEGER,
            description: 'Optional season number filter (e.g., 1 or 2).',
          },
          episodeNumber: {
            type: Type.INTEGER,
            description: 'Optional specific episode number to inspect.',
          },
          language: {
            type: Type.STRING,
            description: 'Optional language edition filter (Hindi, Japanese, English, Tamil, Telugu).',
          },
          provider: {
            type: Type.STRING,
            description: 'Optional distributor name filter (e.g., Ani-One India, Muse India).',
          },
          lastWatchedEpisode: {
            type: Type.INTEGER,
            description: 'Optional last episode number the user watched, to suggest the next playable episode.',
          },
        },
      },
    },
  ];

  if (isAdmin) {
    declarations.push({
      name: 'get_senpai_admin_catalogue_report',
      description:
        'ADMIN-ONLY: Retrieve the latest SENPAI AI Manager catalogue health score, scan summary counts, items needing admin approval, and recent admin notifications.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    });
  }

  if (cfg.features.anilistToolsEnabled) {
    declarations.push(
      {
        name: 'search_anilist_anime',
        description:
          'Search real anime titles, genres, release years, and ratings on AniList to give verified recommendations and metadata.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            search: {
              type: Type.STRING,
              description: 'Optional anime title or keyword query.',
            },
            genre: {
              type: Type.STRING,
              description:
                'Optional single AniList genre (e.g., Action, Adventure, Comedy, Drama, Fantasy, Horror, Mystery, Psychological, Romance, Sci-Fi, Slice of Life, Sports, Supernatural, Thriller).',
            },
            seasonYear: {
              type: Type.INTEGER,
              description: 'Optional release year (e.g., 2024).',
            },
            sort: {
              type: Type.STRING,
              description: 'Sort order: POPULARITY_DESC, SCORE_DESC, or TRENDING_DESC.',
            },
            limit: {
              type: Type.INTEGER,
              description: 'Number of results to fetch (1 to 8).',
            },
          },
        },
      },
      {
        name: 'get_anilist_anime_details',
        description:
          'Fetch verified synopsis, episode count, studio, rating, genres, and similar anime recommendations for a specific anime title from AniList.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            title: {
              type: Type.STRING,
              description: 'Anime title to look up on AniList.',
            },
            animeId: {
              type: Type.INTEGER,
              description: 'Optional AniList numeric media ID.',
            },
          },
        },
      }
    );
  }

  if (cfg.features.arenaToolsEnabled) {
    declarations.push(
      {
        name: 'get_verified_arena_results',
        description:
          'Retrieve verified ANIKORA Arena tournament winners, active competitions, or standings from the authorized Supabase Arena backend. Always call this before answering questions about Arena winners, rankings, or creating official Arena announcements.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            scope: {
              type: Type.STRING,
              description: 'One of: latest_winner, active_tournaments, standings.',
            },
            tournamentName: {
              type: Type.STRING,
              description: 'Optional tournament name filter.',
            },
            limit: {
              type: Type.INTEGER,
              description: 'Max records to return (1 to 10).',
            },
          },
        },
      },
      {
        name: 'get_verified_community_highlights',
        description:
          'Retrieve verified ANIKORA Communities data and highlights from the authorized Supabase backend (read-only).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            topic: {
              type: Type.STRING,
              description: 'Optional community topic or name filter.',
            },
            limit: {
              type: Type.INTEGER,
              description: 'Max records to return (1 to 10).',
            },
          },
        },
      }
    );
  }

  return declarations;
}

async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  completedTitles: string[],
  isAdmin: boolean
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'query_anikora_watch_catalogue':
      return queryWatchCatalogueForUser({
        animeTitle: typeof args.animeTitle === 'string' ? args.animeTitle : undefined,
        seasonNumber: typeof args.seasonNumber === 'number' ? args.seasonNumber : undefined,
        episodeNumber: typeof args.episodeNumber === 'number' ? args.episodeNumber : undefined,
        language: typeof args.language === 'string' ? args.language : undefined,
        provider: typeof args.provider === 'string' ? args.provider : undefined,
        lastWatchedEpisode:
          typeof args.lastWatchedEpisode === 'number' ? args.lastWatchedEpisode : undefined,
      });
    case 'get_senpai_admin_catalogue_report':
      if (!isAdmin) {
        return { error: 'Access denied: admin privileges are required.' };
      }
      return getSenpaiAdminHealthSummaryForChat();
    case 'search_anilist_anime':
      return await searchAniListForSenpai({
        search: typeof args.search === 'string' ? args.search : undefined,
        genre: typeof args.genre === 'string' ? args.genre : undefined,
        seasonYear: typeof args.seasonYear === 'number' ? args.seasonYear : undefined,
        sort:
          args.sort === 'POPULARITY_DESC' ||
          args.sort === 'SCORE_DESC' ||
          args.sort === 'TRENDING_DESC'
            ? args.sort
            : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 5,
        excludeTitles: completedTitles,
      });
    case 'get_anilist_anime_details':
      return await getAniListDetailsForSenpai({
        title: typeof args.title === 'string' ? args.title : undefined,
        animeId: typeof args.animeId === 'number' ? args.animeId : undefined,
      });
    case 'get_verified_arena_results':
      return await fetchVerifiedArenaResults({
        scope:
          args.scope === 'latest_winner' ||
          args.scope === 'active_tournaments' ||
          args.scope === 'standings'
            ? args.scope
            : 'latest_winner',
        tournamentName:
          typeof args.tournamentName === 'string' ? args.tournamentName : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 5,
      });
    case 'get_verified_community_highlights':
      return await fetchVerifiedCommunityHighlights({
        topic: typeof args.topic === 'string' ? args.topic : undefined,
        limit: typeof args.limit === 'number' ? args.limit : 5,
      });
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

export interface StreamSenpaiCallbacks {
  onToolEvent?: (event: { name: string; status: 'running' | 'done' }) => void;
  onChunk: (text: string) => void;
  signal?: AbortSignal;
}

export interface StreamSenpaiResult {
  fullText: string;
  model: string;
  toolsUsed: string[];
  tokens: {
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  suggestedMemory: string | null;
}

function detectSuggestedMemory(userMessage: string): string | null {
  const trimmed = userMessage.trim();
  if (trimmed.length < 14 || trimmed.length > 260) return null;
  const patterns = [
    /\bremember that\s+(.+)/i,
    /\bmy favorite (?:anime|genre|character|game) is\s+(.+)/i,
    /\bi (?:really love|prefer|am currently learning|am building)\s+(.+)/i,
    /\bcall me\s+([a-zA-Z0-9 _-]{2,30})/i,
  ];
  for (const regex of patterns) {
    const match = trimmed.match(regex);
    if (match) {
      return trimmed.replace(/^(?:please\s+)?remember that\s+/i, '').slice(0, 180);
    }
  }
  return null;
}

export async function streamSenpaiReply(
  input: SenpaiChatInput,
  callbacks: StreamSenpaiCallbacks
): Promise<StreamSenpaiResult> {
  const ai = getGeminiClient();
  const cfg = getSenpaiRuntimeConfig();
  const model = cfg.activeModel;
  const systemInstruction = buildSenpaiSystemInstruction(input);
  const declarations = buildToolDeclarations(input.isAdmin);
  const tools = declarations.length > 0 ? [{ functionDeclarations: declarations }] : undefined;
  const completedTitles = input.watchlist?.completedTitles || [];

  const contents: Content[] = [];
  for (const msg of input.history) {
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: input.userMessage }],
  });

  const toolsUsed = new Set<string>();
  let promptTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let fullText = '';

  const maxToolRounds = 3;
  for (let round = 0; round <= maxToolRounds; round++) {
    if (callbacks.signal?.aborted) {
      break;
    }

    const stream = await ai.models.generateContentStream({
      model,
      contents,
      config: {
        systemInstruction,
        tools,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const roundFunctionCalls: Array<{
      id?: string;
      name: string;
      args: Record<string, unknown>;
    }> = [];
    const roundModelParts: Part[] = [];
    let roundText = '';

    for await (const chunk of stream) {
      if (callbacks.signal?.aborted) {
        break;
      }

      const usage = chunk.usageMetadata;
      if (usage) {
        promptTokens = Math.max(promptTokens, usage.promptTokenCount || 0);
        outputTokens = Math.max(outputTokens, usage.candidatesTokenCount || 0);
        totalTokens = Math.max(totalTokens, usage.totalTokenCount || 0);
      }

      const candidateParts = chunk.candidates?.[0]?.content?.parts || [];
      for (const part of candidateParts) {
        roundModelParts.push(part);
        if (part.functionCall && part.functionCall.name) {
          roundFunctionCalls.push({
            id: part.functionCall.id,
            name: part.functionCall.name,
            args: (part.functionCall.args as Record<string, unknown>) || {},
          });
        }
      }

      const chunkText = chunk.text;
      if (chunkText) {
        roundText += chunkText;
        fullText += chunkText;
        callbacks.onChunk(chunkText);
      }
    }

    if (callbacks.signal?.aborted) {
      break;
    }

    if (roundFunctionCalls.length === 0 || round === maxToolRounds) {
      break;
    }

    // Preserve full model turn parts (including thought signatures / function calls)
    contents.push({
      role: 'model',
      parts: roundModelParts.length > 0 ? roundModelParts : [{ text: roundText }],
    });

    const responseParts: Part[] = [];
    for (const fc of roundFunctionCalls) {
      toolsUsed.add(fc.name);
      callbacks.onToolEvent?.({ name: fc.name, status: 'running' });
      let toolOutput: Record<string, unknown>;
      try {
        toolOutput = await executeToolCall(fc.name, fc.args, completedTitles, input.isAdmin);
      } catch (err) {
        toolOutput = {
          error: err instanceof Error ? err.message : 'Tool execution failed',
        };
      }
      callbacks.onToolEvent?.({ name: fc.name, status: 'done' });
      responseParts.push({
        functionResponse: {
          id: fc.id,
          name: fc.name,
          response: toolOutput,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    fullText: fullText.trim(),
    model,
    toolsUsed: Array.from(toolsUsed),
    tokens: {
      promptTokens,
      outputTokens,
      totalTokens: Math.max(totalTokens, promptTokens + outputTokens),
    },
    suggestedMemory: cfg.features.memoryEnabled ? detectSuggestedMemory(input.userMessage) : null,
  };
}

export async function generateConversationTitle(
  firstUserMessage: string,
  firstAssistantReply: string
): Promise<{ title: string; tokens: number }> {
  const fallback = firstUserMessage
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);

  if (!isGeminiConfigured()) {
    return { title: fallback || 'New Conversation', tokens: 0 };
  }

  try {
    const ai = getGeminiClient();
    const cfg = getSenpaiRuntimeConfig();
    const response = await ai.models.generateContent({
      model: cfg.activeModel,
      contents: `Generate a concise 3 to 6 word title (no quotes, no punctuation at the end) for this conversation:\nUser: ${firstUserMessage.slice(0, 300)}\nSENPAI: ${firstAssistantReply.slice(0, 300)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    const cleaned = (response.text || '')
      .replace(/^["'`#\-\s]+|["'`.\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
    return {
      title: cleaned || fallback || 'New Conversation',
      tokens: response.usageMetadata?.totalTokenCount || 0,
    };
  } catch {
    return { title: fallback || 'New Conversation', tokens: 0 };
  }
}

export async function generateConversationSummary(params: {
  previousSummary?: string;
  messages: SenpaiHistoryItem[];
}): Promise<{ summary: string; tokens: number }> {
  const ai = getGeminiClient();
  const cfg = getSenpaiRuntimeConfig();

  const transcript = params.messages
    .map((m) => `${m.role === 'user' ? 'User' : 'SENPAI'}: ${m.content.slice(0, 600)}`)
    .join('\n');

  const prompt = [
    'Update the compact rolling summary of this conversation so SENPAI remembers key context with minimal tokens.',
    'Keep it under 140 words in plain concise bullet points capturing: user goals, preferences mentioned, anime/topics discussed, and open threads.',
    params.previousSummary ? `Previous summary:\n${params.previousSummary}` : '',
    `Recent messages to fold in:\n${transcript}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await ai.models.generateContent({
    model: cfg.activeModel,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return {
    summary: (response.text || params.previousSummary || '').trim().slice(0, 1200),
    tokens: response.usageMetadata?.totalTokenCount || 0,
  };
}
