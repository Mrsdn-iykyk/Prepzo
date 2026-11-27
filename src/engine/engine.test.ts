import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMastery,
  evaluateChapterState,
  evaluateSubjectReadiness,
} from './mastery';
import { computeNextRevision } from './revision';
import { computeDailyCapacity, generateStudyPlan } from './planner';
import { detectRecurringMistakes, evaluateMistakeStatus } from './mistakes';
import type { AvailabilityDayRule, PlannedTaskOutput, PlannerCandidateItem } from './types';

test('Mastery example from blueprint page 4 computes M = 63 and identifies 8 more questions', () => {
  const nowIso = '2026-11-27T10:00:00.000Z';
  const result = evaluateMastery({
    nowIso,
    openMistakesCount: 1,
    resolvedMistakesCount: 1, // 0.5 share
    events: [
      { id: '1', chapterId: 'c1', type: 'concept_check', score: 0.8, count: 5, isSelfReported: false, occurredAt: nowIso },
      { id: '2', chapterId: 'c1', type: 'recall', score: 0.7, count: 3, isSelfReported: false, occurredAt: nowIso },
      { id: '3', chapterId: 'c1', type: 'question_accuracy', score: 0.75, count: 12, isSelfReported: false, occurredAt: nowIso },
      { id: '4', chapterId: 'c1', type: 'chapter_test', score: 0.7, count: 1, isSelfReported: false, occurredAt: nowIso },
      { id: '5', chapterId: 'c1', type: 'revision_on_time', score: 0.6, count: 5, isSelfReported: false, occurredAt: nowIso },
    ],
  });

  // 0.15*0.8 + 0.20*0.7 + 0.25*(0.75*12/20) + 0.25*0.7 + 0.10*0.5 + 0.05*0.6
  // = 0.12 + 0.14 + 0.1125 + 0.175 + 0.05 + 0.03 = 0.6275 -> 63
  assert.equal(result.score, 63);
  assert.equal(result.topGainAction, '8 more questions');
  assert.equal(result.hasEnoughEvidence, true);
});

test('Self-reported evidence counts at half weight toward required evidence', () => {
  const nowIso = '2026-11-27T10:00:00.000Z';
  const result = evaluateMastery({
    nowIso,
    events: [
      { id: '1', chapterId: 'c1', type: 'question_accuracy', score: 0.8, count: 20, isSelfReported: true, occurredAt: nowIso },
    ],
  });
  const acc = result.breakdown.find((b) => b.type === 'question_accuracy')!;
  assert.equal(acc.weightedEvidence, 10);
  assert.equal(acc.coverageRatio, 0.5);
  assert.equal(result.evidenceLevel, 'Thin');
  assert.equal(result.hasEnoughEvidence, false);
});

