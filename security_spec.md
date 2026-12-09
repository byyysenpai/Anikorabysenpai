# ANIKORA Security Specification — Phase 1 Social Foundation + Chat System

## Data Invariants
1. **PII Isolation**: `/users/{uid}` (email, private location) is readable only by `isOwner(uid)` or `isPlatformAdmin()`. `/publicProfiles/{uid}` never stores email and mirrors `location` only when `showLocation == true`.
2. **Unique Handles**: `/handles/{handleKey}` enforces 1-to-1 ownership (`uid == request.auth.uid`), cannot be updated or stolen by another user, and cannot be scraped (`allow list: if false`).
3. **Follow Integrity & Privacy**:
   - No self-follows (`followerUid != uid` and `followingUid != uid`).
   - Deterministic document IDs (`followers/{followerUid}`, `following/{followingUid}`) make duplicate follows impossible.
   - Public follows require atomic writes to both edges (`existsAfter`) and exact ±1 counter updates (`followersCount`, `followingCount`).
   - Private accounts reject direct follows; users must create `/publicProfiles/{uid}/followRequests/{requesterUid}`, which only the target owner can approve (atomically deleting the request and creating both follow edges).
   - Followers/following lists of private accounts are hidden from non-followers via a request-constant Master Gate check.
4. **Social Posts Privacy & Atomic Counters**:
   - Posts inherit `authorIsPrivate` and are readable only by the author, platform admin, everyone (if public), or an approved follower (if private).
   - Likes and comments enforce parent post visibility via Master Gate (`getPost(postId)`).
   - `likesCount` changes are strictly gated to ±1 with atomic `exists` / `existsAfter` verification on `/posts/{postId}/likes/{request.auth.uid}`.
5. **Backward Compatibility**: All existing chat, group, announcement, invite, asset, and report rules remain intact without breaking existing documents.

## Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Follow Attack**: User A creates `/publicProfiles/A/followers/A` -> DENIED (`followerUid != uid`).
2. **Private Account Direct Follow Bypass**: User A creates `/publicProfiles/B/followers/A` where `B.isPrivate == true` without B's approval -> DENIED (`!isPrivateAccount(uid)`).
3. **Orphaned Follow Edge Attack**: User A creates `/publicProfiles/B/followers/A` without atomically creating `/publicProfiles/A/following/B` -> DENIED (`existsAfter` check).
4. **Count Inflation Attack**: User A updates `publicProfiles/A` with `{ followersCount: 99999 }` -> DENIED (counter updates strictly require ±1 + atomic edge change).
5. **Handle Hijacking Attack**: User B deletes or overwrites `/handles/alice` owned by User A -> DENIED (`existing().uid == request.auth.uid`, `allow update: if false`).
6. **Shadow Field Injection on Profile**: User A updates `publicProfiles/A` with `{ isVerified: true }` -> DENIED (`hasOnly` allowlist).
7. **Private Post Scraping**: Non-follower User C lists or gets a post where `authorIsPrivate == true` -> DENIED (`canReadPostData`).
8. **Fake Post Author Spoofing**: User A creates `/posts/p1` with `authorId: "userB"` -> DENIED (`incoming().authorId == request.auth.uid`).
9. **Like Counter Spoofing**: User A updates `/posts/p1` with `likesCount: 500` without creating `/posts/p1/likes/A` -> DENIED (`±1` + `existsAfter`).
10. **PII Blanket Read**: User B reads `/users/A` -> DENIED (`isOwner(uid) || isPlatformAdmin()`).
11. **Unverified Admin Email Spoof**: Unverified token claiming admin email attempts to broadcast in announcements -> DENIED (`email_verified == true`).
12. **Resource Poisoning**: User A creates a post with a 10KB `text` or malformed `postId` (`../../../etc`) -> DENIED (`isValidId` + `.size()` checks).
