import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  logFirestoreError,
  OperationType,
} from '../lib/firebase';
import { sanitizeHandle, sanitizeUsername } from '../services/chatService';
import { clearAllPublicCaches, setCachedPublicProfile } from '../services/cacheService';
import { trackFirestoreRead, trackFirestoreWrite } from '../services/resourceMonitor';
import { clearSenpaiLocalCache } from '../services/senpaiApi';
import {
  ensureHandleClaimed,
  subscribeSocialProfile,
  updateUnifiedSocialProfile,
} from '../services/socialService';
import { PublicMemberProfile } from '../types/chat';
import {
  FavoriteAnimeSummary,
  PrivateAccountSettings,
  SocialProfile,
} from '../types/social';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  signingIn: boolean;
  authError: string | null;
  isPlatformAdmin: boolean;
  myPublicProfile: PublicMemberProfile | null;
  privateSettings: PrivateAccountSettings;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  syncProfileToCloud: (patch: {
    username: string;
    handle: string;
    bio: string;
    avatarId: string;
  }) => Promise<void>;
  updateSocialProfile: (patch: {
    username?: string;
    handle?: string;
    bio?: string;
    avatarId?: string;
    location?: string;
    showLocation?: boolean;
    isPrivate?: boolean;
    isDiscoverable?: boolean;
    interests?: string[];
    onboardingCompleted?: boolean;
    favoriteAnime?: FavoriteAnimeSummary[];
  }) => Promise<SocialProfile | null>;
}

