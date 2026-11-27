import {
  CHAPTER_THRESHOLDS,
  ENGINE_VERSION,
  EVIDENCE_CONFIG,
  MASTERY_HALF_LIFE_DAYS,
  READINESS_CONFIG,
  SELF_REPORTED_EVIDENCE_WEIGHT,
  THIN_EVIDENCE_MIN_TOTAL_WEIGHT,
} from './config';
import type {
  ChapterProgressSnapshot,
  ChapterState,
  EvidenceBreakdownItem,
  EvidenceEventInput,
  EvidenceType,
  MasteryEvaluation,
  ReadinessBand,
} from './types';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const earlierMs = Date.parse(earlierIso);
  const laterMs = Date.parse(laterIso);
  if (Number.isNaN(earlierMs) || Number.isNaN(laterMs)) return 0;
  return Math.max(0, (laterMs - earlierMs) / (1000 * 60 * 60 * 24));
}

/**
 * Computes Mastery score M = 100 * sum_i(w_i * s_i)
 * Each part is weighted toward recent attempts (half-life 21 days),
 * then multiplied by min(1, evidence / required).
 * Self-reported results count at 0.5 weight toward the evidence requirement.
 */
export function evaluateMastery(params: {
  events: EvidenceEventInput[];
  nowIso: string;
  openMistakesCount?: number;
  resolvedMistakesCount?: number;
  totalQuestionsPractised?: number;
}): MasteryEvaluation {
  const {
    events,
    nowIso,
    openMistakesCount = 0,
    resolvedMistakesCount = 0,
    totalQuestionsPractised = 0,
  } = params;

  const types: EvidenceType[] = [
    'concept_check',
    'recall',
    'question_accuracy',
    'chapter_test',
    'mistakes_corrected',
    'revision_on_time',
  ];

  const breakdown: EvidenceBreakdownItem[] = [];
  let sumWeightedScores = 0;
  let totalCoverageWeight = 0;

  for (const type of types) {
    const cfg = EVIDENCE_CONFIG[type];
    const typeEvents = events.filter((e) => e.type === type);

    let rawScore = 0;
    let effectiveEvidence = 0;

    if (type === 'mistakes_corrected') {
      const totalMistakes = openMistakesCount + resolvedMistakesCount;
      if (totalMistakes > 0) {
        rawScore = clamp01(resolvedMistakesCount / totalMistakes);
        effectiveEvidence = 1;
      } else if (typeEvents.length > 0) {
        // Explicit event override if provided
        let wSum = 0;
        let sSum = 0;
        for (const ev of typeEvents) {
          const recency = Math.pow(0.5, daysBetweenIso(ev.occurredAt, nowIso) / MASTERY_HALF_LIFE_DAYS);
          const countWeight = Math.max(0.1, ev.count);
          const w = recency * countWeight;
          wSum += w;
          sSum += w * clamp01(ev.score);
          effectiveEvidence += ev.isSelfReported ? ev.count * SELF_REPORTED_EVIDENCE_WEIGHT : ev.count;
        }
        rawScore = wSum > 0 ? sSum / wSum : 0;
      } else if (totalQuestionsPractised >= EVIDENCE_CONFIG.question_accuracy.required) {
        // Blueprint: "full if none after full practice"
        rawScore = 1;
        effectiveEvidence = 1;
      } else {
        rawScore = 0;
        effectiveEvidence = 0;
      }
    } else if (typeEvents.length > 0) {
      let wSum = 0;
      let sSum = 0;
      for (const ev of typeEvents) {
        const ageDays = daysBetweenIso(ev.occurredAt, nowIso);
        const recency = Math.pow(0.5, ageDays / MASTERY_HALF_LIFE_DAYS);
        const unitFactor = Math.max(0.25, ev.count);
        const w = recency * unitFactor;
        wSum += w;
        sSum += w * clamp01(ev.score);
        effectiveEvidence += ev.isSelfReported ? ev.count * SELF_REPORTED_EVIDENCE_WEIGHT : ev.count;
      }
      rawScore = wSum > 0 ? clamp01(sSum / wSum) : 0;
    }

    const coverageRatio = clamp01(effectiveEvidence / cfg.required);
    const adjustedScore = rawScore * coverageRatio;
    const contributionPoints = cfg.weight * adjustedScore * 100;
    sumWeightedScores += cfg.weight * adjustedScore;
    totalCoverageWeight += cfg.weight * coverageRatio;

    // Estimate how many points completing remaining evidence (assuming current quality or 0.75 baseline) would add
    const projectedScore = rawScore > 0 ? rawScore : 0.75;
    const potentialGainPoints = Math.max(0, cfg.weight * (projectedScore - adjustedScore) * 100);

    const remaining = Math.max(0, Math.ceil(cfg.required - effectiveEvidence));
    let gapText = 'Complete';
    if (type === 'mistakes_corrected' && openMistakesCount > 0) {
      gapText = `${openMistakesCount} open ${openMistakesCount === 1 ? 'mistake' : 'mistakes'} to resolve`;
    } else if (remaining > 0) {
      if (type === 'mistakes_corrected') {
        gapText = 'Complete full practice';
      } else {
        const unit = remaining === 1 ? cfg.unitSingular : cfg.unitPlural;
        gapText = `${remaining} more ${unit}`;
      }
    }

    breakdown.push({
      type,
      label: cfg.label,
      weight: cfg.weight,
      rawScore,
      weightedEvidence: Number(effectiveEvidence.toFixed(2)),
      requiredEvidence: cfg.required,
      coverageRatio,
      contributionPoints: Number(contributionPoints.toFixed(1)),
      potentialGainPoints: Number(potentialGainPoints.toFixed(1)),
      gapText,
    });
  }

  const rawTotal = sumWeightedScores * 100;
  const score = Math.round(rawTotal);

  let evidenceLevel: MasteryEvaluation['evidenceLevel'] = 'None';
  if (totalCoverageWeight >= 0.85) evidenceLevel = 'Full';
  else if (totalCoverageWeight >= THIN_EVIDENCE_MIN_TOTAL_WEIGHT) evidenceLevel = 'Developing';
  else if (totalCoverageWeight > 0) evidenceLevel = 'Thin';

  const hasEnoughEvidence = totalCoverageWeight >= THIN_EVIDENCE_MIN_TOTAL_WEIGHT;

  const sortedByGain = [...breakdown]
    .filter((item) => item.coverageRatio < 1)
    .sort((a, b) => b.potentialGainPoints - a.potentialGainPoints);

  const topGainAction =
    sortedByGain.length > 0
      ? sortedByGain[0].gapText
      : 'All evidence complete — keep scheduled revisions on time';

  return {
    score,
    rawScore: Number(rawTotal.toFixed(2)),
    hasEnoughEvidence,
    evidenceLevel,
    topGainAction,
    breakdown,
    engineVersion: ENGINE_VERSION,
  };
}

