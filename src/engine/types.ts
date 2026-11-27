export type ChapterState =
  | 'not_started'
  | 'learning'
  | 'practising'
  | 'revising'
  | 'mastered';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type TaskCategory =
  | 'learn'
  | 'concept_check'
  | 'practice'
  | 'revision'
  | 'chapter_test'
  | 'repair'
  | 'mock_paper'
  | 'mistake_review';

export type TaskPriorityClass = 'critical' | 'due_revision' | 'flexible' | 'optional';

export type TaskStatus =
  | 'planned'
  | 'in_progress'
  | 'done'
  | 'partly_done'
  | 'skipped'
  | 'moved';

export type EvidenceType =
  | 'concept_check'
  | 'recall'
  | 'question_accuracy'
  | 'chapter_test'
  | 'mistakes_corrected'
  | 'revision_on_time';

export type MistakeCategory =
  | 'concept'
  | 'calculation'
  | 'memory'
  | 'presentation'
  | 'time'
  | 'carelessness'
  | 'misread'
  | 'unsolved';

export type ReadinessBand =
  | 'Building'
  | 'Developing'
  | 'On track'
  | 'Strong'
  | 'Not enough evidence';

export type PlanMoveReasonCode =
  | 'SCHEDULED_BY_PRIORITY'
  | 'DAY_FULL_PRIORITY_FIRST'
  | 'EXAM_DEADLINE_BEFORE_DAY'
  | 'SUBJECT_CAP_REACHED'
  | 'LIGHT_HALF_DAY_LIMIT'
  | 'RETURNED_FROM_MISSED'
  | 'SPLIT_AFTER_REPEATED_MOVE'
  | 'REPAIR_TRIGGERED'
  | 'EXAM_DATE_CHANGED'
  | 'PINNED_BY_STUDENT'
  | 'REDUCED_CAPACITY';

export interface EvidenceEventInput {
  id: string;
  chapterId: string;
  type: EvidenceType;
  score: number; // 0..1
  count: number; // items / sessions / questions / tests
  isSelfReported: boolean;
  includesPyq?: boolean;
  onTime?: boolean;
  occurredAt: string; // ISO UTC timestamp
}

export interface EvidenceBreakdownItem {
  type: EvidenceType;
  label: string;
  weight: number;
  rawScore: number; // 0..1
  weightedEvidence: number;
  requiredEvidence: number;
  coverageRatio: number; // 0..1
  contributionPoints: number; // 0..100*weight
  potentialGainPoints: number; // how much adding remaining evidence raises M
  gapText: string;
}

export interface MasteryEvaluation {
  score: number; // rounded 0..100
  rawScore: number;
  hasEnoughEvidence: boolean;
  evidenceLevel: 'None' | 'Thin' | 'Developing' | 'Full';
  topGainAction: string;
  breakdown: EvidenceBreakdownItem[];
  engineVersion: string;
}

export type ChapterEntryPath = 'new' | 'studied' | 'revision';
export type ChapterStudyMode = 'lecture' | 'ncert';

export interface ChapterProgressSnapshot {
  chapterId: string;
  subjectId: string;
  title: string;
  marksWeight: number;
  state: ChapterState;
  repairFlag: boolean;
  textbookDone: boolean;
  entryPath?: ChapterEntryPath | null;
  studyMode?: ChapterStudyMode | null;
  lectureOrNcertDone?: boolean;
  samplePaperDone?: boolean;
  learningStartedAt: string | null;
  lastConceptCheckScore: number | null; // 0..1
  lastRecallScore: number | null; // 0..1
  lastTestScore: number | null; // 0..1
  lastTestAt: string | null;
  totalQuestionsPractised: number;
  pyqQuestionsPractised: number;
  openConceptualMistakes: number;
  openMistakesTotal: number;
  resolvedMistakesTotal: number;
  checklistCompletedIds: string[];
  difficulty: Difficulty;
  mastery: MasteryEvaluation;
}

export interface RevisionScheduleInput {
  currentStep: number; // 0-based index into [1, 3, 7, 14, 30]
  previousIntervalDays: number;
  recallPercent: number; // 0..100
  difficulty: Difficulty;
  daysUntilExam: number;
  lastReviewedDate: string; // YYYY-MM-DD
  isManualEarly?: boolean;
}

export interface RevisionScheduleResult {
  action: 'advance' | 'repeat' | 'restart';
  nextStep: number;
  intervalDays: number;
  nextDueDate: string; // YYYY-MM-DD
  reserveFinalWindowDate: string | null;
  repairTriggered: boolean;
  reason: string;
}

export interface AvailabilityDayRule {
  date: string; // YYYY-MM-DD
  freeMinutes: number;
  isBlocked?: boolean;
  isLightHalfDay?: boolean;
  hasExam?: boolean;
  examSubjectId?: string;
}

export interface PlannerCandidateItem {
  id: string;
  subjectId: string;
  subjectName: string;
  chapterId: string | null;
  chapterTitle: string;
  title: string;
  category: TaskCategory;
  priorityClass: TaskPriorityClass;
  plannedMinutes: number;
  chapterMasteryScore: number; // 0..100
  marksWeight: number; // 0..1 normalized within subject/total
  daysUntilExam: number;
  overdueDays: number;
  isFixed?: boolean;
  isPinned?: boolean;
  fixedDate?: string; // YYYY-MM-DD
  existingTaskId?: string;
  status?: TaskStatus;
  moveCount?: number;
  actualMinutes?: number;
  notes?: string;
}

export interface PlannedTaskOutput {
  id: string;
  date: string; // YYYY-MM-DD
  subjectId: string;
  subjectName: string;
  chapterId: string | null;
  chapterTitle: string;
  title: string;
  category: TaskCategory;
  priorityClass: TaskPriorityClass;
  plannedMinutes: number;
  priorityScore: number;
  status: TaskStatus;
  isPinned: boolean;
  isFixed: boolean;
  moveCount: number;
  needsStudentChoice: boolean;
  wasSplit: boolean;
  reasonCode: PlanMoveReasonCode;
  reasonText: string;
  engineVersion: string;
}

export interface ShortfallChoice {
  id: 'add_time' | 'lower_target' | 'defer_low_weight';
  label: string;
  description: string;
  impactMinutes: number;
}

export interface PlannerResult {
  engineVersion: string;
  generatedAt: string;
  tasks: PlannedTaskOutput[];
  unscheduled: PlannerCandidateItem[];
  shortfallMinutes: number;
  shortfallHours: number;
  shortfallChoices: ShortfallChoice[];
  calmMissedDayNotice: string | null;
  daySummaries: Array<{
    date: string;
    capacityMinutes: number;
    scheduledMinutes: number;
    subjectsCount: number;
    isLightHalfDay: boolean;
  }>;
  planChanges: Array<{
    taskId: string;
    taskTitle: string;
    fromDate: string | null;
    toDate: string;
    reasonCode: PlanMoveReasonCode;
    reasonText: string;
  }>;
}

export interface MistakeRecord {
  id: string;
  chapterId: string;
  category: MistakeCategory;
  loggedAt: string; // ISO timestamp
  status: 'open' | 'closed';
  reattempts: Array<{
    date: string; // YYYY-MM-DD
    correct: boolean;
  }>;
}