const DEFAULT_PRIVATE_SETTINGS: PrivateAccountSettings = {
  location: '',
  showLocation: false,
  isPrivate: false,
  onboardingCompleted: false,
  interests: [],
};

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [myPublicProfile, setMyPublicProfile] = useState<PublicMemberProfile | null>(null);
  const [privateSettings, setPrivateSettings] = useState<PrivateAccountSettings>(
    DEFAULT_PRIVATE_SETTINGS
  );

  const ensureUserRecords = useCallback(async (firebaseUser: User) => {
    setProfileReady(false);
    const uid = firebaseUser.uid;
    const email = (firebaseUser.email || 'member@anikora.app').slice(0, 254);
    const defaultUsername = sanitizeUsername(
      firebaseUser.displayName || email.split('@')[0] || 'ANIKORA Member'
    );
    const rawDefaultHandle = sanitizeHandle(
      firebaseUser.displayName || email.split('@')[0] || uid,
      uid
    );
    const photoURL =
      firebaseUser.photoURL && firebaseUser.photoURL.length <= 500
        ? firebaseUser.photoURL
        : undefined;

    // 1. Ensure /publicProfiles/{uid}
    const pubPath = `publicProfiles/${uid}`;
    let activePublic: PublicMemberProfile | null = null;
    try {
      const pubRef = doc(db, 'publicProfiles', uid);
      const pubSnap = await getDoc(pubRef);
      trackFirestoreRead('auth:publicProfileInit', 1);
      if (!pubSnap.exists()) {
        const claimedHandle = await ensureHandleClaimed(uid, rawDefaultHandle);
        const newPublic: Record<string, unknown> = {
          uid,
          username: defaultUsername,
          usernameLower: defaultUsername.toLowerCase(),
          handle: claimedHandle,
          handleLower: claimedHandle.toLowerCase(),
          avatarId: 'violet-pulse',
          bio: 'Exploring anime, culture, and communities on ANIKORA.',
          location: '',
          showLocation: false,
          interests: [],
          favoriteAnime: [],
          isPrivate: false,
          isDiscoverable: true,
          onboardingCompleted: false,
          followersCount: 0,
          followingCount: 0,
          postsCount: 0,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (photoURL) {
          newPublic.photoURL = photoURL;
        }
        await setDoc(pubRef, newPublic);
        trackFirestoreWrite('auth:createPublicProfile', 1);
        activePublic = {
          uid,
          username: defaultUsername,
          usernameLower: defaultUsername.toLowerCase(),
          handle: claimedHandle,
          handleLower: claimedHandle.toLowerCase(),
          avatarId: 'violet-pulse',
          photoURL,
          bio: 'Exploring anime, culture, and communities on ANIKORA.',
          location: '',
          showLocation: false,
          interests: [],
          favoriteAnime: [],
          isPrivate: false,
          isDiscoverable: true,
          onboardingCompleted: false,
          followersCount: 0,
          followingCount: 0,
          postsCount: 0,
        };
      } else {
        activePublic = pubSnap.data() as PublicMemberProfile;
        // Only claim handle if missing on legacy docs (avoids redundant /handles read every refresh)
        if (!activePublic.handle) {
          void ensureHandleClaimed(uid, rawDefaultHandle);
        }
      }
      if (activePublic) {
        setCachedPublicProfile(activePublic);
      }
      setMyPublicProfile(activePublic);
    } catch (error) {
      logFirestoreError(error, OperationType.WRITE, pubPath);
    }

    // 2. Ensure private /users/{uid} and hydrate private settings without redundant writes
    const userPath = `users/${uid}`;
    try {
      const userRef = doc(db, 'users', uid);
      const userSnap = await getDoc(userRef);
      trackFirestoreRead('auth:privateUserInit', 1);
      const resolvedUsername = activePublic?.username || defaultUsername;
      const resolvedHandle = activePublic?.handle || rawDefaultHandle;
      const resolvedAvatarId = activePublic?.avatarId || 'violet-pulse';
      const resolvedPhoto = activePublic?.photoURL ?? photoURL;

      if (!userSnap.exists()) {
        const newPrivate: Record<string, unknown> = {
          uid,
          email,
          username: resolvedUsername,
          handle: resolvedHandle,
          avatarId: resolvedAvatarId,
          location: activePublic?.location || '',
          showLocation: Boolean(activePublic?.showLocation),
          isPrivate: Boolean(activePublic?.isPrivate),
          onboardingCompleted: Boolean(activePublic?.onboardingCompleted),
          interests: activePublic?.interests || [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (resolvedPhoto) {
          newPrivate.photoURL = resolvedPhoto;
        }
        await setDoc(userRef, newPrivate);
        trackFirestoreWrite('auth:createPrivateUser', 1);
        setPrivateSettings({
          location: activePublic?.location || '',
          showLocation: Boolean(activePublic?.showLocation),
          isPrivate: Boolean(activePublic?.isPrivate),
          onboardingCompleted: Boolean(activePublic?.onboardingCompleted),
          interests: activePublic?.interests || [],
        });
      } else {
        const privData = userSnap.data() as Record<string, unknown>;
        // Only write to /users/{uid} when core synced fields actually changed
        const needsSync =
          privData.email !== email ||
          privData.username !== resolvedUsername ||
          privData.handle !== resolvedHandle ||
          privData.avatarId !== resolvedAvatarId ||
          (Boolean(resolvedPhoto) && privData.photoURL !== resolvedPhoto);

        if (needsSync) {
          const updatePayload: Record<string, unknown> = {
            email,
            username: resolvedUsername,
            handle: resolvedHandle,
            avatarId: resolvedAvatarId,
            updatedAt: serverTimestamp(),
          };
          if (resolvedPhoto) {
            updatePayload.photoURL = resolvedPhoto;
          }
          await updateDoc(userRef, updatePayload);
          trackFirestoreWrite('auth:syncPrivateUser', 1);
        }

        setPrivateSettings({
          location: (privData.location as string) ?? activePublic?.location ?? '',
          showLocation:
            privData.showLocation !== undefined
              ? Boolean(privData.showLocation)
              : Boolean(activePublic?.showLocation),
          isPrivate:
            privData.isPrivate !== undefined
              ? Boolean(privData.isPrivate)
              : Boolean(activePublic?.isPrivate),
          onboardingCompleted:
            privData.onboardingCompleted !== undefined
              ? Boolean(privData.onboardingCompleted)
              : Boolean(activePublic?.onboardingCompleted),
          interests: Array.isArray(privData.interests)
            ? (privData.interests as string[])
            : activePublic?.interests || [],
        });
      }
    } catch (error) {
      logFirestoreError(error, OperationType.WRITE, userPath);
    }

    // 3. Check platform admin status (bootstrapped verified owner email OR /admins/{uid} doc)
    const isBootstrappedOwner =
      Boolean(firebaseUser.emailVerified) &&
      firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

    if (isBootstrappedOwner) {
      setIsPlatformAdmin(true);
    } else {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', uid));
        trackFirestoreRead('auth:adminCheck', 1);
        setIsPlatformAdmin(adminSnap.exists());
      } catch (error) {
        logFirestoreError(error, OperationType.GET, `admins/${uid}`);
        setIsPlatformAdmin(false);
      }
    }

    setProfileReady(true);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        void ensureUserRecords(firebaseUser);
      } else {
        setIsPlatformAdmin(false);
        setMyPublicProfile(null);
        setPrivateSettings(DEFAULT_PRIVATE_SETTINGS);
        setProfileReady(true);
      }
    });
    return () => unsubscribe();
  }, [ensureUserRecords]);

  // Real-time subscription to own /publicProfiles/{uid} so counts, photos, and settings stay live
  useEffect(() => {
    if (!authReady || !user || !profileReady) return;
    const unsub = subscribeSocialProfile(user.uid, (profile) => {
      if (profile) {
        setMyPublicProfile(profile);
        setPrivateSettings((prev) => ({
          ...prev,
          showLocation: Boolean(profile.showLocation),
          isPrivate: Boolean(profile.isPrivate),
          onboardingCompleted: Boolean(profile.onboardingCompleted),
          interests: profile.interests ?? prev.interests,
          location: profile.showLocation ? (profile.location ?? prev.location) : prev.location,
        }));
      }
    });
    return () => unsub();
  }, [authReady, user, profileReady]);

  const signInWithGoogle = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('popup-closed-by-user')
          ? 'Sign-in popup was closed before completing.'
          : 'Could not complete Google sign-in. Please allow popups and try again.';
      setAuthError(msg);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    if (auth.currentUser?.uid) {
      clearSenpaiLocalCache(auth.currentUser.uid);
    }
    clearAllPublicCaches();
    try {
      await firebaseSignOut(auth);
    } catch (err) {
      console.error('Sign-out failed:', err);
    }
  }, []);

  const updateSocialProfile = useCallback(
    async (patch: {
      username?: string;
      handle?: string;
      bio?: string;
      avatarId?: string;
      location?: string;
      showLocation?: boolean;
      isPrivate?: boolean;
      isDiscoverable?: boolean;
      interests?: string[];
      onboardingCompleted?: boolean;
      favoriteAnime?: FavoriteAnimeSummary[];
    }): Promise<SocialProfile | null> => {
      if (!user) return null;
      const previousHandle = myPublicProfile?.handle || '';
      const updated = await updateUnifiedSocialProfile(user.uid, previousHandle, patch);
      setMyPublicProfile(updated);
      setPrivateSettings((prev) => ({
        location: patch.location !== undefined ? patch.location.trim().slice(0, 80) : prev.location,
        showLocation: patch.showLocation !== undefined ? patch.showLocation : prev.showLocation,
        isPrivate: patch.isPrivate !== undefined ? patch.isPrivate : prev.isPrivate,
        onboardingCompleted:
          patch.onboardingCompleted !== undefined
            ? patch.onboardingCompleted
            : prev.onboardingCompleted,
        interests: patch.interests !== undefined ? patch.interests : prev.interests,
      }));
      return updated;
    },
    [user, myPublicProfile?.handle]
  );

  const syncProfileToCloud = useCallback(
    async (patch: { username: string; handle: string; bio: string; avatarId: string }) => {
      if (!user) return;
      await updateSocialProfile(patch);
    },
    [user, updateSocialProfile]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        profileReady,
        signingIn,
        authError,
        isPlatformAdmin,
        myPublicProfile,
        privateSettings,
        signInWithGoogle,
        signOut,
        syncProfileToCloud,
        updateSocialProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