/**
 * Evaluates chapter state transitions and repair flag per Blueprint page 3.
 */
export function evaluateChapterState(params: {
  currentState: ChapterState;
  hasStartedStudyTask: boolean;
  textbookDone: boolean;
  lastConceptCheckScore: number | null; // 0..1
  lastRecallScore: number | null; // 0..1
  lastTestScore: number | null; // 0..1
  totalQuestionsPractised: number;
  pyqQuestionsPractised: number;
  learningStartedAt: string | null;
  lastTestAt: string | null;
  openConceptualMistakes: number;
  masteryScore: number; // 0..100
  nowIso: string;
}): { state: ChapterState; repairFlag: boolean; transitionReason: string } {
  const {
    currentState,
    hasStartedStudyTask,
    textbookDone,
    lastConceptCheckScore,
    lastRecallScore,
    lastTestScore,
    totalQuestionsPractised,
    pyqQuestionsPractised,
    learningStartedAt,
    lastTestAt,
    openConceptualMistakes,
    masteryScore,
    nowIso,
  } = params;

  // Check repair trigger first: recall or test below 40%
  const recallFailed =
    lastRecallScore !== null && lastRecallScore < CHAPTER_THRESHOLDS.repairTriggerBelow;
  const testFailed =
    lastTestScore !== null && lastTestScore < CHAPTER_THRESHOLDS.repairTriggerBelow;

  if (recallFailed || testFailed) {
    const targetState: ChapterState =
      lastConceptCheckScore === null ||
      lastConceptCheckScore < CHAPTER_THRESHOLDS.learningToPractisingConceptMin ||
      recallFailed
        ? 'learning'
        : 'practising';
    return {
      state: targetState,
      repairFlag: true,
      transitionReason: recallFailed
        ? 'Recall dropped below 40% — repair flag raised and chapter moved back for targeted review.'
        : 'Chapter test scored below 40% — repair flag raised for targeted practice.',
    };
  }

  let nextState: ChapterState = currentState;
  let reason = 'No state change.';

  if (nextState === 'not_started' && hasStartedStudyTask) {
    nextState = 'learning';
    reason = 'First study task started.';
  }

  if (
    nextState === 'learning' &&
    textbookDone &&
    lastConceptCheckScore !== null &&
    lastConceptCheckScore >= CHAPTER_THRESHOLDS.learningToPractisingConceptMin
  ) {
    nextState = 'practising';
    reason = 'Textbook work complete and concept check scored 60%+.';
  }

  if (
    nextState === 'practising' &&
    totalQuestionsPractised >= CHAPTER_THRESHOLDS.practisingToRevisingQuestionsMin &&
    pyqQuestionsPractised >= CHAPTER_THRESHOLDS.practisingToRevisingPyqMin
  ) {
    nextState = 'revising';
    reason = '20+ questions completed including previous-year board questions.';
  }

  if (nextState === 'revising') {
    const daysSinceLearning =
      learningStartedAt && lastTestAt
        ? daysBetweenIso(learningStartedAt, lastTestAt)
        : learningStartedAt
          ? daysBetweenIso(learningStartedAt, nowIso)
          : 0;
    const hasDelayedTest =
      lastTestAt !== null &&
      lastTestScore !== null &&
      daysSinceLearning >= CHAPTER_THRESHOLDS.masteredDaysAfterLearningMin;

    if (
      masteryScore >= CHAPTER_THRESHOLDS.masteredScoreMin &&
      hasDelayedTest &&
      openConceptualMistakes === 0
    ) {
      nextState = 'mastered';
      reason = 'Mastery 80+, delayed chapter test passed 7+ days after learning, and zero open conceptual mistakes.';
    }
  } else if (nextState === 'mastered') {
    if (masteryScore < CHAPTER_THRESHOLDS.masteredDropBelowRevising) {
      nextState = 'revising';
      reason = 'Mastery score dropped below 70 — moved back to Revising.';
    }
  }

  return {
    state: nextState,
    repairFlag: false,
    transitionReason: reason,
  };
}

