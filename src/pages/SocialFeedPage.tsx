import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Compass,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { UserAvatar } from '../components/AnimeArtwork';
import { SocialPostCard } from '../components/social/SocialPostCard';
import { SocialPostComposer } from '../components/social/SocialPostComposer';
import { useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import { useSocial } from '../context/SocialContext';
import { fetchFollowingFeed, fetchLikedPostIds } from '../services/socialService';
import {
  INTEREST_CATEGORIES,
  INTEREST_LABEL_MAP,
  SocialPost,
  SocialProfile,
} from '../types/social';

const FEED_PAGE_SIZE = 12;

export const SocialFeedPage: React.FC = () => {
  const { openUserProfile, navigateTo } = useAniverse();
  const { user, signingIn, myPublicProfile, signInWithGoogle } = useAuth();
  const {
    followingIds,
    incomingRequests,
    discoverableProfiles,
    profileMap,
    loadingPeople,
    busyFollowUid,
    openOnboardingModal,
    refreshDiscoverableProfiles,
    getRelationshipStatus,
    followUser,
    unfollowTarget,
    cancelRequestTo,
    approveRequestFrom,
    declineRequestFrom,
  } = useSocial();

  const [mobileSection, setMobileSection] = useState<'feed' | 'people'>('feed');
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);
  const [likedMap, setLikedMap] = useState<Record<string, boolean>>({});
  const [loadingFeed, setLoadingFeed] = useState(false);
  const checkedLikedIdsRef = useRef<Set<string>>(new Set());

  const [peopleSearch, setPeopleSearch] = useState('');
  const [selectedInterest, setSelectedInterest] = useState<string>('all');

  const followingKey = useMemo(() => [...followingIds].sort().join(','), [followingIds]);

  useEffect(() => {
    checkedLikedIdsRef.current.clear();
    setLikedMap({});
  }, [user?.uid]);

  const loadFeed = useCallback(
    async (forceRefresh = false) => {
      if (!user) {
        setPosts([]);
        setLikedMap({});
        checkedLikedIdsRef.current.clear();
        return;
      }
      setLoadingFeed(true);
      try {
        if (forceRefresh) {
          checkedLikedIdsRef.current.clear();
          setLikedMap({});
        }
        const feedPosts = await fetchFollowingFeed(
          user.uid,
          followingIds,
          profileMap,
          forceRefresh
        );
        setPosts(feedPosts);
        setVisibleCount(FEED_PAGE_SIZE);
      } finally {
        setLoadingFeed(false);
      }
    },
    [user, followingKey, followingIds, profileMap]
  );

  useEffect(() => {
    void loadFeed(false);
  }, [loadFeed]);

  const visiblePosts = useMemo(
    () => posts.slice(0, visibleCount),
    [posts, visibleCount]
  );

  // Only check liked state for posts currently visible in the feed
  useEffect(() => {
    if (!user || visiblePosts.length === 0) return;
    const unchecked = visiblePosts
      .map((p) => p.id)
      .filter((id) => !checkedLikedIdsRef.current.has(id));
    if (unchecked.length === 0) return;
    unchecked.forEach((id) => checkedLikedIdsRef.current.add(id));
    let active = true;
    void fetchLikedPostIds(unchecked, user.uid).then((likes) => {
      if (!active) return;
      setLikedMap((prev) => ({ ...prev, ...likes }));
    });
    return () => {
      active = false;
    };
  }, [user, visiblePosts]);

  const myInterestsSet = useMemo(
    () => new Set(myPublicProfile?.interests ?? []),
    [myPublicProfile?.interests]
  );

  // Filtered & shared-interest-prioritized discoverable members (excluding self)
  const filteredPeople = useMemo(() => {
    const q = peopleSearch.trim().toLowerCase();
    const list = discoverableProfiles
      .filter((member) => member.uid !== user?.uid)
      .filter((member) => {
        if (selectedInterest !== 'all') {
          if (!member.interests?.includes(selectedInterest)) return false;
        }
        if (!q) return true;
        const interestText = (member.interests ?? [])
          .map((id) => INTEREST_LABEL_MAP[id] || id)
          .join(' ')
          .toLowerCase();
        return (
          member.username.toLowerCase().includes(q) ||
          member.handle.toLowerCase().includes(q) ||
          (member.bio || '').toLowerCase().includes(q) ||
          interestText.includes(q)
        );
      });

    return list.sort((a, b) => {
      const sharedA = (a.interests ?? []).filter((id) => myInterestsSet.has(id)).length;
      const sharedB = (b.interests ?? []).filter((id) => myInterestsSet.has(id)).length;
      if (sharedB !== sharedA) return sharedB - sharedA;
      return (b.followersCount ?? 0) - (a.followersCount ?? 0);
    });
  }, [discoverableProfiles, user?.uid, peopleSearch, selectedInterest, myInterestsSet]);

  const suggestedAccounts = useMemo(
    () =>
      filteredPeople
        .filter((m) => getRelationshipStatus(m.uid) === 'none')
        .slice(0, 4),
    [filteredPeople, getRelationshipStatus]
  );

  const renderMemberAction = (member: SocialProfile) => {
    const rel = getRelationshipStatus(member.uid);
    const isBusy = busyFollowUid === member.uid;

    if (rel === 'following') {
      return (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void unfollowTarget(member.uid)}
          className="px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-rose-500/15 border border-white/15 hover:border-rose-400/40 text-xs font-bold text-[#D6D6E4] hover:text-rose-200 inline-flex items-center gap-1 transition-colors min-h-[36px] whitespace-nowrap disabled:opacity-50"
        >
          <UserCheck className="w-3.5 h-3.5 text-[#22D3EE]" />
          Following
        </button>
      );
    }

    if (rel === 'requested') {
      return (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void cancelRequestTo(member.uid)}
          className="px-3 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-xs font-bold text-amber-200 inline-flex items-center gap-1 transition-colors min-h-[36px] whitespace-nowrap disabled:opacity-50"
        >
          <Clock className="w-3.5 h-3.5" />
          Requested
        </button>
      );
    }

    return (
      <button
        type="button"
        disabled={isBusy}
        onClick={() => void followUser(member)}
        className="px-3.5 py-1.5 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-bold text-[#121216] inline-flex items-center gap-1 transition-colors min-h-[36px] whitespace-nowrap disabled:opacity-50"
      >
        <UserPlus className="w-3.5 h-3.5" />
        {member.isPrivate ? 'Request' : 'Follow'}
      </button>
    );
  };

  if (!user) {
    return (
      <section className="max-w-3xl mx-auto py-8">
        <div className="relative rounded-3xl overflow-hidden border border-white/12 bg-[#1A1A22] p-8 sm:p-10 space-y-6 shadow-2xl">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 ani-accent-bar" />
          <div className="space-y-2.5">
            <p className="text-xs font-bold tracking-wider uppercase text-[#FF8533]">
              ANIKORA Social
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
              Your chronological feed, built around people you follow.
            </h1>
            <p className="text-sm sm:text-base text-[#B8B8C7] leading-relaxed max-w-2xl">
              Sign in with one unified ANIKORA account to publish text and photo updates, customize your profile and cover banner, follow friends across anime and beyond, and message seamlessly.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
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

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Social Feed
          </h1>
          <p className="text-sm text-[#9C9CB0] tabular-nums">
            Chronological updates from you and{' '}
            <span className="text-white font-semibold">{followingIds.length}</span>{' '}
            {followingIds.length === 1 ? 'account you follow' : 'accounts you follow'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openOnboardingModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-white/12 text-xs font-bold text-[#E8E8F0] transition-colors min-h-[40px]"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FF8533]" />
            Interests
          </button>
          <button
            type="button"
            disabled={loadingFeed}
            onClick={() => {
              void loadFeed(true);
              void refreshDiscoverableProfiles(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1A1A22] hover:bg-[#23232E] border border-white/12 text-xs font-bold text-[#E8E8F0] transition-colors min-h-[40px] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#22D3EE] ${loadingFeed ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Mobile / Tablet Section Switcher */}
      <div className="lg:hidden flex items-center gap-1 p-1 rounded-xl bg-[#1A1A22] border border-white/10 w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setMobileSection('feed')}
          className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-lg text-xs font-bold transition-colors ${
            mobileSection === 'feed'
              ? 'bg-[#FF6B00] text-[#121216]'
              : 'text-[#B8B8C7] hover:text-white'
          }`}
        >
          Following Feed
        </button>
        <button
          type="button"
          onClick={() => setMobileSection('people')}
          className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-lg text-xs font-bold transition-colors inline-flex items-center justify-center gap-1.5 ${
            mobileSection === 'people'
              ? 'bg-[#FF6B00] text-[#121216]'
              : 'text-[#B8B8C7] hover:text-white'
          }`}
        >
          <span>Discover People</span>
          {incomingRequests.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#EC4899] text-white text-[10px] font-extrabold tabular-nums">
              {incomingRequests.length}
            </span>
          )}
        </button>
      </div>

      {/* Main 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_350px] gap-6 items-start">
        {/* Column 1: Composer + Chronological Following Feed */}
        <section
          className={`space-y-4 ${mobileSection === 'people' ? 'hidden lg:block' : 'block'}`}
        >
          <SocialPostComposer
            onPostCreated={(created) => {
              setPosts((prev) => [created, ...prev]);
            }}
          />

          {loadingFeed && posts.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-[#1A1A22] py-14 flex items-center justify-center gap-2.5 text-sm text-[#9C9CB0]">
              <Loader2 className="w-5 h-5 animate-spin text-[#FF6B00]" />
              Loading your feed...
            </div>
          ) : posts.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-[#1A1A22] p-6 sm:p-8 space-y-6">
              <div className="space-y-2 text-center max-w-lg mx-auto">
                <div className="w-12 h-12 rounded-2xl bg-[#FF6B00]/15 border border-[#FF6B00]/35 text-[#FF8533] mx-auto flex items-center justify-center">
                  <Compass className="w-6 h-6" />
                </div>
                <h2 className="font-display text-xl font-extrabold text-white">
                  {followingIds.length === 0
                    ? 'Your following feed is ready'
                    : 'No posts from followed accounts yet'}
                </h2>
                <p className="text-sm text-[#9C9CB0] leading-relaxed">
                  {followingIds.length === 0
                    ? 'Follow people on ANIKORA to see their updates here in chronological order, or publish your first post above.'
                    : 'Accounts you follow have not posted yet. Discover more members below or share an update yourself.'}
                </p>
              </div>

              {suggestedAccounts.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#9C9CB0]">
                      People to Follow on ANIKORA
                    </span>
                    <button
                      type="button"
                      onClick={() => setMobileSection('people')}
                      className="lg:hidden text-xs font-bold text-[#FF8533]"
                    >
                      See All
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {suggestedAccounts.map((member) => (
                      <div
                        key={member.uid}
                        className="rounded-2xl bg-[#13131A] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => openUserProfile(member.uid)}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                        >
                          <UserAvatar
                            avatarId={member.avatarId}
                            username={member.username}
                            photoURL={member.photoURL}
                            uid={member.uid}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 text-sm font-bold text-white truncate group-hover:text-[#FF8533] transition-colors">
                              <span className="truncate">{member.username}</span>
                              {member.isPrivate && (
                                <Lock className="w-3 h-3 text-[#9C9CB0] shrink-0" />
                              )}
                            </div>
                            <div className="text-xs text-[#848499] truncate">{member.handle}</div>
                          </div>
                        </button>
                        {renderMemberAction(member)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {visiblePosts.map((post) => (
                <SocialPostCard
                  key={post.id}
                  post={post}
                  initialLiked={Boolean(likedMap[post.id])}
                  onDeleted={(postId) =>
                    setPosts((prev) => prev.filter((p) => p.id !== postId))
                  }
                  onUpdated={(postId, patch) =>
                    setPosts((prev) =>
                      prev.map((p) => (p.id === postId ? { ...p, ...patch } : p))
                    )
                  }
                />
              ))}
              {posts.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + FEED_PAGE_SIZE)}
                  className="w-full py-3 rounded-2xl bg-[#1A1A22] hover:bg-[#23232E] border border-white/12 text-xs font-bold text-[#E8E8F0] transition-colors"
                >
                  Show more posts ({posts.length - visibleCount} remaining)
                </button>
              )}
            </div>
          )}
        </section>

        {/* Column 2: Pending Requests + People Discovery Sidebar */}
        <aside
          className={`space-y-5 lg:sticky lg:top-20 ${
            mobileSection === 'feed' ? 'hidden lg:block' : 'block'
          }`}
        >
          {/* Pending Incoming Follow Requests */}
          {incomingRequests.length > 0 && (
            <div className="rounded-2xl border border-[#FF6B00]/35 bg-[#1D181B] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#FF8533]" />
                  <h2 className="font-display text-sm font-extrabold text-white">
                    Follow Requests ({incomingRequests.length})
                  </h2>
                </div>
              </div>

              <div className="space-y-3">
                {incomingRequests.map((req) => {
                  const isBusy = busyFollowUid === req.requesterUid;
                  return (
                    <div key={req.requesterUid} className="space-y-2 pt-2 border-t border-white/[0.07] first:border-t-0 first:pt-0">
                      <button
                        type="button"
                        onClick={() => openUserProfile(req.requesterUid)}
                        className="flex items-center gap-2.5 min-w-0 text-left group w-full"
                      >
                        <UserAvatar
                          avatarId={req.requesterAvatarId}
                          username={req.requesterUsername}
                          photoURL={req.requesterPhotoURL}
                          uid={req.requesterUid}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-white truncate group-hover:text-[#FF8533]">
                            {req.requesterUsername}
                          </div>
                          <div className="text-[11px] text-[#9C9CB0] truncate">
                            {req.requesterHandle}
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void approveRequestFrom(req.requesterUid)}
                          className="flex-1 py-1.5 rounded-lg bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-bold text-[#121216] disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void declineRequestFrom(req.requesterUid)}
                          className="flex-1 py-1.5 rounded-lg bg-white/[0.07] hover:bg-rose-500/20 text-xs font-bold text-[#D6D6E4] hover:text-rose-200 disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Discover People Panel */}
          <div className="rounded-2xl border border-white/[0.09] bg-[#1A1A22] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#22D3EE]" />
                <h2 className="font-display text-base font-extrabold text-white">
                  Discover People
                </h2>
              </div>
              <span className="text-xs text-[#848499] font-mono tabular-nums">
                {filteredPeople.length}
              </span>
            </div>

            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-[#848499] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={peopleSearch}
                  onChange={(e) => setPeopleSearch(e.target.value)}
                  placeholder="Search by name, @handle, or bio..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#121218] border border-white/10 text-xs text-white placeholder:text-[#7E7E94] focus:border-[#FF6B00] focus:outline-none"
                />
              </div>

              <select
                aria-label="Filter people by interest"
                value={selectedInterest}
                onChange={(e) => setSelectedInterest(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#121218] border border-white/10 text-xs text-[#E8E8F0] focus:border-[#FF6B00] focus:outline-none"
              >
                <option value="all">All Interests</option>
                {INTEREST_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            {loadingPeople ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
                <Loader2 className="w-4 h-4 animate-spin text-[#22D3EE]" />
                Finding members...
              </div>
            ) : filteredPeople.length === 0 ? (
              <div className="py-6 text-center space-y-1">
                <p className="text-xs font-bold text-white">No matching profiles found</p>
                <p className="text-[11px] text-[#848499]">
                  Try clearing your search or choosing another interest filter.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] max-h-[520px] overflow-y-auto pr-0.5">
                {filteredPeople.map((member) => {
                  const sharedCount = (member.interests ?? []).filter((id) =>
                    myInterestsSet.has(id)
                  ).length;
                  return (
                    <div
                      key={member.uid}
                      className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => openUserProfile(member.uid)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                      >
                        <UserAvatar
                          avatarId={member.avatarId}
                          username={member.username}
                          photoURL={member.photoURL}
                          uid={member.uid}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="text-sm font-bold text-white truncate group-hover:text-[#FF8533] transition-colors">
                              {member.username}
                            </span>
                            {member.isPrivate && (
                              <Lock
                                className="w-3 h-3 text-[#9C9CB0] shrink-0"
                                aria-label="Private account"
                              />
                            )}
                          </div>
                          <div className="text-xs text-[#848499] truncate">{member.handle}</div>
                          {sharedCount > 0 && (
                            <div className="text-[11px] text-[#22D3EE] font-medium mt-0.5">
                              {sharedCount} shared {sharedCount === 1 ? 'interest' : 'interests'}
                            </div>
                          )}
                        </div>
                      </button>

                      {renderMemberAction(member)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
