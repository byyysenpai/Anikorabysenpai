import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Clock,
  Edit3,
  Globe,
  Heart,
  ImagePlus,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Swords,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimeArtwork, UserAvatar } from '../components/AnimeArtwork';
import { ResourceMonitorPanel } from '../components/ResourceMonitorPanel';
import { FollowListModal } from '../components/social/FollowListModal';
import { ProfileImageUploadModal } from '../components/social/ProfileImageUploadModal';
import { SocialPostCard } from '../components/social/SocialPostCard';
import { SocialPostComposer } from '../components/social/SocialPostComposer';
import { EmptyState } from '../components/StateViews';
import { useAniverse } from '../context/AniverseContext';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { useSocial } from '../context/SocialContext';
import { AVATAR_PRESETS } from '../data/initialCommunityData';
import { getOrCreateDirectMessage } from '../services/chatService';
import {
  checkHandleAvailability,
  fetchLikedPostIds,
  fetchProfileMediaDataUrl,
  fetchUserPosts,
  removeProfileImage,
  subscribeSocialProfile,
  toHandleKey,
  uploadProfileImage,
} from '../services/socialService';
import { ANILIST_GENRES, getDisplayTitle } from '../types/anime';
import {
  FavoriteAnimeSummary,
  INLINE_PROFILE_BANNER_TOKEN,
  INTEREST_LABEL_MAP,
  SocialPost,
  SocialProfile,
} from '../types/social';

type ProfileTab = 'posts' | 'watchlist' | 'battles' | 'activity';

