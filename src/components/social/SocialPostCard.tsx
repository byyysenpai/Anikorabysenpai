import React, { useEffect, useState } from 'react';
import { DocumentSnapshot } from 'firebase/firestore';
import {
  Heart,
  Loader2,
  Lock,
  MessageCircle,
  Send,
  Share2,
  Trash2,
} from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import {
  addPostComment,
  deletePostComment,
  deleteSocialPost,
  fetchPostComments,
  fetchPostMediaDataUrl,
  toggleSocialPostLike,
} from '../../services/socialService';
import {
  INLINE_POST_MEDIA_PREFIX,
  SocialPost,
  SocialPostComment,
  SocialPostMedia,
} from '../../types/social';
import { UserAvatar } from '../AnimeArtwork';

function formatRelativeTime(ms?: number): string {
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
  return new Date(ms).toLocaleDateString();
}

const PostMediaRenderer: React.FC<{ postId: string; media: SocialPostMedia }> = ({
  postId,
  media,
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (media.url.startsWith(INLINE_POST_MEDIA_PREFIX)) {
      const assetId = media.assetId || media.url.slice(INLINE_POST_MEDIA_PREFIX.length);
      void fetchPostMediaDataUrl(postId, assetId).then((dataUrl) => {
        if (active) setSrc(dataUrl);
      });
    } else {
      setSrc(media.url);
    }
    return () => {
      active = false;
    };
  }, [postId, media.url, media.assetId]);

  if (failed) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#14141B] py-10 px-4 text-center text-xs text-[#9C9CB0]">
        Image unavailable
      </div>
    );
  }

  if (!src) {
    return <div className="h-64 w-full rounded-2xl ani-shimmer border border-white/10" />;
  }

  return (
    <div className="rounded-2xl overflow-hidden border border-white/10 bg-[#101016]">
      <img
        src={src}
        alt={media.alt || 'Post attachment'}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full max-h-[520px] object-cover"
      />
    </div>
  );
};

