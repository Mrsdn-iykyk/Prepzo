import {
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithPopup,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  buildProfileSyncSignature,
  computeBackoffDelayMs,
  estimateUtf8Bytes,
  isNotFoundFirestoreError,
  isRetryableFirestoreError,
} from '../engine/cloudSyncUtils';
import type { DashboardBundle } from '../types/app';
import {
  auth,
  db,
  formatFirebaseClientError,
  googleProvider,
  handleFirestoreError,
  OperationType,
  reportFirebaseConfigIssue,
} from './config';

// In-memory cache per UID to eliminate redundant Firestore reads & profile writes under high traffic
const lastProfileSigByUid = new Map<string, string>();
const knownCloudStateExistsByUid = new Set<string>();
const knownProfileExistsByUid = new Set<string>();

export function clearCloudSyncMemoryCache(uid?: string): void {
  if (uid) {
    lastProfileSigByUid.delete(uid);
    knownCloudStateExistsByUid.delete(uid);
    knownProfileExistsByUid.delete(uid);
  } else {
    lastProfileSigByUid.clear();
    knownCloudStateExistsByUid.clear();
    knownProfileExistsByUid.clear();
  }
}

async function runWithTransientRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      attempt += 1;
      if (attempt >= maxAttempts || !isRetryableFirestoreError(error)) {
        throw error;
      }
      await new Promise((resolve) => globalThis.setTimeout(resolve, computeBackoffDelayMs(attempt - 1)));
    }
  }
}

export interface CloudBackupSnapshot {
  selectedSubjectIds: string[];
  profile: {
    nickname: string;
    mathVariant: string;
    englishCourse: string;
    bengaliCourse: string;
    onboardingCompleted: boolean;
    totalXp: number;
    streakDays: number;
    longestStreak: number;
    lastStudyDate?: string;
    streakFreezes: number;
    leaderboardOptIn: boolean;
  };
  exams: Array<{
    subjectId: string;
    examDate: string;
    targetScore: number;
    sourceNote: string;
  }>;
  availability: Array<{
    dayOfWeek: number;
    freeMinutes: number;
    isLightHalfDay: boolean;
  }>;
  chapterProgress: Array<{
    chapterId: string;
    state: string;
    difficulty: string;
    completedTopics: string[];
    textbookDone: boolean;
    entryPath: string | null;
    studyMode: string | null;
    lectureOrNcertDone: boolean;
    samplePaperDone: boolean;
    isCompleted: boolean;
    lastConceptCheckScore: number | null;
    lastRecallScore: number | null;
    lastTestScore: number | null;
    totalQuestionsPractised: number;
    pyqQuestionsPractised: number;
    checklistCompletedIds: string[];
    studiedMinutes: number;
    focusSessionsCount: number;
  }>;
  studyGoals: Array<{
    subjectId: string | null;
    chapterId: string | null;
    title: string;
    targetHours: number;
    completedHours: number;
    dueDate: string;
    priority: string;
    status: string;
  }>;
  paperScores: Array<{
    subjectId: string;
    title: string;
    sourceLabel: string;
    testDate: string;
    durationMinutes: number;
    marksScored: number;
    maxMarks: number;
    pendingWrittenMarks: number;
    notes: string;
  }>;
  mistakes: Array<{
    subjectId: string;
    chapterId: string;
    category: string;
    promptSummary: string;
    fixNote: string;
    isUnsolved: boolean;
    status: string;
    loggedAt: string;
  }>;
  completedFinalPrepKeys: string[];
  pinnedTasks: Array<{
    date: string;
    subjectId: string;
    chapterId: string | null;
    title: string;
    category: string;
    plannedMinutes: number;
    actualMinutes: number;
    status: string;
    isPinned: boolean;
  }>;
  focusHistory: Array<{
    subjectId: string;
    chapterId: string;
    title: string;
    mode: string;
    targetMinutes: number;
    actualMinutes: number;
    startedAt: string;
    endedAt: string | null;
  }>;
}

