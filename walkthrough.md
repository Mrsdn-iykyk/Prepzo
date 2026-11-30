# Security Summary

**Reviewed Files**: 14 (`firestore.rules`, `firebase-blueprint.json`, `firebase-applet-config.json`, `src/firebase/config.ts`, `src/firebase/cloudSync.ts`, `server.ts`, `src/db/store.ts`, `src/db/schema.ts`, `src/lib/api.ts`, `src/App.tsx`, `src/components/ProfileMenuModals.tsx`, `src/components/LandingAndAuth.tsx`, `.gitignore`, `.env.example`)
**Issues Resolved**: 6 (5 Fixed in code & deployed rules, 1 Needs Follow-Up for external key replacement)

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Self-Service Account Deletion Blocked | `firestore.rules` | 195 | `/users/{userId}/private/profile` allowed `delete` only for `isAdmin()`, blocking students from deleting their own Firestore profile document. | High | Fixed | Changed `allow delete` on both `profile` and `cloudState` to `isVerifiedUser() && isValidId(userId) && isOwner(userId)` and implemented `deleteCloudAccountData` + `deleteFirebaseAuthAccount` in `src/firebase/cloudSync.ts` & `src/components/ProfileMenuModals.tsx`. |
| Cross-User / Admin Access Bypass | `firestore.rules` | 33, 172, 200 | `isAdmin()` allowed cross-student reads, writes, and deletes on `/users/{userId}/private/*`, violating single-student isolation. | High | Fixed | Removed `isAdmin()` from `firestore.rules` so every student can strictly read, write, and delete only their own `profile` and `cloudState` documents. |
| Unused Cross-User Rules Surface | `firestore.rules` | 227-299 | Unused `/peerQuestions` and `/answers` rules allowed any signed-in user to `list` and `get` documents (`Peer Q&A` runs in SQLite, not Firestore). | Medium | Fixed | Removed unused `/peerQuestions` and `/admins` match blocks so the global deny-all rule (`match /{document=**}`) blocks everything outside `/users/{userId}/private/*` and `/test/connection`. |
| Incomplete Firestore Schema Validation & Read Gate | `firestore.rules` | 67, 172, 200 | `allow get` on private documents omitted `isVerifiedUser()` and `isValidId(userId)`, and `isValidCloudProfileMap` did not validate numeric/string bounds on optional fields. | Medium | Fixed | Required `isVerifiedUser() && isValidId(userId) && isOwner(userId)` on `get` and added strict type/range checks for all `profile` map fields plus `completedFinalPrepKeys` and `pinnedTasks`. |
| Incomplete Account Deletion Flow | `src/components/ProfileMenuModals.tsx` | 240 | Deleting an account only called `DELETE /api/account`, leaving Firestore backup docs (`profile`, `cloudState`), Firebase Auth account, and client `prepzo_*` storage intact. | High | Fixed | Wired `handleDeleteAccount` to erase Firestore `cloudState` & `profile`, delete SQLite user data (`DELETE /api/account`), delete the Firebase Auth user (with re-auth fallback), and clear all `prepzo_*` browser storage. |
| Expired / Deleted Firebase Web API Key | `firebase-applet-config.json` & `src/firebase/config.ts` | 4 | The exposed Firebase Web API key was deleted/expired (`API_KEY_INVALID`), causing Google sign-in and Firestore sync calls to fail without actionable guidance. | High | Needs Follow-Up | Added `VITE_FIREBASE_API_KEY` env override support in `src/firebase/config.ts` + `.env.example`, hardened `.gitignore` against secret/DB files, and added clear key-renewal error formatting. User must create a new HTTP-referrer-restricted API key in Google Cloud Console (`first-aquifer-bbpf3`) and configure `VITE_FIREBASE_API_KEY` (and `GEMINI_API_KEY` in Secrets). |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Server-Side AI Secret Handling | `src/ai/gemini.ts` | `GEMINI_API_KEY` is read exclusively server-side from `process.env.GEMINI_API_KEY` and never bundled into client code. |
| No Service Account / Private Key Files | Workspace & `.gitignore` | Verified zero `*-firebase-adminsdk-*.json` or `.env` files exist; hardened `.gitignore` to ignore `.env*`, `prepzo.db*`, `*.pem`, `*.key`, and service account JSON patterns. |
| Firebase Token Verification | `server.ts` | `/api/auth/firebase` cryptographically verifies RS256 Google public signing certs, `aud`, `iss`, `exp`, `iat`, and `email_verified === true`. |
| SQL Injection Prevention | `src/db/store.ts` | All SQLite reads and mutations use parameterized prepared statements (`?` bindings) scoped by authenticated `req.authUser.userId`. |
| Dependency Audit | `package.json` / `bun.lock` | Ran `bun audit`; flagged transitive dev/build advisories (`glob`, `minimatch`, `@grpc/grpc-js`) are inside transitive dependencies with no runtime exploit path in Express HTTP routes. |

