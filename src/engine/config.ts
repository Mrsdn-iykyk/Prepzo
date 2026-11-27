import type { Difficulty, EvidenceType, MistakeCategory } from './types';

export const ENGINE_VERSION = '1.0.0-r0';

export const MASTERY_HALF_LIFE_DAYS = 21;
export const SELF_REPORTED_EVIDENCE_WEIGHT = 0.5;
export const THIN_EVIDENCE_MIN_TOTAL_WEIGHT = 0.35;

export const EVIDENCE_CONFIG: Record<
  EvidenceType,
  { label: string; weight: number; required: number; unitSingular: string; unitPlural: string }
> = {
  concept_check: {
    label: 'Concept check',
    weight: 0.15,
    required: 5,
    unitSingular: 'item',
    unitPlural: 'items',
  },
  recall: {
    label: 'Recall',
    weight: 0.2,
    required: 3,
    unitSingular: 'session',
    unitPlural: 'sessions',
  },
  question_accuracy: {
    label: 'Question accuracy',
    weight: 0.25,
    required: 20,
    unitSingular: 'question',
    unitPlural: 'questions',
  },
  chapter_test: {
    label: 'Chapter test',
    weight: 0.25,
    required: 1,
    unitSingular: 'test',
    unitPlural: 'tests',
  },
  mistakes_corrected: {
    label: 'Mistakes corrected',
    weight: 0.1,
    required: 1,
    unitSingular: 'resolved share',
    unitPlural: 'resolved shares',
  },
  revision_on_time: {
    label: 'Revision on time',
    weight: 0.05,
    required: 5,
    unitSingular: 'due revision',
    unitPlural: 'due revisions',
  },
};

export const CHAPTER_THRESHOLDS = {
  learningToPractisingConceptMin: 0.6, // 60%+
  practisingToRevisingQuestionsMin: 20,
  practisingToRevisingPyqMin: 1,
  masteredScoreMin: 80,
  masteredDaysAfterLearningMin: 7,
  masteredDropBelowRevising: 70,
  repairTriggerBelow: 0.4, // 40%
} as const;

export const REVISION_CONFIG = {
  baseIntervalsDays: [1, 3, 7, 14, 30] as const,
  beyondStep5Multiplier: 1.8,
  recallThresholds: {
    strongAdvanceMin: 85,
    advanceMin: 60,
    repeatMin: 40,
  },
  recallMultipliers: {
    strongAdvance: 1.2,
    advance: 1.0,
    repeat: 0.5,
  },
  difficultyMultipliers: {
    hard: 0.8,
    medium: 1.0,
    easy: 1.15,
  } satisfies Record<Difficulty, number>,
  minIntervalDays: 1,
  maxExamFraction: 1 / 3,
  finalRevisionWindowDays: 21,
} as const;

export const READINESS_CONFIG = {
  masteryWeight: 0.6,
  fullPaperWeight: 0.4,
  minMarksCoveredFraction: 0.5,
  minFullPapers: 1,
  bands: {
    developingMin: 40,
    onTrackMin: 65,
    strongMin: 80,
  },
} as const;

export const PLANNER_CONFIG = {
  capacityUtilizationFactor: 0.85,
  blockMinMinutes: 25,
  blockMaxMinutes: 50,
  maxSubjectsPerDay: 3,
  nonNearestSubjectCadenceDays: 2,
  lightHalfDayFactor: 0.5,
  maxMovesBeforePrompt: 2,
  rankingWeights: {
    urgency: 0.35,
    weakness: 0.3,
    marksWeight: 0.25,
    overdue: 0.1,
  },
  priorityClassOrder: {
    critical: 0,
    due_revision: 1,
    flexible: 2,
    optional: 3,
  },
} as const;

export const MISTAKE_CONFIG = {
  correctReattemptsToClose: 2,
  requireDistinctDaysToClose: true,
  recurringThresholdCount: 3,
  recurringWindowDays: 14,
  categories: [
    'concept',
    'calculation',
    'memory',
    'presentation',
    'time',
    'carelessness',
    'misread',
    'unsolved',
  ] satisfies MistakeCategory[],
} as const;

/**
 * 14 legacy study stages mapped cleanly inside the 5 chapter states as checklist items.
 */
export const CHAPTER_STAGE_CHECKLIST: Array<{
  id: string;
  label: string;
  state: 'learning' | 'practising' | 'revising' | 'mastered';
}> = [
  { id: 'overview_read', label: 'Syllabus scope & topic weight reviewed', state: 'learning' },
  { id: 'textbook_concepts', label: 'Core textbook reading completed', state: 'learning' },
  { id: 'examples_worked', label: 'Solved in-text examples attempted', state: 'learning' },
  { id: 'definitions_formulas', label: 'Key definitions & formulas summarised', state: 'learning' },
  { id: 'concept_check_passed', label: 'Concept check scored 60%+', state: 'learning' },
  { id: 'exercise_drill', label: 'Standard practice questions completed', state: 'practising' },
  { id: 'pyq_attempted', label: 'Previous-year board questions practised', state: 'practising' },
  { id: 'diagrams_maps', label: 'Diagrams, proofs, or maps verified', state: 'practising' },
  { id: 'twenty_questions', label: '20+ verified practice questions logged', state: 'practising' },
  { id: 'recall_r1', label: 'First active recall session logged', state: 'revising' },
  { id: 'mistakes_cleared', label: 'Open mistakes reattempted & resolved', state: 'revising' },
  { id: 'timed_chapter_test', label: 'Timed chapter test completed (7+ days post-learn)', state: 'revising' },
  { id: 'spaced_retention', label: 'Spaced recall stability verified', state: 'mastered' },
  { id: 'final_pre_exam_pass', label: 'Final 21-day revision slot reserved', state: 'mastered' },
];
