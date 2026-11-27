import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type { DashboardBundle } from '../types/app';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './config';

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
    lastConceptCheckScore: number | null;
    lastRecallScore: number | null;
    lastTestScore: number | null;
    totalQuestionsPractised: number;
    pyqQuestionsPractised: number;
    checklistCompletedIds: string[];
  }>;
  studyGoals: Array<{
    subjectId: string | null;
    chapterId: string | null;
    title: string;
    targetHours: number;
    completedHours: number;
    dueDate: string;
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
}

export async function signInWithGooglePopup(): Promise<{
  user: User;
  idToken: string;
}> {
  const credential = await signInWithPopup(auth, googleProvider);
  const idToken = await credential.user.getIdToken(true);
  return { user: credential.user, idToken };
}

export async function signOutFirebase(): Promise<void> {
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
      mathVariant: bundle.profile.mathVariant === 'basic' ? 'basic' : 'standard',
      englishCourse: (bundle.profile.englishCourse || 'language_literature').slice(0, 40),
      bengaliCourse: (bundle.profile.bengaliCourse || 'bengali_b').slice(0, 40),
      onboardingCompleted: Boolean(bundle.profile.onboardingCompleted),
      totalXp: Math.max(0, Math.min(1000000, Math.round(bundle.gamification.totalXp))),
      streakDays: Math.max(0, Math.min(3650, Math.round(bundle.gamification.streakDays))),
      longestStreak: Math.max(0, Math.min(3650, Math.round(bundle.gamification.longestStreak))),
      ...(bundle.gamification.lastStudyDate
        ? { lastStudyDate: bundle.gamification.lastStudyDate.slice(0, 30) }
        : {}),
      streakFreezes: Math.max(0, Math.round(bundle.gamification.streakFreezes)),
      leaderboardOptIn: Boolean(bundle.profile.leaderboardOptIn),
    },
    exams: bundle.exams.slice(0, 20).map((exam) => ({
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
          c.completedTopics.length > 0 ||
          c.totalQuestionsPractised > 0 ||
          c.textbookDone ||
          c.lastTestScore !== null ||
          c.checklistCompletedIds.length > 0,
      )
      .slice(0, 250)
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
        lastConceptCheckScore: c.lastConceptCheckScore,
        lastRecallScore: c.lastRecallScore,
        lastTestScore: c.lastTestScore,
        totalQuestionsPractised: c.totalQuestionsPractised,
        pyqQuestionsPractised: c.pyqQuestionsPractised,
        checklistCompletedIds: c.checklistCompletedIds.slice(0, 20),
      })),
    studyGoals: bundle.studyGoals.slice(0, 100).map((g) => ({
      subjectId: g.subjectId,
      chapterId: g.chapterId,
      title: g.title.slice(0, 160),
      targetHours: g.targetHours,
      completedHours: g.completedHours,
      dueDate: g.dueDate,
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
  };
  return snapshot;
}

export async function backupBundleToFirestore(
  uid: string,
  email: string,
  bundle: DashboardBundle,
): Promise<void> {
  const profilePath = `users/${uid}/private/profile`;
  const profileRef = doc(db, 'users', uid, 'private', 'profile');
  const snapshot = buildCloudSnapshotFromBundle(bundle);

  try {
    const existingProfile = await getDoc(profileRef);
    if (!existingProfile.exists()) {
      await setDoc(profileRef, {
        ownerId: uid,
        email: email.slice(0, 200),
        nickname: snapshot.profile.nickname,
        mathVariant: snapshot.profile.mathVariant,
        englishCourse: snapshot.profile.englishCourse,
        bengaliCourse: snapshot.profile.bengaliCourse,
        onboardingCompleted: snapshot.profile.onboardingCompleted,
        totalXp: snapshot.profile.totalXp,
        streakDays: snapshot.profile.streakDays,
        longestStreak: snapshot.profile.longestStreak,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(profileRef, {
        nickname: snapshot.profile.nickname,
        mathVariant: snapshot.profile.mathVariant,
        englishCourse: snapshot.profile.englishCourse,
        bengaliCourse: snapshot.profile.bengaliCourse,
        onboardingCompleted: snapshot.profile.onboardingCompleted,
        totalXp: snapshot.profile.totalXp,
        streakDays: snapshot.profile.streakDays,
        longestStreak: snapshot.profile.longestStreak,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }

  const statePath = `users/${uid}/private/cloudState`;
  const stateRef = doc(db, 'users', uid, 'private', 'cloudState');

  try {
    const existingState = await getDoc(stateRef);
    if (!existingState.exists()) {
      await setDoc(stateRef, {
        ownerId: uid,
        ...snapshot,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(stateRef, {
        ...snapshot,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, statePath);
  }
}

export async function restoreBackupFromFirestore(
  uid: string,
): Promise<CloudBackupSnapshot | null> {
  const statePath = `users/${uid}/private/cloudState`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'cloudState'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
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
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, statePath);
  }
}
