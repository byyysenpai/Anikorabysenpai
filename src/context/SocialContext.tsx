import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  acceptFollowRequest,
  cancelFollowRequest,
  fetchDiscoverableSocialProfiles,
  fetchOutgoingFollowRequestsOnce,
  followOrRequestUser,
  rejectFollowRequest,
  removeFollower,
  subscribeIncomingFollowRequests,
  subscribeMyFollowingIds,
  unfollowUser,
} from '../services/socialService';
import {
  FollowRelationStatus,
  FollowRequestRecord,
  OutgoingFollowRequestRecord,
  SocialProfile,
} from '../types/social';
import { useAniverse } from './AniverseContext';
import { useAuth } from './AuthContext';

interface SocialContextValue {
  followingIds: string[];
  followingSet: Set<string>;
  incomingRequests: FollowRequestRecord[];
  outgoingRequests: Record<string, OutgoingFollowRequestRecord>;
  discoverableProfiles: SocialProfile[];
  profileMap: Record<string, SocialProfile>;
  loadingPeople: boolean;
  busyFollowUid: string | null;
  onboardingOpen: boolean;
  openOnboardingModal: () => void;
  closeOnboardingModal: () => void;
  refreshDiscoverableProfiles: (forceRefresh?: boolean) => Promise<void>;
  getRelationshipStatus: (targetUid: string) => FollowRelationStatus;
  followUser: (target: SocialProfile) => Promise<'following' | 'requested' | null>;
  unfollowTarget: (targetUid: string) => Promise<void>;
  cancelRequestTo: (targetUid: string) => Promise<void>;
  approveRequestFrom: (requesterUid: string) => Promise<void>;
  declineRequestFrom: (requesterUid: string) => Promise<void>;
  removeFollowerByUid: (followerUid: string) => Promise<void>;
}

const SocialContext = createContext<SocialContextValue | null>(null);

