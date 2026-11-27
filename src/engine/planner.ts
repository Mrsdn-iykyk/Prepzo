import { ENGINE_VERSION, PLANNER_CONFIG } from './config';
import { addDaysToDateString } from './revision';
import type {
  AvailabilityDayRule,
  PlannedTaskOutput,
  PlannerCandidateItem,
  PlannerResult,
  PlanMoveReasonCode,
  ShortfallChoice,
} from './types';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function computeDailyCapacity(rule: AvailabilityDayRule): number {
  if (rule.isBlocked || rule.freeMinutes <= 0) return 0;
  const base = Math.floor(rule.freeMinutes * PLANNER_CONFIG.capacityUtilizationFactor);
  if (rule.isLightHalfDay) {
    return Math.floor(base * PLANNER_CONFIG.lightHalfDayFactor);
  }
  return base;
}

export function scoreCandidatePriority(item: PlannerCandidateItem, maxExamDays = 105): number {
  const urgency = clamp01(1 - Math.max(0, item.daysUntilExam) / Math.max(1, maxExamDays));
  const weakness = clamp01(1 - item.chapterMasteryScore / 100);
  const marksWeight = clamp01(item.marksWeight);
  const overdue = clamp01(item.overdueDays / 7);

  const w = PLANNER_CONFIG.rankingWeights;
  const raw =
    w.urgency * urgency +
    w.weakness * weakness +
    w.marksWeight * marksWeight +
    w.overdue * overdue;

  return Number(raw.toFixed(4));
}

function splitCandidateIntoBlocks(item: PlannerCandidateItem): PlannerCandidateItem[] {
  const maxBlock = PLANNER_CONFIG.blockMaxMinutes;
  const minBlock = PLANNER_CONFIG.blockMinMinutes;
  if (item.plannedMinutes <= maxBlock || item.isFixed) {
    return [item];
  }
  const parts: PlannerCandidateItem[] = [];
  let remaining = item.plannedMinutes;
  let idx = 1;
  while (remaining > 0) {
    const chunk =
      remaining > maxBlock
        ? remaining - maxBlock < minBlock
          ? Math.ceil(remaining / 2)
          : maxBlock
        : remaining;
    parts.push({
      ...item,
      id: `${item.id}__part${idx}`,
      title: `${item.title} (${idx})`,
      plannedMinutes: chunk,
    });
    remaining -= chunk;
    idx += 1;
  }
  return parts;
}

