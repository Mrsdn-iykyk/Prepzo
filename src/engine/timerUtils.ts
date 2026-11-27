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