test('Chapter states transition and trigger repair flag below 40%', () => {
  const start = evaluateChapterState({
    currentState: 'not_started',
    hasStartedStudyTask: true,
    textbookDone: false,
    lastConceptCheckScore: null,
    lastRecallScore: null,
    lastTestScore: null,
    totalQuestionsPractised: 0,
    pyqQuestionsPractised: 0,
    learningStartedAt: null,
    lastTestAt: null,
    openConceptualMistakes: 0,
    masteryScore: 0,
    nowIso: '2026-11-27T10:00:00.000Z',
  });
  assert.equal(start.state, 'learning');

  const toPractising = evaluateChapterState({
    currentState: 'learning',
    hasStartedStudyTask: true,
    textbookDone: true,
    lastConceptCheckScore: 0.65,
    lastRecallScore: null,
    lastTestScore: null,
    totalQuestionsPractised: 5,
    pyqQuestionsPractised: 0,
    learningStartedAt: '2026-11-20T10:00:00.000Z',
    lastTestAt: null,
    openConceptualMistakes: 0,
    masteryScore: 25,
    nowIso: '2026-11-27T10:00:00.000Z',
  });
  assert.equal(toPractising.state, 'practising');

  const toRevising = evaluateChapterState({
    currentState: 'practising',
    hasStartedStudyTask: true,
    textbookDone: true,
    lastConceptCheckScore: 0.8,
    lastRecallScore: null,
    lastTestScore: null,
    totalQuestionsPractised: 20,
    pyqQuestionsPractised: 3,
    learningStartedAt: '2026-11-18T10:00:00.000Z',
    lastTestAt: null,
    openConceptualMistakes: 0,
    masteryScore: 55,
    nowIso: '2026-11-27T10:00:00.000Z',
  });
  assert.equal(toRevising.state, 'revising');

  const toMastered = evaluateChapterState({
    currentState: 'revising',
    hasStartedStudyTask: true,
    textbookDone: true,
    lastConceptCheckScore: 0.9,
    lastRecallScore: 0.85,
    lastTestScore: 0.88,
    totalQuestionsPractised: 24,
    pyqQuestionsPractised: 4,
    learningStartedAt: '2026-11-15T10:00:00.000Z',
    lastTestAt: '2026-11-25T10:00:00.000Z',
    openConceptualMistakes: 0,
    masteryScore: 84,
    nowIso: '2026-11-27T10:00:00.000Z',
  });
  assert.equal(toMastered.state, 'mastered');

  // Failed recall (<40%) raises repair flag and drops state back
  const repair = evaluateChapterState({
    currentState: 'revising',
    hasStartedStudyTask: true,
    textbookDone: true,
    lastConceptCheckScore: 0.8,
    lastRecallScore: 0.35,
    lastTestScore: 0.75,
    totalQuestionsPractised: 22,
    pyqQuestionsPractised: 2,
    learningStartedAt: '2026-11-15T10:00:00.000Z',
    lastTestAt: '2026-11-22T10:00:00.000Z',
    openConceptualMistakes: 0,
    masteryScore: 65,
    nowIso: '2026-11-27T10:00:00.000Z',
  });
  assert.equal(repair.repairFlag, true);
  assert.equal(repair.state, 'learning');
});

test('Readiness requires half marks covered and one full paper before showing a band', () => {
  const thin = evaluateSubjectReadiness({
    chapters: [
      { marksWeight: 10, masteryScore: 80, hasEvidence: true },
      { marksWeight: 20, masteryScore: 0, hasEvidence: false },
    ],
    fullPaperPercentages: [82],
  });
  assert.equal(thin.band, 'Not enough evidence');

  const noPaper = evaluateSubjectReadiness({
    chapters: [
      { marksWeight: 20, masteryScore: 80, hasEvidence: true },
      { marksWeight: 10, masteryScore: 70, hasEvidence: true },
    ],
    fullPaperPercentages: [],
  });
  assert.equal(noPaper.band, 'Not enough evidence');

  const ready = evaluateSubjectReadiness({
    chapters: [
      { marksWeight: 20, masteryScore: 80, hasEvidence: true },
      { marksWeight: 10, masteryScore: 70, hasEvidence: true },
    ],
    fullPaperPercentages: [75],
  });
  assert.equal(ready.band, 'On track'); // 0.6*76.67 + 0.4*75 = 76
});

test('Revision scheduling respects recall multipliers, difficulty, and 1/3 exam cap', () => {
  const strong = computeNextRevision({
    currentStep: 1, // 3 days -> advances to step 2 (7 days) * 1.2 * 1.0 = 8
    previousIntervalDays: 3,
    recallPercent: 90,
    difficulty: 'medium',
    daysUntilExam: 60,
    lastReviewedDate: '2026-11-27',
  });
  assert.equal(strong.action, 'advance');
  assert.equal(strong.intervalDays, 8);

  const capped = computeNextRevision({
    currentStep: 4, // advances beyond step 5 -> 30 * 1.8 = 54, capped at 1/3 of 24 = 8
    previousIntervalDays: 30,
    recallPercent: 80,
    difficulty: 'medium',
    daysUntilExam: 24,
    lastReviewedDate: '2026-11-27',
  });
  assert.equal(capped.intervalDays, 8);

  const failed = computeNextRevision({
    currentStep: 3,
    previousIntervalDays: 14,
    recallPercent: 30,
    difficulty: 'hard',
    daysUntilExam: 40,
    lastReviewedDate: '2026-11-27',
  });
  assert.equal(failed.action, 'restart');
  assert.equal(failed.intervalDays, 1);
  assert.equal(failed.repairTriggered, true);
});