## PoC Verification

### 1. Cross-User Access & Unverified Read/Delete Blocked (`firestore.rules`)
- **Test Scenario**: An authenticated user `uid2` (or an account claiming an admin email, or an unverified account with `email_verified: false`) attempts `get`, `list`, `update`, or `delete` on `/users/uid1/private/profile` or `/users/uid1/private/cloudState`, or attempts to read `/peerQuestions/q1`.
- **Execution Trace**:
  1. Firestore evaluates `match /{document=**} { allow read, write: if false; }` for `/peerQuestions/q1`, immediately returning `PERMISSION_DENIED`.
  2. On `/users/uid1/private/profile` and `/users/uid1/private/cloudState`: `allow list: if false;` rejects collection queries; `allow get` and `allow delete` evaluate `isVerifiedUser() && isValidId(userId) && isOwner(userId)` which evaluates `request.auth.token.email_verified == true && request.auth.uid == 'uid1'`. For `uid2` or unverified tokens, this evaluates to `false` -> `PERMISSION_DENIED`.
  3. On `create`/`update`, `isValidPrivateProfile(incoming())` / `isValidCloudState(incoming())` rejects unknown keys (`hasOnly`), forged timestamps (`== request.time`), spoofed `ownerId` (`!= request.auth.uid`), or invalid `mathVariant`.
- **Verification**: Validated via `@firebase/eslint-plugin-security-rules` (`npx eslint firestore.rules` exited 0 with zero warnings), structural policy suite (`tsx --test firestore.rules.test.ts`, 5/5 passing), and deployed live via `DeployRules`.

### 2. Full Account & Data Erasure + Refresh Persistence (`src/db/store.ts`, `ProfileMenuModals.tsx`, `App.tsx`)
- **Test Scenario**: Signed-in student mutates chapters (`isCompleted`), goals (`priority`), final-prep checklist, and pinned tasks, refreshes the app, then executes permanent account deletion (`DELETE`).
- **Execution Trace**:
  1. On refresh, `localStorage` retains `prepzo_auth_token`, `prepzo_active_tab`, `prepzo_selected_chapter`, and `prepzo_quick_study_mode`; SQLite (`WAL` mode) retains all study mutations; and `App.tsx` auto-reauthenticates persisted Firebase sessions if `/api/auth/session` is absent.
  2. On account deletion in `ProfileMenuModals.tsx`, `deleteCloudAccountData(uid)` deletes `users/{uid}/private/cloudState` and `users/{uid}/private/profile`, `DELETE /api/account` executes `store.deleteAccount(userId)` across all 26 user tables + `users`, `deleteFirebaseAuthAccount()` removes the Firebase Auth user, and `clearAllLocalAppStorage()` removes all `prepzo_*` local/session storage keys.
- **Verification**: Verified via `npm test` (unit/privacy tests including extended cloud snapshot restore + full `deleteAccount` assertions) and live headless browser inspection on `http://localhost:3000`.
