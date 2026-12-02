export interface TaskCountdownState {
  totalSeconds: number;
  elapsedSeconds: number;
  remainingSeconds: number;
  percentComplete: number;
  isFinished: boolean;
  formattedRemaining: string;
  formattedElapsed: string;
}

export function formatCountdownClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatStudyMinutesLabel(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  if (mins === 0) return '0m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function computeTaskCountdown(params: {
  plannedMinutes: number;
  elapsedSeconds: number;
  priorActualMinutes?: number;
}): TaskCountdownState {
  const totalSeconds = Math.max(60, Math.round((params.plannedMinutes || 30) * 60));
  const priorSeconds = Math.max(0, Math.round((params.priorActualMinutes ?? 0) * 60));
  const elapsedSeconds = Math.max(0, Math.floor(params.elapsedSeconds) + priorSeconds);
  const remainingSeconds = Math.max(0, totalSeconds - elapsedSeconds);
  const percentComplete = Math.min(
    100,
    Math.max(0, Math.round((Math.min(elapsedSeconds, totalSeconds) / totalSeconds) * 100))
  );

  return {
    totalSeconds,
    elapsedSeconds,
    remainingSeconds,
    percentComplete,
    isFinished: remainingSeconds === 0,
    formattedRemaining: formatCountdownClock(remainingSeconds),
    formattedElapsed: formatCountdownClock(Math.max(0, Math.floor(params.elapsedSeconds))),
  };
}

export function computeFocusElapsedSeconds(params: {
  startedAtIso: string;
  pausedAtIso?: string | null;
  pausedSeconds?: number;
  nowMs?: number;
}): number {
  const startMs = Date.parse(params.startedAtIso);
  if (Number.isNaN(startMs)) return 0;
  const effectiveNowMs = params.pausedAtIso
    ? Date.parse(params.pausedAtIso)
    : (params.nowMs ?? Date.now());
  if (Number.isNaN(effectiveNowMs)) return 0;
  const accumulatedPauseMs = Math.max(0, (params.pausedSeconds ?? 0) * 1000);
  return Math.max(0, Math.floor((effectiveNowMs - startMs - accumulatedPauseMs) / 1000));
}

export function computeActivityTotals(params: {
  tasks: Array<{ status: string; actualMinutes: number; plannedMinutes: number }>;
  focusHistory: Array<{ status: string; actualMinutes: number }>;
}): {
  taskMinutes: number;
  focusMinutes: number;
  totalMinutes: number;
  completedTaskBlocks: number;
  completedFocusSessions: number;
  totalBlocks: number;
} {
  const completedTasks = params.tasks.filter(
    (t) => t.status === 'done' || t.status === 'partly_done'
  );
  const taskMinutes = completedTasks.reduce(
    (acc, t) => acc + Math.max(0, t.actualMinutes || t.plannedMinutes || 0),
    0
  );
  const completedFocus = params.focusHistory.filter((f) => f.status === 'completed');
  const focusMinutes = completedFocus.reduce(
    (acc, f) => acc + Math.max(0, f.actualMinutes || 0),
    0
  );

  return {
    taskMinutes,
    focusMinutes,
    totalMinutes: taskMinutes + focusMinutes,
    completedTaskBlocks: completedTasks.length,
    completedFocusSessions: completedFocus.length,
    totalBlocks: completedTasks.length + completedFocus.length,
  };
}
