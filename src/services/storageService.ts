import { INITIAL_USER_STATE } from '../data/initialCommunityData';
import { PersistedUserState } from '../types/user';

/**
 * Storage Repository Abstraction (v2 — Real AniList IDs)
 * ------------------------------------------------------------
 * Backed by localStorage for the prototype, structured cleanly
 * for future Firebase Authentication + Cloud Firestore swap.
 */

const STORAGE_KEY = 'aniverse:v2:user_state';

export interface StorageRepository {
  loadState(): PersistedUserState;
  saveState(state: PersistedUserState): void;
  resetState(): PersistedUserState;
}

class LocalStorageRepository implements StorageRepository {
  loadState(): PersistedUserState {
    if (typeof window === 'undefined') {
      return structuredClone(INITIAL_USER_STATE);
    }

    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seeded = structuredClone(INITIAL_USER_STATE);
        this.saveState(seeded);
        return seeded;
      }

      const parsed = JSON.parse(raw) as Partial<PersistedUserState>;
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 2 || !parsed.profile) {
        throw new Error('Stored ANIVERSE state version mismatch or malformed.');
      }

      return {
        version: 2,
        profile: { ...INITIAL_USER_STATE.profile, ...parsed.profile },
        watchlist: parsed.watchlist ?? {},
        userBattles: Array.isArray(parsed.userBattles) ? parsed.userBattles : [],
        battleVotes: parsed.battleVotes ?? {},
        battleExtraVotes: parsed.battleExtraVotes ?? {},
        battleComments: Array.isArray(parsed.battleComments) ? parsed.battleComments : [],
        pollVotes: parsed.pollVotes ?? {},
        pollExtraVotes: parsed.pollExtraVotes ?? {},
        posts:
          Array.isArray(parsed.posts) && parsed.posts.length > 0
            ? parsed.posts
            : INITIAL_USER_STATE.posts,
      };
    } catch {
      const fallback = structuredClone(INITIAL_USER_STATE);
      this.saveState(fallback);
      return fallback;
    }
  }

  saveState(state: PersistedUserState): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage quota exceeded or restricted browsing mode
    }
  }

  resetState(): PersistedUserState {
    const fresh = structuredClone(INITIAL_USER_STATE);
    this.saveState(fresh);
    return fresh;
  }
}

export const aniverseRepository: StorageRepository = new LocalStorageRepository();
