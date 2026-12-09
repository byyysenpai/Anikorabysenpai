import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  History,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Send,
  Swords,
  ThumbsUp,
  Trophy,
  Vote,
  X,
} from 'lucide-react';
import { AnimeArtwork, UserAvatar } from '../components/AnimeArtwork';
import { EmptyState, ErrorState, ListRowSkeleton } from '../components/StateViews';
import { useAniverse } from '../context/AniverseContext';
import { fetchArenaLiveCatalog, searchAniListCharacters } from '../services/anilistApi';
import { AnimeCharacterSummary, AnimeMedia, getDisplayTitle } from '../types/anime';
import { ArenaBattle, ArenaPoll, BattleComment } from '../types/user';

type ArenaTab = 'active' | 'history' | 'polls';

const POLL_OPTION_BARS = [
  'bg-gradient-to-r from-cyan-500/30 to-sky-400/20',
  'bg-gradient-to-r from-pink-500/30 to-rose-400/20',
  'bg-gradient-to-r from-amber-500/30 to-orange-400/20',
  'bg-gradient-to-r from-emerald-500/30 to-teal-400/20',
];

const POLL_OPTION_BORDER = [
  'border-cyan-400/70',
  'border-pink-400/70',
  'border-amber-400/70',
  'border-emerald-400/70',
];

