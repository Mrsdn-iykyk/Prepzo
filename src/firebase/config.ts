import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import rawFirebaseConfig from '../../firebase-applet-config.json';

const windowRuntimeApiKey =
  typeof window !== 'undefined' &&
  typeof (window as unknown as { __PREPZO_FIREBASE_API_KEY__?: unknown })
    .__PREPZO_FIREBASE_API_KEY__ === 'string'
    ? String(
        (window as unknown as { __PREPZO_FIREBASE_API_KEY__: string })
          .__PREPZO_FIREBASE_API_KEY__
      ).trim()
    : '';

const envApiKey =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_API_KEY
    ? String(import.meta.env.VITE_FIREBASE_API_KEY).trim()
    : '';

const effectiveFirebaseConfig = {
  ...rawFirebaseConfig,
  apiKey: windowRuntimeApiKey || envApiKey || rawFirebaseConfig.apiKey,
};

const app = initializeApp(effectiveFirebaseConfig);

export const db = getFirestore(app, effectiveFirebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let firebaseConfigIssue: string | null = null;
const issueListeners = new Set<(issue: string | null) => void>();

export function subscribeFirebaseConfigIssue(cb: (issue: string | null) => void): () => void {
  issueListeners.add(cb);
  cb(firebaseConfigIssue);
  return () => {
    issueListeners.delete(cb);
  };
}

function setFirebaseConfigIssue(issue: string | null) {
  firebaseConfigIssue = issue;
  for (const cb of issueListeners) {
    cb(issue);
  }
}

export function isFirebaseApiKeyError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  return (
    lower.includes('api-key-not-valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api-key-expired') ||
    lower.includes('api key expired') ||
    lower.includes('invalid-api-key') ||
    lower.includes('fetching auth token failed')
  );
}

export function reportFirebaseConfigIssue(error: unknown): void {
  if (isFirebaseApiKeyError(error)) {
    setFirebaseConfigIssue(formatFirebaseClientError(error));
  }
}

export function clearFirebaseConfigIssue(): void {
  setFirebaseConfigIssue(null);
}

export function isFirebaseEmailProviderDisabledError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const code = (error as { code?: string } | null)?.code || '';
  const lower = `${code} ${raw}`.toLowerCase();
  return (
    lower.includes('operation-not-allowed') ||
    lower.includes('password_login_disabled') ||
    lower.includes('admin-restricted-operation')
  );
}

export function formatFirebaseClientError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('requests-from-referer') ||
    lower.includes('api_key_http_referrer_blocked') ||
    lower.includes('http referrer') ||
    lower.includes('referer-blocked')
  ) {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}/*`
        : 'this app origin';
    return `Google Cloud Sync API key blocked requests from ${origin}. Add ${origin} to your Web API key HTTP referrers in Google Cloud Console → Credentials.`;
  }
  if (isFirebaseApiKeyError(error)) {
    return `Google Cloud Sync needs a valid Web API key for Firebase project "${effectiveFirebaseConfig.projectId}". Add it in AI Studio Settings → Secrets as VITE_FIREBASE_API_KEY and reload. You can still use Email Registration & Sign In right now.`;
  }
  if (isFirebaseEmailProviderDisabledError(error)) {
    return 'Email/Password sign-in is not yet enabled in Firebase Console → Authentication → Sign-in method.';
  }
  if (lower.includes('email-already-in-use')) {
    return 'This email already has a Firebase Cloud account. Sign in to sync your study progress.';
  }
  if (lower.includes('popup-blocked')) {
    return 'Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (lower.includes('unauthorized-domain')) {
    return 'This preview domain is not yet authorized in Firebase Authentication → Settings → Authorized domains.';
  }
  if (lower.includes('requires-recent-login')) {
    return 'Please confirm your Google sign-in again to complete account deletion.';
  }
  if (lower.includes('quota exceeded')) {
    return 'Cloud Firestore daily free-tier quota was reached. Your study data remains safely saved locally and cloud backup will resume when quota resets.';
  }
  if (lower.includes('network-request-failed')) {
    return 'Could not reach Google Authentication servers. Please check your internet connection and try again.';
  }
  return raw || 'Google Cloud sync error.';
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  if (isFirebaseApiKeyError(error)) {
    setFirebaseConfigIssue(formatFirebaseClientError(error));
  }
  const errInfo: FirestoreErrorInfo = {
    error: formatFirebaseClientError(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      try {
        await auth.currentUser.getIdToken();
      } catch (tokenError) {
        if (isFirebaseApiKeyError(tokenError)) {
          setFirebaseConfigIssue(formatFirebaseClientError(tokenError));
          // Clear stale cached Firebase session tied to a deleted/expired API key
          await signOut(auth).catch(() => {});
          return;
        }
      }
    }
    await getDocFromServer(doc(db, 'test', 'connection'));
    setFirebaseConfigIssue(null);
  } catch (error) {
    if (isFirebaseApiKeyError(error)) {
      setFirebaseConfigIssue(formatFirebaseClientError(error));
      await signOut(auth).catch(() => {});
      return;
    }
    const formatted = formatFirebaseClientError(error);
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    } else if (formatted !== (error instanceof Error ? error.message : String(error))) {
      console.warn(formatted);
    }
  }
}

void testConnection();