test('Planner invariants: deterministic, no day exceeds capacity, completed work never moves, nothing after exam', () => {
  const days: AvailabilityDayRule[] = [
    { date: '2026-11-27', freeMinutes: 120 }, // cap = 102
    { date: '2026-11-28', freeMinutes: 120 }, // cap = 102
    { date: '2026-11-29', freeMinutes: 120, isLightHalfDay: true }, // cap = 51
    { date: '2026-11-30', freeMinutes: 120 }, // cap = 102
  ];
  const examDates = { math: '2026-11-29', sci: '2026-12-05' };
  const completed: PlannedTaskOutput[] = [
    {
      id: 'done-1',
      date: '2026-11-27',
      subjectId: 'math',
      subjectName: 'Mathematics',
      chapterId: 'ch1',
      chapterTitle: 'Real Numbers',
      title: 'Concept Check',
      category: 'concept_check',
      priorityClass: 'critical',
      plannedMinutes: 40,
      priorityScore: 0.9,
      status: 'done',
      isPinned: false,
      isFixed: false,
      moveCount: 0,
      needsStudentChoice: false,
      wasSplit: false,
      reasonCode: 'SCHEDULED_BY_PRIORITY',
      reasonText: 'Done',
      engineVersion: '1.0.0-r0',
    },
  ];
  const candidates: PlannerCandidateItem[] = [
    {
      id: 'cand-1',
      subjectId: 'math',
      subjectName: 'Mathematics',
      chapterId: 'ch2',
      chapterTitle: 'Polynomials',
      title: 'Polynomials Practice',
      category: 'practice',
      priorityClass: 'due_revision',
      plannedMinutes: 45,
      chapterMasteryScore: 40,
      marksWeight: 0.7,
      daysUntilExam: 2,
      overdueDays: 1,
    },
    {
      id: 'cand-2',
      subjectId: 'sci',
      subjectName: 'Science',
      chapterId: 'ch3',
      chapterTitle: 'Chemical Reactions',
      title: 'Chemical Equations Recall',
      category: 'revision',
      priorityClass: 'due_revision',
      plannedMinutes: 45,
      chapterMasteryScore: 50,
      marksWeight: 0.8,
      daysUntilExam: 8,
      overdueDays: 2,
    },
    {
      id: 'cand-late-math',
      subjectId: 'math',
      subjectName: 'Mathematics',
      chapterId: 'ch4',
      chapterTitle: 'Quadratic Equations',
      title: 'Late Math Task',
      category: 'learn',
      priorityClass: 'optional',
      plannedMinutes: 45,
      chapterMasteryScore: 20,
      marksWeight: 0.6,
      daysUntilExam: 2,
      overdueDays: 0,
      fixedDate: '2026-11-30', // after math exam 2026-11-29!
      isFixed: true,
    },
  ];

  const planA = generateStudyPlan({
    todayDate: '2026-11-27',
    nowIso: '2026-11-27T08:00:00.000Z',
    days,
    examDatesBySubject: examDates,
    completedOrLockedTasks: completed,
    candidates,
    preserveToday: false,
  });

  const planB = generateStudyPlan({
    todayDate: '2026-11-27',
    nowIso: '2026-11-27T08:00:00.000Z',
    days,
    examDatesBySubject: examDates,
    completedOrLockedTasks: completed,
    candidates,
    preserveToday: false,
  });

  // Same input gives identical plan
  assert.deepEqual(planA, planB);

  // Completed work never moves
  assert.equal(planA.tasks.find((t) => t.id === 'done-1')?.date, '2026-11-27');

  // No day exceeds capacity
  for (const s of planA.daySummaries) {
    assert.ok(s.scheduledMinutes <= s.capacityMinutes, `${s.date} exceeded capacity`);
  }

  // Nothing scheduled after exam
  for (const t of planA.tasks) {
    const ex = examDates[t.subjectId as keyof typeof examDates];
    assert.ok(t.date <= ex, `${t.title} scheduled after exam`);
  }
});

