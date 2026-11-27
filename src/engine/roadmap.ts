import { CHAPTER_THRESHOLDS, EVIDENCE_CONFIG, MASTERY_HALF_LIFE_DAYS } from './config';
import type { ChapterEntryPath, ChapterStudyMode, MasteryEvaluation } from './types';

export interface RoadmapStep {
  id:
    | 'foundation'
    | 'concept_check'
    | 'practice'
    | 'recall'
    | 'mistakes'
    | 'chapter_test'
    | 'sample_paper';
  stepNumber: number;
  title: string;
  subtitle: string;
  weightLabel: string;
  defaultMinutes: number;
  defaultHoursLabel: string;
  status: 'completed' | 'current' | 'upcoming';
  actionHint: string;
  aiActionType?: 'concept_check' | 'question_accuracy' | 'chapter_test';
}

export function formatMinutesAsHours(minutes: number): string {
  const hrs = minutes / 60;
  if (hrs >= 10) return `${hrs.toFixed(1)}h`;
  const rounded = Math.round(hrs * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(1) : rounded}h`;
}

export function formatDurationCompact(minutes: number): string {
  return `${formatMinutesAsHours(minutes)} (${minutes}m)`;
}

export const SCIENTIFIC_DEFAULT_MINUTES = {
  lecture: 45,
  ncert: 60,
  concept_check: 15,
  practice: 30,
  recall: 20,
  mistakes: 15,
  chapter_test: 45,
  sample_paper: 90,
} as const;

export function buildChapterRoadmap(params: {
  entryPath: ChapterEntryPath | null;
  studyMode: ChapterStudyMode | null;
  lectureOrNcertDone: boolean;
  samplePaperDone: boolean;
  totalQuestionsPractised: number;
  pyqQuestionsPractised: number;
  openMistakesTotal: number;
  lastConceptCheckScore: number | null;
  lastTestScore: number | null;
  mastery: MasteryEvaluation;
  nextDueDate: string;
}): {
  steps: RoadmapStep[];
  estimatedRemainingHours: number;
  completedStepsCount: number;
} {
  const {
    entryPath,
    studyMode,
    lectureOrNcertDone,
    samplePaperDone,
    totalQuestionsPractised,
    pyqQuestionsPractised,
    openMistakesTotal,
    lastConceptCheckScore,
    lastTestScore,
    mastery,
    nextDueDate,
  } = params;

  const isStudiedOrRevision = entryPath === 'studied' || entryPath === 'revision';
  const foundationDone = lectureOrNcertDone || isStudiedOrRevision;
  const foundationMins =
    studyMode === 'ncert'
      ? SCIENTIFIC_DEFAULT_MINUTES.ncert
      : SCIENTIFIC_DEFAULT_MINUTES.lecture;

  const conceptDone =
    lastConceptCheckScore !== null &&
    lastConceptCheckScore >= CHAPTER_THRESHOLDS.learningToPractisingConceptMin;

  const requiredQ = EVIDENCE_CONFIG.question_accuracy.required;
  const remainingQ = Math.max(0, requiredQ - totalQuestionsPractised);
  const practiceDone = remainingQ === 0 && pyqQuestionsPractised >= 1;

  const recallItem = mastery.breakdown.find((b) => b.type === 'recall');
  const recallDone = (recallItem?.coverageRatio ?? 0) >= 1;

  const mistakesDone = openMistakesTotal === 0 && (practiceDone || mastery.score >= 50);
  const testDone = lastTestScore !== null && lastTestScore >= 0.4;
  const paperDone = samplePaperDone;

  const rawSteps: Array<Omit<RoadmapStep, 'status' | 'stepNumber'>> = [];

  if (entryPath !== 'revision') {
    rawSteps.push({
      id: 'foundation',
      title:
        studyMode === 'ncert'
          ? 'Read NCERT Chapter & Worked Examples'
          : studyMode === 'lecture'
            ? 'Watch One-Shot Lecture & Core Notes'
            : 'Foundation: One-Shot Lecture or NCERT Read',
      subtitle:
        entryPath === 'studied'
          ? 'Already studied — marked ready for concept verification'
          : studyMode === 'ncert'
            ? 'Read core NCERT concepts, definitions, and in-text examples'
            : 'Watch a focused one-shot lecture and summarise key concepts',
      weightLabel: 'Unlocks check',
      defaultMinutes: entryPath === 'studied' ? 15 : foundationMins,
      defaultHoursLabel: formatMinutesAsHours(entryPath === 'studied' ? 15 : foundationMins),
      actionHint: foundationDone ? 'Foundation complete' : 'Choose Watch Lecture or Read NCERT below',
    });
  }

  rawSteps.push({
    id: 'concept_check',
    title: 'Concept Check Quiz',
    subtitle: `5 core conceptual items · Score 60%+ to advance (half-life ${MASTERY_HALF_LIFE_DAYS}d)`,
    weightLabel: '15% Mastery',
    defaultMinutes: SCIENTIFIC_DEFAULT_MINUTES.concept_check,
    defaultHoursLabel: formatMinutesAsHours(SCIENTIFIC_DEFAULT_MINUTES.concept_check),
    actionHint: conceptDone
      ? `Scored ${Math.round((lastConceptCheckScore ?? 0) * 100)}%`
      : 'Take a 5-question AI Concept Check or log score',
    aiActionType: 'concept_check',
  });

  rawSteps.push({
    id: 'practice',
    title: 'Question Practice & PYQs',
    subtitle: `Target ${requiredQ}+ questions including previous-year CBSE board questions`,
    weightLabel: '25% Mastery',
    defaultMinutes: SCIENTIFIC_DEFAULT_MINUTES.practice,
    defaultHoursLabel: formatMinutesAsHours(SCIENTIFIC_DEFAULT_MINUTES.practice),
    actionHint: practiceDone
      ? `${totalQuestionsPractised} questions (${pyqQuestionsPractised} PYQs) logged`
      : `${remainingQ > 0 ? `${remainingQ} more questions` : 'Add at least 1 PYQ'} needed`,
    aiActionType: 'question_accuracy',
  });

  rawSteps.push({
    id: 'recall',
    title: 'Spaced Active Recall & Revision',
    subtitle: `3 recall passes on spaced dates (1d → 3d → 7d → 14d → 30d) · Next due: ${nextDueDate}`,
    weightLabel: '20% Mastery',
    defaultMinutes: SCIENTIFIC_DEFAULT_MINUTES.recall,
    defaultHoursLabel: formatMinutesAsHours(SCIENTIFIC_DEFAULT_MINUTES.recall),
    actionHint: recallDone
      ? `Recall stability verified · Next due ${nextDueDate}`
      : `Log active recall on ${nextDueDate} (date editable)`,
  });

  rawSteps.push({
    id: 'mistakes',
    title: 'Mistake Journal & 2-Day Closure',
    subtitle: 'Log calculation or concept errors and solve cleanly on 2 different days',
    weightLabel: '10% Mastery',
    defaultMinutes: SCIENTIFIC_DEFAULT_MINUTES.mistakes,
    defaultHoursLabel: formatMinutesAsHours(SCIENTIFIC_DEFAULT_MINUTES.mistakes),
    actionHint:
      openMistakesTotal > 0
        ? `${openMistakesTotal} open mistake(s) — visible on Dashboard`
        : 'Zero open mistakes blocking Mastery',
  });

  rawSteps.push({
    id: 'chapter_test',
    title: 'Timed Chapter Test',
    subtitle: 'Complete a timed chapter test (best 7+ days after initial learning)',
    weightLabel: '25% Mastery',
    defaultMinutes: SCIENTIFIC_DEFAULT_MINUTES.chapter_test,
    defaultHoursLabel: formatMinutesAsHours(SCIENTIFIC_DEFAULT_MINUTES.chapter_test),
    actionHint: testDone
      ? `Latest test: ${Math.round((lastTestScore ?? 0) * 100)}%`
      : 'Run a timed AI chapter test or log test marks',
    aiActionType: 'chapter_test',
  });

  rawSteps.push({
    id: 'sample_paper',
    title: 'Sample Paper & Final Mastery',
    subtitle: 'Solve CBSE sample paper questions for this chapter · Reach 80+/100 Mastery',
    weightLabel: '5% On-time + Readiness',
    defaultMinutes: SCIENTIFIC_DEFAULT_MINUTES.sample_paper,
    defaultHoursLabel: formatMinutesAsHours(SCIENTIFIC_DEFAULT_MINUTES.sample_paper),
    actionHint: paperDone
      ? 'Sample paper practice verified'
      : 'Solve sample paper section and mark complete',
  });

  const completionMap: Record<RoadmapStep['id'], boolean> = {
    foundation: foundationDone,
    concept_check: conceptDone,
    practice: practiceDone,
    recall: recallDone,
    mistakes: mistakesDone,
    chapter_test: testDone,
    sample_paper: paperDone,
  };

  let assignedCurrent = false;
  const steps: RoadmapStep[] = rawSteps.map((raw, idx) => {
    const done = completionMap[raw.id];
    let status: RoadmapStep['status'] = 'upcoming';
    if (done) {
      status = 'completed';
    } else if (!assignedCurrent) {
      status = 'current';
      assignedCurrent = true;
    }
    return {
      ...raw,
      stepNumber: idx + 1,
      status,
    };
  });

  const remainingMinutes = steps
    .filter((s) => s.status !== 'completed')
    .reduce((acc, s) => acc + s.defaultMinutes, 0);

  return {
    steps,
    estimatedRemainingHours: Number((remainingMinutes / 60).toFixed(2)),
    completedStepsCount: steps.filter((s) => s.status === 'completed').length,
  };
}
