import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, MessageSquare, Send, ShieldAlert, Trash2 } from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import {
  deleteEpisodeDiscussion,
  fetchEpisodeDiscussions,
  postEpisodeDiscussion,
} from '../../services/watchCatalogueService';
import type { WatchEpisodeDiscussion, WatchEpisodeRecord } from '../../types/watch';
import { UserAvatar } from '../AnimeArtwork';

function formatRelativeTime(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString();
}

export const EpisodeDiscussionPanel: React.FC<{
  episode: WatchEpisodeRecord;
}> = ({ episode }) => {
  const { user, myPublicProfile, isPlatformAdmin } = useAuth();
  const { pushToast } = useAniverse();

  const [comments, setComments] = useState<WatchEpisodeDiscussion[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [containsSpoiler, setContainsSpoiler] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRevealedIds({});
    fetchEpisodeDiscussions(episode.id)
      .then((list) => {
        if (!cancelled) setComments(list);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [episode.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast('Sign in with your ANIKORA account to join episode discussions.', 'default');
      return;
    }
    if (!text.trim()) return;
    setSubmitting(true);
    try {
      const created = await postEpisodeDiscussion({
        episode,
        authorUsername: myPublicProfile?.username || user.displayName || 'Member',
        authorHandle: myPublicProfile?.handle || '@member',
        authorAvatarId: myPublicProfile?.avatarId || 'sakura',
        authorPhotoURL: user.photoURL || undefined,
        text,
        containsSpoiler,
      });
      setComments((prev) => [created, ...prev]);
      setText('');
      setContainsSpoiler(false);
      pushToast('Episode reaction posted.', 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Unable to post comment.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteEpisodeDiscussion(id);
      setComments((prev) => prev.filter((c) => c.id !== id));
      pushToast('Comment removed.', 'success');
    } catch (err) {
      pushToast((err as Error)?.message || 'Unable to delete comment.', 'error');
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-[#181822] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[#22D3EE]" />
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
            Episode Discussion · S{episode.seasonNumber} E{episode.episodeNumber}
          </h3>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            ({comments.length})
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-300/90">
          <ShieldAlert className="w-3.5 h-3.5" />
          Spoiler shield enabled
        </span>
      </div>

      {/* Composer */}
      {user ? (
        <form onSubmit={handleSubmit} className="space-y-2.5">
          <textarea
            rows={2}
            maxLength={800}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Share your thoughts on Episode ${episode.episodeNumber}...`}
            className="w-full rounded-xl bg-[#101018] border border-white/12 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#22D3EE] focus:outline-none resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={containsSpoiler}
                onChange={(e) => setContainsSpoiler(e.target.checked)}
                className="rounded border-amber-400/50 bg-[#101018]"
              />
              Mark as Spoiler (blur until clicked)
            </label>
            <button
              type="submit"
              disabled={submitting || !text.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#22D3EE] hover:bg-cyan-300 disabled:opacity-40 text-xs font-extrabold text-slate-950 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Post
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl border border-white/10 bg-[#111119] px-3.5 py-2.5 text-xs text-slate-400">
          Sign in with your verified ANIKORA account to join spoiler-protected discussions for this episode.
        </div>
      )}

      {/* Comments List */}
      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#22D3EE]" />
          Loading episode discussion...
        </div>
      ) : comments.length === 0 ? (
        <p className="text-xs text-slate-400 py-1">
          No reactions yet for Season {episode.seasonNumber} Episode {episode.episodeNumber}. Start the conversation!
        </p>
      ) : (
        <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
          {comments.map((comment) => {
            const isHiddenSpoiler = comment.containsSpoiler && !revealedIds[comment.id];
            const canDelete = Boolean(
              user && (user.uid === comment.authorId || isPlatformAdmin)
            );
            return (
              <div
                key={comment.id}
                className="rounded-xl border border-white/10 bg-[#111119] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar
                      avatarId={comment.authorAvatarId}
                      photoURL={comment.authorPhotoURL}
                      username={comment.authorUsername}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-white truncate">
                        {comment.authorUsername}
                      </span>{' '}
                      <span className="text-[11px] text-slate-400">{comment.authorHandle}</span>
                      <span className="text-[10px] text-slate-500 ml-2">
                        {formatRelativeTime(comment.createdAtMs)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {comment.containsSpoiler && (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedIds((prev) => ({
                            ...prev,
                            [comment.id]: !prev[comment.id],
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-[10px] font-bold text-amber-200 hover:bg-amber-500/25"
                      >
                        {isHiddenSpoiler ? (
                          <>
                            <Eye className="w-3 h-3" />
                            Reveal Spoiler
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3 h-3" />
                            Hide Spoiler
                          </>
                        )}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(comment.id)}
                        aria-label="Delete comment"
                        className="p-1 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {isHiddenSpoiler ? (
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedIds((prev) => ({ ...prev, [comment.id]: true }))
                    }
                    className="w-full rounded-lg border border-amber-400/25 bg-amber-500/8 px-3 py-2 text-left text-xs text-amber-200/90 hover:bg-amber-500/15 transition-colors"
                  >
                    Spoiler hidden — click to reveal comment about S{comment.seasonNumber} E
                    {comment.episodeNumber}.
                  </button>
                ) : (
                  <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line break-words">
                    {comment.text}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