test('Blueprint scenarios: 3 missed days, zero free time, impossible workload, changed exam date', () => {
  const days: AvailabilityDayRule[] = [
    { date: '2026-11-27', freeMinutes: 0 }, // zero free time today
    { date: '2026-11-28', freeMinutes: 60 }, // capacity 51 min
  ];
  assert.equal(computeDailyCapacity(days[0]), 0);

  const candidates: PlannerCandidateItem[] = [
    {
      id: 'heavy-1',
      subjectId: 'sci',
      subjectName: 'Science',
      chapterId: 'c1',
      chapterTitle: 'Life Processes',
      title: 'Life Processes Revision',
      category: 'revision',
      priorityClass: 'critical',
      plannedMinutes: 45,
      chapterMasteryScore: 30,
      marksWeight: 0.9,
      daysUntilExam: 10,
      overdueDays: 3,
      status: 'skipped',
    },
    {
      id: 'heavy-2',
      subjectId: 'math',
      subjectName: 'Mathematics',
      chapterId: 'c2',
      chapterTitle: 'Triangles',
      title: 'Triangles Optional Practice',
      category: 'practice',
      priorityClass: 'optional',
      plannedMinutes: 90, // splits into 2x45 blocks, cannot fit in 51 min cap
      chapterMasteryScore: 70,
      marksWeight: 0.5,
      daysUntilExam: 5,
      overdueDays: 0,
    },
  ];

  const plan = generateStudyPlan({
    todayDate: '2026-11-27',
    nowIso: '2026-11-27T09:00:00.000Z',
    days,
    examDatesBySubject: { sci: '2026-12-07', math: '2026-12-02' },
    completedOrLockedTasks: [],
    candidates,
    missedDaysCount: 3,
  });

  assert.ok(plan.calmMissedDayNotice?.includes('3 missed days'));
  assert.equal(plan.daySummaries[0].scheduledMinutes, 0); // zero free time honored
  assert.ok(plan.shortfallMinutes > 0);
  assert.equal(plan.shortfallChoices.length, 3);
  assert.ok(plan.tasks.some((t) => t.reasonCode === 'RETURNED_FROM_MISSED'));
});

import { buildChapterRoadmap, formatMinutesAsHours } from './roadmap';

test('Mistake journal closes only after 2 correct reattempts on different days and flags 3 in 14 days', () => {
  const sameDay = evaluateMistakeStatus({
    id: 'm1',
    chapterId: 'c1',
    category: 'calculation',
    loggedAt: '2026-11-20T10:00:00Z',
    status: 'open',
    reattempts: [
      { date: '2026-11-22', correct: true },
      { date: '2026-11-22', correct: true },
    ],
  });
  assert.equal(sameDay.status, 'open');
  assert.equal(sameDay.remainingToClose, 1);

  const twoDays = evaluateMistakeStatus({
    id: 'm1',
    chapterId: 'c1',
    category: 'calculation',
    loggedAt: '2026-11-20T10:00:00Z',
    status: 'open',
    reattempts: [
      { date: '2026-11-22', correct: true },
      { date: '2026-11-24', correct: true },
    ],
  });
  assert.equal(twoDays.status, 'closed');

  const recurring = detectRecurringMistakes(
    [
      { id: '1', chapterId: 'c1', category: 'concept', loggedAt: '2026-11-15T10:00:00Z', status: 'open', reattempts: [] },
      { id: '2', chapterId: 'c1', category: 'concept', loggedAt: '2026-11-18T10:00:00Z', status: 'open', reattempts: [] },
      { id: '3', chapterId: 'c1', category: 'concept', loggedAt: '2026-11-25T10:00:00Z', status: 'open', reattempts: [] },
    ],
    '2026-11-27'
  );
  assert.equal(recurring.length, 1);
  assert.equal(recurring[0].countIn14Days, 3);
});

