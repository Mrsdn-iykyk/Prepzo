import type {
  ChapterEntryPath,
  ChapterState,
  ChapterStudyMode,
  Difficulty,
  MasteryEvaluation,
  MistakeCategory,
  ReadinessBand,
  TaskStatus,
} from '../engine/types';

export interface SubjectChapterDTO extends Record<string, unknown> {
  chapterId: string;
  subjectId: string;
  subjectName: string;
  chapterNumber: number;
  title: string;
  marksWeight: number;
  assessmentScope: 'board_examined' | 'school_assessed_only';
  topics: string[];
  completedTopics: string[];
  state: ChapterState;
  repairFlag: boolean;
  textbookDone: boolean;
  entryPath: ChapterEntryPath | null;
  studyMode: ChapterStudyMode | null;
  lectureOrNcertDone: boolean;
  samplePaperDone: boolean;
  isCompleted: boolean;
  learningStartedAt: string | null;
  lastConceptCheckScore: number | null;
  lastRecallScore: number | null;
  lastTestScore: number | null;
  lastTestAt: string | null;
  totalQuestionsPractised: number;
  pyqQuestionsPractised: number;
  openConceptualMistakes: number;
  openMistakesTotal: number;
  resolvedMistakesTotal: number;
  checklistCompletedIds: string[];
  studiedMinutes: number;
  focusSessionsCount: number;
  difficulty: Difficulty;
  mastery: MasteryEvaluation;
  revision: {
    currentStep: number;
    intervalDays: number;
    nextDueDate: string;
    lastReviewedDate: string | null;
    reserveFinalDate: string | null;
    isDue: boolean;
  };
}

export interface StudyTaskDTO {
  id: string;
  date: string;
  subjectId: string;
  subjectName: string;
  chapterId: string | null;
  chapterTitle: string;
  title: string;
  category: string;
  priorityClass: string;
  plannedMinutes: number;
  actualMinutes: number;
  priorityScore: number;
  status: TaskStatus;
  difficulty: Difficulty;
  isPinned: boolean;
  isFixed: boolean;
  moveCount: number;
  needsStudentChoice: boolean;
  reasonCode: string;
  reasonText: string;
  notes: string;
  completedAt: string | null;
}

export interface MistakeDTO {
  id: string;
  subjectId: string;
  chapterId: string;
  chapterTitle: string;
  category: MistakeCategory;
  promptSummary: string;
  fixNote: string;
  isUnsolved: boolean;
  imageDataUrl: string | null;
  status: 'open' | 'closed';
  distinctCorrectDays: number;
  remainingToClose: number;
  loggedAt: string;
  reattempts: Array<{
    id: string;
    date: string;
    correct: boolean;
    note: string;
  }>;
}

export interface PaperScoreDTO {
  id: string;
  subjectId: string;
  subjectName: string;
  title: string;
  sourceLabel: string;
  testDate: string;
  durationMinutes: number;
  marksScored: number;
  maxMarks: number;
  pendingWrittenMarks: number;
  notes: string;
}

export interface StudyGoalDTO {
  id: string;
  subjectId: string | null;
  chapterId: string | null;
  title: string;
  targetHours: number;
  completedHours: number;
  dueDate: string;
  priority: 'high' | 'normal';
  status: 'active' | 'completed';
  createdAt: string;
}

export interface LeaderboardEntryDTO {
  id: string;
  rank: number;
  nickname: string;
  avatarColor: string;
  studyHours: number;
  chaptersStarted: number;
  masteryPoints: number;
  streakDays: number;
  xp: number;
  score: number;
  focusNote: string;
  isCurrentUser: boolean;
}

export interface GamificationSummaryDTO {
  totalXp: number;
  todayXp: number;
  dailyXpGoal: number;
  level: number;
  levelName: string;
  tagline: string;
  currentTierMinXp: number;
  nextLevelXp: number | null;
  progressPercent: number;
  xpToNextLevel: number;
  streakDays: number;
  longestStreak: number;
  lastStudyDate: string | null;
  streakFreezes: number;
  streakAtRiskToday: boolean;
  focusMinutesTotal: number;
  focusSessionsCompleted: number;
  earnedBadges: Array<{
    id: string;
    title: string;
    description: string;
    unlocked: boolean;
  }>;
  recentXpEvents: Array<{
    id: string;
    source: string;
    title: string;
    xp: number;
    chapterId: string | null;
    createdAt: string;
  }>;
}

export interface FocusSessionDTO {
  id: string;
  subjectId: string;
  subjectName: string;
  chapterId: string;
  chapterTitle: string;
  title: string;
  mode: 'deep' | 'pomodoro' | 'sprint';
  targetMinutes: number;
  actualMinutes: number;
  status: 'active' | 'completed' | 'aborted';
  startedAt: string;
  pausedAt: string | null;
  pausedSeconds: number;
  distractionCount: number;
  endedAt: string | null;
}

export interface SubjectSyllabusProgressDTO {
  subjectId: string;
  subjectName: string;
  totalChapters: number;
  startedChapters: number;
  masteredChapters: number;
  totalTopics: number;
  completedTopics: number;
  completionPercent: number;
  remainingPercent: number;
}

export interface PeerActivityDTO {
  id: string;
  actorName: string;
  avatarColor: string;
  subjectName: string;
  chapterId: string | null;
  chapterTitle: string;
  actionSummary: string;
  evidenceStatus: string;
  remainingHint: string;
  pointsEarned: number;
  createdAt: string;
}

