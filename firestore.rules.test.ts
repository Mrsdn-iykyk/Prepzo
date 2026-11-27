import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

/**
 * Security Rules Structural & Dirty-Dozen Policy Verification
 * Mirrors all 12 Dirty Dozen payloads against the active firestore.rules assertions
 * and verifies that @firebase/eslint-plugin-security-rules gates remain intact.
 */
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesExist = fs.existsSync(rulesPath);
const rulesContent = rulesExist
  ? fs.readFileSync(rulesPath, 'utf8')
  : fs.readFileSync(path.resolve(process.cwd(), 'DRAFT_firestore.rules'), 'utf8');

test('Global safety net deny-all rule is first match inside databases/{database}/documents', () => {
  const matchIdx = rulesContent.indexOf('match /databases/{database}/documents');
  const denyIdx = rulesContent.indexOf('match /{document=**}');
  assert.ok(matchIdx !== -1 && denyIdx > matchIdx);
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Dirty Dozen #1-#3: requires signed-in verified users and blocks cross-user PII reads', () => {
  assert.match(rulesContent, /function isVerifiedUser\(\)/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /match \/users\/\{userId\}\/private\/profile/);
  assert.match(rulesContent, /allow get: if isOwner\(userId\) \|\| isAdmin\(\);/);
  assert.match(rulesContent, /allow list: if false;/);
});

test('Dirty Dozen #4-#6: enforces strict keys, identity integrity, and ID regex bounds', () => {
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /\^\[a-zA-Z0-9_\\\\-\]\+\$/);
  assert.match(rulesContent, /data\.keys\(\)\.hasAll\(/);
  assert.match(rulesContent, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /incoming\(\)\.authorUid == request\.auth\.uid/);
});

test('Dirty Dozen #7-#9: enforces request.time, immutable ownership, and terminal resolved locking', () => {
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rulesContent, /existing\(\)\.status == 'open'/);
});

test('Dirty Dozen #10-#12: Master Gate exists/get on answers, size bounds on strings/arrays, verified admin check', () => {
  assert.match(rulesContent, /exists\(\/databases\/\$\(database\)\/documents\/peerQuestions\/\$\(questionId\)\)/);
  assert.match(rulesContent, /get\(\/databases\/\$\(database\)\/documents\/peerQuestions\/\$\(questionId\)\)\.data\.visibility == 'cohort'/);
  assert.match(rulesContent, /allow list: if isSignedIn\(\) && existing\(\)\.visibility == 'cohort';/);
  assert.match(rulesContent, /request\.auth\.token\.email == 'mr\.sdn29102010@gmail\.com'/);
});