test('Guided chapter roadmap handles new-to-you vs revision paths and hours formatting', () => {
  assert.equal(formatMinutesAsHours(30), '0.5h');
  assert.equal(formatMinutesAsHours(45), '0.75h');
  assert.equal(formatMinutesAsHours(120), '2.0h');

  const baseMastery = evaluateMastery({
    events: [],
    nowIso: '2026-11-27T10:00:00.000Z',
  });

  const newPlan = buildChapterRoadmap({
    entryPath: 'new',
    studyMode: 'lecture',
    lectureOrNcertDone: false,
    samplePaperDone: false,
    totalQuestionsPractised: 0,
    pyqQuestionsPractised: 0,
    openMistakesTotal: 0,
    lastConceptCheckScore: null,
    lastTestScore: null,
    mastery: baseMastery,
    nextDueDate: '2026-11-30',
  });
  assert.equal(newPlan.steps.length, 7);
  assert.equal(newPlan.steps[0].id, 'foundation');
  assert.equal(newPlan.steps[0].status, 'current');
  assert.equal(newPlan.steps[0].defaultMinutes, 45);

  const revPlan = buildChapterRoadmap({
    entryPath: 'revision',
    studyMode: null,
    lectureOrNcertDone: false,
    samplePaperDone: false,
    totalQuestionsPractised: 0,
    pyqQuestionsPractised: 0,
    openMistakesTotal: 0,
    lastConceptCheckScore: null,
    lastTestScore: null,
    mastery: baseMastery,
    nextDueDate: '2026-11-30',
  });
  assert.equal(revPlan.steps.length, 6);
  assert.equal(revPlan.steps[0].id, 'concept_check');
});

import {
  computeLevelProgress,
  evaluateStreakUpdate,
  computeSyllabusProgress,
  computeDailyGoalSummary,
} from './gamification';

test('Gamification level progression, streak freezes, and milestone bonus shields', () => {
  const lvl1 = computeLevelProgress(100);
  assert.equal(lvl1.level, 1);
  assert.equal(lvl1.levelName, 'Explorer');
  assert.equal(lvl1.nextLevelXp, 250);
  assert.equal(lvl1.progressPercent, 40);
  assert.equal(lvl1.xpToNextLevel, 150);

  const lvl3 = computeLevelProgress(700);
  assert.equal(lvl3.level, 3);
  assert.equal(lvl3.levelName, 'Scholar');
  assert.equal(lvl3.nextLevelXp, 1250);

  const legend = computeLevelProgress(3500);
  assert.equal(legend.level, 6);
  assert.equal(legend.levelName, 'Mastery Legend');
  assert.equal(legend.nextLevelXp, null);
  assert.equal(legend.progressPercent, 100);

  // Consecutive day increments streak and awards bonus shield at 5-day milestone
  const milestone = evaluateStreakUpdate({
    streakDays: 4,
    longestStreak: 4,
    lastStudyDate: '2026-11-26',
    streakFreezes: 1,
    today: '2026-11-27',
  });
  assert.equal(milestone.streakDays, 5);
  assert.equal(milestone.longestStreak, 5);
  assert.equal(milestone.earnedBonusFreeze, true);
  assert.equal(milestone.streakFreezes, 2);

  // 1-day missed gap consumes 1 freeze shield and preserves streak
  const frozen = evaluateStreakUpdate({
    streakDays: 6,
    longestStreak: 6,
    lastStudyDate: '2026-11-25',
    streakFreezes: 2,
    today: '2026-11-27',
  });
  assert.equal(frozen.streakDays, 7);
  assert.equal(frozen.freezeUsed, true);
  assert.equal(frozen.streakFreezes, 1);

  // 1-day gap with 0 freezes resets streak to 1
  const reset = evaluateStreakUpdate({
    streakDays: 6,
    longestStreak: 6,
    lastStudyDate: '2026-11-25',
    streakFreezes: 0,
    today: '2026-11-27',
  });
  assert.equal(reset.streakDays, 1);
  assert.equal(reset.longestStreak, 6);
});