/**
 * Evaluates subject Readiness:
 * 60% marks-weighted chapter mastery + 40% recent full-paper results.
 * Shows "Not enough evidence" until half the marks are covered and 1 full paper is logged.
 */
export function evaluateSubjectReadiness(params: {
  chapters: Array<{ marksWeight: number; masteryScore: number; hasEvidence: boolean }>;
  fullPaperPercentages: number[]; // recent full paper scores (0..100), newest last or all recent
}): {
  score: number | null;
  band: ReadinessBand;
  marksCoverageFraction: number;
  fullPapersCount: number;
  weightedMastery: number;
  averagePaperScore: number | null;
} {
  const { chapters, fullPaperPercentages } = params;
  const totalMarks = chapters.reduce((acc, c) => acc + Math.max(0, c.marksWeight), 0);
  if (totalMarks <= 0) {
    return {
      score: null,
      band: 'Not enough evidence',
      marksCoverageFraction: 0,
      fullPapersCount: fullPaperPercentages.length,
      weightedMastery: 0,
      averagePaperScore: null,
    };
  }

  let coveredMarks = 0;
  let weightedMasterySum = 0;
  for (const ch of chapters) {
    if (ch.hasEvidence) {
      coveredMarks += ch.marksWeight;
    }
    weightedMasterySum += ch.marksWeight * ch.masteryScore;
  }

  const marksCoverageFraction = coveredMarks / totalMarks;
  const weightedMastery = weightedMasterySum / totalMarks;

  const recentPapers = fullPaperPercentages.slice(-3);
  const averagePaperScore =
    recentPapers.length > 0
      ? recentPapers.reduce((a, b) => a + b, 0) / recentPapers.length
      : null;

  if (
    marksCoverageFraction < READINESS_CONFIG.minMarksCoveredFraction ||
    fullPaperPercentages.length < READINESS_CONFIG.minFullPapers ||
    averagePaperScore === null
  ) {
    return {
      score: null,
      band: 'Not enough evidence',
      marksCoverageFraction: Number(marksCoverageFraction.toFixed(2)),
      fullPapersCount: fullPaperPercentages.length,
      weightedMastery: Math.round(weightedMastery),
      averagePaperScore: averagePaperScore !== null ? Math.round(averagePaperScore) : null,
    };
  }

  const combined =
    READINESS_CONFIG.masteryWeight * weightedMastery +
    READINESS_CONFIG.fullPaperWeight * averagePaperScore;
  const score = Math.round(combined);

  let band: ReadinessBand = 'Building';
  if (score >= READINESS_CONFIG.bands.strongMin) band = 'Strong';
  else if (score >= READINESS_CONFIG.bands.onTrackMin) band = 'On track';
  else if (score >= READINESS_CONFIG.bands.developingMin) band = 'Developing';

  return {
    score,
    band,
    marksCoverageFraction: Number(marksCoverageFraction.toFixed(2)),
    fullPapersCount: fullPaperPercentages.length,
    weightedMastery: Math.round(weightedMastery),
    averagePaperScore: Math.round(averagePaperScore),
  };
}

