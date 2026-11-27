import { REVISION_CONFIG } from './config';
import type { RevisionScheduleInput, RevisionScheduleResult } from './types';

export function addDaysToDateString(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffDaysDateString(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

/**
 * Pure spaced-revision scheduler following Blueprint page 4:
 * - Start with intervals [1, 3, 7, 14, 30]
 * - Beyond step 5: previous interval * 1.8
 * - Recall >= 85%: Advance, * 1.2
 * - Recall 60..85%: Advance, * 1.0
 * - Recall 40..60%: Repeat, * 0.5
 * - Recall < 40%: Restart to 1 day + targeted practice
 * - Difficulty: hard 0.8, medium 1.0, easy 1.15
 * - Round whole days, min 1
 * - Never exceed 1/3 of days left before subject's exam
 * - Reserve one final revision per chapter in the last 21 days
 */
export function computeNextRevision(input: RevisionScheduleInput): RevisionScheduleResult {
  const {
    currentStep,
    previousIntervalDays,
    recallPercent,
    difficulty,
    daysUntilExam,
    lastReviewedDate,
    isManualEarly,
  } = input;

  const baseSteps = REVISION_CONFIG.baseIntervalsDays;
  const diffFactor = REVISION_CONFIG.difficultyMultipliers[difficulty];

  let action: RevisionScheduleResult['action'] = 'advance';
  let nextStep = currentStep;
  let rawInterval = 1;
  let repairTriggered = false;
  let reason = '';

  if (recallPercent < REVISION_CONFIG.recallThresholds.repeatMin) {
    action = 'restart';
    nextStep = 0;
    rawInterval = 1;
    repairTriggered = true;
    reason = `Recall scored ${Math.round(recallPercent)}% (under 40%). Restarted at 1 day with targeted practice.`;
  } else if (recallPercent < REVISION_CONFIG.recallThresholds.advanceMin) {
    action = 'repeat';
    nextStep = Math.max(0, currentStep);
    const stepBase =
      currentStep < baseSteps.length
        ? baseSteps[currentStep]
        : Math.max(1, previousIntervalDays) * REVISION_CONFIG.beyondStep5Multiplier;
    rawInterval = stepBase * REVISION_CONFIG.recallMultipliers.repeat * diffFactor;
    reason = `Recall scored ${Math.round(recallPercent)}% (40–59%). Repeating step with halved interval.`;
  } else {
    action = 'advance';
    nextStep = currentStep + 1;
    const stepBase =
      nextStep < baseSteps.length
        ? baseSteps[nextStep]
        : Math.max(baseSteps[baseSteps.length - 1], previousIntervalDays) *
          REVISION_CONFIG.beyondStep5Multiplier;

    const recallMult =
      recallPercent >= REVISION_CONFIG.recallThresholds.strongAdvanceMin
        ? REVISION_CONFIG.recallMultipliers.strongAdvance
        : REVISION_CONFIG.recallMultipliers.advance;

    rawInterval = stepBase * recallMult * diffFactor;
    reason =
      recallPercent >= REVISION_CONFIG.recallThresholds.strongAdvanceMin
        ? `Strong recall (${Math.round(recallPercent)}%). Advanced interval by ×1.2${isManualEarly ? ' (early revision counted)' : ''}.`
        : `Solid recall (${Math.round(recallPercent)}%). Advanced to next interval${isManualEarly ? ' (early revision counted)' : ''}.`;
  }

  let intervalDays = Math.max(REVISION_CONFIG.minIntervalDays, Math.round(rawInterval));

  // Cap at 1/3 of days left before that subject's exam (when exam > 3 days out)
  if (daysUntilExam > 3) {
    const maxCap = Math.max(1, Math.floor(daysUntilExam * REVISION_CONFIG.maxExamFraction));
    if (intervalDays > maxCap) {
      intervalDays = maxCap;
      reason += ` Capped at ${maxCap} days (one-third of days left before exam).`;
    }
  } else if (daysUntilExam >= 1) {
    intervalDays = Math.min(intervalDays, Math.max(1, daysUntilExam - 1));
  }

  const nextDueDate = addDaysToDateString(lastReviewedDate, intervalDays);

  let reserveFinalWindowDate: string | null = null;
  if (daysUntilExam > 2) {
    const examDate = addDaysToDateString(lastReviewedDate, daysUntilExam);
    const windowOffset = Math.min(daysUntilExam - 1, Math.max(2, Math.floor(REVISION_CONFIG.finalRevisionWindowDays / 2)));
    reserveFinalWindowDate = addDaysToDateString(examDate, -windowOffset);
  }

  return {
    action,
    nextStep,
    intervalDays,
    nextDueDate,
    reserveFinalWindowDate,
    repairTriggered,
    reason,
  };
}