export async function signInWithGooglePopup(): Promise<{
  user: User;
  idToken: string;
}> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    const idToken = await credential.user.getIdToken(true);
    return { user: credential.user, idToken };
  } catch (error) {
    reportFirebaseConfigIssue(error);
    throw new Error(formatFirebaseClientError(error));
  }
}

export async function registerWithFirebaseEmail(
  email: string,
  password: string,
  nickname: string,
): Promise<{
  user: User;
  emailVerified: boolean;
}> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (nickname.trim()) {
    await updateProfile(credential.user, { displayName: nickname.trim().slice(0, 60) }).catch(() => {});
  }
  if (!credential.user.emailVerified) {
    await sendEmailVerification(credential.user).catch(() => {});
  }
  return { user: credential.user, emailVerified: credential.user.emailVerified };
}

export async function signInWithFirebaseEmail(
  email: string,
  password: string,
  nicknameFallback?: string,
): Promise<{
  user: User;
  emailVerified: boolean;
}> {
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return { user: credential.user, emailVerified: credential.user.emailVerified };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code || '';
    if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
      // If user already authenticated against local PREPZO account, auto-provision Firebase Email user
      const created = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (nicknameFallback?.trim()) {
        await updateProfile(created.user, { displayName: nicknameFallback.trim().slice(0, 60) }).catch(() => {});
      }
      if (!created.user.emailVerified) {
        await sendEmailVerification(created.user).catch(() => {});
      }
      return { user: created.user, emailVerified: created.user.emailVerified };
    }
    throw err;
  }
}