export const ProfilePage: React.FC = () => {
  const {
    state,
    stats,
    contentFilter,
    setContentFilter,
    openAnimeDetail,
    navigateTo,
    viewingProfileUid,
    openUserProfile,
    updateProfile,
    resetAllData,
    pushToast,
  } = useAniverse();

  const {
    user,
    signingIn,
    myPublicProfile,
    privateSettings,
    isPlatformAdmin,
    signInWithGoogle,
    signOut,
    updateSocialProfile,
  } = useAuth();

  const { setActiveConversationId } = useChat();
  const {
    followingSet,
    incomingRequests,
    busyFollowUid,
    openOnboardingModal,
    getRelationshipStatus,
    followUser,
    unfollowTarget,
    cancelRequestTo,
    approveRequestFrom,
    declineRequestFrom,
  } = useSocial();

  const isViewingOther = Boolean(viewingProfileUid && viewingProfileUid !== user?.uid);
  const activeUid = isViewingOther ? viewingProfileUid : user?.uid ?? null;

  // Remote profile subscription when viewing another user
  const [viewedProfile, setViewedProfile] = useState<SocialProfile | null>(null);
  const [loadingViewedProfile, setLoadingViewedProfile] = useState(false);

  useEffect(() => {
    if (!isViewingOther || !viewingProfileUid) {
      setViewedProfile(null);
      setLoadingViewedProfile(false);
      return;
    }
    setLoadingViewedProfile(true);
    const unsub = subscribeSocialProfile(viewingProfileUid, (prof) => {
      setViewedProfile(prof);
      setLoadingViewedProfile(false);
    });
    return () => unsub();
  }, [isViewingOther, viewingProfileUid]);

  const activeProfile: SocialProfile | null = isViewingOther ? viewedProfile : myPublicProfile;

  // Banner media resolution (supports Firebase Storage HTTPS URL or Firestore inline fallback)
  const [resolvedBannerUrl, setResolvedBannerUrl] = useState<string | null>(null);
  const bannerVersion = activeProfile?.bannerUpdatedAt?.toMillis() ?? '';
  const avatarVersion = activeProfile?.avatarUpdatedAt?.toMillis() ?? '';

  useEffect(() => {
    let active = true;
    const raw = activeProfile?.bannerURL?.trim();
    if (!raw) {
      setResolvedBannerUrl(null);
      return;
    }
    if (raw === INLINE_PROFILE_BANNER_TOKEN && activeProfile?.uid) {
      void fetchProfileMediaDataUrl(activeProfile.uid, 'banner', bannerVersion).then((dataUrl) => {
        if (active) setResolvedBannerUrl(dataUrl);
      });
    } else if (/^https?:\/\//i.test(raw) || raw.startsWith('data:image/')) {
      setResolvedBannerUrl(raw);
    } else {
      setResolvedBannerUrl(null);
    }
    return () => {
      active = false;
    };
  }, [activeProfile?.bannerURL, activeProfile?.uid, bannerVersion]);

  // Relationship & Privacy access check
  const relStatus = activeUid ? getRelationshipStatus(activeUid) : 'none';
  const isTargetPrivate = Boolean(activeProfile?.isPrivate);
  const viewerFollowsTarget = Boolean(activeUid && followingSet.has(activeUid));
  const canViewProtectedContent = !isViewingOther || !isTargetPrivate || viewerFollowsTarget;

  // UI states
  const [tab, setTab] = useState<ProfileTab>('posts');
  const [editing, setEditing] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [uploadModalKind, setUploadModalKind] = useState<'avatar' | 'banner' | null>(null);
  const [followModalKind, setFollowModalKind] = useState<'followers' | 'following' | null>(null);
  const [startingDm, setStartingDm] = useState(false);

  // Reset tab when switching between own profile and another user's profile
  useEffect(() => {
    setEditing(false);
    setTab(isViewingOther ? 'posts' : user ? 'posts' : 'watchlist');
  }, [isViewingOther, viewingProfileUid, user]);

  // Edit profile form states
  const [username, setUsername] = useState(myPublicProfile?.username || state.profile.username);
  const [handle, setHandle] = useState(myPublicProfile?.handle || state.profile.handle);
  const [bio, setBio] = useState(myPublicProfile?.bio || state.profile.bio);
  const [avatarId, setAvatarId] = useState(myPublicProfile?.avatarId || state.profile.avatarId);
  const [favoriteGenre, setFavoriteGenre] = useState(state.profile.favoriteGenre);
  const [locationInput, setLocationInput] = useState(privateSettings.location || '');
  const [showLocationInput, setShowLocationInput] = useState(privateSettings.showLocation);
  const [isPrivateInput, setIsPrivateInput] = useState(privateSettings.isPrivate);
  const [isDiscoverableInput, setIsDiscoverableInput] = useState(
    myPublicProfile?.isDiscoverable !== false
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [handleCheck, setHandleCheck] = useState<{
    status: 'idle' | 'checking' | 'available' | 'taken' | 'invalid';
    normalized: string;
  }>({ status: 'idle', normalized: '' });

  // Hydrate edit form when opening editor
  useEffect(() => {
    if (!editing) return;
    setUsername(myPublicProfile?.username || state.profile.username);
    setHandle(myPublicProfile?.handle || state.profile.handle);
    setBio(myPublicProfile?.bio ?? state.profile.bio);
    setAvatarId(myPublicProfile?.avatarId || state.profile.avatarId);
    setFavoriteGenre(state.profile.favoriteGenre);
    setLocationInput(privateSettings.location || myPublicProfile?.location || '');
    setShowLocationInput(privateSettings.showLocation);
    setIsPrivateInput(Boolean(myPublicProfile?.isPrivate ?? privateSettings.isPrivate));
    setIsDiscoverableInput(myPublicProfile?.isDiscoverable !== false);
    setHandleCheck({ status: 'idle', normalized: '' });
  }, [editing, myPublicProfile, privateSettings, state.profile]);

  // Live debounced handle uniqueness check when editing signed-in profile
  useEffect(() => {
    if (!editing || !user) return;
    const currentKey = toHandleKey(myPublicProfile?.handle || '');
    const candidateKey = toHandleKey(handle);
    if (!candidateKey || candidateKey.length < 2) {
      setHandleCheck({ status: 'invalid', normalized: `@${candidateKey}` });
      return;
    }
    if (candidateKey === currentKey) {
      setHandleCheck({ status: 'idle', normalized: `@${candidateKey}` });
      return;
    }
    setHandleCheck({ status: 'checking', normalized: `@${candidateKey}` });
    const timer = window.setTimeout(() => {
      void checkHandleAvailability(handle, user.uid).then((res) => {
        setHandleCheck({
          status: res.available ? 'available' : 'taken',
          normalized: res.normalizedHandle,
        });
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [editing, handle, user, myPublicProfile?.handle]);

  // Posts for the active profile
  const [profilePosts, setProfilePosts] = useState<SocialPost[]>([]);
  const [likedPostMap, setLikedPostMap] = useState<Record<string, boolean>>({});
  const [loadingPosts, setLoadingPosts] = useState(false);

  const loadPosts = useCallback(async () => {
    if (!activeUid || !canViewProtectedContent) {
      setProfilePosts([]);
      return;
    }
    setLoadingPosts(true);
    try {
      const posts = await fetchUserPosts(
        activeUid,
        user?.uid ?? null,
        isTargetPrivate,
        viewerFollowsTarget
      );
      setProfilePosts(posts);
      if (user && posts.length > 0) {
        const likes = await fetchLikedPostIds(
          posts.map((p) => p.id),
          user.uid
        );
        setLikedPostMap(likes);
      } else {
        setLikedPostMap({});
      }
    } finally {
      setLoadingPosts(false);
    }
  }, [activeUid, canViewProtectedContent, user, isTargetPrivate, viewerFollowsTarget]);

  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  // Local watchlist & derived stats (preserved from existing app)
  const watchlistItems = useMemo(
    () =>
      Object.values(state.watchlist).sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ),
    [state.watchlist]
  );

  const localFavoriteAnime = useMemo(
    () => watchlistItems.filter((entry) => entry.isFavorite),
    [watchlistItems]
  );

  // Automatically sync local favourite anime summaries to the unified cloud profile (max 10)
  const lastSyncedFavKeyRef = useRef<string>('');
  useEffect(() => {
    if (!user || !myPublicProfile) return;
    const summaries: FavoriteAnimeSummary[] = localFavoriteAnime.slice(0, 10).map((entry) => ({
      id: entry.animeId,
      title: getDisplayTitle(entry.anime.title).slice(0, 120),
      coverUrl: (entry.anime.coverImage.large || entry.anime.coverImage.medium || '').slice(0, 500),
      year: entry.anime.seasonYear ?? null,
    }));
    const nextKey = JSON.stringify(summaries.map((s) => s.id));
    const existingKey = JSON.stringify((myPublicProfile.favoriteAnime ?? []).map((s) => s.id));
    if (nextKey === existingKey || nextKey === lastSyncedFavKeyRef.current) return;
    lastSyncedFavKeyRef.current = nextKey;
    void updateSocialProfile({ favoriteAnime: summaries }).catch(() => {
      // Non-blocking background sync
    });
  }, [user, myPublicProfile, localFavoriteAnime, updateSocialProfile]);

  const voteHistory = useMemo(
    () =>
      Object.values(state.battleVotes).sort(
        (a, b) => new Date(b.votedAt).getTime() - new Date(a.votedAt).getTime()
      ),
    [state.battleVotes]
  );

  const userReviews = useMemo(() => {
    const fromWatchlist = watchlistItems
      .filter((e) => e.personalReview.trim().length > 0)
      .map((e) => ({
        id: `wl-${e.animeId}`,
        animeId: e.animeId,
        animeTitle: getDisplayTitle(e.anime.title),
        rating: e.rating,
        text: e.personalReview,
        source: 'Personal Note',
        date: new Date(e.updatedAt).toLocaleDateString(),
      }));

    const fromCommunity = state.posts
      .filter((p) => p.isUserAuthored)
      .map((p) => ({
        id: p.id,
        animeId: p.animeId,
        animeTitle: p.animeTitle,
        rating: p.rating ?? null,
        text: `${p.title} — ${p.content}`,
        source: `Community ${p.type}`,
        date: p.createdAt,
      }));

    return [...fromCommunity, ...fromWatchlist];
  }, [watchlistItems, state.posts]);

  const topGenres = useMemo(() => {
    const counts = new Map<string, number>();
    watchlistItems.forEach((entry) => {
      entry.anime.genres.forEach((g) => counts.set(g, (counts.get(g) ?? 0) + 1));
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
  }, [watchlistItems]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || savingProfile) return;
    if (user && (handleCheck.status === 'taken' || handleCheck.status === 'invalid')) {
      pushToast('Please choose an available handle (at least 2 letters/numbers).', 'error');
      return;
    }

    const cleanHandle = handle.trim().startsWith('@')
      ? handle.trim()
      : `@${handle.trim()}`;

    setSavingProfile(true);
    try {
      if (user) {
        const updated = await updateSocialProfile({
          username: username.trim(),
          handle: cleanHandle,
          bio: bio.trim(),
          avatarId,
          location: locationInput.trim(),
          showLocation: showLocationInput,
          isPrivate: isPrivateInput,
          isDiscoverable: isDiscoverableInput,
        });
        if (updated) {
          updateProfile({
            username: updated.username,
            handle: updated.handle,
            bio: updated.bio,
            avatarId: updated.avatarId,
            favoriteGenre,
          });
        }
        pushToast('Profile and privacy settings saved.', 'success');
      } else {
        updateProfile({
          username: username.trim(),
          handle: cleanHandle,
          bio: bio.trim(),
          avatarId,
          favoriteGenre,
        });
      }
      setEditing(false);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleUploadImage = async (blob: Blob, dataUrl: string) => {
    if (!user || !uploadModalKind) return;
    const prevPath =
      uploadModalKind === 'avatar'
        ? myPublicProfile?.avatarStoragePath
        : myPublicProfile?.bannerStoragePath;
    await uploadProfileImage(user.uid, uploadModalKind, blob, dataUrl, prevPath);
    pushToast(
      uploadModalKind === 'avatar' ? 'Profile picture updated.' : 'Cover banner updated.',
      'success'
    );
  };

  const handleRemoveImage = async () => {
    if (!user || !uploadModalKind) return;
    const existingUrl =
      uploadModalKind === 'avatar' ? myPublicProfile?.photoURL : myPublicProfile?.bannerURL;
    const existingPath =
      uploadModalKind === 'avatar'
        ? myPublicProfile?.avatarStoragePath
        : myPublicProfile?.bannerStoragePath;
    await removeProfileImage(user.uid, uploadModalKind, existingUrl, existingPath);
    pushToast(
      uploadModalKind === 'avatar' ? 'Profile picture removed.' : 'Cover banner removed.'
    );
  };

  const handleMessageUser = async () => {
    if (!user || !myPublicProfile || !viewedProfile || startingDm) return;
    setStartingDm(true);
    try {
      const conv = await getOrCreateDirectMessage(myPublicProfile, viewedProfile);
      setActiveConversationId(conv.id);
      navigateTo('chats');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not open direct message.', 'error');
    } finally {
      setStartingDm(false);
    }
  };

  // Loading / Not found state when viewing another user
  if (isViewingOther && loadingViewedProfile && !viewedProfile) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-[#B8B8C7]">
        <Loader2 className="w-7 h-7 animate-spin text-[#FF6B00]" />
        <p className="text-sm font-medium">Loading profile...</p>
      </div>
    );
  }

  if (isViewingOther && !loadingViewedProfile && !viewedProfile) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => openUserProfile(null)}
          className="inline-flex items-center gap-2 text-xs font-bold text-[#FF8533] hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to My Profile
        </button>
        <EmptyState
          title="Profile not found"
          description="This ANIKORA profile may no longer exist or could not be loaded."
          actionLabel="Explore Social Feed"
          onAction={() => navigateTo('feed')}
        />
      </div>
    );
  }

  const displayName = activeProfile?.username || state.profile.username;
  const displayHandle = activeProfile?.handle || state.profile.handle;
  const displayBio = activeProfile?.bio ?? state.profile.bio;
  const displayAvatarId = activeProfile?.avatarId || state.profile.avatarId;
  const displayPhotoURL = activeProfile?.photoURL;
  const displayInterests = activeProfile?.interests ?? [];
  const displayLocation =
    activeProfile?.showLocation && activeProfile?.location ? activeProfile.location : '';
  const joinedLabel = activeProfile?.joinedAt
    ? new Date(activeProfile.joinedAt.toMillis()).toLocaleDateString(undefined, {
        month: 'short',
        year: 'numeric',
      })
    : state.profile.joinedDate;

  const followersCount = activeProfile?.followersCount ?? 0;
  const followingCount = activeProfile?.followingCount ?? 0;
  const postsCount = activeProfile?.postsCount ?? profilePosts.length;
  const remoteFavoriteAnime = activeProfile?.favoriteAnime ?? [];

  return (
    <div className="space-y-8">
      {/* Top back bar when viewing another user's profile */}
      {isViewingOther && (
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigateTo('feed')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1A1A22] border border-white/10 text-xs font-bold text-[#D6D6E4] hover:text-white hover:border-[#FF6B00]/50 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-[#FF8533]" />
            Back to Feed
          </button>
          {user && (
            <button
              type="button"
              onClick={() => openUserProfile(null)}
              className="text-xs font-semibold text-[#9C9CB0] hover:text-[#FF8533] transition-colors"
            >
              View My Profile
            </button>
          )}
        </div>
      )}

      {/* Unified Social Profile Hero Card with Cover Banner & Avatar */}
      <section className="relative rounded-3xl overflow-hidden border border-white/[0.11] bg-[#17171F] shadow-2xl shadow-black/40">
        {/* Cover Banner */}
        <div className="relative h-40 sm:h-52 w-full overflow-hidden bg-gradient-to-br from-[#2A1710] via-[#1C162A] to-[#12202A]">
          {resolvedBannerUrl ? (
            <img
              src={resolvedBannerUrl}
              alt={`${displayName} cover banner`}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <>
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(255,107,0,0.28),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(139,92,246,0.26),transparent_55%),radial-gradient(ellipse_at_center,rgba(34,211,238,0.12),transparent_60%)]"
              />
              <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] ani-accent-bar" />
            </>
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#17171F] via-[#17171F]/25 to-transparent"
          />

          {!isViewingOther && user && (
            <button
              type="button"
              onClick={() => setUploadModalKind('banner')}
              className="absolute top-3.5 right-3.5 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#121216]/80 hover:bg-[#121216] backdrop-blur-md border border-white/15 text-xs font-bold text-white transition-colors min-h-[38px]"
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#FF8533]" />
              {activeProfile?.bannerURL ? 'Edit Cover' : 'Add Cover'}
            </button>
          )}
        </div>

        {/* Profile Identity & Actions */}
        <div className="px-5 sm:px-8 pb-6 sm:pb-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 -mt-12 sm:-mt-14 relative z-10">
            <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-5">
              {/* Avatar with Upload Overlay on Own Profile */}
              <div className="relative w-fit shrink-0">
                <div className="rounded-2xl p-1 bg-[#17171F] ring-2 ring-white/10 shadow-2xl">
                  <UserAvatar
                    avatarId={displayAvatarId}
                    username={displayName}
                    photoURL={displayPhotoURL}
                    uid={activeProfile?.uid}
                    avatarVersion={avatarVersion}
                    size="xl"
                  />
                </div>
                {!isViewingOther && user && (
                  <button
                    type="button"
                    onClick={() => setUploadModalKind('avatar')}
                    aria-label="Update profile picture"
                    title="Update profile picture"
                    className="absolute -bottom-1.5 -right-1.5 w-9 h-9 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-[#121216] border-2 border-[#17171F] flex items-center justify-center shadow-lg transition-transform active:scale-95"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="space-y-1.5 pb-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                    {displayName}
                  </h1>
                  <span className="text-sm font-semibold text-[#22D3EE]">{displayHandle}</span>
                  {isTargetPrivate && (
                    <span
                      title="Private account"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#EC4899]"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Private
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#9C9CB0]">
                  <span>Joined {joinedLabel}</span>
                  {displayLocation && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-[#D6D6E4]">
                        <MapPin className="w-3.5 h-3.5 text-[#FF8533]" />
                        {displayLocation}
                      </span>
                    </>
                  )}
                  {!isViewingOther && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        Favorite Genre:{' '}
                        <span className="text-[#EC4899] font-semibold">
                          {state.profile.favoriteGenre}
                        </span>
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isViewingOther && viewedProfile ? (
                <>
                  {user ? (
                    <>
                      {relStatus === 'none' && (
                        <button
                          type="button"
                          disabled={busyFollowUid === viewedProfile.uid}
                          onClick={() => void followUser(viewedProfile)}
                          className="ani-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold min-h-[42px] disabled:opacity-50"
                        >
                          <UserPlus className="w-4 h-4" />
                          {viewedProfile.isPrivate ? 'Request to Follow' : 'Follow'}
                        </button>
                      )}
                      {relStatus === 'requested' && (
                        <button
                          type="button"
                          disabled={busyFollowUid === viewedProfile.uid}
                          onClick={() => void cancelRequestTo(viewedProfile.uid)}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-xs font-bold text-amber-200 min-h-[42px] transition-colors disabled:opacity-50"
                        >
                          <Clock className="w-4 h-4" />
                          Requested (Cancel)
                        </button>
                      )}
                      {relStatus === 'following' && (
                        <button
                          type="button"
                          disabled={busyFollowUid === viewedProfile.uid}
                          onClick={() => void unfollowTarget(viewedProfile.uid)}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.07] hover:bg-rose-500/15 border border-white/15 hover:border-rose-400/40 text-xs font-bold text-white hover:text-rose-200 min-h-[42px] transition-colors disabled:opacity-50"
                        >
                          <UserCheck className="w-4 h-4 text-[#22D3EE]" />
                          Following
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={startingDm}
                        onClick={() => void handleMessageUser()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#22222E] hover:bg-[#2B2B3A] border border-white/15 text-xs font-bold text-white min-h-[42px] transition-colors disabled:opacity-50"
                      >
                        {startingDm ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <MessageCircle className="w-4 h-4 text-[#8B5CF6]" />
                        )}
                        Message
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={() => void signInWithGoogle()}
                      className="ani-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold min-h-[42px]"
                    >
                      <LogIn className="w-4 h-4" />
                      Sign In to Follow
                    </button>
                  )}
                </>
              ) : (
                <>
                  {user ? (
                    <button
                      type="button"
                      onClick={() => void signOut()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/15 text-xs font-semibold text-[#E8E8F0] hover:border-[#EC4899]/50 hover:text-pink-200 transition-colors min-h-[40px] whitespace-nowrap"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={() => void signInWithGoogle()}
                      className="ani-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold min-h-[40px] whitespace-nowrap disabled:opacity-60"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      {signingIn ? 'Signing in...' : 'Sign In with Google'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setContentFilter(contentFilter === 'safe' ? 'standard' : 'safe')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/12 border border-emerald-400/30 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 transition-colors min-h-[40px] whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {contentFilter === 'safe' ? 'Safe Mode: On' : 'Standard (No 18+)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#22222E] hover:bg-[#2C2C3B] border border-[#FF6B00]/40 text-xs font-bold text-white transition-colors min-h-[40px] whitespace-nowrap"
                  >
                    {editing ? <X className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5 text-[#FF8533]" />}
                    {editing ? 'Cancel' : 'Edit Profile & Privacy'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Bio + Social Counters + Interests */}
          <div className="space-y-4">
            {displayBio && (
              <p className="text-sm sm:text-[15px] text-[#E8E8F0] leading-relaxed max-w-3xl">
                {displayBio}
              </p>
            )}

            {/* Posts / Followers / Following Interactive Counts */}
            {activeProfile && (
              <div className="flex flex-wrap items-center gap-6 pt-1">
                <button
                  type="button"
                  onClick={() => setTab('posts')}
                  className="text-left group min-h-[40px] flex items-baseline gap-1.5"
                >
                  <span className="font-mono text-lg font-extrabold text-white tabular-nums group-hover:text-[#FF8533] transition-colors">
                    {postsCount}
                  </span>
                  <span className="text-xs font-medium text-[#9C9CB0]">
                    {postsCount === 1 ? 'Post' : 'Posts'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canViewProtectedContent}
                  onClick={() => setFollowModalKind('followers')}
                  className="text-left group min-h-[40px] flex items-baseline gap-1.5 disabled:opacity-60 disabled:cursor-default"
                >
                  <span className="font-mono text-lg font-extrabold text-white tabular-nums group-hover:text-[#22D3EE] transition-colors">
                    {followersCount}
                  </span>
                  <span className="text-xs font-medium text-[#9C9CB0]">
                    {followersCount === 1 ? 'Follower' : 'Followers'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canViewProtectedContent}
                  onClick={() => setFollowModalKind('following')}
                  className="text-left group min-h-[40px] flex items-baseline gap-1.5 disabled:opacity-60 disabled:cursor-default"
                >
                  <span className="font-mono text-lg font-extrabold text-white tabular-nums group-hover:text-[#8B5CF6] transition-colors">
                    {followingCount}
                  </span>
                  <span className="text-xs font-medium text-[#9C9CB0]">Following</span>
                </button>
              </div>
            )}

            {/* Interests & Hobbies Row */}
            {(displayInterests.length > 0 || (!isViewingOther && user)) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#9C9CB0]">
                  <Sparkles className="w-3.5 h-3.5 text-[#FF8533]" />
                  Interests:
                </span>
                {displayInterests.length > 0 ? (
                  <span className="text-[#E4E4EE] font-medium">
                    {displayInterests
                      .map((id) => INTEREST_LABEL_MAP[id] || id)
                      .join(' · ')}
                  </span>
                ) : (
                  <span className="text-[#848499]">None selected yet</span>
                )}
                {!isViewingOther && user && (
                  <button
                    type="button"
                    onClick={openOnboardingModal}
                    className="text-[#FF8533] hover:text-[#FFA35C] font-bold transition-colors"
                  >
                    Edit Interests
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Inline Edit Profile & Privacy Settings Drawer (Own Profile Only) */}
          {!isViewingOther && editing && (
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="pt-6 border-t border-white/[0.09] space-y-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="prof-username" className="block text-xs font-semibold text-[#22D3EE]">
                    Display Name
                  </label>
                  <input
                    id="prof-username"
                    type="text"
                    required
                    maxLength={40}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#111117] border border-white/15 text-sm text-white focus:border-[#FF6B00] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="prof-handle" className="block text-xs font-semibold text-[#22D3EE]">
                    Unique Handle
                  </label>
                  <input
                    id="prof-handle"
                    type="text"
                    required
                    maxLength={32}
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#111117] border border-white/15 text-sm text-white focus:border-[#FF6B00] focus:outline-none"
                  />
                  {user && handleCheck.status !== 'idle' && (
                    <p
                      className={`text-[11px] font-medium ${
                        handleCheck.status === 'available'
                          ? 'text-emerald-300'
                          : handleCheck.status === 'taken' || handleCheck.status === 'invalid'
                            ? 'text-[#EC4899]'
                            : 'text-[#9C9CB0]'
                      }`}
                    >
                      {handleCheck.status === 'checking' && 'Checking handle availability...'}
                      {handleCheck.status === 'available' && `${handleCheck.normalized} is available`}
                      {handleCheck.status === 'taken' && `${handleCheck.normalized} is already taken`}
                      {handleCheck.status === 'invalid' && 'Use at least 2 letters or numbers'}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="prof-genre" className="block text-xs font-semibold text-[#EC4899]">
                    Favorite Anime Genre
                  </label>
                  <select
                    id="prof-genre"
                    value={favoriteGenre}
                    onChange={(e) => setFavoriteGenre(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#111117] border border-white/15 text-sm text-white focus:border-[#EC4899] focus:outline-none"
                  >
                    {ANILIST_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="prof-bio" className="block text-xs font-semibold text-[#D6D6E4]">
                    Bio
                  </label>
                  <textarea
                    id="prof-bio"
                    rows={2}
                    maxLength={240}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#111117] border border-white/15 text-sm text-white focus:border-[#FF6B00] focus:outline-none"
                  />
                </div>

                {user && (
                  <div className="space-y-1.5">
                    <label htmlFor="prof-location" className="block text-xs font-semibold text-[#D6D6E4]">
                      Location (Optional)
                    </label>
                    <input
                      id="prof-location"
                      type="text"
                      maxLength={80}
                      placeholder="City, Country (hidden unless enabled below)"
                      value={locationInput}
                      onChange={(e) => setLocationInput(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-[#111117] border border-white/15 text-sm text-white placeholder:text-[#7E7E94] focus:border-[#FF6B00] focus:outline-none"
                    />
                    <label className="inline-flex items-center gap-2 pt-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showLocationInput}
                        onChange={(e) => setShowLocationInput(e.target.checked)}
                        className="w-4 h-4 rounded accent-[#FF6B00]"
                      />
                      <span className="text-xs text-[#B8B8C7]">
                        Display location on my public profile
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {/* Privacy Controls for Unified Account */}
              {user && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#121218] border border-white/[0.08] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPrivateInput}
                      onChange={(e) => setIsPrivateInput(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#EC4899]"
                    />
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                        {isPrivateInput ? (
                          <Lock className="w-3.5 h-3.5 text-[#EC4899]" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
                        )}
                        Private Account
                      </div>
                      <p className="text-[11px] text-[#9C9CB0] leading-relaxed">
                        Only approved followers can see your posts, followers, and following lists.
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#121218] border border-white/[0.08] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isDiscoverableInput}
                      onChange={(e) => setIsDiscoverableInput(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#22D3EE]"
                    />
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                        <Users className="w-3.5 h-3.5 text-[#22D3EE]" />
                        Appear in People Discovery
                      </div>
                      <p className="text-[11px] text-[#9C9CB0] leading-relaxed">
                        Allow other ANIKORA members to find your profile when browsing people and chats.
                      </p>
                    </div>
                  </label>
                </div>
              )}

              {/* Fallback Emblem Picker */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#D6D6E4]">
                  Fallback Avatar Emblem (used when no custom photo is uploaded)
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {AVATAR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setAvatarId(preset.id)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                        avatarId === preset.id
                          ? 'border-[#FF6B00] bg-[#FF6B00]/16 text-white'
                          : 'border-white/10 bg-[#121218] text-[#B8B8C7] hover:border-white/25'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: preset.accent }}
                      />
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div>
                  {!confirmReset ? (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#848499] hover:text-rose-300 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Local Watchlist &amp; Votes
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-rose-300 font-medium">Reset local watchlist &amp; votes?</span>
                      <button
                        type="button"
                        onClick={() => {
                          resetAllData();
                          setConfirmReset(false);
                          setEditing(false);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="px-2.5 py-1 rounded-lg bg-white/10 text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  {user && (
                    <button
                      type="button"
                      onClick={openOnboardingModal}
                      className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-xs font-bold text-[#E8E8F0] transition-colors"
                    >
                      Edit Interests
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="ani-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold disabled:opacity-50"
                  >
                    {savingProfile ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    {savingProfile ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Watchlist & Arena Stats Bar (Own Profile) */}
          {!isViewingOther && (
            <div className="pt-5 border-t border-white/[0.08] space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                {[
                  { label: 'Total Anime', value: stats.totalTracked, color: 'text-[#22D3EE]' },
                  { label: 'Episodes', value: stats.totalEpisodesWatched, color: 'text-[#FF8533]' },
                  { label: 'Hours Watched', value: `${stats.estimatedHours}h`, color: 'text-emerald-300' },
                  {
                    label: 'Mean Score',
                    value: stats.meanScore !== null ? `${stats.meanScore}/10` : '—',
                    color: 'text-[#FACC15]',
                  },
                  { label: 'Arena Votes', value: stats.votesCast, color: 'text-[#EC4899]' },
                ].map((s) => (
                  <div key={s.label}>
                    <div className="text-xs text-[#848499]">{s.label}</div>
                    <div className={`font-mono text-xl sm:text-2xl font-extrabold tabular-nums mt-0.5 ${s.color}`}>
                      {s.value}
                    </div>
                  </div>
                ))}
              </div>

              {stats.totalTracked > 0 && (
                <div className="space-y-2">
                  <div className="h-2 w-full rounded-full bg-[#101016] overflow-hidden flex gap-0.5">
                    <div
                      className="bg-[#22D3EE]"
                      style={{ width: `${(stats.watching / stats.totalTracked) * 100}%` }}
                    />
                    <div
                      className="bg-emerald-400"
                      style={{ width: `${(stats.completed / stats.totalTracked) * 100}%` }}
                    />
                    <div
                      className="bg-[#8B5CF6]"
                      style={{ width: `${(stats.planToWatch / stats.totalTracked) * 100}%` }}
                    />
                    <div
                      className="bg-[#FACC15]"
                      style={{ width: `${(stats.onHold / stats.totalTracked) * 100}%` }}
                    />
                    <div
                      className="bg-[#EC4899]"
                      style={{ width: `${(stats.dropped / stats.totalTracked) * 100}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8B8C7] tabular-nums">
                    <span>
                      <span className="text-[#22D3EE] font-semibold">Watching {stats.watching}</span> ·{' '}
                      <span className="text-emerald-300 font-semibold">Completed {stats.completed}</span> ·{' '}
                      <span className="text-[#A78BFA] font-semibold">Plan {stats.planToWatch}</span> ·{' '}
                      <span className="text-[#FACC15] font-semibold">On Hold {stats.onHold}</span> ·{' '}
                      <span className="text-[#EC4899] font-semibold">Dropped {stats.dropped}</span>
                    </span>
                    {topGenres.length > 0 && (
                      <span>
                        Top Genres:{' '}
                        <span className="text-white font-medium">
                          {topGenres.map(([genre, count]) => `${genre} (${count})`).join(' · ')}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Incoming Follow Requests Panel (Own Profile Only) */}
      {!isViewingOther && user && incomingRequests.length > 0 && (
        <section className="rounded-2xl border border-[#FF6B00]/35 bg-[#1D181A] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#FF8533]" />
              <h2 className="font-display text-base font-extrabold text-white">
                Follow Requests ({incomingRequests.length})
              </h2>
            </div>
            <span className="text-xs text-[#9C9CB0]">Approve to let them follow your account</span>
          </div>

          <div className="divide-y divide-white/[0.07]">
            {incomingRequests.map((req) => {
              const isBusy = busyFollowUid === req.requesterUid;
              return (
                <div
                  key={req.requesterUid}
                  className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => openUserProfile(req.requesterUid)}
                    className="flex items-center gap-3 min-w-0 text-left group"
                  >
                    <UserAvatar
                      avatarId={req.requesterAvatarId}
                      username={req.requesterUsername}
                      photoURL={req.requesterPhotoURL}
                      uid={req.requesterUid}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate group-hover:text-[#FF8533] transition-colors">
                        {req.requesterUsername}
                      </div>
                      <div className="text-xs text-[#9C9CB0] truncate">{req.requesterHandle}</div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void approveRequestFrom(req.requesterUid)}
                      className="px-3.5 py-2 rounded-xl bg-[#FF6B00] hover:bg-[#FF8533] text-xs font-bold text-[#121216] transition-colors min-h-[38px] disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void declineRequestFrom(req.requesterUid)}
                      className="px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-rose-500/20 border border-white/10 text-xs font-bold text-[#D6D6E4] hover:text-rose-200 transition-colors min-h-[38px] disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Favourite Anime Showcase */}
      {(!isViewingOther || remoteFavoriteAnime.length > 0) && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Heart className="w-4 h-4 text-[#EC4899] fill-[#EC4899]" />
              <h2 className="font-display text-xl font-extrabold text-white">
                Favourite Anime ({isViewingOther ? remoteFavoriteAnime.length : localFavoriteAnime.length})
              </h2>
            </div>
            {!isViewingOther && (
              <button
                type="button"
                onClick={() => navigateTo('my-anime')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF8533] hover:text-[#FFA35C] whitespace-nowrap"
              >
                Manage List
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isViewingOther ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
              {remoteFavoriteAnime.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openAnimeDetail(item.id)}
                  className="text-left group space-y-2"
                >
                  <div className="aspect-[3/4] rounded-2xl overflow-hidden border border-white/15 bg-[#16161E] transition-transform group-hover:-translate-y-1">
                    <AnimeArtwork
                      src={item.coverUrl}
                      alt={item.title}
                      title={item.title}
                      className="w-full h-full"
                      imageClassName="transition-transform duration-300 group-hover:scale-105"
                    />
                  </div>
                  <div className="text-sm font-bold text-white group-hover:text-[#FF8533] truncate">
                    {item.title}
                  </div>
                  {item.year && (
                    <div className="text-xs text-[#9C9CB0] tabular-nums">{item.year}</div>
                  )}
                </button>
              ))}
            </div>
          ) : localFavoriteAnime.length === 0 ? (
            <EmptyState
              title="No favourite anime pinned yet"
              description="Tap the heart button on any anime detail page or inside My Anime to showcase your all-time favorites on your profile."
              actionLabel="Discover Anime"
              onAction={() => navigateTo('discover')}
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
              {localFavoriteAnime.map((entry) => {
                const title = getDisplayTitle(entry.anime.title);
                return (
                  <button
                    key={entry.animeId}
                    type="button"
                    onClick={() => openAnimeDetail(entry.animeId)}
                    className="text-left group space-y-2"
                  >
                    <div
                      className="aspect-[3/4] rounded-2xl overflow-hidden border border-white/15 bg-[#16161E] transition-all group-hover:-translate-y-1"
                      style={{
                        boxShadow: `0 14px 28px -14px ${entry.anime.coverImage.color || '#FF6B00'}55`,
                      }}
                    >
                      <AnimeArtwork
                        src={entry.anime.coverImage.large || entry.anime.coverImage.medium}
                        alt={title}
                        title={title}
                        accentHex={entry.anime.coverImage.color}
                        className="w-full h-full"
                        imageClassName="transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <div className="text-sm font-bold text-white group-hover:text-[#FF8533] truncate">
                      {title}
                    </div>
                    <div className="text-xs text-[#FACC15] font-medium tabular-nums">
                      {entry.rating ? `Your score: ${entry.rating}/10` : `${entry.anime.seasonYear ?? 'TBA'}`}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Profile Content Section */}
      {isViewingOther ? (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-extrabold text-white">
            Posts {canViewProtectedContent ? `(${profilePosts.length})` : ''}
          </h2>

          {!canViewProtectedContent ? (
            <div className="rounded-3xl border border-white/10 bg-[#1A1A22] p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#EC4899]/15 border border-[#EC4899]/35 text-[#EC4899] mx-auto flex items-center justify-center">
                <Lock className="w-6 h-6" />
              </div>
              <h3 className="font-display text-lg font-extrabold text-white">
                This account is private
              </h3>
              <p className="text-sm text-[#9C9CB0] max-w-md mx-auto">
                Send a follow request to see {displayName}&apos;s posts, followers, and following list.
              </p>
            </div>
          ) : loadingPosts ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
              <Loader2 className="w-4 h-4 animate-spin text-[#FF6B00]" />
              Loading posts...
            </div>
          ) : profilePosts.length === 0 ? (
            <EmptyState
              title="No posts yet"
              description={`${displayName} hasn't shared any social posts yet.`}
            />
          ) : (
            <div className="space-y-4 max-w-3xl">
              {profilePosts.map((post) => (
                <SocialPostCard
                  key={post.id}
                  post={post}
                  initialLiked={Boolean(likedPostMap[post.id])}
                  onDeleted={(postId) =>
                    setProfilePosts((prev) => prev.filter((p) => p.id !== postId))
                  }
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-5">
          {/* Sub-Tabs for Own Profile */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#1A1A22] border border-white/[0.09] w-fit max-w-full overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('posts')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 tabular-nums ${
                tab === 'posts'
                  ? 'bg-[#FF6B00] text-[#121216] shadow-md shadow-[#FF6B00]/25'
                  : 'text-[#B8B8C7] hover:text-white'
              }`}
            >
              Posts ({profilePosts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('watchlist')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 tabular-nums ${
                tab === 'watchlist'
                  ? 'bg-[#22D3EE] text-[#121216] shadow-md shadow-[#22D3EE]/25'
                  : 'text-[#B8B8C7] hover:text-white'
              }`}
            >
              Personal Watchlist ({watchlistItems.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('battles')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 tabular-nums ${
                tab === 'battles'
                  ? 'bg-[#8B5CF6] text-white shadow-md shadow-[#8B5CF6]/25'
                  : 'text-[#B8B8C7] hover:text-white'
              }`}
            >
              Battle Voting History ({voteHistory.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('activity')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 tabular-nums ${
                tab === 'activity'
                  ? 'bg-[#EC4899] text-white shadow-md shadow-[#EC4899]/25'
                  : 'text-[#B8B8C7] hover:text-white'
              }`}
            >
              Reviews &amp; Activity ({userReviews.length})
            </button>
          </div>

          {/* Tab 1: Social Posts */}
          {tab === 'posts' && (
            <div className="space-y-4 max-w-3xl">
              {!user ? (
                <div className="rounded-2xl border border-white/10 bg-[#1A1A22] p-8 text-center space-y-4">
                  <h3 className="font-display text-lg font-extrabold text-white">
                    Sign in to unlock your ANIKORA social profile
                  </h3>
                  <p className="text-sm text-[#9C9CB0] max-w-md mx-auto">
                    Use one unified account to publish posts, upload custom profile and cover photos, follow friends, and message across ANIKORA.
                  </p>
                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void signInWithGoogle()}
                    className="ani-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold"
                  >
                    <LogIn className="w-4 h-4" />
                    {signingIn ? 'Signing in...' : 'Sign In with Google'}
                  </button>
                </div>
              ) : (
                <>
                  <SocialPostComposer
                    onPostCreated={(created) =>
                      setProfilePosts((prev) => [created, ...prev])
                    }
                  />
                  {loadingPosts ? (
                    <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#9C9CB0]">
                      <Loader2 className="w-4 h-4 animate-spin text-[#FF6B00]" />
                      Loading your posts...
                    </div>
                  ) : profilePosts.length === 0 ? (
                    <EmptyState
                      title="No posts shared yet"
                      description="Share your first update or photo above — it will appear on your profile and your followers' home feeds."
                    />
                  ) : (
                    profilePosts.map((post) => (
                      <SocialPostCard
                        key={post.id}
                        post={post}
                        initialLiked={Boolean(likedPostMap[post.id])}
                        onDeleted={(postId) =>
                          setProfilePosts((prev) => prev.filter((p) => p.id !== postId))
                        }
                      />
                    ))
                  )}
                </>
              )}
            </div>
          )}

          {/* Tab 2: Watchlist Snapshot */}
          {tab === 'watchlist' && (
            <>
              {watchlistItems.length === 0 ? (
                <EmptyState
                  title="No tracked titles yet"
                  description="Start building your personal anime library from Home or Discover."
                  actionLabel="Explore Catalog"
                  onAction={() => navigateTo('discover')}
                />
              ) : (
                <div className="rounded-2xl border border-white/10 bg-[#1A1A22] divide-y divide-white/[0.06] overflow-hidden">
                  {watchlistItems.map((entry) => {
                    const title = getDisplayTitle(entry.anime.title);
                    return (
                      <button
                        key={entry.animeId}
                        type="button"
                        onClick={() => openAnimeDetail(entry.animeId)}
                        className="w-full p-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.03] transition-colors"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-11 h-15 rounded-lg overflow-hidden shrink-0 border border-white/15">
                            <AnimeArtwork
                              src={entry.anime.coverImage.medium || entry.anime.coverImage.large}
                              alt={title}
                              title={title}
                              accentHex={entry.anime.coverImage.color}
                              className="w-full h-full"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="font-display text-sm font-bold text-white truncate">
                              {title}
                            </div>
                            <div className="text-xs text-[#9C9CB0] mt-0.5 tabular-nums">
                              <span className="text-[#22D3EE] font-medium">{entry.status}</span> ·{' '}
                              {entry.episodesWatched}/{entry.anime.episodes ?? '?'} ep
                            </div>
                          </div>
                        </div>
                        <div className="font-mono text-sm font-bold text-[#FACC15] tabular-nums shrink-0 flex items-center gap-1">
                          {entry.rating ? (
                            <>
                              <Star className="w-3.5 h-3.5 text-[#FACC15] fill-[#FACC15]" />
                              {entry.rating}/10
                            </>
                          ) : (
                            <span className="text-[#6E6E82] text-xs font-normal">Unrated</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* Tab 3: Battle Voting History */}
          {tab === 'battles' && (
            <>
              {voteHistory.length === 0 ? (
                <EmptyState
                  title="No Arena votes recorded"
                  description="Cast votes in active character matchups to build your Arena track record."
                  actionLabel="Enter Anime Arena"
                  onAction={() => navigateTo('arena')}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {voteHistory.map((vote) => (
                    <div
                      key={vote.battleId}
                      className="rounded-2xl border border-white/10 bg-[#1A1A22] p-5 space-y-3"
                    >
                      <div className="flex items-center justify-between text-xs text-[#9C9CB0]">
                        <span className="text-[#FF8533] font-semibold">Arena Matchup</span>
                        <span className="font-mono tabular-nums">
                          {new Date(vote.votedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="font-display text-base font-bold text-white">
                        {vote.battleTitle}
                      </h3>
                      <div className="flex items-center gap-2 text-sm text-[#22D3EE] font-semibold">
                        <Swords className="w-4 h-4 text-[#FF6B00]" />
                        Picked {vote.votedForCharacterName}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Tab 4: Reviews & Activity */}
          {tab === 'activity' && (
            <>
              {userReviews.length === 0 ? (
                <EmptyState
                  title="No reviews or discussions yet"
                  description="Write a personal review in My Anime or start a discussion in Community."
                  actionLabel="Open Community"
                  onAction={() => navigateTo('community')}
                />
              ) : (
                <div className="space-y-3">
                  {userReviews.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-white/10 bg-[#1A1A22] p-5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9C9CB0]">
                        <span>
                          <span className="text-[#EC4899] font-semibold">{item.source}</span> ·{' '}
                          {item.date}
                        </span>
                        {item.rating !== null && (
                          <span className="font-mono font-bold text-[#FACC15] tabular-nums">
                            {item.rating}/10
                          </span>
                        )}
                      </div>
                      {item.animeId && item.animeTitle && (
                        <button
                          type="button"
                          onClick={() => openAnimeDetail(item.animeId!)}
                          className="font-display text-sm font-bold text-[#22D3EE] hover:text-cyan-200"
                        >
                          {item.animeTitle}
                        </button>
                      )}
                      <p className="text-sm text-[#E4E4EE] leading-relaxed">{item.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Admin-Only Client Resource Diagnostics (Hidden for all non-admin users) */}
      {!isViewingOther && isPlatformAdmin && <ResourceMonitorPanel />}

      {/* Profile Picture & Cover Banner Upload Modal */}
      {!isViewingOther && uploadModalKind && (
        <ProfileImageUploadModal
          open={Boolean(uploadModalKind)}
          kind={uploadModalKind}
          hasExistingImage={
            uploadModalKind === 'avatar'
              ? Boolean(myPublicProfile?.photoURL)
              : Boolean(myPublicProfile?.bannerURL)
          }
          onClose={() => setUploadModalKind(null)}
          onSave={handleUploadImage}
          onRemove={handleRemoveImage}
        />
      )}

      {/* Followers / Following Modal */}
      {followModalKind && activeProfile && (
        <FollowListModal
          open={Boolean(followModalKind)}
          targetUid={activeProfile.uid}
          targetUsername={activeProfile.username}
          listKind={followModalKind}
          isOwnProfile={!isViewingOther}
          onClose={() => setFollowModalKind(null)}
        />
      )}
    </div>
  );
};
