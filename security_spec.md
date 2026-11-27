# PREPZO Firestore Security Specification

## 1. Data Invariants
1. **Strict PII Isolation**: Student email addresses and private study snapshots reside exclusively under `/users/{userId}/private/{profile|cloudState}` and are readable/writable only by `request.auth.uid == userId` (with `email_verified == true` for writes) or a verified admin.
2. **No Orphaned Subcollections (Master Gate)**: A `PeerAnswer` under `/peerQuestions/{questionId}/answers/{answerId}` cannot be created unless its parent `/peerQuestions/{questionId}` exists and has `visibility == 'cohort'`, and `answer.questionId == questionId`.
3. **Immutable Ownership & Timestamps**: `ownerId` / `authorUid` and `createdAt` cannot change after creation. Both `createdAt` (on create) and `updatedAt` (on create and update) must strictly equal `request.time`.
4. **Terminal State Locking**: Once a `PeerQuestion` reaches `status == 'resolved'`, non-admin clients cannot reopen or modify the question or edit answers beneath it.
5. **Bounded Native Maps & Arrays**: Every string enforces explicit `.size()` bounds; every array enforces `.size() <= MAX` and validates element shape.
6. **Zero Blanket List Queries**: `allow list` on `/peerQuestions` requires `resource.data.visibility == 'cohort'`; `/peerQuestions/{questionId}/answers` requires `resource.data.questionId == questionId`; `/users/{userId}/private/*` disables `list` completely.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Private Read/Write**: Unauthenticated read or write on `/users/uid1/private/cloudState` -> `PERMISSION_DENIED`.
2. **Cross-User PII Snooping**: Authenticated `uid2` reading `/users/uid1/private/profile` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: Authenticated user with `email_verified: false` attempting `create` on `/peerQuestions/q1` -> `PERMISSION_DENIED`.
4. **Shadow/Ghost Field Injection**: Creating `UserPrivateProfile` with extra `{ isAdmin: true }` or `{ role: 'admin' }` -> `PERMISSION_DENIED`.
5. **Identity Spoofing on Create**: `uid2` creating `/peerQuestions/q1` with `authorUid: 'uid1'` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating `/peerQuestions/` with document ID containing `$` or exceeding 128 chars -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Creating `PeerQuestion` with client-forged `createdAt` not matching `request.time` -> `PERMISSION_DENIED`.
8. **Immutable Field Tampering**: Updating `PeerQuestion` to change `authorUid` or `createdAt` -> `PERMISSION_DENIED`.
9. **Terminal State Violation**: Updating a `PeerQuestion` whose `status` is `'resolved'` back to `'open'` as non-admin -> `PERMISSION_DENIED`.
10. **Orphaned Subcollection Answer**: Creating `/peerQuestions/nonexistent/answers/a1` when parent does not exist -> `PERMISSION_DENIED`.
11. **Oversized String Exhaustion**: Creating `PeerQuestion` with `title` of 500 characters or `details` > 2000 characters -> `PERMISSION_DENIED`.
12. **Blanket Collection Dump / Spoofed Admin Email**: Querying `/users/{uid1}/private` or claiming `email: 'mr.sdn29102010@gmail.com'` with `email_verified: false` -> `PERMISSION_DENIED`.
