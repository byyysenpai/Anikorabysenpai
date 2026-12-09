import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  searchAniListCandidatesForWatch,
  type WatchAniListCandidate,
} from './anilistServer.ts';
import type {
  DiscoveredVideoContentType,
  EpisodeMatchConfidence,
  WatchLanguageOption,
} from '../src/types/watch.ts';

const MATCHER_MODEL = 'gemini-4-hydrogen';

export interface ParsedDistributorVideoTitle {
  animeTitleQuery: string;
  secondaryTitleQuery: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodePart: string | null;
  episodeSubtitle: string | null;
  language: WatchLanguageOption;
  subtitles: string;
  isOvaOrSpecialOrMovie: boolean;
}

export interface EpisodeMatchDecision {
  isFullEpisode: boolean;
  contentType: DiscoveredVideoContentType;
  parsedAnimeQuery: string | null;
  matchedAnilistId: number | null;
  matchedSeriesRootId: number | null;
  matchedAnimeTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  language: WatchLanguageOption;
  subtitles: string;
  confidence: EpisodeMatchConfidence;
  reasoning: string;
  usedAi: boolean;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isGeminiMatcherConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

const LANGUAGE_TAG_BLOCK_REGEX =
  /^(?:hindi|tamil|telugu|english|en|jp|japanese|malayalam|bengali|multi|indo|thai|viet)?\s*(?:dub|dubbed|sub|subbed|audio|subtitles|version|edition|ani-one|muse)(?:\s*\/\s*(?:hindi|tamil|telugu|english|en|jp|japanese)\s*(?:dub|sub))?$/i;

function isMetadataTagOnly(segment: string): boolean {
  const s = segment.trim();
  if (!s) return true;
  if (LANGUAGE_TAG_BLOCK_REGEX.test(s)) return true;
  if (/^(?:ani-one|muse)\s*(?:india|asia|in|hk|tw|sg|my|ph|th|vn|id)?$/i.test(s)) return true;
  return false;
}

/**
 * Deterministically extracts anime title, season number, episode number, split-part suffix,
 * episode subtitle, audio language, and subtitle metadata from official distributor naming
 * conventions across Muse India, Ani-One India, Muse Asia, Ani-One Asia, and GundamInfo.
 *
 * Handles patterns including:
 *   - "Episode 01", "Episode-1", "EP 01", "Ep-10", "Ep. 01"
 *   - "S2E01", "S1E01A", "Episode 75 (S4E09)", "Season 2 Episode 1", "4th Season - Episode 08"
 *   - "⟪TAMIL DUB⟫ ⟪BLUE LOCK⟫ Episode-17【Ani-One India】"
 *   - "[Hindi Dub] Classroom of the Elite 4th Season - Episode 08 | Muse IN"
 *   - "《轉生就是劍》#1 (繁中字幕 | 日語原聲)【Ani-One Asia】" (using playlist title for English fallback)
 */
export function parseDistributorVideoTitle(
  rawTitle: string,
  description = '',
  playlistTitle = ''
): ParsedDistributorVideoTitle {
  const title = rawTitle.trim();
  const combined = `${title} ${playlistTitle} ${description.slice(0, 350)}`;

  // 1. Detect Audio Language & Subtitles
  let language: WatchLanguageOption = 'Japanese';
  let subtitles = 'English Subtitles';

  if (
    /\b(?:hindi\s*dub|in\s*hindi|hindi\s*audio)\b/i.test(combined) ||
    /[⟪《\[【(]\s*hindi\s*(?:dub)?\s*[⟫》\]】)]/i.test(combined)
  ) {
    language = 'Hindi';
    subtitles = /\ben(?:glish)?\s*sub/i.test(title) ? 'English Subtitles' : 'None (Hindi Dub)';
  } else if (
    /\b(?:tamil\s*dub|in\s*tamil|tamil\s*audio)\b/i.test(combined) ||
    /[⟪《\[【(]\s*tamil\s*(?:dub)?\s*[⟫》\]】)]/i.test(combined)
  ) {
    language = 'Tamil';
    subtitles = 'None (Tamil Dub)';
  } else if (
    /\b(?:telugu\s*dub|in\s*telugu|telugu\s*audio)\b/i.test(combined) ||
    /[⟪《\[【(]\s*telugu\s*(?:dub)?\s*[⟫》\]】)]/i.test(combined)
  ) {
    language = 'Telugu';
    subtitles = 'None (Telugu Dub)';
  } else if (
    /\b(?:en(?:glish)?\s*dub|english\s*audio)\b/i.test(combined) ||
    /[⟪《\[【(]\s*en(?:glish)?\s*dub\s*[⟫》\]】)]/i.test(combined)
  ) {
    language = 'English';
    subtitles = 'None (English Dub)';
  } else if (
    /繁中字幕|中文字幕/u.test(title) &&
    !/\ben(?:glish)?\s*sub/i.test(title)
  ) {
    language = 'Japanese';
    subtitles = 'Traditional Chinese Subtitles';
  } else if (/\b(?:en(?:glish)?\s*sub|multi\s*sub)\b/i.test(combined)) {
    language = 'Japanese';
    subtitles = 'English Subtitles';
  }

  // 2. Detect OVA / Special / Movie indicators
  const isOvaOrSpecialOrMovie = /\b(ova|oad|special|movie|film|theatrical|sp\s*\d+)\b/i.test(title);

  // 3. Extract Season Number (checks title first, then playlistTitle)
  let seasonNumber: number | null = null;
  const chineseSeasonMap: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
  };
  const seasonPatterns = [
    /\bS(\d{1,2})\s*E\d{1,4}[a-z]?\b/i,
    /\bseason\s*(\d{1,2})\b/i,
    /\b(\d{1,2})(?:nd|rd|th)\s+season\b/i,
    /第([一二三四五六七八\d]+)季/u,
    /\bPart\s*(\d{1,2})\b/i,
  ];
  for (const sourceText of [title, playlistTitle]) {
    if (!sourceText) continue;
    for (const rx of seasonPatterns) {
      const m = sourceText.match(rx);
      if (m?.[1]) {
        const parsed = chineseSeasonMap[m[1]] ?? Number(m[1]);
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 20) {
          seasonNumber = parsed;
          break;
        }
      }
    }
    if (seasonNumber !== null) break;
  }

  // 4. Extract Episode Number & optional part suffix (e.g. 01A / 01B)
  let episodeNumber: number | null = null;
  let episodePart: string | null = null;
  const episodePatterns: Array<{ rx: RegExp; numIdx: number; partIdx?: number }> = [
    // Prefer explicit SxEy if no cumulative Episode N, or capture Episode N (S4E09)
    { rx: /\b(?:episode|ep\.?)\s*[-:#]?\s*(\d{1,4})([A-Za-z])?\b/i, numIdx: 1, partIdx: 2 },
    { rx: /\bS\d{1,2}\s*E(\d{1,4})([A-Za-z])?\b/i, numIdx: 1, partIdx: 2 },
    { rx: /(?:^|\s|》|⟫|】)#\s*(\d{1,4})([A-Za-z])?(?:\s|$|\(|\[|【|\|)/i, numIdx: 1, partIdx: 2 },
    { rx: /第\s*(\d{1,4})\s*[話话集]/u, numIdx: 1 },
  ];
  for (const pat of episodePatterns) {
    const m = title.match(pat.rx);
    if (m?.[pat.numIdx]) {
      const parsed = Number(m[pat.numIdx]);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 2000) {
        episodeNumber = parsed;
        if (pat.partIdx && m[pat.partIdx]) {
          episodePart = m[pat.partIdx].toUpperCase();
        }
        break;
      }
    }
  }

  // Extract optional quoted episode subtitle from description or title (e.g. Episode-10 "All Because...")
  let episodeSubtitle: string | null = null;
  const descSubMatch = `${title} ${description.slice(0, 220)}`.match(
    /(?:episode|ep\.?)\s*[-:#]?\s*\d{1,4}\s*["“]+([^"”\n]{3,90})["”]+/i
  );
  if (descSubMatch?.[1]) {
    episodeSubtitle = descSubMatch[1].trim();
  }

  // 5. Extract Clean Anime Title Query (skipping language tag brackets like ⟪TAMIL DUB⟫!)
  let cleaned = '';
  const allBookBrackets = [...title.matchAll(/[⟪《]([^⟫》]{2,120})[⟫》]/gu)]
    .map((m) => m[1].trim())
    .filter((seg) => !isMetadataTagOnly(seg));

  if (allBookBrackets.length > 0) {
    // Prefer an English/Latin bracketed title if multiple exist, otherwise the first non-tag bracket
    const latinCandidate = allBookBrackets.find((s) => /[a-zA-Z]{2,}/.test(s));
    cleaned = latinCandidate || allBookBrackets[0];
  } else {
    cleaned = title
      .replace(/【[^】]*】/gu, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*(?:sub|dub|ani-one|muse|official|s\d+e\d+)[^)]*\)/gi, ' ')
      .replace(/\|\s*(?:muse|ani-one|gundaminfo).*$/i, '')
      .replace(/\bS\d{1,2}\s*E\d{1,4}[a-z]?\b.*$/i, '')
      .replace(/[-–—:|]?\s*\b(?:episode|ep\.?)\s*[-:#]?\s*\d{1,4}[a-z]?\b.*$/i, '')
      .replace(/#\s*\d{1,4}\b.*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  cleaned = cleaned.replace(/^[-–—:|•\s]+|[-–—:|•\s]+$/g, '').trim();

  // Extract secondary English/clean title from playlistTitle when available (crucial for CJK titles!)
  let secondaryTitleQuery: string | null = null;
  if (playlistTitle) {
    const plBookBrackets = [...playlistTitle.matchAll(/[⟪《]([^⟫》]{2,120})[⟫》]/gu)]
      .map((m) => m[1].trim())
      .filter((seg) => !isMetadataTagOnly(seg));
    const latinPl = plBookBrackets.find((s) => /[a-zA-Z]{2,}/.test(s));
    if (latinPl) {
      secondaryTitleQuery = latinPl;
    } else {
      const strippedPl = playlistTitle
        .replace(/【[^】]*】/gu, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\|\s*(?:muse|ani-one|gundaminfo).*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (strippedPl && /[a-zA-Z]{2,}/.test(strippedPl) && strippedPl.toLowerCase() !== cleaned.toLowerCase()) {
        secondaryTitleQuery = strippedPl;
      }
    }
  }

  // If primary title has no Latin letters (e.g. 轉生就是劍) and playlist has an English title, promote English title
  if (cleaned && !/[a-zA-Z]{2,}/.test(cleaned) && secondaryTitleQuery) {
    const orig = cleaned;
    cleaned = seasonNumber && seasonNumber > 1 && !/season/i.test(secondaryTitleQuery)
      ? `${secondaryTitleQuery} Season ${seasonNumber}`
      : secondaryTitleQuery;
    secondaryTitleQuery = orig;
  }

  return {
    animeTitleQuery: cleaned.slice(0, 100),
    secondaryTitleQuery: secondaryTitleQuery ? secondaryTitleQuery.slice(0, 100) : null,
    seasonNumber,
    episodeNumber,
    episodePart,
    episodeSubtitle,
    language,
    subtitles,
    isOvaOrSpecialOrMovie,
  };
}

function normalizeTitleForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[⟪⟫《》【】\[\]()'"!?:;,.\-–—_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(query: string, candidate: string): number {
  const qNorm = normalizeTitleForCompare(query);
  const cNorm = normalizeTitleForCompare(candidate);
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 1.0;
  if (cNorm.includes(qNorm) || qNorm.includes(cNorm)) {
    const ratio = Math.min(qNorm.length, cNorm.length) / Math.max(qNorm.length, cNorm.length);
    return 0.72 + ratio * 0.25;
  }
  const qTokens = new Set(qNorm.split(' ').filter((w) => w.length > 1));
  const cTokens = new Set(cNorm.split(' ').filter((w) => w.length > 1));
  if (qTokens.size === 0 || cTokens.size === 0) return 0;
  let shared = 0;
  for (const t of qTokens) {
    if (cTokens.has(t)) shared++;
  }
  return shared / Math.max(qTokens.size, cTokens.size);
}

/**
 * Resolves the canonical Season 1 / Franchise Root AniList ID from a matched candidate's
 * PREQUEL relations when available, so Season 1 and Season 2 link seamlessly under one franchise.
 */
function resolveSeriesRootId(candidate: WatchAniListCandidate, allCandidates: WatchAniListCandidate[]): number {
  const byId = new Map(allCandidates.map((c) => [c.id, c]));
  let current: WatchAniListCandidate | undefined = candidate;
  const visited = new Set<number>([candidate.id]);

  // Walk up PREQUEL links inside fetched candidates (max 4 hops)
  for (let hop = 0; hop < 4 && current; hop++) {
    const prequel = current.relations.find((r) => r.relationType === 'PREQUEL');
    if (!prequel || visited.has(prequel.id)) break;
    visited.add(prequel.id);
    const parent = byId.get(prequel.id);
    if (!parent) {
      return prequel.id;
    }
    current = parent;
  }
  return current?.id ?? candidate.id;
}

function scoreCandidateDeterministically(
  parsed: ParsedDistributorVideoTitle,
  candidate: WatchAniListCandidate
): { score: number; matchedName: string; seasonAligned: boolean } {
  const names = [
    candidate.titleEnglish,
    candidate.titleRomaji,
    candidate.titleNative,
    ...candidate.synonyms,
  ].filter((n): n is string => Boolean(n && n.trim()));

  const queries = [parsed.animeTitleQuery, parsed.secondaryTitleQuery].filter(
    (q): q is string => Boolean(q && q.trim())
  );

  let bestScore = 0;
  let matchedName = candidate.displayTitle;
  for (const q of queries) {
    for (const name of names) {
      const s = tokenOverlapScore(q, name);
      if (s > bestScore) {
        bestScore = s;
        matchedName = name;
      }
    }
  }

  const format = (candidate.format || '').toUpperCase();
  if (
    !parsed.isOvaOrSpecialOrMovie &&
    (format === 'MOVIE' || format === 'SPECIAL' || format === 'OVA' || format === 'MUSIC')
  ) {
    bestScore -= 0.28;
  }

  // Check season number alignment against candidate title
  const combinedCandidateTitle = `${candidate.titleEnglish || ''} ${candidate.titleRomaji || ''}`.toLowerCase();
  const candSeasonMatch =
    combinedCandidateTitle.match(/season\s*(\d{1,2})/i) ||
    combinedCandidateTitle.match(/(\d{1,2})(?:nd|rd|th)\s+season/i) ||
    combinedCandidateTitle.match(/\b(?:ii)\b/i);
  const candSeasonNum = candSeasonMatch
    ? candSeasonMatch[0].toLowerCase() === 'ii'
      ? 2
      : Number(candSeasonMatch[1])
    : 1;

  let seasonAligned = true;
  if (parsed.seasonNumber !== null) {
    if (candSeasonNum === parsed.seasonNumber) {
      bestScore += 0.14;
      seasonAligned = true;
    } else {
      bestScore -= 0.35;
      seasonAligned = false;
    }
  } else if (candSeasonNum > 1) {
    if (parsed.episodeNumber !== null && parsed.episodeNumber <= 26) {
      bestScore -= 0.14;
    }
  }

  if (
    candidate.episodes &&
    parsed.episodeNumber !== null &&
    parsed.episodeNumber > candidate.episodes &&
    parsed.episodeNumber <= 26
  ) {
    bestScore -= 0.15;
  }

  return { score: bestScore, matchedName, seasonAligned };
}

/**
 * Matches a discovered official distributor YouTube video against AniList anime candidates,
 * combining deterministic title/season/episode/playlist analysis with Gemini AI (`gemini-4-hydrogen`)
 * structured disambiguation when `GEMINI_API_KEY` is configured.
 *
 * Strictly enforces HIGH / MEDIUM / LOW confidence levels and never fabricates AniList IDs.
 */
export async function matchDiscoveredVideoToAnime(input: {
  videoId: string;
  distributorName: string;
  title: string;
  description: string;
  publishedAt: string;
  playlistTitle?: string;
}): Promise<EpisodeMatchDecision> {
  const parsed = parseDistributorVideoTitle(input.title, input.description, input.playlistTitle || '');

  if (!parsed.animeTitleQuery || parsed.episodeNumber === null) {
    return {
      isFullEpisode: false,
      contentType: 'other',
      parsedAnimeQuery: parsed.animeTitleQuery || null,
      matchedAnilistId: null,
      matchedSeriesRootId: null,
      matchedAnimeTitle: null,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
      episodeTitle: null,
      language: parsed.language,
      subtitles: parsed.subtitles,
      confidence: 'low',
      reasoning: 'Could not extract both anime title and episode number from video title.',
      usedAi: false,
    };
  }

  // Fetch real AniList candidates (also try base query without Season N & secondary playlist query)
  const queryAttempts = [parsed.animeTitleQuery];
  if (/season\s*\d+|\d+(?:nd|rd|th)\s+season/i.test(parsed.animeTitleQuery)) {
    const baseQuery = parsed.animeTitleQuery
      .replace(/\s*(?:season\s*\d+|\d+(?:nd|rd|th)\s+season)\b/i, '')
      .trim();
    if (baseQuery && !queryAttempts.includes(baseQuery)) queryAttempts.push(baseQuery);
  }
  if (parsed.secondaryTitleQuery && !queryAttempts.includes(parsed.secondaryTitleQuery)) {
    queryAttempts.push(parsed.secondaryTitleQuery);
  }

  const candidateMap = new Map<number, WatchAniListCandidate>();
  for (const q of queryAttempts) {
    const found = await searchAniListCandidatesForWatch(q, 8);
    for (const c of found) {
      if (!candidateMap.has(c.id)) candidateMap.set(c.id, c);
    }
    if (candidateMap.size >= 8) break;
  }
  const candidates = Array.from(candidateMap.values());

  if (candidates.length === 0) {
    return {
      isFullEpisode: true,
      contentType: 'full_episode',
      parsedAnimeQuery: parsed.animeTitleQuery,
      matchedAnilistId: null,
      matchedSeriesRootId: null,
      matchedAnimeTitle: null,
      seasonNumber: parsed.seasonNumber ?? 1,
      episodeNumber: parsed.episodeNumber,
      episodeTitle: `Episode ${parsed.episodeNumber}${parsed.episodePart ?? ''}`,
      language: parsed.language,
      subtitles: parsed.subtitles,
      confidence: 'low',
      reasoning: `No AniList anime candidates found for "${parsed.animeTitleQuery}".`,
      usedAi: false,
    };
  }

  const candidateById = new Map(candidates.map((c) => [c.id, c]));

  const formatEpTitle = (epNum: number | null, customTitle?: string | null) => {
    const numLabel = `Episode ${epNum ?? parsed.episodeNumber}${parsed.episodePart ?? ''}`;
    const cleanCustom = customTitle?.trim();
    if (cleanCustom && !/^episode\s*\d+$/i.test(cleanCustom)) {
      return cleanCustom.slice(0, 140);
    }
    if (parsed.episodeSubtitle) {
      return parsed.episodeSubtitle.slice(0, 140);
    }
    return parsed.language !== 'Japanese' ? `${numLabel} (${parsed.language} Dub)` : numLabel;
  };

  // Try Gemini AI structured disambiguation when GEMINI_API_KEY is available
  const ai = getGeminiClient();
  if (ai) {
    try {
      const compactCandidates = candidates.slice(0, 10).map((c) => ({
        anilistId: c.id,
        english: c.titleEnglish,
        romaji: c.titleRomaji,
        native: c.titleNative,
        synonyms: c.synonyms.slice(0, 4),
        format: c.format,
        status: c.status,
        episodes: c.episodes,
        seasonYear: c.seasonYear,
        relations: c.relations.slice(0, 4),
      }));

      const prompt = [
        'You are the ANIKORA WATCH strict anime episode matching engine.',
        'Given an official anime distributor YouTube upload and a list of real AniList candidate entries, determine:',
        '1. Whether the video is a genuine full anime episode (NOT a trailer, preview, PV, recap, clip, highlight, short, OP/ED, or livestream).',
        '2. Which exact AniList candidate ID matches the exact anime AND exact season (distinguish Season 1, Season 2, Season 3, Season 4, OVAs, Specials, Movies, Remakes).',
        '3. The exact seasonNumber (integer >= 1), episodeNumber (integer >= 1), audio language (Hindi, English, Japanese, Tamil, Telugu, Other), and subtitles.',
        '4. Strict confidence rating:',
        '   - "high": Exact anime, exact season, exact episode number, and genuine full episode are unambiguously confirmed by the candidate list.',
        '   - "medium": Plausible match, or slight ambiguity in season/sequel/cumulative episode numbering — requires admin verification.',
        '   - "low": Uncertain, mismatched season/format, non-episode, or candidate not present in the provided list.',
        'CRITICAL RULE: matchedAnilistId MUST be either null or one of the exact anilistId numbers in the candidate list below. NEVER invent an ID.',
        '',
        `Distributor: ${input.distributorName}`,
        `YouTube Title: ${input.title}`,
        input.playlistTitle ? `Official Playlist Title: ${input.playlistTitle}` : '',
        `Upload Date: ${input.publishedAt}`,
        `Description Excerpt: ${input.description.slice(0, 450)}`,
        `Deterministic Parse Hint: ${JSON.stringify(parsed)}`,
        `AniList Candidates: ${JSON.stringify(compactCandidates)}`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: MATCHER_MODEL,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isFullEpisode: { type: Type.BOOLEAN },
              contentType: {
                type: Type.STRING,
                enum: [
                  'full_episode',
                  'trailer',
                  'pv',
                  'clip',
                  'recap',
                  'opening_ending',
                  'shorts',
                  'livestream',
                  'other',
                ],
              },
              matchedAnilistId: { type: Type.INTEGER, nullable: true },
              seasonNumber: { type: Type.INTEGER, nullable: true },
              episodeNumber: { type: Type.INTEGER, nullable: true },
              episodeTitle: { type: Type.STRING, nullable: true },
              language: {
                type: Type.STRING,
                enum: ['Hindi', 'English', 'Japanese', 'Tamil', 'Telugu', 'Other'],
              },
              subtitles: { type: Type.STRING },
              confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
              reasoning: { type: Type.STRING },
            },
            required: [
              'isFullEpisode',
              'contentType',
              'language',
              'subtitles',
              'confidence',
              'reasoning',
            ],
          },
        },
      });

      const rawText = response.text?.trim();
      if (rawText) {
        const parsedJson = JSON.parse(rawText) as {
          isFullEpisode?: boolean;
          contentType?: DiscoveredVideoContentType;
          matchedAnilistId?: number | null;
          seasonNumber?: number | null;
          episodeNumber?: number | null;
          episodeTitle?: string | null;
          language?: WatchLanguageOption;
          subtitles?: string;
          confidence?: 'high' | 'medium' | 'low';
          reasoning?: string;
        };

        const verifiedCandidate =
          typeof parsedJson.matchedAnilistId === 'number'
            ? candidateById.get(parsedJson.matchedAnilistId) ?? null
            : null;

        const safeConfidence: EpisodeMatchConfidence = !verifiedCandidate
          ? 'low'
          : parsedJson.isFullEpisode === false
            ? 'low'
            : parsedJson.confidence === 'high' || parsedJson.confidence === 'medium'
              ? parsedJson.confidence
              : 'low';

        const safeEpNum =
          typeof parsedJson.episodeNumber === 'number' && parsedJson.episodeNumber >= 0
            ? Math.floor(parsedJson.episodeNumber)
            : parsed.episodeNumber;
        const safeSeasonNum =
          typeof parsedJson.seasonNumber === 'number' && parsedJson.seasonNumber >= 1
            ? Math.floor(parsedJson.seasonNumber)
            : parsed.seasonNumber ?? 1;

        return {
          isFullEpisode: Boolean(parsedJson.isFullEpisode),
          contentType: parsedJson.contentType || 'full_episode',
          parsedAnimeQuery: parsed.animeTitleQuery,
          matchedAnilistId: verifiedCandidate?.id ?? null,
          matchedSeriesRootId: verifiedCandidate
            ? resolveSeriesRootId(verifiedCandidate, candidates)
            : null,
          matchedAnimeTitle: verifiedCandidate?.displayTitle ?? null,
          seasonNumber: safeSeasonNum,
          episodeNumber: safeEpNum,
          episodeTitle: formatEpTitle(safeEpNum, parsedJson.episodeTitle),
          language: parsedJson.language || parsed.language,
          subtitles: (parsedJson.subtitles || parsed.subtitles).slice(0, 80),
          confidence: safeConfidence,
          reasoning: (parsedJson.reasoning || 'Matched via Gemini AI + AniList verification.').slice(
            0,
            280
          ),
          usedAi: true,
        };
      }
    } catch {
      // Fall back safely to strict deterministic matcher below
    }
  }

  // Deterministic fallback matcher (never fabricates matches; strict thresholds)
  const scored = candidates
    .map((candidate) => ({
      candidate,
      ...scoreCandidateDeterministically(parsed, candidate),
    }))
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];
  const margin = top && second ? top.score - second.score : 1;

  let confidence: EpisodeMatchConfidence = 'low';
  let reasoning = 'Low title/season certainty — held in unresolved records.';

  if (
    top &&
    top.score >= 0.88 &&
    top.seasonAligned &&
    margin >= 0.12 &&
    !parsed.isOvaOrSpecialOrMovie
  ) {
    confidence = 'high';
    reasoning = `Strong exact AniList match (${Math.round(top.score * 100)}%) for "${top.candidate.displayTitle}" with aligned season & episode.`;
  } else if (top && top.score >= 0.62) {
    confidence = 'medium';
    reasoning = `Possible AniList match (${Math.round(top.score * 100)}%) for "${top.candidate.displayTitle}" — queued for admin verification.`;
  }

  const matchedCandidate = top && top.score >= 0.5 ? top.candidate : null;

  return {
    isFullEpisode: true,
    contentType: 'full_episode',
    parsedAnimeQuery: parsed.animeTitleQuery,
    matchedAnilistId: matchedCandidate?.id ?? null,
    matchedSeriesRootId: matchedCandidate ? resolveSeriesRootId(matchedCandidate, candidates) : null,
    matchedAnimeTitle: matchedCandidate?.displayTitle ?? null,
    seasonNumber: parsed.seasonNumber ?? 1,
    episodeNumber: parsed.episodeNumber,
    episodeTitle: formatEpTitle(parsed.episodeNumber),
    language: parsed.language,
    subtitles: parsed.subtitles,
    confidence,
    reasoning,
    usedAi: false,
  };
}