export const SocialProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady, profileReady, myPublicProfile } = useAuth();
  const { activeTab, pushToast, syncUnifiedAccountIdentity } = useAniverse();

  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FollowRequestRecord[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<
    Record<string, OutgoingFollowRequestRecord>
  >({});
  const [discoverableProfiles, setDiscoverableProfiles] = useState<SocialProfile[]>([]);
  const [loadingPeople, setLoadingPeople] = useState(false);
  const [busyFollowUid, setBusyFollowUid] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingPromptedUid, setOnboardingPromptedUid] = useState<string | null>(null);

  // Sync unified Firebase identity into AniverseContext local state so Arena/Community/Watchlist share one identity
  useEffect(() => {
    if (!user || !myPublicProfile) return;
    syncUnifiedAccountIdentity({
      uid: user.uid,
      username: myPublicProfile.username,
      handle: myPublicProfile.handle,
      bio: myPublicProfile.bio,
      avatarId: myPublicProfile.avatarId,
    });
  }, [
    user,
    myPublicProfile?.username,
    myPublicProfile?.handle,
    myPublicProfile?.bio,
    myPublicProfile?.avatarId,
    syncUnifiedAccountIdentity,
  ]);

  // Trigger Interest Onboarding once after first login if user hasn't completed onboarding yet
  useEffect(() => {
    if (!authReady || !profileReady || !user || !myPublicProfile) return;
    if (onboardingPromptedUid === user.uid) return;
    if (myPublicProfile.onboardingCompleted !== true) {
      setOnboardingPromptedUid(user.uid);
      setOnboardingOpen(true);
    } else {
      setOnboardingPromptedUid(user.uid);
    }
  }, [authReady, profileReady, user, myPublicProfile, onboardingPromptedUid]);

  const refreshDiscoverableProfiles = useCallback(
    async (forceRefresh = false) => {
      if (!user) {
        setDiscoverableProfiles([]);
        return;
      }
      setLoadingPeople(true);
      try {
        const list = await fetchDiscoverableSocialProfiles(forceRefresh);
        setDiscoverableProfiles(list);
      } catch {
        // Logged in socialService
      } finally {
        setLoadingPeople(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (!authReady || !user) {
      setFollowingIds([]);
      setIncomingRequests([]);
      setOutgoingRequests({});
      setDiscoverableProfiles([]);
      setOnboardingOpen(false);
      setOnboardingPromptedUid(null);
      return;
    }

    const unsubFollowing = subscribeMyFollowingIds(user.uid, (ids) => {
      setFollowingIds(ids);
      // Automatically clean up any outgoing request that got approved
      setOutgoingRequests((prev) => {
        const idSet = new Set(ids);
        let changed = false;
        const next: Record<string, OutgoingFollowRequestRecord> = {};
        Object.entries(prev).forEach(([targetUid, rec]) => {
          if (idSet.has(targetUid)) {
            changed = true;
          } else {
            next[targetUid] = rec;
          }
        });
        return changed ? next : prev;
      });
    });
    const unsubIncoming = subscribeIncomingFollowRequests(user.uid, (reqs) => {
      setIncomingRequests(reqs);
    });

    // Load outgoing follow requests once instead of keeping a permanent real-time listener open
    void fetchOutgoingFollowRequestsOnce(user.uid).then((reqs) => {
      setOutgoingRequests(reqs);
    });

    return () => {
      unsubFollowing();
      unsubIncoming();
    };
  }, [authReady, user]);

  // Lazily hydrate discoverable profiles only when user visits Social Feed or Profile
  useEffect(() => {
    if (!authReady || !user) return;
    if (activeTab === 'feed' || activeTab === 'profile') {
      void refreshDiscoverableProfiles(false);
    }
  }, [authReady, user, activeTab, refreshDiscoverableProfiles]);

  const followingSet = useMemo(() => new Set(followingIds), [followingIds]);

  const profileMap = useMemo(() => {
    const map: Record<string, SocialProfile> = {};
    discoverableProfiles.forEach((p) => {
      map[p.uid] = p;
    });
    if (myPublicProfile) {
      map[myPublicProfile.uid] = myPublicProfile;
    }
    return map;
  }, [discoverableProfiles, myPublicProfile]);

  const getRelationshipStatus = useCallback(
    (targetUid: string): FollowRelationStatus => {
      if (!user) return 'none';
      if (user.uid === targetUid) return 'self';
      if (followingSet.has(targetUid)) return 'following';
      if (outgoingRequests[targetUid]) return 'requested';
      return 'none';
    },
    [user, followingSet, outgoingRequests]
  );

  const followUser = useCallback(
    async (target: SocialProfile): Promise<'following' | 'requested' | null> => {
      if (!user || !myPublicProfile) {
        pushToast('Sign in with Google to follow accounts on ANIKORA.', 'error');
        return null;
      }
      if (target.uid === user.uid) {
        pushToast('You cannot follow yourself.', 'error');
        return null;
      }
      setBusyFollowUid(target.uid);
      try {
        const outcome = await followOrRequestUser(myPublicProfile, target);
        if (outcome === 'requested') {
          setOutgoingRequests((prev) => ({
            ...prev,
            [target.uid]: {
              requesterUid: user.uid,
              targetUid: target.uid,
              targetUsername: target.username,
              targetHandle: target.handle,
              createdAt: null,
            },
          }));
          pushToast(`Follow request sent to ${target.username}.`, 'success');
        } else {
          pushToast(`You are now following ${target.username}.`, 'success');
        }
        return outcome;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not update follow status.', 'error');
        return null;
      } finally {
        setBusyFollowUid(null);
      }
    },
    [user, myPublicProfile, pushToast]
  );

  const unfollowTarget = useCallback(
    async (targetUid: string) => {
      if (!user) return;
      setBusyFollowUid(targetUid);
      try {
        await unfollowUser(user.uid, targetUid);
        pushToast('Unfollowed account.');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not unfollow account.', 'error');
      } finally {
        setBusyFollowUid(null);
      }
    },
    [user, pushToast]
  );

  const cancelRequestTo = useCallback(
    async (targetUid: string) => {
      if (!user) return;
      setBusyFollowUid(targetUid);
      try {
        await cancelFollowRequest(user.uid, targetUid);
        setOutgoingRequests((prev) => {
          const next = { ...prev };
          delete next[targetUid];
          return next;
        });
        pushToast('Follow request cancelled.');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not cancel request.', 'error');
      } finally {
        setBusyFollowUid(null);
      }
    },
    [user, pushToast]
  );

  const approveRequestFrom = useCallback(
    async (requesterUid: string) => {
      if (!user) return;
      setBusyFollowUid(requesterUid);
      try {
        await acceptFollowRequest(user.uid, requesterUid);
        pushToast('Follow request approved.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not approve request.', 'error');
      } finally {
        setBusyFollowUid(null);
      }
    },
    [user, pushToast]
  );

  const declineRequestFrom = useCallback(
    async (requesterUid: string) => {
      if (!user) return;
      setBusyFollowUid(requesterUid);
      try {
        await rejectFollowRequest(user.uid, requesterUid);
        pushToast('Follow request declined.');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not decline request.', 'error');
      } finally {
        setBusyFollowUid(null);
      }
    },
    [user, pushToast]
  );

  const removeFollowerByUid = useCallback(
    async (followerUid: string) => {
      if (!user) return;
      setBusyFollowUid(followerUid);
      try {
        await removeFollower(user.uid, followerUid);
        pushToast('Follower removed.');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not remove follower.', 'error');
      } finally {
        setBusyFollowUid(null);
      }
    },
    [user, pushToast]
  );

  const openOnboardingModal = useCallback(() => setOnboardingOpen(true), []);
  const closeOnboardingModal = useCallback(() => setOnboardingOpen(false), []);

  return (
    <SocialContext.Provider
      value={{
        followingIds,
        followingSet,
        incomingRequests,
        outgoingRequests,
        discoverableProfiles,
        profileMap,
        loadingPeople,
        busyFollowUid,
        onboardingOpen,
        openOnboardingModal,
        closeOnboardingModal,
        refreshDiscoverableProfiles,
        getRelationshipStatus,
        followUser,
        unfollowTarget,
        cancelRequestTo,
        approveRequestFrom,
        declineRequestFrom,
        removeFollowerByUid,
      }}
    >
      {children}
    </SocialContext.Provider>
  );
};

export function useSocial(): SocialContextValue {
  const ctx = useContext(SocialContext);
  if (!ctx) {
    throw new Error('useSocial must be used inside SocialProvider');
  }
  return ctx;
}