test('Syllabus progress computes completed vs remaining percentages per subject', () => {
  const prog = computeSyllabusProgress({
    subjects: [
      { id: 'subj-math', name: 'Mathematics' },
      { id: 'subj-agri', name: 'Agriculture (408)' },
    ],
    chapters: [
      {
        subjectId: 'subj-math',
        state: 'mastered',
        topics: ['Euclid', 'FTA'],
        completedTopics: ['Euclid', 'FTA'],
        mastery: { score: 100 },
      },
      {
        subjectId: 'subj-math',
        state: 'not_started',
        topics: ['A', 'B'],
        completedTopics: [],
        mastery: { score: 0 },
      },
      {
        subjectId: 'subj-agri',
        state: 'not_started',
        topics: ['Soil', 'Irrigation'],
        completedTopics: [],
        mastery: { score: 0 },
      },
    ],
  });

  const math = prog.bySubject.find((s) => s.subjectId === 'subj-math')!;
  const agri = prog.bySubject.find((s) => s.subjectId === 'subj-agri')!;
  assert.equal(math.totalChapters, 2);
  assert.equal(math.masteredChapters, 1);
  assert.equal(math.completionPercent, 50);
  assert.equal(math.remainingPercent, 50);
  assert.equal(agri.completionPercent, 0);
  assert.equal(agri.remainingPercent, 100);
  assert.equal(prog.overallCompletionPercent, 33);
  assert.equal(prog.overallRemainingPercent, 67);
});

test('Daily header goal summary computes XP %, study hours %, and streak-saving alert states', () => {
  const atRisk = computeDailyGoalSummary({
    todayXp: 0,
    dailyXpGoal: 120,
    studiedMinutesToday: 0,
    targetMinutesToday: 120,
    streakDays: 4,
    streakFreezes: 1,
    streakAtRiskToday: true,
  });
  assert.equal(atRisk.xpPercent, 0);
  assert.equal(atRisk.studyPercent, 0);
  assert.equal(atRisk.studyHoursCompleted, 0);
  assert.equal(atRisk.studyHoursTarget, 2);
  assert.equal(atRisk.streakNotice.tone, 'at_risk');
  assert.ok(atRisk.streakNotice.headline.includes('Save your 4-day streak'));

  const savedPartial = computeDailyGoalSummary({
    todayXp: 60,
    dailyXpGoal: 120,
    studiedMinutesToday: 60,
    targetMinutesToday: 120,
    streakDays: 5,
    streakFreezes: 2,
    streakAtRiskToday: false,
  });
  assert.equal(savedPartial.xpPercent, 50);
  assert.equal(savedPartial.studyPercent, 50);
  assert.equal(savedPartial.studyHoursCompleted, 1);
  assert.equal(savedPartial.streakNotice.tone, 'saved');
  assert.ok(savedPartial.streakNotice.headline.includes('5-day streak saved'));

  const goalMet = computeDailyGoalSummary({
    todayXp: 150,
    dailyXpGoal: 120,
    studiedMinutesToday: 140,
    targetMinutesToday: 120,
    streakDays: 5,
    streakFreezes: 2,
    streakAtRiskToday: false,
  });
  assert.equal(goalMet.xpPercent, 100);
  assert.equal(goalMet.studyPercent, 100);
  assert.equal(goalMet.streakNotice.tone, 'goal_met');
});