export function computeChapterSnapshot(
  input: Omit<ChapterProgressSnapshot, 'mastery' | 'state' | 'repairFlag'> & {
    currentState: ChapterState;
    hasStartedStudyTask: boolean;
    events: EvidenceEventInput[];
    nowIso: string;
  }
): ChapterProgressSnapshot {
  const mastery = evaluateMastery({
    events: input.events,
    nowIso: input.nowIso,
    openMistakesCount: input.openMistakesTotal,
    resolvedMistakesCount: input.resolvedMistakesTotal,
    totalQuestionsPractised: input.totalQuestionsPractised,
  });

  const stateEval = evaluateChapterState({
    currentState: input.currentState,
    hasStartedStudyTask: input.hasStartedStudyTask,
    textbookDone: input.textbookDone,
    lastConceptCheckScore: input.lastConceptCheckScore,
    lastRecallScore: input.lastRecallScore,
    lastTestScore: input.lastTestScore,
    totalQuestionsPractised: input.totalQuestionsPractised,
    pyqQuestionsPractised: input.pyqQuestionsPractised,
    learningStartedAt: input.learningStartedAt,
    lastTestAt: input.lastTestAt,
    openConceptualMistakes: input.openConceptualMistakes,
    masteryScore: mastery.score,
    nowIso: input.nowIso,
  });

  return {
    chapterId: input.chapterId,
    subjectId: input.subjectId,
    title: input.title,
    marksWeight: input.marksWeight,
    state: stateEval.state,
    repairFlag: stateEval.repairFlag,
    textbookDone: input.textbookDone,
    learningStartedAt: input.learningStartedAt,
    lastConceptCheckScore: input.lastConceptCheckScore,
    lastRecallScore: input.lastRecallScore,
    lastTestScore: input.lastTestScore,
    lastTestAt: input.lastTestAt,
    totalQuestionsPractised: input.totalQuestionsPractised,
    pyqQuestionsPractised: input.pyqQuestionsPractised,
    openConceptualMistakes: input.openConceptualMistakes,
    openMistakesTotal: input.openMistakesTotal,
    resolvedMistakesTotal: input.resolvedMistakesTotal,
    checklistCompletedIds: input.checklistCompletedIds,
    difficulty: input.difficulty,
    mastery,
  };
}
