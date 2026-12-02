import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Maximize2, Pause, Play, Square, Timer } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  computeFocusElapsedSeconds,
  computeTaskCountdown,
  formatCountdownClock,
} from '../engine/timerUtils';
import type { DashboardBundle } from '../types/app';

interface FocusMiniBarProps {
  bundle: DashboardBundle;
  focusModalOpen: boolean;
  onExpandFocus: () => void;
  onJumpToToday: () => void;
  onRefresh: () => Promise<void>;
  onCelebrate?: (title: string, subtitle?: string) => void;
}

export function FocusMiniBar({
  bundle,
  focusModalOpen,
  onExpandFocus,
  onJumpToToday,
  onRefresh,
  onCelebrate,
}: FocusMiniBarProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const activeFocus = bundle.activeFocusSession;
  const activeTimer = bundle.activeTimer;
  const activeTask = activeTimer
    ? bundle.tasks.find((t) => t.id === activeTimer.taskId) ?? null
    : null;

  const hasVisibleBar = Boolean((activeFocus && !focusModalOpen) || activeTimer);

  useEffect(() => {
    if (!hasVisibleBar) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasVisibleBar, activeFocus?.id, activeFocus?.pausedAt, activeTimer?.sessionId]);

  if (!hasVisibleBar) return null;

  if (activeFocus && !focusModalOpen) {
    const totalSec = activeFocus.targetMinutes * 60;
    const elapsedSec = computeFocusElapsedSeconds({
      startedAtIso: activeFocus.startedAt,
      pausedAtIso: activeFocus.pausedAt,
      pausedSeconds: activeFocus.pausedSeconds,
      nowMs,
    });
    const remainingSec = Math.max(0, totalSec - elapsedSec);
    const elapsedMins = Math.floor(elapsedSec / 60);
    const isPaused = Boolean(activeFocus.pausedAt);

    async function handleTogglePause() {
      if (!activeFocus || busy) return;
      setBusy(true);
      try {
        await apiRequest(isPaused ? '/api/focus/resume' : '/api/focus/pause', {
          method: 'POST',
          body: { sessionId: activeFocus.id },
        });
        await onRefresh();
      } finally {
        setBusy(false);
      }
    }

    async function handleQuickSaveFocus() {
      if (!activeFocus || busy) return;
      setBusy(true);
      try {
        const minsToSave = Math.max(1, Math.min(240, Math.round(elapsedSec / 60) || 1));
        const res = await apiRequest<{
          xpEarned: number;
          session: { chapterTitle: string; actualMinutes: number };
        }>('/api/focus/complete', {
          method: 'POST',
          body: {
            sessionId: activeFocus.id,
            actualMinutes: minsToSave,
            aborted: false,
            distractionCount: activeFocus.distractionCount,
          },
        });
        await onRefresh();
        onCelebrate?.(
          'Focus time saved!',
          `Logged ${res.session.actualMinutes}m on ${res.session.chapterTitle} (+${res.xpEarned} XP).`
        );
      } finally {
        setBusy(false);
      }
    }

    return (
      <div
        role="region"
        aria-label="Active Focus session bar"
        data-testid="focus-mini-bar"
        className="fixed bottom-[70px] md:bottom-5 left-3 right-3 md:left-auto md:right-6 md:max-w-lg z-40 glass-card rounded-2xl px-3.5 py-2.5 border-indigo-500/40 shadow-2xl flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              isPaused
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                : 'bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 animate-pulse'
            }`}
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="font-mono text-sm font-extrabold tabular-nums text-slate-900 dark:text-white"
                data-testid="focus-minibar-countdown"
              >
                {formatCountdownClock(remainingSec)}
              </span>
              <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 truncate">
                {isPaused ? 'Paused' : `${activeFocus.mode === 'pomodoro' ? 'Pomodoro' : activeFocus.mode === 'sprint' ? 'Sprint' : 'Focus'} running`}
              </span>
            </div>
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
              {activeFocus.subjectName} · {activeFocus.chapterTitle}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={handleTogglePause}
            aria-label={isPaused ? 'Resume focus' : 'Pause focus'}
            className="min-h-[36px] min-w-[36px] px-2.5 rounded-xl border border-slate-300/80 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 inline-flex items-center gap-1"
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          {elapsedMins >= 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={handleQuickSaveFocus}
              className="min-h-[36px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save {elapsedMins}m</span>
            </button>
          )}

          <button
            type="button"
            onClick={onExpandFocus}
            aria-label="Expand Focus Mode"
            className="min-h-[36px] px-2.5 rounded-xl btn-vibrant text-xs font-semibold inline-flex items-center gap-1"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open</span>
          </button>
        </div>
      </div>
    );
  }

  if (activeTimer) {
    const startMs = Date.parse(activeTimer.startedAt);
    const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
    const countdown = computeTaskCountdown({
      plannedMinutes: activeTask?.plannedMinutes ?? 30,
      elapsedSeconds: elapsedSec,
      priorActualMinutes: activeTask?.actualMinutes ?? 0,
    });

    async function handleStopTaskTimer() {
      if (!activeTimer || busy) return;
      setBusy(true);
      try {
        await apiRequest(`/api/tasks/${activeTimer.taskId}/timer`, {
          method: 'POST',
          body: { action: 'stop', elapsedSeconds: elapsedSec },
        });
        await onRefresh();
      } finally {
        setBusy(false);
      }
    }

    return (
      <div
        role="region"
        aria-label="Active task timer bar"
        data-testid="task-mini-bar"
        className="fixed bottom-[70px] md:bottom-5 left-3 right-3 md:left-auto md:right-6 md:max-w-lg z-40 glass-card rounded-2xl px-3.5 py-2.5 border-indigo-500/40 shadow-2xl flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 animate-pulse">
            <Timer className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-extrabold tabular-nums text-slate-900 dark:text-white">
                {countdown.formattedRemaining}
              </span>
              <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                Task timer running
              </span>
            </div>
            <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
              {activeTask?.title ?? 'Study block'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={handleStopTaskTimer}
            className="min-h-[36px] px-2.5 rounded-xl border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1"
          >
            <Square className="w-3 h-3" aria-hidden="true" />
            <span>Stop &amp; Save</span>
          </button>
          <button
            type="button"
            onClick={onJumpToToday}
            className="min-h-[36px] px-2.5 rounded-xl btn-vibrant text-xs font-semibold"
          >
            View
          </button>
        </div>
      </div>
    );
  }

  return null;
}