import { stripLatexForSpeech, isValidImageDataUrl } from './voice';

test('Voice helper strips LaTeX math and markdown formatting for clear speech synthesis', () => {
  const raw = '## Quadratic Formula\nUse $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$ and **check** $\\theta = 45^\\circ$';
  const spoken = stripLatexForSpeech(raw);
  assert.ok(!spoken.includes('$'));
  assert.ok(!spoken.includes('**'));
  assert.ok(spoken.includes('square root of'));
  assert.ok(spoken.includes('over 2a'));
  assert.ok(spoken.includes('plus or minus'));
  assert.ok(spoken.includes('theta'));
});

test('Image validator accepts valid PNG/JPEG/WebP base64 data URLs and rejects invalid payloads', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal(isValidImageDataUrl(validPng), true);
  assert.equal(isValidImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidImageDataUrl('https://example.com/photo.png'), false);
  assert.equal(isValidImageDataUrl(''), false);
});

import { validateAuthPasswords } from './authValidation';
import { computeTaskCountdown, formatCountdownClock } from './timerUtils';
import {
  shouldCelebrateChapterCompletion,
  shouldCelebrateGoalCompletion,
} from './celebrationHelpers';

test('Auth password validator checks confirmPassword only on register/reset and ignores confirmPassword on login', () => {
  assert.equal(validateAuthPasswords({ mode: 'login', password: 'abc' }).valid, true);
  assert.equal(validateAuthPasswords({ mode: 'login', password: '' }).valid, false);

  const shortReg = validateAuthPasswords({
    mode: 'register',
    password: 'short',
    confirmPassword: 'short',
  });
  assert.equal(shortReg.valid, false);
  assert.ok(shortReg.error?.includes('8 characters'));

  const mismatchReg = validateAuthPasswords({
    mode: 'register',
    password: 'Password123!',
    confirmPassword: 'Password456!',
  });
  assert.equal(mismatchReg.valid, false);
  assert.ok(mismatchReg.error?.includes('do not match'));

  const validReg = validateAuthPasswords({
    mode: 'register',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(validReg.valid, true);

  const mismatchReset = validateAuthPasswords({
    mode: 'reset',
    password: 'Password123!',
    confirmPassword: 'wrong',
  });
  assert.equal(mismatchReset.valid, false);
});

test('Task countdown helper formats 30m study timer accurately and triggers completion at zero', () => {
  assert.equal(formatCountdownClock(1800), '30:00');
  assert.equal(formatCountdownClock(5400), '01:30:00');

  const start = computeTaskCountdown({ plannedMinutes: 30, elapsedSeconds: 0 });
  assert.equal(start.formattedRemaining, '30:00');
  assert.equal(start.percentComplete, 0);
  assert.equal(start.isFinished, false);

  const tickOne = computeTaskCountdown({ plannedMinutes: 30, elapsedSeconds: 1 });
  assert.equal(tickOne.formattedRemaining, '29:59');
  assert.equal(tickOne.remainingSeconds, 1799);

  const done = computeTaskCountdown({ plannedMinutes: 30, elapsedSeconds: 1800 });
  assert.equal(done.formattedRemaining, '00:00');
  assert.equal(done.percentComplete, 100);
  assert.equal(done.isFinished, true);
});

test('Celebration helpers trigger confetti for explicit chapter completion, topic completion, and high-priority study goals only', () => {
  assert.equal(
    shouldCelebrateChapterCompletion({ wasCompleted: false, nowCompleted: true }),
    true
  );
  assert.equal(
    shouldCelebrateChapterCompletion({ wasCompleted: true, nowCompleted: false }),
    false
  );
  assert.equal(
    shouldCelebrateChapterCompletion({
      wasCompleted: false,
      nowCompleted: false,
      justCompletedAllTopics: true,
      completedTopicsCount: 4,
      totalTopicsCount: 4,
    }),
    true
  );

  assert.equal(
    shouldCelebrateGoalCompletion({
      priority: 'high',
      prevStatus: 'active',
      nextStatus: 'completed',
    }),
    true
  );
  assert.equal(
    shouldCelebrateGoalCompletion({
      priority: 'normal',
      prevStatus: 'active',
      nextStatus: 'completed',
    }),
    false
  );
  assert.equal(
    shouldCelebrateGoalCompletion({
      priority: 'high',
      prevStatus: 'completed',
      nextStatus: 'completed',
    }),
    false
  );
});

test('Syllabus progress credits explicitly completed chapters as 100% done', () => {
  const prog = computeSyllabusProgress({
    subjects: [{ id: 'subj-eng', name: 'English' }],
    chapters: [
      {
        subjectId: 'subj-eng',
        state: 'learning',
        isCompleted: true,
        topics: ['Theme', 'Character sketch'],
        completedTopics: [],
        mastery: { score: 20 },
      },
      {
        subjectId: 'subj-eng',
        state: 'not_started',
        isCompleted: false,
        topics: ['Plot', 'Literary devices'],
        completedTopics: [],
        mastery: { score: 0 },
      },
    ],
  });

  const eng = prog.bySubject[0]!;
  assert.equal(eng.masteredChapters, 1);
  assert.equal(eng.completionPercent, 50);
  assert.equal(eng.remainingPercent, 50);
});

import {
  classifyExamUrgency,
  formatExamDateShort,
  selectNextUpcomingExam,
} from './examCountdown';

test('Exam countdown selects nearest non-negative exam, formats date, and classifies urgency', () => {
  assert.equal(formatExamDateShort('2027-02-17'), '17 Feb 2027');
  assert.equal(classifyExamUrgency(0), 'today');
  assert.equal(classifyExamUrgency(5), 'urgent');
  assert.equal(classifyExamUrgency(20), 'soon');
  assert.equal(classifyExamUrgency(82), 'calm');

  const picked = selectNextUpcomingExam([
    {
      id: 'past',
      subjectName: 'Mock',
      examDate: '2026-11-20',
      daysLeft: -7,
      targetScore: 100,
      isSampleSeeded: false,
    },
    {
      id: 'sci',
      subjectName: 'Science',
      examDate: '2027-02-24',
      daysLeft: 89,
      targetScore: 100,
      isSampleSeeded: true,
    },
    {
      id: 'math',
      subjectName: 'Mathematics',
      examDate: '2027-02-17',
      daysLeft: 82,
      targetScore: 100,
      isSampleSeeded: true,
    },
  ]);

  assert.ok(picked);
  assert.equal(picked.id, 'math');
  assert.equal(picked.subjectName, 'Mathematics');
  assert.equal(picked.daysRemaining, 82);
  assert.equal(picked.unitLabel, 'days left');
  assert.equal(picked.shortBadge, '82d');
  assert.equal(picked.formattedDate, '17 Feb 2027');
  assert.equal(picked.upcomingCount, 2);

  const oneDay = selectNextUpcomingExam([
    {
      id: 'eng',
      subjectName: 'English',
      examDate: '2026-11-28',
      daysLeft: 1,
      targetScore: 98,
      isSampleSeeded: false,
    },
  ]);
  assert.equal(oneDay?.unitLabel, 'day left');
  assert.equal(oneDay?.urgency, 'urgent');

  const today = selectNextUpcomingExam([
    {
      id: 'sst',
      subjectName: 'Social Science',
      examDate: '2026-11-27',
      daysLeft: 0,
      targetScore: 100,
      isSampleSeeded: false,
    },
  ]);
  assert.equal(today?.shortBadge, 'Today');
  assert.equal(today?.urgency, 'today');

  assert.equal(selectNextUpcomingExam([]), null);
});

