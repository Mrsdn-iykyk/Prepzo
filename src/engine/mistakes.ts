import { MISTAKE_CONFIG } from './config';
import { diffDaysDateString } from './revision';
import type { MistakeCategory, MistakeRecord } from './types';

export interface MistakeEvaluation {
  status: 'open' | 'closed';
  distinctCorrectDays: number;
  remainingToClose: number;
  recurringCategoryFlags: Array<{
    chapterId: string;
    category: MistakeCategory;
    countIn14Days: number;
  }>;
}

/**
 * Blueprint page 7:
 * - Categories: concept, calculation, memory, presentation, time, carelessness, misread
 * - A mistake closes after two correct reattempts on DIFFERENT days.
 * - Three of one category in one chapter within 14 days raises a recurring flag.
 */
export function evaluateMistakeStatus(mistake: MistakeRecord): {
  status: 'open' | 'closed';
  distinctCorrectDays: number;
  remainingToClose: number;
} {
  const correctDates = new Set<string>();
  for (const r of mistake.reattempts) {
    if (r.correct) {
      correctDates.add(r.date.slice(0, 10));
    }
  }
  const distinctCorrectDays = correctDates.size;
  const closed = distinctCorrectDays >= MISTAKE_CONFIG.correctReattemptsToClose;
  return {
    status: closed ? 'closed' : 'open',
    distinctCorrectDays,
    remainingToClose: Math.max(0, MISTAKE_CONFIG.correctReattemptsToClose - distinctCorrectDays),
  };
}

export function detectRecurringMistakes(
  mistakes: MistakeRecord[],
  referenceDate: string // YYYY-MM-DD
): Array<{ chapterId: string; category: MistakeCategory; countIn14Days: number }> {
  const counts = new Map<string, number>();

  for (const m of mistakes) {
    const loggedDate = m.loggedAt.slice(0, 10);
    const age = diffDaysDateString(loggedDate, referenceDate);
    if (age >= 0 && age <= MISTAKE_CONFIG.recurringWindowDays) {
      const key = `${m.chapterId}::${m.category}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const flags: Array<{ chapterId: string; category: MistakeCategory; countIn14Days: number }> = [];
  for (const [key, count] of counts.entries()) {
    if (count >= MISTAKE_CONFIG.recurringThresholdCount) {
      const [chapterId, category] = key.split('::') as [string, MistakeCategory];
      flags.push({ chapterId, category, countIn14Days: count });
    }
  }

  return flags;
}