function renderRichText(text: string): React.ReactNode {
  const parts = text.split(/(#[a-zA-Z0-9_]+|@[a-zA-Z0-9_]+)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('#')) {
      return (
        <span key={idx} className="text-[#22D3EE] font-semibold">
          {part}
        </span>
      );
    }
    if (part.startsWith('@')) {
      return (
        <span key={idx} className="text-[#FF8533] font-semibold">
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

interface SocialPostCardProps {
  post: SocialPost;
  initialLiked: boolean;
  onDeleted?: (postId: string) => void;
  onUpdated?: (postId: string, patch: Partial<SocialPost>) => void;
}

export const SocialPostCard: React.FC<SocialPostCardProps> = ({
  post,
  initialLiked,
  onDeleted,
  onUpdated,
}) => {
  const { user, myPublicProfile, isPlatformAdmin } = useAuth();
  const { openUserProfile, pushToast } = useAniverse();

  const [liked, setLiked] = useState(initialLiked);
  const [likesCount, setLikesCount] = useState(post.likesCount);
  const [commentsCount, setCommentsCount] = useState(post.commentsCount);
  const [liking, setLiking] = useState(false);

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<SocialPostComment[]>([]);
  const [commentsCursor, setCommentsCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [loadingComments, setLoadingComments] = useState(false);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [deletingPost, setDeletingPost] = useState(false);

  useEffect(() => {
    setLiked(initialLiked);
  }, [initialLiked]);

  useEffect(() => {
    setLikesCount(post.likesCount);
    setCommentsCount(post.commentsCount);
  }, [post.likesCount, post.commentsCount]);

  const canDeletePost = Boolean(user && (user.uid === post.authorId || isPlatformAdmin));

  const handleToggleLike = async () => {
    if (!user) {
      pushToast('Sign in with Google to like posts.', 'error');
      return;
    }
    if (liking) return;
    setLiking(true);
    const prevLiked = liked;
    const prevCount = likesCount;
    setLiked(!prevLiked);
    setLikesCount(prevLiked ? Math.max(0, prevCount - 1) : prevCount + 1);
    try {
      const res = await toggleSocialPostLike(post.id, user.uid);
      setLiked(res.liked);
      setLikesCount(res.likesCount);
      onUpdated?.(post.id, { likesCount: res.likesCount });
    } catch {
      setLiked(prevLiked);
      setLikesCount(prevCount);
      pushToast('Could not update like right now.', 'error');
    } finally {
      setLiking(false);
    }
  };

  const handleToggleComments = async () => {
    const nextOpen = !commentsOpen;
    setCommentsOpen(nextOpen);
    if (nextOpen && !commentsLoaded) {
      setLoadingComments(true);
      try {
        const res = await fetchPostComments(post.id);
        setComments(res.comments);
        setCommentsCursor(res.lastDoc);
        setHasMoreComments(res.hasMore);
        setCommentsLoaded(true);
      } finally {
        setLoadingComments(false);
      }
    }
  };

  const handleLoadMoreComments = async () => {
    if (!hasMoreComments || !commentsCursor || loadingMoreComments) return;
    setLoadingMoreComments(true);
    try {
      const res = await fetchPostComments(post.id, commentsCursor);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev];
        for (const item of res.comments) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setCommentsCursor(res.lastDoc);
      setHasMoreComments(res.hasMore);
    } finally {
      setLoadingMoreComments(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !myPublicProfile) {
      pushToast('Sign in with Google to comment on posts.', 'error');
      return;
    }
    const trimmed = commentText.trim();
    if (!trimmed || submittingComment) return;
    setSubmittingComment(true);
    try {
      const created = await addPostComment(post.id, myPublicProfile, trimmed);
      setComments((prev) => [...prev, created]);
      const nextCount = commentsCount + 1;
      setCommentsCount(nextCount);
      setCommentText('');
      onUpdated?.(post.id, { commentsCount: nextCount });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not post comment.', 'error');
    } finally {
      setSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await deletePostComment(post.id, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      const nextCount = Math.max(0, commentsCount - 1);
      setCommentsCount(nextCount);
      onUpdated?.(post.id, { commentsCount: nextCount });
    } catch {
      pushToast('Could not delete comment.', 'error');
    }
  };

  const handleDeletePost = async () => {
    if (!canDeletePost || deletingPost) return;
    setDeletingPost(true);
    try {
      await deleteSocialPost(post);
      pushToast('Post deleted.');
      onDeleted?.(post.id);
    } catch {
      pushToast('Could not delete post.', 'error');
      setDeletingPost(false);
    }
  };

  const handleShareCopy = async () => {
    try {
      const shareText = `${post.authorUsername} (${post.authorHandle}) on ANIKORA: ${post.text.slice(0, 140)}`;
      await navigator.clipboard.writeText(shareText);
      pushToast('Post snippet copied to clipboard.', 'success');
    } catch {
      pushToast('Could not copy link right now.', 'error');
    }
  };

  return (
    <article className="rounded-2xl border border-white/[0.09] bg-[#1A1A22] overflow-hidden transition-colors hover:border-white/[0.16]">
      <div className="p-5 space-y-4">
        {/* Author Header */}
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => openUserProfile(post.authorId === user?.uid ? null : post.authorId)}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <UserAvatar
              avatarId={post.authorAvatarId}
              username={post.authorUsername}
              photoURL={post.authorPhotoURL}
              uid={post.authorId}
              size="md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold text-white truncate group-hover:text-[#FF8533] transition-colors">
                  {post.authorUsername}
                </span>
                {post.authorIsPrivate && (
                  <Lock className="w-3 h-3 text-[#9C9CB0] shrink-0" aria-label="Followers only" />
                )}
              </div>
              <div className="text-xs text-[#9C9CB0] flex items-center gap-1.5 truncate">
                <span className="truncate">{post.authorHandle}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums shrink-0">
                  {formatRelativeTime(post.createdAt?.toMillis())}
                </span>
              </div>
            </div>
          </button>

          {canDeletePost && (
            <button
              type="button"
              disabled={deletingPost}
              onClick={() => void handleDeletePost()}
              aria-label="Delete post"
              title="Delete post"
              className="p-2 rounded-lg text-[#9C9CB0] hover:text-rose-300 hover:bg-rose-500/10 transition-colors disabled:opacity-40"
            >
              {deletingPost ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
            </button>
          )}
        </div>

        {/* Post Body */}
        {post.text && (
          <p className="text-[15px] text-[#F1F1F7] leading-relaxed whitespace-pre-wrap break-words">
            {renderRichText(post.text)}
          </p>
        )}

        {/* Media Attachments (Supports 1 image now, ready for multi-image / video in future phases) */}
        {post.media && post.media.length > 0 && (
          <div className={post.media.length > 1 ? 'grid grid-cols-2 gap-2' : ''}>
            {post.media.map((item, idx) => (
              <PostMediaRenderer key={`${post.id}-media-${idx}`} postId={post.id} media={item} />
            ))}
          </div>
        )}

        {/* Action Bar */}
        <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggleLike()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold font-mono tabular-nums transition-all min-h-[40px] ${
                liked
                  ? 'bg-[#EC4899]/18 text-pink-200 border border-[#EC4899]/45'
                  : 'text-[#B8B8C7] hover:text-pink-200 hover:bg-white/[0.06] border border-transparent'
              }`}
            >
              <Heart className={`w-4 h-4 ${liked ? 'fill-[#EC4899] text-[#EC4899]' : ''}`} />
              <span>{likesCount}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggleComments()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold font-mono tabular-nums transition-all min-h-[40px] ${
                commentsOpen
                  ? 'bg-[#22D3EE]/15 text-cyan-200 border border-[#22D3EE]/35'
                  : 'text-[#B8B8C7] hover:text-cyan-200 hover:bg-white/[0.06] border border-transparent'
              }`}
            >
              <MessageCircle className="w-4 h-4" />
              <span>{commentsCount}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleShareCopy()}
            aria-label="Share post"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#9C9CB0] hover:text-white hover:bg-white/[0.06] transition-colors min-h-[40px]"
          >
            <Share2 className="w-4 h-4" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </div>

      {/* Comments Section */}
      {commentsOpen && (
        <div className="border-t border-white/[0.08] bg-[#14141B] p-4 sm:p-5 space-y-4">
          {user && (
            <form onSubmit={(e) => void handleAddComment(e)} className="flex items-center gap-2.5">
              <input
                type="text"
                maxLength={600}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 h-10 px-3.5 rounded-xl bg-[#1C1C26] border border-white/[0.12] text-sm text-white placeholder:text-[#7E7E94] focus:border-[#FF6B00] focus:outline-none"
              />
              <button
                type="submit"
                disabled={submittingComment || !commentText.trim()}
                className="ani-btn-primary inline-flex items-center gap-1.5 h-10 px-4 rounded-xl text-xs font-bold disabled:opacity-50 whitespace-nowrap"
              >
                {submittingComment ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                Reply
              </button>
            </form>
          )}

          {loadingComments ? (
            <div className="py-4 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
              <Loader2 className="w-4 h-4 animate-spin text-[#22D3EE]" />
              Loading comments...
            </div>
          ) : comments.length === 0 ? (
            <p className="text-xs text-[#848499]">No comments yet. Start the conversation.</p>
          ) : (
            <div className="space-y-3">
              {comments.map((comment) => {
                const canDeleteComment = Boolean(
                  user &&
                    (user.uid === comment.authorId ||
                      user.uid === post.authorId ||
                      isPlatformAdmin)
                );
                return (
                  <div
                    key={comment.id}
                    className="rounded-xl bg-[#1A1A22] border border-white/[0.07] p-3 flex items-start gap-3"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        openUserProfile(comment.authorId === user?.uid ? null : comment.authorId)
                      }
                      className="shrink-0"
                    >
                      <UserAvatar
                        avatarId={comment.authorAvatarId}
                        username={comment.authorUsername}
                        photoURL={comment.authorPhotoURL}
                        uid={comment.authorId}
                        size="sm"
                      />
                    </button>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="truncate">
                          <button
                            type="button"
                            onClick={() =>
                              openUserProfile(
                                comment.authorId === user?.uid ? null : comment.authorId
                              )
                            }
                            className="font-bold text-white hover:text-[#FF8533] transition-colors"
                          >
                            {comment.authorUsername}
                          </button>{' '}
                          <span className="text-[#848499]">
                            {comment.authorHandle} · {formatRelativeTime(comment.createdAt?.toMillis())}
                          </span>
                        </div>
                        {canDeleteComment && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteComment(comment.id)}
                            aria-label="Delete comment"
                            className="text-[#848499] hover:text-rose-300 transition-colors p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-sm text-[#E4E4EE] leading-relaxed break-words">
                        {renderRichText(comment.text)}
                      </p>
                    </div>
                  </div>
                );
              })}
              {hasMoreComments && (
                <button
                  type="button"
                  disabled={loadingMoreComments}
                  onClick={() => void handleLoadMoreComments()}
                  className="w-full py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 text-xs font-bold text-[#D6D6E4] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {loadingMoreComments ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#22D3EE]" />
                      Loading more comments...
                    </>
                  ) : (
                    'Load more comments'
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
};