export const ArenaPage: React.FC = () => {
  const {
    state,
    contentFilter,
    voteInBattle,
    createBattle,
    addBattleComment,
    toggleLikeBattleComment,
    voteInPoll,
    openAnimeDetail,
  } = useAniverse();

  const [tab, setTab] = useState<ArenaTab>('active');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [roster, setRoster] = useState<AnimeCharacterSummary[]>([]);
  const [airingAnime, setAiringAnime] = useState<AnimeMedia[]>([]);
  const [topAnime, setTopAnime] = useState<AnimeMedia[]>([]);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);

  // Matchup builder state with live AniList character search
  const [fighterA, setFighterA] = useState<AnimeCharacterSummary | null>(null);
  const [fighterB, setFighterB] = useState<AnimeCharacterSummary | null>(null);
  const [charSearch, setCharSearch] = useState('');
  const [charResults, setCharResults] = useState<AnimeCharacterSummary[]>([]);
  const [searchingChars, setSearchingChars] = useState(false);
  const [pickingSlot, setPickingSlot] = useState<'A' | 'B'>('A');
  const [matchTitle, setMatchTitle] = useState('');
  const [matchScenario, setMatchScenario] = useState('');
  const [matchCategory, setMatchCategory] = useState<ArenaBattle['category']>('Power Clash');
  const [formError, setFormError] = useState<string | null>(null);

  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentStances, setCommentStances] = useState<Record<string, BattleComment['stance']>>({});

  const loadArenaData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchArenaLiveCatalog(contentFilter);
      setRoster(data.characters);
      setAiringAnime(data.airingAnime);
      setTopAnime(data.topAnime);
      if (data.characters.length >= 2) {
        setFighterA((prev) => prev ?? data.characters[0]);
        setFighterB((prev) => prev ?? data.characters[1]);
      }
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load Arena roster from AniList.');
    } finally {
      setLoading(false);
    }
  }, [contentFilter]);

  useEffect(() => {
    loadArenaData();
  }, [loadArenaData]);

  // Live debounced AniList character search for Matchup Builder
  useEffect(() => {
    if (!showCreateModal) return;
    const q = charSearch.trim();
    if (!q) {
      setCharResults(roster.slice(0, 8));
      setSearchingChars(false);
      return;
    }

    const controller = new AbortController();
    setSearchingChars(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchAniListCharacters(q, controller.signal);
        setCharResults(res);
      } catch {
        // Ignore aborted or transient search errors
      } finally {
        if (!controller.signal.aborted) setSearchingChars(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [charSearch, showCreateModal, roster]);

  // Build real AniList character battles dynamically from live AniList favourites
  const liveActiveBattles: ArenaBattle[] = useMemo(() => {
    const generated: ArenaBattle[] = [];
    if (roster.length >= 6) {
      const pairings: [number, number, string, string, ArenaBattle['category']][] = [
        [
          0,
          1,
          `${roster[0].name.full} vs. ${roster[1].name.full}`,
          'Neutral arena with full abilities unlocked. Based on feats, tactics, and resolve—who wins in a head-to-head clash?',
          'Power Clash',
        ],
        [
          2,
          3,
          `${roster[2].name.full} vs. ${roster[3].name.full}`,
          'High-stakes tactical showdown where preparation, composure, and signature mastery decide the outcome.',
          'Tactical Duel',
        ],
        [
          4,
          5,
          `${roster[4].name.full} vs. ${roster[5].name.full}`,
          'Which iconic anime character leaves the stronger emotional and narrative impact across their series?',
          'Character Writing',
        ],
      ];

      pairings.forEach(([idxA, idxB, title, scenario, category]) => {
        const a = roster[idxA];
        const b = roster[idxB];
        const battleId = `live-${a.id}-vs-${b.id}`;
        const extra = state.battleExtraVotes[battleId] ?? { a: 0, b: 0 };
        generated.push({
          id: battleId,
          title,
          scenario,
          category,
          characterA: a,
          characterB: b,
          votesA: Math.max(0, Math.round((a.favourites ?? 1000) / 120) + extra.a),
          votesB: Math.max(0, Math.round((b.favourites ?? 1000) / 120) + extra.b),
          status: 'Active',
          createdBy: 'ANIKORA Arena',
          createdAt: 'Live Matchup',
          endsAtLabel: 'Open for Voting',
        });
      });
    }

    const withDeltasUserBattles = state.userBattles.map((ub) => {
      const extra = state.battleExtraVotes[ub.id] ?? { a: 0, b: 0 };
      return {
        ...ub,
        votesA: Math.max(0, ub.votesA + extra.a),
        votesB: Math.max(0, ub.votesB + extra.b),
      };
    });

    return [...withDeltasUserBattles, ...generated];
  }, [roster, state.userBattles, state.battleExtraVotes]);

  const historyBattles: ArenaBattle[] = useMemo(() => {
    if (roster.length < 10) return [];
    const pairs: [number, number][] = [
      [6, 7],
      [8, 9],
    ];
    return pairs.map(([i, j]) => {
      const a = roster[i];
      const b = roster[j];
      const votesA = Math.round((a.favourites ?? 1000) / 80);
      const votesB = Math.round((b.favourites ?? 1000) / 80);
      const winner = votesA >= votesB ? a : b;
      return {
        id: `hist-${a.id}-vs-${b.id}`,
        title: `${a.name.full} vs. ${b.name.full}`,
        scenario: 'Concluded community bracket matchup between two fan-favorite anime icons.',
        category: 'Fan Favorite',
        characterA: a,
        characterB: b,
        votesA,
        votesB,
        status: 'Completed',
        createdBy: 'ANIKORA Arena',
        createdAt: 'Previous Round',
        endsAtLabel: 'Concluded',
        winnerCharacterId: winner.id,
        verdictSummary: `${winner.name.full} (${winner.animeTitle}) took the community decision based on AniList popularity and fan votes.`,
      };
    });
  }, [roster]);

  const livePolls: ArenaPoll[] = useMemo(() => {
    const polls: ArenaPoll[] = [];
    if (airingAnime.length >= 2) {
      const pollId = 'poll-live-airing';
      const deltas = state.pollExtraVotes[pollId] ?? {};
      polls.push({
        id: pollId,
        question: 'Best Currently Airing Anime',
        description: 'Vote for the live airing series delivering the strongest weekly episodes.',
        category: 'Live Seasonal Poll',
        closesLabel: 'Open',
        options: airingAnime.map((anime) => {
          const optId = `opt-${anime.id}`;
          const base = Math.max(25, Math.round(anime.popularity / 600));
          return {
            id: optId,
            label: getDisplayTitle(anime.title),
            animeId: anime.id,
            votes: Math.max(0, base + (deltas[optId] ?? 0)),
          };
        }),
      });
    }

    if (topAnime.length >= 2) {
      const pollId = 'poll-live-alltime';
      const deltas = state.pollExtraVotes[pollId] ?? {};
      polls.push({
        id: pollId,
        question: 'Greatest Top-Rated Anime Showdown',
        description: 'Among AniList’s highest-rated series, which masterpiece takes your crown?',
        category: 'Hall of Fame',
        closesLabel: 'Open',
        options: topAnime.map((anime) => {
          const optId = `opt-${anime.id}`;
          const base = Math.max(40, Math.round(anime.favourites / 450));
          return {
            id: optId,
            label: getDisplayTitle(anime.title),
            animeId: anime.id,
            votes: Math.max(0, base + (deltas[optId] ?? 0)),
          };
        }),
      });
    }

    return polls;
  }, [airingAnime, topAnime, state.pollExtraVotes]);

  const handleSubmitMatchup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fighterA || !fighterB) {
      setFormError('Select both contenders from the AniList character search.');
      return;
    }
    if (fighterA.id === fighterB.id) {
      setFormError('Choose two different anime characters for a versus matchup.');
      return;
    }
    if (!matchTitle.trim() || !matchScenario.trim()) {
      setFormError('Please provide both a battle title and arena scenario.');
      return;
    }

    createBattle({
      title: matchTitle,
      scenario: matchScenario,
      category: matchCategory,
      characterA: fighterA,
      characterB: fighterB,
    });

    setMatchTitle('');
    setMatchScenario('');
    setFormError(null);
    setShowCreateModal(false);
    setTab('active');
  };

  const handlePostBattleComment = (e: React.FormEvent, battleId: string) => {
    e.preventDefault();
    const draft = (commentDrafts[battleId] ?? '').trim();
    if (!draft) return;
    addBattleComment(battleId, draft, commentStances[battleId] ?? 'Neutral');
    setCommentDrafts((prev) => ({ ...prev, [battleId]: '' }));
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-orange-400 via-rose-400 to-amber-200 bg-clip-text text-transparent">
            Anime Arena
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Vote in real anime character matchups powered by AniList, submit custom versus battles, and vote in seasonal polls.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateModal((prev) => !prev)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-orange-500 via-red-500 to-rose-500 hover:from-orange-400 hover:via-red-400 hover:to-rose-400 text-sm font-bold text-white transition-all shadow-lg shadow-orange-500/25 whitespace-nowrap shrink-0"
        >
          {showCreateModal ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showCreateModal ? 'Close Builder' : 'Submit Matchup'}
        </button>
      </div>

      {/* Submit Matchup Panel with Live AniList Character Search */}
      {showCreateModal && (
        <form
          onSubmit={handleSubmitMatchup}
          className="rounded-2xl border border-orange-400/35 bg-gradient-to-br from-[#22161E] via-[#151A2C] to-[#112030] p-6 space-y-5 shadow-2xl"
        >
          <div>
            <h2 className="text-lg font-bold text-white">Create a Versus Matchup</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Search any real anime character from AniList to place in the Red or Blue corner.
            </p>
          </div>

          {formError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs font-medium text-rose-200">
              {formError}
            </div>
          )}

          {/* Selected Fighters Preview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setPickingSlot('A')}
              className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                pickingSlot === 'A'
                  ? 'border-orange-400 bg-orange-500/15'
                  : 'border-slate-400/20 bg-[#0B1220]'
              }`}
            >
              <div className="w-12 h-14 rounded-lg overflow-hidden shrink-0 border border-orange-400/40">
                {fighterA && (
                  <AnimeArtwork
                    src={fighterA.image.medium || fighterA.image.large}
                    alt={fighterA.name.full}
                    title={fighterA.name.full}
                    className="w-full h-full"
                  />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-orange-300">
                  Red Corner {pickingSlot === 'A' ? '(Selecting)' : '(Click to change)'}
                </div>
                <div className="text-sm font-bold text-white truncate">
                  {fighterA?.name.full ?? 'Choose Fighter A'}
                </div>
                <div className="text-xs text-slate-400 truncate">{fighterA?.animeTitle}</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setPickingSlot('B')}
              className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                pickingSlot === 'B'
                  ? 'border-cyan-400 bg-cyan-500/15'
                  : 'border-slate-400/20 bg-[#0B1220]'
              }`}
            >
              <div className="w-12 h-14 rounded-lg overflow-hidden shrink-0 border border-cyan-400/40">
                {fighterB && (
                  <AnimeArtwork
                    src={fighterB.image.medium || fighterB.image.large}
                    alt={fighterB.name.full}
                    title={fighterB.name.full}
                    className="w-full h-full"
                  />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-cyan-300">
                  Blue Corner {pickingSlot === 'B' ? '(Selecting)' : '(Click to change)'}
                </div>
                <div className="text-sm font-bold text-white truncate">
                  {fighterB?.name.full ?? 'Choose Fighter B'}
                </div>
                <div className="text-xs text-slate-400 truncate">{fighterB?.animeTitle}</div>
              </div>
            </button>
          </div>

          {/* Live AniList Character Search */}
          <div className="space-y-2.5">
            <div className="relative">
              {searchingChars ? (
                <Loader2 className="w-4 h-4 text-cyan-300 animate-spin absolute left-3.5 top-1/2 -translate-y-1/2" />
              ) : (
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              )}
              <input
                type="search"
                value={charSearch}
                onChange={(e) => setCharSearch(e.target.value)}
                placeholder={`Search AniList characters for ${pickingSlot === 'A' ? 'Red Corner' : 'Blue Corner'} (e.g. Levi, Gojo, Luffy, Frieren)...`}
                className="w-full h-10 pl-10 pr-3.5 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400"
              />
            </div>

            {charResults.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
                {charResults.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      if (pickingSlot === 'A') {
                        setFighterA(c);
                        setPickingSlot('B');
                      } else {
                        setFighterB(c);
                      }
                      setFormError(null);
                    }}
                    className="p-2 rounded-xl bg-[#0D1424] hover:bg-[#17243D] border border-slate-400/15 flex items-center gap-2 text-left transition-colors"
                  >
                    <div className="w-8 h-10 rounded overflow-hidden shrink-0">
                      <AnimeArtwork
                        src={c.image.medium || c.image.large}
                        alt={c.name.full}
                        title={c.name.full}
                        className="w-full h-full"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{c.name.full}</div>
                      <div className="text-[10px] text-slate-400 truncate">{c.animeTitle}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="match-title" className="block text-xs font-semibold text-slate-300">
                Battle Title
              </label>
              <input
                id="match-title"
                type="text"
                required
                value={matchTitle}
                onChange={(e) => setMatchTitle(e.target.value)}
                placeholder="e.g., Ultimate Swordsman Clash"
                className="w-full h-10 px-3.5 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-orange-400"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="match-category" className="block text-xs font-semibold text-amber-300">
                Category
              </label>
              <select
                id="match-category"
                value={matchCategory}
                onChange={(e) => setMatchCategory(e.target.value as ArenaBattle['category'])}
                className="w-full h-10 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 focus:border-amber-400"
              >
                <option value="Power Clash">Power Clash</option>
                <option value="Tactical Duel">Tactical Duel</option>
                <option value="Character Writing">Character Writing</option>
                <option value="Fan Favorite">Fan Favorite</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="match-scenario" className="block text-xs font-semibold text-slate-300">
              Arena Conditions & Scenario
            </label>
            <textarea
              id="match-scenario"
              rows={2}
              required
              value={matchScenario}
              onChange={(e) => setMatchScenario(e.target.value)}
              placeholder="Describe terrain, prep time, or constraints..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-orange-400"
            />
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowCreateModal(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-400 hover:to-rose-400 text-xs font-bold text-white shadow-md"
            >
              Publish Battle
            </button>
          </div>
        </form>
      )}

      {/* Segmented Arena Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121A2B] border border-slate-400/15 w-fit max-w-full overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('active')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
            tab === 'active'
              ? 'bg-gradient-to-r from-orange-500 to-rose-500 text-white shadow-md shadow-orange-500/25'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Swords className="w-3.5 h-3.5" />
          Active Battles ({liveActiveBattles.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
            tab === 'history'
              ? 'bg-gradient-to-r from-amber-400 to-yellow-400 text-slate-950 shadow-md shadow-amber-500/25'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Battle History ({historyBattles.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('polls')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
            tab === 'polls'
              ? 'bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 shadow-md shadow-cyan-500/25'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Vote className="w-3.5 h-3.5" />
          Popularity Polls ({livePolls.length})
        </button>
      </div>

      {/* Loading / Error Handling */}
      {loading ? (
        <ListRowSkeleton count={3} />
      ) : error ? (
        <ErrorState message={error} onRetry={loadArenaData} />
      ) : (
        <>
          {/* TAB 1: Active Character Battles */}
          {tab === 'active' && (
            <div className="space-y-6">
              {liveActiveBattles.length === 0 ? (
                <EmptyState
                  title="No active battles available"
                  description="Create your own matchup using any real anime characters from AniList."
                  actionLabel="Submit Matchup"
                  onAction={() => setShowCreateModal(true)}
                />
              ) : (
                liveActiveBattles.map((battle) => {
                  const totalVotes = battle.votesA + battle.votesB;
                  const pctA = totalVotes > 0 ? Math.round((battle.votesA / totalVotes) * 100) : 50;
                  const pctB = 100 - pctA;
                  const myVote = state.battleVotes[battle.id]?.votedForCharacterId;
                  const comments = state.battleComments.filter((c) => c.battleId === battle.id);
                  const threadOpen = expandedThreadId === battle.id;

                  return (
                    <article
                      key={battle.id}
                      className="rounded-2xl border border-slate-300/15 bg-gradient-to-r from-[#1D1520] via-[#131B2D] to-[#10202F] overflow-hidden shadow-2xl shadow-black/30"
                    >
                      <div className="p-6 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                          <span>
                            <span className="text-orange-300 font-semibold">{battle.category}</span>{' '}
                            · {battle.createdBy} · {battle.createdAt}
                          </span>
                          <span className="font-mono text-cyan-200 tabular-nums">
                            {totalVotes.toLocaleString()} total votes · {battle.endsAtLabel}
                          </span>
                        </div>

                        <div className="space-y-1.5">
                          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
                            {battle.title}
                          </h2>
                          <p className="text-sm text-slate-300 max-w-3xl">{battle.scenario}</p>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-[1fr_56px_1fr] gap-4 items-stretch">
                          {[
                            {
                              char: battle.characterA,
                              votes: battle.votesA,
                              pct: pctA,
                              side: 'A' as const,
                            },
                            {
                              char: battle.characterB,
                              votes: battle.votesB,
                              pct: pctB,
                              side: 'B' as const,
                            },
                          ].map((item, idx) => {
                            const isPicked = myVote === item.char.id;
                            const isRedCorner = item.side === 'A';

                            return (
                              <React.Fragment key={`${battle.id}-${item.char.id}-${idx}`}>
                                <div
                                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 transition-all ${
                                    isRedCorner
                                      ? isPicked
                                        ? 'bg-gradient-to-br from-orange-500/20 to-rose-500/12 border-orange-400/75 shadow-lg shadow-orange-500/15'
                                        : 'bg-[#1A1726]/90 border-orange-400/20 hover:border-orange-400/45'
                                      : isPicked
                                        ? 'bg-gradient-to-br from-cyan-500/20 to-blue-500/12 border-cyan-400/75 shadow-lg shadow-cyan-500/15'
                                        : 'bg-[#121F32]/90 border-cyan-400/20 hover:border-cyan-400/45'
                                  }`}
                                >
                                  <div className="flex items-start gap-4">
                                    <div
                                      className={`w-20 h-24 rounded-xl overflow-hidden shrink-0 border-2 ${
                                        isRedCorner ? 'border-orange-400/45' : 'border-cyan-400/45'
                                      }`}
                                    >
                                      <AnimeArtwork
                                        src={item.char.image.large || item.char.image.medium}
                                        alt={item.char.name.full}
                                        title={item.char.name.full}
                                        className="w-full h-full"
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <h3 className="font-display text-lg font-extrabold text-white truncate">
                                        {item.char.name.full}
                                      </h3>
                                      {item.char.name.native && (
                                        <div className="text-xs text-slate-400 truncate">
                                          {item.char.name.native}
                                        </div>
                                      )}
                                      {item.char.animeId ? (
                                        <button
                                          type="button"
                                          onClick={() => openAnimeDetail(item.char.animeId!)}
                                          className="text-xs font-semibold text-cyan-300 hover:text-cyan-200 transition-colors truncate block"
                                        >
                                          {item.char.animeTitle}
                                        </button>
                                      ) : (
                                        <div className="text-xs text-slate-400 truncate">
                                          {item.char.animeTitle}
                                        </div>
                                      )}
                                      {item.char.favourites !== undefined && (
                                        <div className="pt-1 font-mono text-xs text-amber-300 tabular-nums">
                                          {item.char.favourites.toLocaleString()} AniList favorites
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-400/12">
                                    <div className="font-mono text-xs text-slate-300 tabular-nums">
                                      <span
                                        className={`text-base font-extrabold ${
                                          isRedCorner ? 'text-orange-300' : 'text-cyan-300'
                                        }`}
                                      >
                                        {item.pct}%
                                      </span>{' '}
                                      · {item.votes.toLocaleString()} votes
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => voteInBattle(battle, item.char.id)}
                                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                                        isRedCorner
                                          ? isPicked
                                            ? 'bg-gradient-to-r from-orange-500 to-rose-500 text-white shadow-md shadow-orange-500/25'
                                            : 'bg-orange-500/20 hover:bg-orange-500 text-orange-100 hover:text-white border border-orange-400/40'
                                          : isPicked
                                            ? 'bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 shadow-md shadow-cyan-500/25'
                                            : 'bg-cyan-500/20 hover:bg-cyan-400 text-cyan-100 hover:text-slate-950 border border-cyan-400/40'
                                      }`}
                                    >
                                      {isPicked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                                      {isPicked
                                        ? 'Your Pick'
                                        : `Vote ${item.char.name.full.split(' ')[0]}`}
                                    </button>
                                  </div>
                                </div>

                                {idx === 0 && (
                                  <div className="flex items-center justify-center">
                                    <span className="w-11 h-11 rounded-full border-2 border-white/25 bg-gradient-to-br from-orange-500 via-rose-500 to-cyan-500 flex items-center justify-center font-display text-xs font-extrabold text-white shadow-lg shadow-rose-500/25">
                                      VS
                                    </span>
                                  </div>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>

                        <div className="space-y-2">
                          <div className="h-3 w-full rounded-full bg-[#0A101E] overflow-hidden flex gap-0.5 p-0.5 border border-slate-400/15">
                            <div
                              className="h-full bg-gradient-to-r from-orange-500 via-red-500 to-rose-500 transition-all duration-300 rounded-l-full"
                              style={{ width: `${pctA}%` }}
                            />
                            <div
                              className="h-full bg-gradient-to-r from-sky-400 via-cyan-400 to-teal-300 transition-all duration-300 rounded-r-full"
                              style={{ width: `${pctB}%` }}
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                            <span>
                              {myVote
                                ? `You voted for ${state.battleVotes[battle.id]?.votedForCharacterName}.`
                                : 'Select a character above to cast your vote.'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setExpandedThreadId(threadOpen ? null : battle.id)}
                              className="inline-flex items-center gap-1.5 font-semibold text-amber-300 hover:text-amber-200 whitespace-nowrap"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              {threadOpen ? 'Hide' : 'Discussion'} ({comments.length})
                            </button>
                          </div>
                        </div>
                      </div>

                      {threadOpen && (
                        <div className="border-t border-slate-400/15 bg-[#0D1322] p-5 space-y-4">
                          <form
                            onSubmit={(e) => handlePostBattleComment(e, battle.id)}
                            className="flex flex-col sm:flex-row gap-2.5"
                          >
                            <select
                              aria-label="Choose discussion stance"
                              value={commentStances[battle.id] ?? 'Neutral'}
                              onChange={(e) =>
                                setCommentStances((prev) => ({
                                  ...prev,
                                  [battle.id]: e.target.value as BattleComment['stance'],
                                }))
                              }
                              className="h-10 px-3 rounded-xl bg-[#141E33] border border-slate-400/20 text-xs font-medium text-slate-100 shrink-0"
                            >
                              <option value="Neutral">Neutral Take</option>
                              <option value="A">
                                Backing {battle.characterA.name.full.split(' ')[0]}
                              </option>
                              <option value="B">
                                Backing {battle.characterB.name.full.split(' ')[0]}
                              </option>
                            </select>
                            <input
                              type="text"
                              value={commentDrafts[battle.id] ?? ''}
                              onChange={(e) =>
                                setCommentDrafts((prev) => ({
                                  ...prev,
                                  [battle.id]: e.target.value,
                                }))
                              }
                              placeholder="Make your case for who wins and why..."
                              className="flex-1 h-10 px-3.5 rounded-xl bg-[#141E33] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400"
                            />
                            <button
                              type="submit"
                              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-400 hover:to-rose-400 text-xs font-bold text-white whitespace-nowrap"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Post Take
                            </button>
                          </form>

                          {comments.length === 0 ? (
                            <p className="text-xs text-slate-400 py-2">
                              No arguments posted yet. Start the debate above.
                            </p>
                          ) : (
                            <div className="space-y-3">
                              {comments.map((comment) => {
                                const stanceLabel =
                                  comment.stance === 'A'
                                    ? `Backing ${battle.characterA.name.full.split(' ')[0]}`
                                    : comment.stance === 'B'
                                      ? `Backing ${battle.characterB.name.full.split(' ')[0]}`
                                      : 'Neutral';
                                const stanceColor =
                                  comment.stance === 'A'
                                    ? 'text-orange-300'
                                    : comment.stance === 'B'
                                      ? 'text-cyan-300'
                                      : 'text-slate-400';

                                return (
                                  <div
                                    key={comment.id}
                                    className="rounded-xl bg-[#131C2F] border border-slate-400/12 p-3.5 flex items-start gap-3"
                                  >
                                    <UserAvatar
                                      avatarId={comment.authorAvatarId}
                                      username={comment.authorName}
                                      size="sm"
                                    />
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                        <span className="font-semibold text-white">
                                          {comment.authorName}
                                        </span>
                                        <span className={`font-semibold ${stanceColor}`}>
                                          · {stanceLabel}
                                        </span>
                                        <span className="text-slate-400">
                                          · {comment.createdAt}
                                        </span>
                                      </div>
                                      <p className="text-sm text-slate-200 leading-relaxed">
                                        {comment.content}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => toggleLikeBattleComment(comment.id)}
                                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold tabular-nums shrink-0 ${
                                        comment.likedByMe
                                          ? 'text-pink-200 bg-pink-500/20'
                                          : 'text-slate-400 hover:text-white'
                                      }`}
                                    >
                                      <ThumbsUp className="w-3.5 h-3.5" />
                                      {comment.likes}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: Battle History */}
          {tab === 'history' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {historyBattles.map((battle) => {
                const total = battle.votesA + battle.votesB;
                const pctA = total > 0 ? Math.round((battle.votesA / total) * 100) : 50;
                const pctB = 100 - pctA;
                const winner =
                  battle.winnerCharacterId === battle.characterA.id
                    ? battle.characterA
                    : battle.characterB;

                return (
                  <div
                    key={battle.id}
                    className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#1C1B2B] to-[#11192A] p-5 space-y-4 shadow-xl shadow-black/20"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>
                        <span className="text-amber-300 font-semibold">{battle.category}</span> ·{' '}
                        {battle.createdAt}
                      </span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {total.toLocaleString()} votes
                      </span>
                    </div>

                    <h3 className="font-display text-lg font-bold text-white">{battle.title}</h3>

                    <div className="flex items-center gap-2 text-sm text-amber-300 font-bold">
                      <Trophy className="w-4 h-4 shrink-0 text-amber-400" />
                      Winner: {winner.name.full} (
                      {winner.id === battle.characterA.id ? pctA : pctB}%)
                    </div>

                    <div className="space-y-1.5 font-mono text-xs tabular-nums">
                      <div className="flex justify-between font-semibold">
                        <span className="text-orange-300">
                          {battle.characterA.name.full} · {pctA}%
                        </span>
                        <span className="text-cyan-300">
                          {pctB}% · {battle.characterB.name.full}
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-[#0A101E] overflow-hidden flex gap-0.5">
                        <div
                          className="h-full bg-gradient-to-r from-orange-500 to-amber-400"
                          style={{ width: `${pctA}%` }}
                        />
                        <div
                          className="h-full bg-gradient-to-r from-sky-400 to-cyan-400"
                          style={{ width: `${pctB}%` }}
                        />
                      </div>
                    </div>

                    {battle.verdictSummary && (
                      <p className="text-sm text-slate-300 leading-relaxed">
                        {battle.verdictSummary}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 3: Popularity Polls from Real AniList Airing & Top Anime */}
          {tab === 'polls' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {livePolls.map((poll) => {
                const totalVotes = poll.options.reduce((sum, opt) => sum + opt.votes, 0);
                const myOptionId = state.pollVotes[poll.id];

                return (
                  <div
                    key={poll.id}
                    className="rounded-2xl border border-cyan-400/20 bg-gradient-to-b from-[#131F33] to-[#101829] p-6 space-y-5 shadow-xl shadow-black/25"
                  >
                    <div className="space-y-1">
                      <div className="text-xs text-cyan-300 font-semibold">
                        {poll.category} ·{' '}
                        <span className="font-mono text-slate-300 tabular-nums">
                          {totalVotes.toLocaleString()} votes
                        </span>
                      </div>
                      <h2 className="text-xl font-extrabold text-white">{poll.question}</h2>
                      <p className="text-sm text-slate-300">{poll.description}</p>
                    </div>

                    <div className="space-y-2.5">
                      {poll.options.map((option, idx) => {
                        const pct =
                          totalVotes > 0 ? Math.round((option.votes / totalVotes) * 100) : 0;
                        const isSelected = myOptionId === option.id;
                        const barClass = POLL_OPTION_BARS[idx % POLL_OPTION_BARS.length];
                        const selectedBorder = POLL_OPTION_BORDER[idx % POLL_OPTION_BORDER.length];

                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => voteInPoll(poll.id, option.id)}
                            className={`w-full text-left relative overflow-hidden rounded-xl border p-3.5 transition-all ${
                              isSelected
                                ? `${selectedBorder} bg-[#182640] shadow-md`
                                : 'border-slate-400/15 bg-[#0E1626] hover:border-slate-300/35'
                            }`}
                          >
                            <div
                              className={`absolute inset-y-0 left-0 transition-all duration-300 ${barClass}`}
                              style={{ width: `${pct}%` }}
                            />
                            <div className="relative z-10 flex items-center justify-between gap-3">
                              <span className="text-sm font-semibold text-white flex items-center gap-2 min-w-0">
                                {isSelected && (
                                  <Check className="w-4 h-4 text-emerald-400 shrink-0 stroke-[2.5]" />
                                )}
                                <span className="truncate">{option.label}</span>
                              </span>
                              <span className="font-mono text-xs font-bold text-slate-100 tabular-nums shrink-0">
                                {pct}% ({option.votes.toLocaleString()})
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
