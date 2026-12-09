import React, { useEffect, useMemo, useState } from 'react';
import {
  Loader2,
  MessageSquare,
  Plus,
  Scale,
  Search,
  Send,
  Star,
  ThumbsUp,
  X,
} from 'lucide-react';
import { UserAvatar } from '../components/AnimeArtwork';
import { EmptyState } from '../components/StateViews';
import { useAniverse } from '../context/AniverseContext';
import { intelligentAnimeSearch } from '../services/fuzzySearchService';
import { AnimeMedia, getDisplayTitle } from '../types/anime';
import { CommunityPostType } from '../types/user';

type CommunityFilter = 'All' | CommunityPostType;
type SortMode = 'trending' | 'recent' | 'liked';

const FILTER_TAB_ACTIVE: Record<CommunityFilter, string> = {
  All: 'bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white shadow-md shadow-pink-500/25',
  Review:
    'bg-gradient-to-r from-amber-400 to-orange-400 text-slate-950 shadow-md shadow-amber-500/25',
  Discussion:
    'bg-gradient-to-r from-cyan-400 to-teal-400 text-slate-950 shadow-md shadow-cyan-500/25',
  Debate: 'bg-gradient-to-r from-rose-500 to-pink-500 text-white shadow-md shadow-rose-500/25',
};

const POST_CARD_STYLE: Record<
  CommunityPostType,
  { border: string; typeText: string; surface: string }
> = {
  Review: {
    border: 'border-amber-400/20 hover:border-amber-400/35',
    typeText: 'text-amber-300',
    surface: 'from-[#1B1A2B] to-[#121A2B]',
  },
  Discussion: {
    border: 'border-cyan-400/20 hover:border-cyan-400/35',
    typeText: 'text-cyan-300',
    surface: 'from-[#11202F] to-[#121A2B]',
  },
  Debate: {
    border: 'border-pink-400/25 hover:border-pink-400/45',
    typeText: 'text-pink-300',
    surface: 'from-[#20162B] to-[#121A2B]',
  },
};