function formatDayName(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

/**
 * Pure deterministic planner and rescheduler.
 * Never mutates inputs. No DB, network, or clock access; `todayDate` and `nowIso` are passed in.
 */
export function generateStudyPlan(params: {
  todayDate: string; // YYYY-MM-DD
  nowIso: string;
  days: AvailabilityDayRule[];
  examDatesBySubject: Record<string, string>; // subjectId -> YYYY-MM-DD
  completedOrLockedTasks: PlannedTaskOutput[]; // completed work never moves; today's plan preserved unless replanToday=true
  candidates: PlannerCandidateItem[];
  missedDaysCount?: number;
  preserveToday?: boolean;
}): PlannerResult {
  const {
    todayDate,
    nowIso,
    days,
    examDatesBySubject,
    completedOrLockedTasks,
    candidates,
    missedDaysCount = 0,
    preserveToday = true,
  } = params;

  const sortedDays = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const dayState = new Map<
    string,
    {
      rule: AvailabilityDayRule;
      capacity: number;
      usedMinutes: number;
      subjects: Set<string>;
      tasks: PlannedTaskOutput[];
    }
  >();

  for (const d of sortedDays) {
    dayState.set(d.date, {
      rule: d,
      capacity: computeDailyCapacity(d),
      usedMinutes: 0,
      subjects: new Set<string>(),
      tasks: [],
    });
  }

  // 1. Place locked/completed work first — completed work NEVER moves, today preserved if requested
  const lockedTaskIds = new Set<string>();
  for (const t of completedOrLockedTasks) {
    const isCompleted = t.status === 'done' || t.status === 'partly_done';
    const isLockedToday = preserveToday && t.date === todayDate && t.status !== 'moved';
    if (!isCompleted && !isLockedToday) continue;

    const ds = dayState.get(t.date);
    if (ds) {
      ds.tasks.push(t);
      ds.usedMinutes += t.plannedMinutes;
      ds.subjects.add(t.subjectId);
      lockedTaskIds.add(t.id);
    }
  }

  // Filter out candidates already locked in place
  const remainingCandidates = candidates.filter(
    (c) => !lockedTaskIds.has(c.existingTaskId ?? c.id)
  );

  // Identify nearest exam subject so we can ensure >=1 non-nearest subject every 2 days
  const upcomingSubjects = Object.entries(examDatesBySubject)
    .filter(([, dt]) => dt >= todayDate)
    .sort((a, b) => a[1].localeCompare(b[1]));
  const nearestSubjectId = upcomingSubjects.length > 0 ? upcomingSubjects[0][0] : null;

  // Separate fixed/pinned items vs pool items
  const fixedItems = remainingCandidates.filter((c) => c.isFixed || c.isPinned);
  const poolItemsRaw = remainingCandidates.filter((c) => !c.isFixed && !c.isPinned);

  // Split large pool items into 25-50 min blocks
  const poolItems: PlannerCandidateItem[] = [];
  for (const item of poolItemsRaw) {
    poolItems.push(...splitCandidateIntoBlocks(item));
  }

  // Sort pool items: class order first (critical -> due_revision -> flexible -> optional), then priority score desc, then deterministic id
  poolItems.sort((a, b) => {
    const classDiff =
      PLANNER_CONFIG.priorityClassOrder[a.priorityClass] -
      PLANNER_CONFIG.priorityClassOrder[b.priorityClass];
    if (classDiff !== 0) return classDiff;
    const scoreDiff = scoreCandidatePriority(b) - scoreCandidatePriority(a);
    if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
    return a.id.localeCompare(b.id);
  });

  const planChanges: PlannerResult['planChanges'] = [];
  const unscheduled: PlannerCandidateItem[] = [];

  // Helper to place a task on a specific day if constraints allow
  const canPlaceOnDay = (
    date: string,
    item: PlannerCandidateItem,
    allowFixedOverCapacity = false
  ): { ok: boolean; reason?: string } => {
    const ds = dayState.get(date);
    if (!ds) return { ok: false, reason: 'Day outside planning window' };
    if (date < todayDate) return { ok: false, reason: 'Date is in the past' };
    if (preserveToday && date === todayDate && ds.tasks.some((t) => t.date === todayDate)) {
      // Only place on today if today has spare capacity and caller allows
    }
    const examDate = examDatesBySubject[item.subjectId];
    if (examDate && date > examDate) {
      return { ok: false, reason: 'After exam date' };
    }
    if (!allowFixedOverCapacity && ds.usedMinutes + item.plannedMinutes > ds.capacity) {
      return { ok: false, reason: 'Day capacity full' };
    }
    if (
      !item.isFixed &&
      !ds.subjects.has(item.subjectId) &&
      ds.subjects.size >= PLANNER_CONFIG.maxSubjectsPerDay
    ) {
      return { ok: false, reason: 'Max 3 subjects per day reached' };
    }
    return { ok: true };
  };

  // 2. Place fixed/pinned items on their target dates (still never after exam)
  for (const fixed of fixedItems) {
    const targetDate = fixed.fixedDate ?? todayDate;
    const examDate = examDatesBySubject[fixed.subjectId];
    if (examDate && targetDate > examDate) {
      unscheduled.push(fixed);
      continue;
    }
    const ds = dayState.get(targetDate);
    if (ds && ds.usedMinutes + fixed.plannedMinutes <= ds.capacity) {
      const task: PlannedTaskOutput = {
        id: fixed.existingTaskId ?? fixed.id,
        date: targetDate,
        subjectId: fixed.subjectId,
        subjectName: fixed.subjectName,
        chapterId: fixed.chapterId,
        chapterTitle: fixed.chapterTitle,
        title: fixed.title,
        category: fixed.category,
        priorityClass: fixed.priorityClass,
        plannedMinutes: fixed.plannedMinutes,
        priorityScore: scoreCandidatePriority(fixed),
        status: 'planned',
        isPinned: Boolean(fixed.isPinned),
        isFixed: Boolean(fixed.isFixed),
        moveCount: fixed.moveCount ?? 0,
        needsStudentChoice: false,
        wasSplit: false,
        reasonCode: fixed.isPinned ? 'PINNED_BY_STUDENT' : 'SCHEDULED_BY_PRIORITY',
        reasonText: fixed.isPinned
          ? `Pinned to ${formatDayName(targetDate)} by you.`
          : `Fixed schedule item on ${formatDayName(targetDate)}.`,
        engineVersion: ENGINE_VERSION,
      };
      ds.tasks.push(task);
      ds.usedMinutes += task.plannedMinutes;
      ds.subjects.add(task.subjectId);
    } else {
      unscheduled.push(fixed);
    }
  }

  // Track non-nearest subject coverage every 2 days
  const hasNonNearestInWindow = (dayIndex: number): boolean => {
    if (!nearestSubjectId) return true;
    const prevDate = dayIndex > 0 ? sortedDays[dayIndex - 1].date : null;
    const currDate = sortedDays[dayIndex].date;
    const prevHas = prevDate
      ? [...(dayState.get(prevDate)?.subjects ?? [])].some((s) => s !== nearestSubjectId)
      : false;
    const currHas = [...(dayState.get(currDate)?.subjects ?? [])].some((s) => s !== nearestSubjectId);
    return prevHas || currHas;
  };

  // 3. Fill remaining pool items across days respecting capacity, exam deadlines, 3-subject cap, and 2-day non-nearest rule
  for (const item of poolItems) {
    const moveCount = item.moveCount ?? 0;
    const examDate = examDatesBySubject[item.subjectId];
    const score = scoreCandidatePriority(item);

    // If a task was already moved twice, split or flag it for student choice
    const shouldSplitForRepeatedMove =
      moveCount >= PLANNER_CONFIG.maxMovesBeforePrompt &&
      item.plannedMinutes > PLANNER_CONFIG.blockMinMinutes;

    const blocksToSchedule = shouldSplitForRepeatedMove
      ? splitCandidateIntoBlocks({
          ...item,
          plannedMinutes: Math.max(PLANNER_CONFIG.blockMinMinutes, Math.ceil(item.plannedMinutes / 2)),
        })
      : [item];

    for (const block of blocksToSchedule) {
      let placed = false;
      let skippedReason = 'No spare capacity before exam';

      for (let i = 0; i < sortedDays.length; i++) {
        const d = sortedDays[i];
        if (d.date < todayDate) continue;
        if (preserveToday && d.date === todayDate && item.status === 'skipped') {
          // Missed/skipped today moves to a future day
          continue;
        }
        if (examDate && d.date > examDate) {
          break;
        }

        // Enforce non-nearest subject every 2 days if this is day 2 without a non-nearest subject
        const ds = dayState.get(d.date)!;
        const remainingMinutesAfter = ds.capacity - (ds.usedMinutes + block.plannedMinutes);
        if (
          nearestSubjectId &&
          block.subjectId === nearestSubjectId &&
          i > 0 &&
          !hasNonNearestInWindow(i) &&
          remainingMinutesAfter < PLANNER_CONFIG.blockMinMinutes &&
          poolItems.some((other) => other.subjectId !== nearestSubjectId)
        ) {
          continue;
        }

        const check = canPlaceOnDay(d.date, block);
        if (check.ok) {
          const prevDate = block.fixedDate ?? null;
          const wasMoved = prevDate !== null && prevDate !== d.date;
          const prevDayFullTask = wasMoved
            ? dayState.get(prevDate)?.tasks.find((t) => t.priorityClass === 'critical' || t.category === 'revision')
            : null;

          let reasonCode: PlanMoveReasonCode = 'SCHEDULED_BY_PRIORITY';
          let reasonText = `Scheduled on ${formatDayName(d.date)} by urgency and chapter mastery.`;

          if (shouldSplitForRepeatedMove) {
            reasonCode = 'SPLIT_AFTER_REPEATED_MOVE';
            reasonText = `Split into smaller blocks on ${formatDayName(d.date)} after being moved twice.`;
          } else if (wasMoved) {
            reasonCode = 'DAY_FULL_PRIORITY_FIRST';
            reasonText = prevDayFullTask
              ? `Moved to ${formatDayName(d.date)}: ${formatDayName(prevDate)} is full and your ${prevDayFullTask.subjectName} ${prevDayFullTask.category === 'revision' ? 'revision' : 'task'} is due first.`
              : `Moved to ${formatDayName(d.date)}: ${formatDayName(prevDate)} reached its daily capacity.`;
          } else if (block.status === 'skipped') {
            reasonCode = 'RETURNED_FROM_MISSED';
            reasonText = `Rescheduled to ${formatDayName(d.date)} from missed pool without overloading today.`;
          }

          const outputTask: PlannedTaskOutput = {
            id: block.existingTaskId ?? block.id,
            date: d.date,
            subjectId: block.subjectId,
            subjectName: block.subjectName,
            chapterId: block.chapterId,
            chapterTitle: block.chapterTitle,
            title: block.title,
            category: block.category,
            priorityClass: block.priorityClass,
            plannedMinutes: block.plannedMinutes,
            priorityScore: score,
            status: 'planned',
            isPinned: false,
            isFixed: false,
            moveCount: wasMoved ? moveCount + 1 : moveCount,
            needsStudentChoice: moveCount >= PLANNER_CONFIG.maxMovesBeforePrompt && !shouldSplitForRepeatedMove,
            wasSplit: shouldSplitForRepeatedMove,
            reasonCode,
            reasonText,
            engineVersion: ENGINE_VERSION,
          };

          ds.tasks.push(outputTask);
          ds.usedMinutes += outputTask.plannedMinutes;
          ds.subjects.add(outputTask.subjectId);

          if (wasMoved || block.status === 'skipped') {
            planChanges.push({
              taskId: outputTask.id,
              taskTitle: outputTask.title,
              fromDate: prevDate,
              toDate: d.date,
              reasonCode,
              reasonText,
            });
          }

          placed = true;
          break;
        } else if (check.reason) {
          skippedReason = check.reason;
        }
      }

      if (!placed) {
        unscheduled.push({ ...block, notes: skippedReason });
      }
    }
  }

  // Collect all scheduled tasks
  const tasks: PlannedTaskOutput[] = [];
  const daySummaries: PlannerResult['daySummaries'] = [];

  for (const d of sortedDays) {
    const ds = dayState.get(d.date)!;
    tasks.push(...ds.tasks);
    daySummaries.push({
      date: d.date,
      capacityMinutes: ds.capacity,
      scheduledMinutes: ds.usedMinutes,
      subjectsCount: ds.subjects.size,
      isLightHalfDay: Boolean(d.isLightHalfDay),
    });
  }

  const shortfallMinutes = unscheduled.reduce((acc, item) => acc + item.plannedMinutes, 0);
  const shortfallHours = Number((shortfallMinutes / 60).toFixed(1));

  const optionalMinutes = unscheduled
    .filter((u) => u.priorityClass === 'optional')
    .reduce((a, b) => a + b.plannedMinutes, 0);

  const shortfallChoices: ShortfallChoice[] =
    shortfallMinutes > 0
      ? [
          {
            id: 'add_time',
            label: `Add ${shortfallHours}h across this week`,
            description: 'Increase daily free minutes or use a light half-day to fit all queued topics.',
            impactMinutes: shortfallMinutes,
          },
          {
            id: 'lower_target',
            label: 'Lower practice volume target',
            description: 'Trim optional drill lengths from 40 min to 25 min blocks while keeping core concepts.',
            impactMinutes: Math.min(shortfallMinutes, Math.ceil(shortfallMinutes * 0.5)),
          },
          {
            id: 'defer_low_weight',
            label: 'Defer low-weight practice',
            description:
              optionalMinutes > 0
                ? `Defer ${Math.round(optionalMinutes / 60 * 10) / 10}h of optional practice until after priority chapters.`
                : 'Move lower-weight flexible items to next week without dropping syllabus coverage.',
            impactMinutes: optionalMinutes > 0 ? optionalMinutes : shortfallMinutes,
          },
        ]
      : [];

  const calmMissedDayNotice =
    missedDaysCount > 0
      ? `Plan updated calmly for ${missedDaysCount} missed ${missedDaysCount === 1 ? 'day' : 'days'}. Missed tasks returned to your pool within daily limits — nothing was dumped onto today.`
      : null;

  return {
    engineVersion: ENGINE_VERSION,
    generatedAt: nowIso,
    tasks,
    unscheduled,
    shortfallMinutes,
    shortfallHours,
    shortfallChoices,
    calmMissedDayNotice,
    daySummaries,
    planChanges,
  };
}

export function buildWeekDates(startDate: string, numDays = 7): string[] {
  const result: string[] = [];
  for (let i = 0; i < numDays; i++) {
    result.push(addDaysToDateString(startDate, i));
  }
  return result;
}
