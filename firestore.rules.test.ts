import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

/**
 * Security Rules Structural & Adversarial Policy Verification
 * Verifies strict single-student owner-only isolation, self-service deletion,
 * schema whitelisting, and zero cross-user/admin read or write paths in firestore.rules.
 */
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf8');

test('Global safety net deny-all rule is first match inside databases/{database}/documents', () => {
  const matchIdx = rulesContent.indexOf('match /databases/{database}/documents');
  const denyIdx = rulesContent.indexOf('match /{document=**}');
  assert.ok(matchIdx !== -1 && denyIdx > matchIdx);
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Strict single-student owner-only isolation: zero cross-user or admin bypasses on private documents', () => {
  assert.equal(rulesContent.includes('isAdmin('), false, 'Admin cross-user bypass must not exist');
  assert.equal(rulesContent.includes('peerQuestions'), false, 'Unused cross-user peerQuestions path must not exist');
  assert.match(rulesContent, /function isVerifiedUser\(\)/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);

  // Both private/profile and private/cloudState require isVerifiedUser() && isValidId(userId) && isOwner(userId) for get and delete
  assert.match(rulesContent, /match \/users\/\{userId\}\/private\/profile/);
  assert.match(rulesContent, /match \/users\/\{userId\}\/private\/cloudState/);
  const getMatches = rulesContent.match(/allow get: if isVerifiedUser\(\) && isValidId\(userId\) && isOwner\(userId\);/g) ?? [];
  assert.equal(getMatches.length, 2, 'Both private/profile and private/cloudState must enforce verified owner-only get');

  const deleteMatches = rulesContent.match(/allow delete: if isVerifiedUser\(\) && isValidId\(userId\) && isOwner\(userId\);/g) ?? [];
  assert.equal(deleteMatches.length, 2, 'Both private/profile and private/cloudState must allow verified owner-only delete');

  const listDenyMatches = rulesContent.match(/allow list: if false;/g) ?? [];
  assert.equal(listDenyMatches.length, 2, 'Both private/profile and private/cloudState must disable list');
});

test('Enforces strict keys, identity integrity, ID regex bounds, and validated profile/cloudState fields', () => {
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /\^\[a-zA-Z0-9_\\\\-\]\+\$/);
  assert.match(rulesContent, /data\.keys\(\)\.hasAll\(/);
  assert.match(rulesContent, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /data\.ownerId == request\.auth\.uid/);
  assert.match(rulesContent, /profileMap\.mathVariant in \['standard', 'basic'\]/);
  assert.match(rulesContent, /'completedFinalPrepKeys'/);
  assert.match(rulesContent, /'pinnedTasks'/);
  assert.match(rulesContent, /'focusHistory'/);
});

test('Enforces request.time and immutable ownership/createdAt timestamps', () => {
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rulesContent, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
});

test('Test connection doc permits only get for signed-in users and blocks list/writes', () => {
  assert.match(
    rulesContent,
    /match \/test\/connection\s*\{\s*allow get: if isSignedIn\(\);\s*allow list, create, update, delete: if false;\s*\}/
  );
});

test('Supports full 12-subject enrollment headroom (up to 350 chapters & 25 exams) while enforcing list upper bounds', () => {
  assert.match(rulesContent, /data\.chapterProgress\.size\(\) <= 350/);
  assert.match(rulesContent, /data\.exams\.size\(\) <= 25/);
  assert.match(rulesContent, /data\.completedFinalPrepKeys\.size\(\) <= 150/);
});