export const CommunityPage: React.FC = () => {
  const {
    state,
    contentFilter,
    openAnimeDetail,
    createPost,
    toggleLikePost,
    addCommentToPost,
    toggleLikeComment,
  } = useAniverse();

  const [filterType, setFilterType] = useState<CommunityFilter>('All');
  const [sortMode, setSortMode] = useState<SortMode>('trending');
  const [searchQuery, setSearchQuery] = useState('');
  const [showComposer, setShowComposer] = useState(false);
  const [expandedComments, setExpandedComments] = useState<Record<string, boolean>>({
    'post-debate-format': true,
  });
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});

  // Composer form state with live AniList anime linker
  const [postType, setPostType] = useState<CommunityPostType>('Discussion');
  const [postTitle, setPostTitle] = useState('');
  const [postContent, setPostContent] = useState('');
  const [linkedAnime, setLinkedAnime] = useState<AnimeMedia | null>(null);
  const [animeQuery, setAnimeQuery] = useState('');
  const [animeSuggestions, setAnimeSuggestions] = useState<AnimeMedia[]>([]);
  const [searchingAnime, setSearchingAnime] = useState(false);
  const [reviewScore, setReviewScore] = useState(9);
  const [sideA, setSideA] = useState('');
  const [sideB, setSideB] = useState('');

  useEffect(() => {
    if (!showComposer) return;
    const trimmed = animeQuery.trim();
    if (!trimmed) {
      setAnimeSuggestions([]);
      setSearchingAnime(false);
      return;
    }

    const controller = new AbortController();
    setSearchingAnime(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await intelligentAnimeSearch({
          query: trimmed,
          contentFilter,
          limit: 5,
          signal: controller.signal,
        });
        setAnimeSuggestions(res.matches.map((m) => m.anime));
      } catch {
        // Ignore transient search errors
      } finally {
        if (!controller.signal.aborted) setSearchingAnime(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [animeQuery, showComposer, contentFilter]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matches = state.posts.filter((post) => {
      if (filterType !== 'All' && post.type !== filterType) return false;
      if (q) {
        const found =
          post.title.toLowerCase().includes(q) ||
          post.content.toLowerCase().includes(q) ||
          post.authorName.toLowerCase().includes(q) ||
          (post.animeTitle ?? '').toLowerCase().includes(q);
        if (!found) return false;
      }
      return true;
    });

    return [...matches].sort((a, b) => {
      if (sortMode === 'liked') return b.likes - a.likes;
      if (sortMode === 'recent') return 0;
      return b.likes + b.comments.length * 10 - (a.likes + a.comments.length * 10);
    });
  }, [state.posts, filterType, searchQuery, sortMode]);

  const handlePublishPost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!postTitle.trim() || !postContent.trim()) return;

    createPost({
      type: postType,
      title: postTitle,
      content: postContent,
      animeId: linkedAnime?.id,
      animeTitle: linkedAnime ? getDisplayTitle(linkedAnime.title) : undefined,
      rating: postType === 'Review' ? reviewScore : undefined,
      debateSides:
        postType === 'Debate' && sideA.trim() && sideB.trim()
          ? [sideA.trim(), sideB.trim()]
          : undefined,
    });

    setPostTitle('');
    setPostContent('');
    setLinkedAnime(null);
    setAnimeQuery('');
    setSideA('');
    setSideB('');
    setShowComposer(false);
    setFilterType('All');
    setSortMode('recent');
  };

  const handleAddComment = (e: React.FormEvent, postId: string) => {
    e.preventDefault();
    const text = (commentInputs[postId] ?? '').trim();
    if (!text) return;
    addCommentToPost(postId, text);
    setCommentInputs((prev) => ({ ...prev, [postId]: '' }));
    setExpandedComments((prev) => ({ ...prev, [postId]: true }));
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-pink-400 via-fuchsia-300 to-orange-300 bg-clip-text text-transparent">
            Community
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Public anime reviews, seasonal discussions, and heated community debates linked to real AniList titles.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowComposer((prev) => !prev)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 via-rose-500 to-orange-500 hover:from-pink-400 hover:via-rose-400 hover:to-orange-400 text-sm font-bold text-white transition-all shadow-lg shadow-pink-500/25 whitespace-nowrap shrink-0"
        >
          {showComposer ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showComposer ? 'Close Composer' : 'New Post'}
        </button>
      </div>

      {/* Create Post Composer */}
      {showComposer && (
        <form
          onSubmit={handlePublishPost}
          className="rounded-2xl border border-pink-400/35 bg-gradient-to-br from-[#23152B] via-[#151A2E] to-[#111E2D] p-6 space-y-4 shadow-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-white">Create Community Post</h2>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B1220] border border-slate-400/15">
              {(['Discussion', 'Review', 'Debate'] as CommunityPostType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setPostType(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    postType === t ? FILTER_TAB_ACTIVE[t] : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <input
            type="text"
            required
            value={postTitle}
            onChange={(e) => setPostTitle(e.target.value)}
            placeholder={
              postType === 'Debate'
                ? 'Debate question...'
                : postType === 'Review'
                  ? 'Review headline...'
                  : 'Discussion topic...'
            }
            className="w-full h-10 px-3.5 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-pink-400"
          />

          {/* Link Real AniList Anime */}
          <div className="space-y-2">
            {linkedAnime ? (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-cyan-500/12 border border-cyan-400/30 text-xs">
                <span className="text-cyan-200 font-semibold">
                  Linked Anime: {getDisplayTitle(linkedAnime.title)} ({linkedAnime.seasonYear ?? 'TBA'})
                </span>
                <button
                  type="button"
                  onClick={() => setLinkedAnime(null)}
                  className="text-slate-300 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="relative">
                {searchingAnime ? (
                  <Loader2 className="w-4 h-4 text-cyan-300 animate-spin absolute left-3 top-1/2 -translate-y-1/2" />
                ) : (
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                )}
                <input
                  type="search"
                  value={animeQuery}
                  onChange={(e) => setAnimeQuery(e.target.value)}
                  placeholder="Optional: search AniList to link an anime title..."
                  className="w-full h-10 pl-9 pr-3.5 rounded-xl bg-[#0B1220] border border-slate-400/20 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400"
                />
                {animeSuggestions.length > 0 && (
                  <div className="mt-1.5 rounded-xl border border-slate-400/20 bg-[#0D1424] divide-y divide-slate-400/10 overflow-hidden">
                    {animeSuggestions.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setLinkedAnime(a);
                          setAnimeQuery('');
                          setAnimeSuggestions([]);
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-slate-200 hover:bg-cyan-500/15 flex items-center justify-between gap-2"
                      >
                        <span className="font-semibold truncate">{getDisplayTitle(a.title)}</span>
                        <span className="text-slate-400 shrink-0">{a.seasonYear ?? 'TBA'}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {postType === 'Review' && (
            <div className="flex items-center gap-3">
              <label htmlFor="composer-score" className="text-xs font-semibold text-amber-300">
                Review Rating
              </label>
              <select
                id="composer-score"
                value={reviewScore}
                onChange={(e) => setReviewScore(Number(e.target.value))}
                className="h-9 px-3 rounded-xl bg-[#0B1220] border border-slate-400/20 font-mono text-xs font-bold text-amber-200 tabular-nums"
              >
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((s) => (
                  <option key={s} value={s}>
                    {s} / 10
                  </option>
                ))}
              </select>
            </div>
          )}

          {postType === 'Debate' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={sideA}
                onChange={(e) => setSideA(e.target.value)}
                placeholder="Side A stance (optional, e.g., Subbed)"
                className="h-9 px-3 rounded-xl bg-[#0B1220] border border-pink-400/25 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <input
                type="text"
                value={sideB}
                onChange={(e) => setSideB(e.target.value)}
                placeholder="Side B stance (optional, e.g., Dubbed)"
                className="h-9 px-3 rounded-xl bg-[#0B1220] border border-cyan-400/25 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>
          )}

          <textarea
            rows={4}
            required
            value={postContent}
            onChange={(e) => setPostContent(e.target.value)}
            placeholder="Share your perspective, analysis, or spoiler-tagged discussion..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1220] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-pink-400"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowComposer(false)}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 hover:from-pink-400 hover:to-rose-400 text-xs font-bold text-white transition-all shadow-md shadow-pink-500/20"
            >
              Publish {postType}
            </button>
          </div>
        </form>
      )}

      {/* Filter & Sort Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121A2B] border border-slate-400/15 w-fit max-w-full overflow-x-auto">
          {(
            [
              { id: 'All', label: 'All Feed' },
              { id: 'Review', label: 'Reviews' },
              { id: 'Discussion', label: 'Discussions' },
              { id: 'Debate', label: 'Popular Debates' },
            ] as { id: CommunityFilter; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilterType(item.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                filterType === item.id
                  ? FILTER_TAB_ACTIVE[item.id]
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-pink-300 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search threads..."
              aria-label="Search community threads"
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#121A2B] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-pink-400"
            />
          </div>
          <select
            aria-label="Sort community posts"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            className="h-10 px-3 rounded-xl bg-[#121A2B] border border-slate-400/20 text-sm text-slate-100 focus:border-pink-400 shrink-0"
          >
            <option value="trending">Trending</option>
            <option value="recent">Most Recent</option>
            <option value="liked">Most Liked</option>
          </select>
        </div>
      </div>

      {/* Feed */}
      {filteredPosts.length === 0 ? (
        <EmptyState
          title="No posts match your filter"
          description="Try switching categories or start a brand new thread with the community."
          actionLabel="Create New Post"
          onAction={() => setShowComposer(true)}
        />
      ) : (
        <div className="space-y-5">
          {filteredPosts.map((post) => {
            const isCommentsOpen = Boolean(expandedComments[post.id]);
            const cardTheme = POST_CARD_STYLE[post.type];

            return (
              <article
                key={post.id}
                className={`rounded-2xl border ${cardTheme.border} bg-gradient-to-b ${cardTheme.surface} overflow-hidden transition-colors shadow-xl shadow-black/20`}
              >
                <div className="p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar
                        avatarId={post.authorAvatarId}
                        username={post.authorName}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">
                          {post.authorName}
                        </div>
                        <div className="text-xs text-slate-400">
                          {post.authorHandle} ·{' '}
                          <span className={`font-semibold ${cardTheme.typeText}`}>{post.type}</span>{' '}
                          · {post.createdAt}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {post.animeId && post.animeTitle && (
                        <button
                          type="button"
                          onClick={() => openAnimeDetail(post.animeId!)}
                          className="text-xs font-semibold text-cyan-300 hover:text-cyan-200 transition-colors"
                        >
                          {post.animeTitle}
                        </button>
                      )}
                      {post.rating !== undefined && (
                        <span className="inline-flex items-center gap-1 font-mono text-sm font-bold text-amber-300 tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          {post.rating}/10
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h2 className="font-display text-lg sm:text-xl font-extrabold text-white leading-snug">
                      {post.title}
                    </h2>
                    <p className="text-sm sm:text-[15px] text-slate-200 leading-relaxed max-w-4xl">
                      {post.content}
                    </p>
                  </div>

                  {post.debateSides && (
                    <div className="flex items-center gap-2 text-xs text-slate-300 pt-1">
                      <Scale className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                      <span>
                        Debate positions:{' '}
                        <strong className="text-pink-300 font-semibold">{post.debateSides[0]}</strong>{' '}
                        vs.{' '}
                        <strong className="text-cyan-300 font-semibold">{post.debateSides[1]}</strong>
                      </span>
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-400/12 flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => toggleLikePost(post.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold font-mono tabular-nums transition-all ${
                        post.likedByMe
                          ? 'bg-pink-500/20 text-pink-200 border border-pink-400/40'
                          : 'text-slate-300 hover:text-pink-200 hover:bg-white/5'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {post.likes}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedComments((prev) => ({
                          ...prev,
                          [post.id]: !prev[post.id],
                        }))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-cyan-200 hover:bg-white/5 transition-colors tabular-nums"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      {post.comments.length} {post.comments.length === 1 ? 'Comment' : 'Comments'}
                    </button>
                  </div>
                </div>

                {isCommentsOpen && (
                  <div className="border-t border-slate-400/15 bg-[#0D1322] p-5 space-y-4">
                    <form
                      onSubmit={(e) => handleAddComment(e, post.id)}
                      className="flex items-center gap-2.5"
                    >
                      <input
                        type="text"
                        value={commentInputs[post.id] ?? ''}
                        onChange={(e) =>
                          setCommentInputs((prev) => ({ ...prev, [post.id]: e.target.value }))
                        }
                        placeholder="Add a comment to this thread..."
                        className="flex-1 h-10 px-3.5 rounded-xl bg-[#141E33] border border-slate-400/20 text-sm text-slate-100 placeholder:text-slate-500 focus:border-pink-400"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 hover:from-pink-400 hover:to-rose-400 text-xs font-bold text-white transition-all whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Reply
                      </button>
                    </form>

                    {post.comments.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No comments yet. Share the first reply above.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {post.comments.map((comment) => (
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
                              <div className="text-xs">
                                <span className="font-bold text-white">{comment.authorName}</span>{' '}
                                <span className="text-slate-400">
                                  {comment.authorHandle} · {comment.createdAt}
                                </span>
                              </div>
                              <p className="text-sm text-slate-200 leading-relaxed">
                                {comment.content}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleLikeComment(post.id, comment.id)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-mono text-xs font-semibold tabular-nums transition-colors shrink-0 ${
                                comment.likedByMe
                                  ? 'bg-pink-500/20 text-pink-200'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              <ThumbsUp className="w-3 h-3" />
                              {comment.likes}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
