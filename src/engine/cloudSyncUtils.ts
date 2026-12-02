export interface ProfileSyncSummary {
  nickname: string;
  mathVariant: string;
  englishCourse: string;
  bengaliCourse: string;
  onboardingCompleted: boolean;
  totalXp: number;
  streakDays: number;
  longestStreak: number;
}

const RETRYABLE_FIRESTORE_CODES = new Set([
  'unavailable',
  'aborted',
  'deadline-exceeded',
  'internal',
  'unknown',
]);

const NON_RETRYABLE_FIRESTORE_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'invalid-argument',
  'resource-exhausted',
  'failed-precondition',
]);

export function buildProfileSyncSignature(email: string, profile: ProfileSyncSummary): string {
  return JSON.stringify([
    email.trim().toLowerCase().slice(0, 200),
    profile.nickname,
    profile.mathVariant,
    profile.englishCourse,
    profile.bengaliCourse,
    Boolean(profile.onboardingCompleted),
    Math.round(profile.totalXp),
    Math.round(profile.streakDays),
    Math.round(profile.longestStreak),
  ]);
}

export function extractFirestoreErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const code = (err as { code?: unknown }).code;
  if (typeof code !== 'string') return '';
  return code.replace(/^firestore\//, '').toLowerCase();
}

export function isNotFoundFirestoreError(err: unknown): boolean {
  if (extractFirestoreErrorCode(err) === 'not-found') return true;
  if (err && typeof err === 'object') {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.toLowerCase().includes('no document to update')) {
      return true;
    }
  }
  return false;
}

export function isRetryableFirestoreError(err: unknown): boolean {
  const code = extractFirestoreErrorCode(err);
  if (!code) return false;
  if (NON_RETRYABLE_FIRESTORE_CODES.has(code)) return false;
  return RETRYABLE_FIRESTORE_CODES.has(code);
}

export function computeBackoffDelayMs(attempt: number, randomUnit = Math.random()): number {
  const clampedAttempt = Math.max(0, Math.min(5, Math.floor(attempt)));
  const baseMs = Math.min(10_000, 750 * 2 ** clampedAttempt);
  const clampedRand = Math.max(0, Math.min(1, randomUnit));
  const jitterMs = Math.round(clampedRand * 350);
  return baseMs + jitterMs;
}

export function estimateUtf8Bytes(value: unknown): number {
  const json = JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).length;
  }
  return json.length * 2;
}
