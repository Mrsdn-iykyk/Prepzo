# PREPZO Firestore Security Specification

## 1. Data Invariants
1. **Strict Single-Student PII & State Isolation**: Student profiles and cloud study backups reside exclusively under `/users/{userId}/private/profile` and `/users/{userId}/private/cloudState`. Only the verified authenticated student owner (`isVerifiedUser() && isValidId(userId) && isOwner(userId)`) may `get`, `create`, `update`, or `delete` their own documents. No cross-user or admin bypass exists on student private documents.
2. **Default-Deny Net & Minimized Surface**: `match /{document=**} { allow read, write: if false; }` denies every path not explicitly matched. Unused collections (`/peerQuestions`, `/admins`) are omitted and therefore denied. `/test/connection` permits single-doc `get` only for signed-in diagnostics (`list`, `create`, `update`, `delete` denied).
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` cannot change after creation. Both `createdAt` (on create) and `updatedAt` (on create and update) must strictly equal `request.time`.
4. **Strict Key Whitelisting & Bounded Maps/Arrays**: Both `UserPrivateProfile` and `UserCloudState` enforce `hasAll` + `hasOnly`, bounded strings, bounded integers, `mathVariant in ['standard', 'basic']`, and `.size() <= MAX` limits on every array (`selectedSubjectIds`, `exams`, `availability`, `chapterProgress`, `studyGoals`, `paperScores`, `mistakes`, `completedFinalPrepKeys`, `pinnedTasks`).
5. **Zero Blanket List Queries**: `allow list: if false;` on all `/users/{userId}/private/*` paths so collection enumeration is impossible.
6. **Self-Service Account & Data Erasure**: Students can delete both `/users/{userId}/private/profile` and `/users/{userId}/private/cloudState` when `isVerifiedUser() && isValidId(userId) && isOwner(userId)` holds.

## 2. Adversarial Verification Cases
1. **Unauthenticated Read/Write/Delete**: Unauthenticated request on `/users/uid1/private/cloudState` -> `PERMISSION_DENIED`.
2. **Cross-User PII Snooping**: Authenticated `uid2` calling `get` on `/users/uid1/private/profile` or `/users/uid1/private/cloudState` -> `PERMISSION_DENIED`.
3. **Cross-User Mutation / Deletion**: Authenticated `uid2` calling `update` or `delete` on `/users/uid1/private/*` -> `PERMISSION_DENIED`.
4. **Unverified Email Access**: Authenticated user with `email_verified: false` calling `get`/`create`/`update`/`delete` on `/users/uid1/private/*` -> `PERMISSION_DENIED`.
5. **Admin Bypass Attempt**: Any non-owner email (including admin email) reading or deleting another student's `/users/uidOther/private/*` -> `PERMISSION_DENIED`.
6. **Shadow/Ghost Field Injection**: Creating/updating `UserPrivateProfile` with `{ role: 'admin' }` or `{ isAdmin: true }` -> `PERMISSION_DENIED`.
7. **Identity Spoofing on Create**: `uid2` creating `/users/uid2/private/profile` with `ownerId: 'uid1'` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Path `{userId}` containing `/`, `$`, spaces, or exceeding 128 chars -> `PERMISSION_DENIED`.
9. **Timestamp Forgery**: Client-forged `createdAt` or `updatedAt` != `request.time` -> `PERMISSION_DENIED`.
10. **Immutable Field Tampering**: Updating `ownerId` or `createdAt` on `profile` or `cloudState` -> `PERMISSION_DENIED`.
11. **Oversized/Invalid Payload Exhaustion**: `nickname` > 60 chars, `totalXp` > 1,000,000, invalid `mathVariant`, or `exams` > 20 items -> `PERMISSION_DENIED`.
12. **Blanket Collection List / Unused Paths**: Listing `/users/uid1/private` or accessing `/peerQuestions/q1` -> `PERMISSION_DENIED`.
