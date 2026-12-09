import React, { useEffect, useState } from 'react';
import { DocumentSnapshot } from 'firebase/firestore';
import { Clock, Loader2, Lock, UserCheck, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { useAniverse } from '../../context/AniverseContext';
import { useAuth } from '../../context/AuthContext';
import { useSocial } from '../../context/SocialContext';
import { fetchFollowListProfiles } from '../../services/socialService';
import { SocialProfile } from '../../types/social';
import { UserAvatar } from '../AnimeArtwork';

interface FollowListModalProps {
  open: boolean;
  targetUid: string;
  targetUsername: string;
  listKind: 'followers' | 'following';
  isOwnProfile: boolean;
  onClose: () => void;
}

export const FollowListModal: React.FC<FollowListModalProps> = ({
  open,
  targetUid,
  targetUsername,
  listKind,
  isOwnProfile,
  onClose,
}) => {
  const { openUserProfile } = useAniverse();
  const { user } = useAuth();
  const {
    busyFollowUid,
    getRelationshipStatus,
    followUser,
    unfollowTarget,
    cancelRequestTo,
    removeFollowerByUid,
  } = useSocial();

  const [profiles, setProfiles] = useState<SocialProfile[]>([]);
  const [cursor, setCursor] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !targetUid) return;
    let active = true;
    setLoading(true);
    setError(null);
    setCursor(null);
    setHasMore(false);
    void fetchFollowListProfiles(targetUid, listKind)
      .then((res) => {
        if (active) {
          setProfiles(res.profiles);
          setCursor(res.lastDoc);
          setHasMore(res.hasMore);
        }
      })
      .catch(() => {
        if (active) setError('Could not load this list right now.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, targetUid, listKind]);

  if (!open) return null;

  const handleLoadMore = async () => {
    if (!hasMore || !cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchFollowListProfiles(targetUid, listKind, cursor);
      setProfiles((prev) => {
        const seen = new Set(prev.map((p) => p.uid));
        const merged = [...prev];
        for (const item of res.profiles) {
          if (!seen.has(item.uid)) {
            seen.add(item.uid);
            merged.push(item);
          }
        }
        return merged;
      });
      setCursor(res.lastDoc);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleRemoveFollower = async (followerUid: string) => {
    await removeFollowerByUid(followerUid);
    setProfiles((prev) => prev.filter((p) => p.uid !== followerUid));
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-[#1A1A23] border border-white/15 overflow-hidden shadow-2xl ani-modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-4 h-4 text-[#FF8533] shrink-0" />
            <h2 className="font-display text-base font-extrabold text-white truncate">
              {targetUsername} · {listKind === 'followers' ? 'Followers' : 'Following'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close list"
            className="p-1.5 rounded-lg text-[#9C9CB0] hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-white/[0.06]">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
              <Loader2 className="w-4 h-4 animate-spin text-[#FF6B00]" />
              Loading {listKind}...
            </div>
          ) : error ? (
            <div className="p-6 text-center text-xs text-pink-200">{error}</div>
          ) : profiles.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-1.5">
              <p className="text-sm font-bold text-white">
                {listKind === 'followers' ? 'No followers yet' : 'Not following anyone yet'}
              </p>
              <p className="text-xs text-[#9C9CB0]">
                {listKind === 'followers'
                  ? 'Followers will appear here as people connect.'
                  : 'Accounts followed will show up here.'}
              </p>
            </div>
          ) : (
            profiles.map((prof) => {
              const rel = getRelationshipStatus(prof.uid);
              const isBusy = busyFollowUid === prof.uid;
              return (
                <div
                  key={prof.uid}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openUserProfile(prof.uid === user?.uid ? null : prof.uid);
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <UserAvatar
                      avatarId={prof.avatarId}
                      username={prof.username}
                      photoURL={prof.photoURL}
                      uid={prof.uid}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-white truncate hover:text-[#FF8533] transition-colors">
                          {prof.username}
                        </span>
                        {prof.isPrivate && (
                          <Lock className="w-3 h-3 text-[#9C9CB0] shrink-0" aria-label="Private account" />
                        )}
                      </div>
                      <div className="text-xs text-[#9C9CB0] truncate">{prof.handle}</div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isOwnProfile && listKind === 'followers' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRemoveFollower(prof.uid)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/25 border border-rose-400/30 text-[11px] font-bold text-rose-200 inline-flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <UserMinus className="w-3 h-3" />
                        Remove
                      </button>
                    )}

                    {rel === 'none' && user && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void followUser(prof)}
                        className="px-3 py-1.5 rounded-lg bg-[#FF6B00] hover:bg-[#FF8533] text-[11px] font-bold text-[#121216] inline-flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <UserPlus className="w-3 h-3" />
                        {prof.isPrivate ? 'Request' : 'Follow'}
                      </button>
                    )}

                    {rel === 'requested' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void cancelRequestTo(prof.uid)}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-[11px] font-bold text-amber-200 inline-flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <Clock className="w-3 h-3" />
                        Requested
                      </button>
                    )}

                    {rel === 'following' && !(isOwnProfile && listKind === 'followers') && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void unfollowTarget(prof.uid)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-rose-500/15 border border-white/15 hover:border-rose-400/35 text-[11px] font-bold text-[#D6D6E4] hover:text-rose-200 inline-flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <UserCheck className="w-3 h-3" />
                        Following
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
          {hasMore && !loading && !error && (
            <div className="p-3">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="w-full py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-bold text-[#E8E8F0] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF6B00]" />
                    Loading more...
                  </>
                ) : (
                  'Load more'
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