export interface PeerAnswerDTO {
  id: string;
  questionId: string;
  authorName: string;
  avatarColor: string;
  body: string;
  imageDataUrl: string | null;
  isAccepted: boolean;
  isMine: boolean;
  createdAt: string;
}

export interface PeerQuestionDTO {
  id: string;
  subjectId: string;
  subjectName: string;
  chapterId: string | null;
  chapterTitle: string;
  authorName: string;
  avatarColor: string;
  title: string;
  body: string;
  imageDataUrl: string | null;
  isResolved: boolean;
  isMine: boolean;
  createdAt: string;
  answers: PeerAnswerDTO[];
}

export interface DashboardBundle {
  today: string;
  user: {
    id: string;
    email: string;
    role: string;
    createdAt: string;
  };
  profile: {
    nickname: string;
    avatarColor: string;
    classLevel: string;
    boardCode: string;
    timezone: string;
    age: number;
    school: string;
    mathVariant: string;
    englishCourse: string;
    bengaliCourse: string;
    onboardingCompleted: boolean;
    leaderboardOptIn: boolean;
  };
  consent: {
    guardianEmail: string;
    noticeVersion: string;
    consentedAt: string;
    withdrawnAt: string | null;
  } | null;
  preferences: {
    dailyDigestEnabled: boolean;
    examRemindersEnabled: boolean;
    revisionRemindersEnabled: boolean;
    quietHoursStart: string;
    quietHoursEnd: string;
  };
  curriculumVersion: {
    id: string;
    board: string;
    class_level: string;
    session: string;
    version_label: string;
    source_label: string;
    source_url: string;
    verifier_name: string | null;
    verified_at: string | null;
    status: string;
    is_sample: number;
  };
  selectedSubjectIds: string[];
  availableSubjects: Array<{
    id: string;
    code: string;
    name: string;
    courseVariant: string;
    chaptersCount: number;
  }>;
  subjects: Array<{
    id: string;
    code: string;
    name: string;
    courseVariant: string;
    chapters: Array<{
      id: string;
      chapterNumber: number;
      title: string;
      marksWeight: number;
      assessmentScope: 'board_examined' | 'school_assessed_only';
      topics: string[];
    }>;
  }>;
  exams: Array<{
    id: string;
    subjectId: string;
    subjectName: string;
    examDate: string;
    targetScore: number;
    isSampleSeeded: boolean;
    sourceNote: string;
    daysLeft: number;
  }>;
  availability: Array<{
    dayOfWeek: number;
    freeMinutes: number;
    isLightHalfDay: boolean;
  }>;
  chapters: SubjectChapterDTO[];
  syllabusProgress: {
    overallCompletionPercent: number;
    overallRemainingPercent: number;
    totalChapters: number;
    completedChapters: number;
    totalTopics: number;
    completedTopics: number;
    bySubject: SubjectSyllabusProgressDTO[];
  };
  subjectReadiness: Array<{
    subjectId: string;
    subjectName: string;
    examDate: string;
    daysLeft: number;
    score: number | null;
    band: ReadinessBand;
    marksCoverageFraction: number;
    fullPapersCount: number;
    weightedMastery: number;
    averagePaperScore: number | null;
  }>;
  tasks: StudyTaskDTO[];
  latestPlanSummary: {
    runAt: string;
    engineVersion: string;
    shortfallMinutes: number;
    shortfallHours?: number;
    shortfallChoices?: Array<{
      id: 'add_time' | 'lower_target' | 'defer_low_weight';
      label: string;
      description: string;
      impactMinutes: number;
    }>;
    calmNotice: string | null;
    daySummaries?: Array<{
      date: string;
      capacityMinutes: number;
      scheduledMinutes: number;
      subjectsCount: number;
      isLightHalfDay: boolean;
    }>;
  } | null;
  recentChanges: Array<{
    id: string;
    taskId: string;
    taskTitle: string;
    fromDate: string | null;
    toDate: string;
    reasonCode: string;
    reasonText: string;
    changedAt: string;
  }>;
  mistakes: MistakeDTO[];
  recurringMistakeFlags: Array<{
    chapterId: string;
    category: MistakeCategory;
    countIn14Days: number;
  }>;
  paperScores: PaperScoreDTO[];
  finalPrepChecklist: Array<{
    id: string;
    subjectId: string;
    itemKey: string;
    label: string;
    completed: boolean;
  }>;
  studyGoals: StudyGoalDTO[];
  gamification: GamificationSummaryDTO;
  activeFocusSession: FocusSessionDTO | null;
  focusHistory: FocusSessionDTO[];
  competition: {
    optIn: boolean;
    leaderboard: LeaderboardEntryDTO[];
    activityFeed: PeerActivityDTO[];
    peerQuestions: PeerQuestionDTO[];
    seasonPrizes: Array<{
      rank: number;
      tierLabel: string;
      prizeTitle: string;
      items: readonly string[];
    }>;
  };
  notifications: Array<{
    id: string;
    type: string;
    title: string;
    body: string;
    isRead: boolean;
    createdAt: string;
  }>;
  activeTimer: {
    sessionId: string;
    taskId: string;
    startedAt: string;
  } | null;
}

export type PrimaryTab = 'today' | 'syllabus' | 'practice' | 'tests' | 'compete' | 'progress';
export type ProfileModalTab = 'exams' | 'notifications' | 'settings' | 'profile' | 'admin' | null;
