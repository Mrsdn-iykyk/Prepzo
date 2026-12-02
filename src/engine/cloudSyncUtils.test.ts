import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProfileSyncSignature,
  computeBackoffDelayMs,
  estimateUtf8Bytes,
  extractFirestoreErrorCode,
  isNotFoundFirestoreError,
  isRetryableFirestoreError,
} from './cloudSyncUtils';

test('buildProfileSyncSignature is deterministic and detects changes in profile fields', () => {
  const sig1 = buildProfileSyncSignature('email@example.com', {
    nickname: 'Aarav',
    mathVariant: 'Standard',
    englishCourse: 'Language & Literature (184)',
    bengaliCourse: 'Second Language (005)',
    onboardingCompleted: true,
    totalXp: 120,
    streakDays: 3,
    longestStreak: 5,
  });
  const sig2 = buildProfileSyncSignature('email@example.com', {
    nickname: 'Aarav',
    mathVariant: 'Standard',
    englishCourse: 'Language & Literature (184)',
    bengaliCourse: 'Second Language (005)',
    onboardingCompleted: true,
    totalXp: 120,
    streakDays: 3,
    longestStreak: 5,
  });
  const sig3 = buildProfileSyncSignature('email@example.com', {
    nickname: 'Aarav',
    mathVariant: 'Standard',
    englishCourse: 'Language & Literature (184)',
    bengaliCourse: 'Second Language (005)',
    onboardingCompleted: true,
    totalXp: 145,
    streakDays: 3,
    longestStreak: 5,
  });

  assert.equal(sig1, sig2);
  assert.notEqual(sig1, sig3);
});

test('Firestore error helpers retry only transient errors and never amplify resource-exhausted', () => {
  assert.equal(extractFirestoreErrorCode({ code: 'unavailable' }), 'unavailable');
  assert.equal(extractFirestoreErrorCode({ code: 'not-found' }), 'not-found');
  assert.equal(isNotFoundFirestoreError({ code: 'not-found' }), true);
  assert.equal(isNotFoundFirestoreError({ message: 'No document to update' }), true);
  assert.equal(isNotFoundFirestoreError({ code: 'permission-denied' }), false);

  // Transient codes ARE retryable
  assert.equal(isRetryableFirestoreError({ code: 'unavailable' }), true);
  assert.equal(isRetryableFirestoreError({ code: 'aborted' }), true);
  assert.equal(isRetryableFirestoreError({ code: 'deadline-exceeded' }), true);
  assert.equal(isRetryableFirestoreError({ code: 'internal' }), true);

  // Quota exhaustion & auth errors MUST NEVER retry to avoid quota storms
  assert.equal(isRetryableFirestoreError({ code: 'resource-exhausted' }), false);
  assert.equal(isRetryableFirestoreError({ code: 'permission-denied' }), false);
  assert.equal(isRetryableFirestoreError({ code: 'invalid-argument' }), false);
  assert.equal(isRetryableFirestoreError({ code: 'not-found' }), false);
});

test('computeBackoffDelayMs increases bounded exponential delay and estimateUtf8Bytes handles unicode', () => {
  const d0 = computeBackoffDelayMs(0, 0.5);
  const d1 = computeBackoffDelayMs(1, 0.5);
  const d5 = computeBackoffDelayMs(5, 1);
  assert.equal(d0, 750 + 175);
  assert.equal(d1, 1500 + 175);
  assert.equal(d5, 10_000 + 350);

  assert.equal(estimateUtf8Bytes('abc'), 5);
  assert.ok(estimateUtf8Bytes('संस्कृतम्') > 20);
});