export async function resendFirebaseVerificationEmail(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('No signed-in Firebase account found.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadFirebaseVerificationStatus(): Promise<boolean> {
  if (!auth.currentUser) return false;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser.emailVerified;
}

export async function signOutFirebase(): Promise<void> {
  clearCloudSyncMemoryCache(auth.currentUser?.uid);
  await signOut(auth);
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

export function buildCloudSnapshotFromBundle(bundle: DashboardBundle): CloudBackupSnapshot {
  const snapshot: CloudBackupSnapshot = {
    selectedSubjectIds: bundle.selectedSubjectIds.slice(0, 16),
    profile: {
      nickname: (bundle.profile.nickname || 'Student').slice(0, 60),
      mathVariant: bundle.profile.mathVariant.toLowerCase() === 'basic' ? 'basic' : 'standard',
      englishCourse: (bundle.profile.englishCourse || 'language_literature').slice(0, 40),
      bengaliCourse: (bundle.profile.bengaliCourse || 'bengali_b').slice(0, 40),
      onboardingCompleted: Boolean(bundle.profile.onboardingCompleted),
      totalXp: Math.max(0, Math.min(1000000, Math.round(bundle.gamification.totalXp))),
      streakDays: Math.max(0, Math.min(3650, Math.round(bundle.gamification.streakDays))),
      longestStreak: Math.max(0, Math.min(3650, Math.round(bundle.gamification.longestStreak))),
      ...(bundle.gamification.lastStudyDate
        ? { lastStudyDate: bundle.gamification.lastStudyDate.slice(0, 30) }
        : {}),
      streakFreezes: Math.max(0, Math.min(100, Math.round(bundle.gamification.streakFreezes))),
      leaderboardOptIn: Boolean(bundle.profile.leaderboardOptIn),
    },
    exams: bundle.exams.slice(0, 25).map((exam) => ({
      subjectId: exam.subjectId,
      examDate: exam.examDate,
      targetScore: exam.targetScore,
      sourceNote: (exam.sourceNote || '').slice(0, 200),
    })),
    availability: bundle.availability.slice(0, 7).map((day) => ({
      dayOfWeek: day.dayOfWeek,
      freeMinutes: day.freeMinutes,
      isLightHalfDay: Boolean(day.isLightHalfDay),
    })),
    chapterProgress: bundle.chapters
      .filter(
        (c) =>
          c.state !== 'not_started' ||
          c.difficulty !== 'medium' ||
          c.isCompleted ||
          c.lectureOrNcertDone ||
          c.samplePaperDone ||
          c.entryPath !== null ||
          c.studyMode !== null ||
          c.completedTopics.length > 0 ||
          c.totalQuestionsPractised > 0 ||
          c.pyqQuestionsPractised > 0 ||
          c.textbookDone ||
          c.lastConceptCheckScore !== null ||
          c.lastRecallScore !== null ||
          c.lastTestScore !== null ||
          c.checklistCompletedIds.length > 0 ||
          c.studiedMinutes > 0 ||
          c.focusSessionsCount > 0,
      )
      .slice(0, 350)
      .map((c) => ({
        chapterId: c.chapterId,
        state: c.state,
        difficulty: c.difficulty,
        completedTopics: c.completedTopics.slice(0, 30),
        textbookDone: Boolean(c.textbookDone),
        entryPath: c.entryPath,
        studyMode: c.studyMode,
        lectureOrNcertDone: Boolean(c.lectureOrNcertDone),
        samplePaperDone: Boolean(c.samplePaperDone),
        isCompleted: Boolean(c.isCompleted),
        lastConceptCheckScore: c.lastConceptCheckScore,
        lastRecallScore: c.lastRecallScore,
        lastTestScore: c.lastTestScore,
        totalQuestionsPractised: c.totalQuestionsPractised,
        pyqQuestionsPractised: c.pyqQuestionsPractised,
        checklistCompletedIds: c.checklistCompletedIds.slice(0, 20),
        studiedMinutes: Math.max(0, Math.round(c.studiedMinutes || 0)),
        focusSessionsCount: Math.max(0, Math.round(c.focusSessionsCount || 0)),
      })),
    studyGoals: bundle.studyGoals.slice(0, 100).map((g) => ({
      subjectId: g.subjectId,
      chapterId: g.chapterId,
      title: g.title.slice(0, 160),
      targetHours: g.targetHours,
      completedHours: g.completedHours,
      dueDate: g.dueDate,
      priority: g.priority === 'high' ? 'high' : 'normal',
      status: g.status,
    })),
    paperScores: bundle.paperScores.slice(0, 100).map((p) => ({
      subjectId: p.subjectId,
      title: p.title.slice(0, 160),
      sourceLabel: p.sourceLabel.slice(0, 120),
      testDate: p.testDate,
      durationMinutes: p.durationMinutes,
      marksScored: p.marksScored,
      maxMarks: p.maxMarks,
      pendingWrittenMarks: p.pendingWrittenMarks,
      notes: (p.notes || '').slice(0, 400),
    })),
    mistakes: bundle.mistakes.slice(0, 200).map((m) => ({
      subjectId: m.subjectId,
      chapterId: m.chapterId,
      category: m.category,
      promptSummary: m.promptSummary.slice(0, 400),
      fixNote: m.fixNote.slice(0, 400),
      isUnsolved: Boolean(m.isUnsolved),
      status: m.status,
      loggedAt: m.loggedAt,
    })),
    completedFinalPrepKeys: bundle.finalPrepChecklist
      .filter((item) => item.completed)
      .slice(0, 150)
      .map((item) => `${item.subjectId}::${item.itemKey}`.slice(0, 100)),
    pinnedTasks: bundle.tasks
      .filter((t) => t.isPinned || t.status === 'done' || t.status === 'partly_done')
      .slice(0, 100)
      .map((t) => ({
        date: t.date,
        subjectId: t.subjectId,
        chapterId: t.chapterId,
        title: t.title.slice(0, 160),
        category: t.category,
        plannedMinutes: t.plannedMinutes,
        actualMinutes: t.actualMinutes,
        status: t.status,
        isPinned: Boolean(t.isPinned),
      })),
    focusHistory: bundle.focusHistory
      .filter((f) => f.status === 'completed')
      .slice(0, 30)
      .map((f) => ({
        subjectId: f.subjectId,
        chapterId: f.chapterId,
        title: f.title.slice(0, 160),
        mode: f.mode || 'deep',
        targetMinutes: f.targetMinutes,
        actualMinutes: f.actualMinutes,
        startedAt: f.startedAt,
        endedAt: f.endedAt,
      })),
  };

  // Safeguard well below Firestore 1 MiB document ceiling under extreme multi-year history
  if (estimateUtf8Bytes(snapshot) > 880_000) {
    snapshot.mistakes = snapshot.mistakes.slice(0, 100);
    snapshot.pinnedTasks = snapshot.pinnedTasks.slice(0, 50);
    snapshot.paperScores = snapshot.paperScores.slice(0, 60);
    snapshot.focusHistory = snapshot.focusHistory.slice(0, 15);
  }
  return snapshot;
}

export async function backupBundleToFirestore(
  uid: string,
  email: string,
  bundle: DashboardBundle,
): Promise<void> {
  const snapshot = buildCloudSnapshotFromBundle(bundle);
  const profileSig = buildProfileSyncSignature(email, snapshot.profile);
  const shouldSyncProfile =
    !knownProfileExistsByUid.has(uid) || lastProfileSigByUid.get(uid) !== profileSig;

  if (shouldSyncProfile) {
    const profilePath = `users/${uid}/private/profile`;
    const profileRef = doc(db, 'users', uid, 'private', 'profile');
    const profileUpdatePayload = {
      nickname: snapshot.profile.nickname,
      mathVariant: snapshot.profile.mathVariant,
      englishCourse: snapshot.profile.englishCourse,
      bengaliCourse: snapshot.profile.bengaliCourse,
      onboardingCompleted: snapshot.profile.onboardingCompleted,
      totalXp: snapshot.profile.totalXp,
      streakDays: snapshot.profile.streakDays,
      longestStreak: snapshot.profile.longestStreak,
      updatedAt: serverTimestamp(),
    };

    try {
      await runWithTransientRetry(async () => {
        if (knownProfileExistsByUid.has(uid)) {
          await updateDoc(profileRef, profileUpdatePayload);
          return;
        }
        try {
          await updateDoc(profileRef, profileUpdatePayload);
          knownProfileExistsByUid.add(uid);
        } catch (err) {
          if (!isNotFoundFirestoreError(err)) throw err;
          await setDoc(profileRef, {
            ownerId: uid,
            email: email.slice(0, 200),
            ...profileUpdatePayload,
            createdAt: serverTimestamp(),
          });
          knownProfileExistsByUid.add(uid);
        }
      });
      lastProfileSigByUid.set(uid, profileSig);
    } catch (error) {
      if (isNotFoundFirestoreError(error)) {
        knownProfileExistsByUid.delete(uid);
      }
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    }
  }

  const statePath = `users/${uid}/private/cloudState`;
  const stateRef = doc(db, 'users', uid, 'private', 'cloudState');

  try {
    await runWithTransientRetry(async () => {
      if (knownCloudStateExistsByUid.has(uid)) {
        try {
          await updateDoc(stateRef, {
            ...snapshot,
            updatedAt: serverTimestamp(),
          });
          return;
        } catch (err) {
          if (!isNotFoundFirestoreError(err)) throw err;
          knownCloudStateExistsByUid.delete(uid);
        }
      }
      try {
        await updateDoc(stateRef, {
          ...snapshot,
          updatedAt: serverTimestamp(),
        });
        knownCloudStateExistsByUid.add(uid);
      } catch (err) {
        if (!isNotFoundFirestoreError(err)) throw err;
        await setDoc(stateRef, {
          ownerId: uid,
          ...snapshot,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        knownCloudStateExistsByUid.add(uid);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, statePath);
  }
}

function extractSnapshotFromFirestoreDoc(data: Record<string, unknown>): CloudBackupSnapshot {
  return {
    selectedSubjectIds: Array.isArray(data.selectedSubjectIds)
      ? (data.selectedSubjectIds as string[])
      : [],
    profile: (data.profile as CloudBackupSnapshot['profile']) ?? {
      nickname: 'Student',
      mathVariant: 'standard',
      englishCourse: 'language_literature',
      bengaliCourse: 'bengali_b',
      onboardingCompleted: false,
      totalXp: 0,
      streakDays: 0,
      longestStreak: 0,
      streakFreezes: 0,
      leaderboardOptIn: true,
    },
    exams: Array.isArray(data.exams) ? (data.exams as CloudBackupSnapshot['exams']) : [],
    availability: Array.isArray(data.availability)
      ? (data.availability as CloudBackupSnapshot['availability'])
      : [],
    chapterProgress: Array.isArray(data.chapterProgress)
      ? (data.chapterProgress as CloudBackupSnapshot['chapterProgress'])
      : [],
    studyGoals: Array.isArray(data.studyGoals)
      ? (data.studyGoals as CloudBackupSnapshot['studyGoals'])
      : [],
    paperScores: Array.isArray(data.paperScores)
      ? (data.paperScores as CloudBackupSnapshot['paperScores'])
      : [],
    mistakes: Array.isArray(data.mistakes)
      ? (data.mistakes as CloudBackupSnapshot['mistakes'])
      : [],
    completedFinalPrepKeys: Array.isArray(data.completedFinalPrepKeys)
      ? (data.completedFinalPrepKeys as string[])
      : [],
    pinnedTasks: Array.isArray(data.pinnedTasks)
      ? (data.pinnedTasks as CloudBackupSnapshot['pinnedTasks'])
      : [],
    focusHistory: Array.isArray(data.focusHistory)
      ? (data.focusHistory as CloudBackupSnapshot['focusHistory'])
      : [],
  };
}

export async function restoreBackupFromFirestore(
  uid: string,
): Promise<CloudBackupSnapshot | null> {
  const statePath = `users/${uid}/private/cloudState`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'cloudState'));
    if (!snap.exists()) return null;
    return extractSnapshotFromFirestoreDoc(snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, statePath);
  }
}

export function subscribeCloudStateRealtime(
  uid: string,
  onRemoteSnapshot: (snapshot: CloudBackupSnapshot) => void,
): Unsubscribe {
  const statePath = `users/${uid}/private/cloudState`;
  const stateRef = doc(db, 'users', uid, 'private', 'cloudState');
  return onSnapshot(
    stateRef,
    (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      onRemoteSnapshot(extractSnapshotFromFirestoreDoc(snap.data() as Record<string, unknown>));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, statePath);
    },
  );
}

export async function deleteCloudAccountData(uid: string): Promise<void> {
  const statePath = `users/${uid}/private/cloudState`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'private', 'cloudState'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, statePath);
  }

  const profilePath = `users/${uid}/private/profile`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'private', 'profile'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, profilePath);
  }
}

export async function deleteFirebaseAuthAccount(): Promise<{
  deleted: boolean;
  reauthenticated: boolean;
}> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { deleted: false, reauthenticated: false };
  }
  const uid = currentUser.uid;
  try {
    await deleteUser(currentUser);
    return { deleted: true, reauthenticated: false };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code || '';
    if (code === 'auth/requires-recent-login') {
      const cred = await reauthenticateWithPopup(currentUser, googleProvider);
      await deleteCloudAccountData(uid).catch(() => {});
      await deleteUser(cred.user);
      return { deleted: true, reauthenticated: true };
    }
    throw new Error(formatFirebaseClientError(error));
  }
}
