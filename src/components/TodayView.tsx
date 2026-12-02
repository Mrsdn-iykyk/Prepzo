import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Check,
  Lock,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  SkipForward,
  Sparkles,
  Target,
  Timer,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiRequest, getStoredPreference, setStoredPreference } from '../lib/api';
import { toIstDateString } from '../engine/gamification';
import { addDaysToDateString } from '../engine/revision';
import { formatDurationCompact, formatMinutesAsHours } from '../engine/roadmap';
import { computeTaskCountdown } from '../engine/timerUtils';
import type { Difficulty, TaskStatus } from '../engine/types';
import type { DashboardBundle, StudyTaskDTO, SubjectChapterDTO } from '../types/app';
import { ChapterStateIndicator, TaskStatusIndicator } from './StatusBadge';
import type { AiDrawerTriggerOptions } from './AstraAiDrawer';
import { DailyHeaderTracker } from './DailyHeaderTracker';
import { ExamCountdownWidget } from './ExamCountdownWidget';
import { StudyWidgetsStrip } from './StudyWidgetsStrip';

interface TodayViewProps {
  bundle: DashboardBundle;
  onRefresh: () => Promise<void>;
  onOpenChapter: (chapterId: string) => void;
  onOpenSyllabus?: () => void;
  onOpenXpModal?: (tab: 'xp' | 'streak' | 'prizes') => void;
  onOpenExams: () => void;
  onOpenCompete: () => void;
  onOpenPractice: () => void;
  onOpenAi: (opts?: AiDrawerTriggerOptions) => void;
  onStartFocus: (chapterId?: string | null, plannedMinutes?: number | null) => void;
  onCelebrate?: (title: string, subtitle?: string) => void;
}

type TodaySubTab = 'today' | 'planner' | 'revisions';

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDayShort(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function TodayView({
  bundle,
  onRefresh,
  onOpenChapter,
  onOpenSyllabus,
  onOpenXpModal,
  onOpenExams,
  onOpenCompete,
  onOpenPractice,
  onOpenAi,
  onStartFocus,
  onCelebrate,
}: TodayViewProps) {
  const [subTab, setSubTabState] = useState<TodaySubTab>(() => {
    const saved = getStoredPreference('today_subtab', 'today');
    return saved === 'planner' || saved === 'revisions' ? saved : 'today';
  });
  const [quickStudyMode, setQuickStudyModeState] = useState(() => getStoredPreference('quick_study_mode', '') === '1');
  const setSubTab = (tab: TodaySubTab) => {
    setSubTabState(tab);
    setStoredPreference('today_subtab', tab);
  };
  const setQuickStudyMode = (updater: boolean | ((prev: boolean) => boolean)) => {
    setQuickStudyModeState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      setStoredPreference('quick_study_mode', next ? '1' : '0');
      return next;
    });
  };
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [quickAiInput, setQuickAiInput] = useState('');
  const [finishedTimerSessionId, setFinishedTimerSessionId] = useState<string | null>(null);

  // Persistent timer seconds derived from server `activeTimer.startedAt`
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    if (!bundle.activeTimer) {
      setElapsedSec(0);
      return;
    }
    const startMs = Date.parse(bundle.activeTimer.startedAt);
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [bundle.activeTimer]);

  const activeTimerTask = useMemo(
    () =>
      bundle.activeTimer
        ? bundle.tasks.find((t) => t.id === bundle.activeTimer?.taskId) ?? null
        : null,
    [bundle.activeTimer, bundle.tasks]
  );

  const activeCountdown = useMemo(() => {
    if (!activeTimerTask || !bundle.activeTimer) return null;
    return computeTaskCountdown({
      plannedMinutes: activeTimerTask.plannedMinutes,
      elapsedSeconds: elapsedSec,
      priorActualMinutes: activeTimerTask.actualMinutes,
    });
  }, [activeTimerTask, bundle.activeTimer, elapsedSec]);

  useEffect(() => {
    if (
      bundle.activeTimer &&
      activeTimerTask &&
      activeCountdown?.isFinished &&
      finishedTimerSessionId !== bundle.activeTimer.sessionId
    ) {
      setFinishedTimerSessionId(bundle.activeTimer.sessionId);
      setBannerMsg(`${activeTimerTask.plannedMinutes}-minute countdown finished for "${activeTimerTask.title}"!`);
      onCelebrate?.(
        `${activeTimerTask.plannedMinutes}m study timer complete!`,
        activeTimerTask.title
      );
    }
  }, [bundle.activeTimer, activeTimerTask, activeCountdown?.isFinished, finishedTimerSessionId, onCelebrate]);

  // Quick recall modal state
  const [recallChapter, setRecallChapter] = useState<SubjectChapterDTO | null>(null);
  const [recallPercent, setRecallPercent] = useState('75');
  const [recallDifficulty, setRecallDifficulty] = useState<Difficulty>('medium');

  // Planner add-task modal state
  const [showAddTask, setShowAddTask] = useState(false);
  const [newTaskDate, setNewTaskDate] = useState(bundle.today);
  const [newTaskSubjectId, setNewTaskSubjectId] = useState(bundle.subjects[0]?.id || 'subj-math');
  const [newTaskChapterId, setNewTaskChapterId] = useState<string>('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskHours, setNewTaskHours] = useState('0.5');
  const [selectedPlannerDay, setSelectedPlannerDay] = useState(bundle.today);

  // Today inline custom task creator
  const [showTodayAddTask, setShowTodayAddTask] = useState(false);
  const [todayAddSubjectId, setTodayAddSubjectId] = useState(bundle.subjects[0]?.id || 'subj-math');
  const [todayAddChapterId, setTodayAddChapterId] = useState('');
  const [todayAddCategory, setTodayAddCategory] = useState('practice');
  const [todayAddHours, setTodayAddHours] = useState('0.5');
  const [todayAddTitle, setTodayAddTitle] = useState('');

  // Inline task Edit / Replace state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editSubjectId, setEditSubjectId] = useState('');
  const [editChapterId, setEditChapterId] = useState('');
  const [editCategory, setEditCategory] = useState('practice');
  const [editHours, setEditHours] = useState('0.5');
  const [editTitle, setEditTitle] = useState('');

  // Open mistake thumbnail lightbox
  const [zoomedMistakeImg, setZoomedMistakeImg] = useState<string | null>(null);

  const todayTasks = useMemo(
    () => bundle.tasks.filter((t) => t.date === bundle.today),
    [bundle.tasks, bundle.today]
  );

  const firstActionableTask = useMemo(
    () =>
      todayTasks.find((t) => t.status === 'in_progress') ??
      todayTasks.find((t) => t.status === 'planned') ??
      null,
    [todayTasks]
  );

  const dueRevisions = useMemo(
    () => bundle.chapters.filter((c) => c.revision.isDue),
    [bundle.chapters]
  );

  const weakChapters = useMemo(() => {
    return [...bundle.chapters]
      .filter((c) => c.assessmentScope === 'board_examined')
      .sort((a, b) => {
        if (a.repairFlag !== b.repairFlag) return a.repairFlag ? -1 : 1;
        return a.mastery.score - b.mastery.score;
      })
      .slice(0, 4);
  }, [bundle.chapters]);

  const openMistakes = useMemo(
    () => bundle.mistakes.filter((m) => m.status === 'open'),
    [bundle.mistakes]
  );

  const activeGoals = useMemo(
    () => bundle.studyGoals.filter((g) => g.status === 'active'),
    [bundle.studyGoals]
  );

  const weekDates = useMemo(() => {
    const arr: string[] = [];
    for (let i = 0; i < 7; i++) arr.push(addDaysToDateString(bundle.today, i));
    return arr;
  }, [bundle.today]);

  const todayPlannedMinutes = todayTasks.reduce((a, t) => a + t.plannedMinutes, 0);
  const todayCompletedMinutes = todayTasks
    .filter((t) => t.status === 'done' || t.status === 'partly_done')
    .reduce((a, t) => a + (t.actualMinutes || t.plannedMinutes), 0);

  const todayFocusMinutes = useMemo(
    () =>
      bundle.focusHistory
        .filter(
          (f) =>
            f.status === 'completed' &&
            toIstDateString(f.endedAt || f.startedAt) === bundle.today
        )
        .reduce((a, f) => a + f.actualMinutes, 0),
    [bundle.focusHistory, bundle.today]
  );

  const todayTargetMinutes = useMemo(() => {
    const [y, m, d] = bundle.today.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const rule = bundle.availability.find((a) => a.dayOfWeek === dow);
    return Math.max(30, rule?.freeMinutes ?? (todayPlannedMinutes || 120));
  }, [bundle.availability, bundle.today, todayPlannedMinutes]);

  const todayStudiedMinutes = todayCompletedMinutes + todayFocusMinutes;

  async function handleStartOrStopTimer(task: StudyTaskDTO) {
    setBusyId(task.id);
    setErrorMsg(null);
    const isRunningThis = bundle.activeTimer?.taskId === task.id;
    try {
      await apiRequest(`/api/tasks/${task.id}/timer`, {
        method: 'POST',
        body: {
          action: isRunningThis ? 'stop' : 'start',
          elapsedSeconds: isRunningThis ? elapsedSec : 0,
        },
        queueIfOffline: true,
      });
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Timer update failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleFinishActiveBlock(task: StudyTaskDTO) {
    setBusyId(task.id);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      if (bundle.activeTimer?.taskId === task.id) {
        await apiRequest(`/api/tasks/${task.id}/timer`, {
          method: 'POST',
          body: { action: 'stop', elapsedSeconds: elapsedSec },
        }).catch(() => {});
      }
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: {
          status: 'done',
          actualMinutes: Math.max(task.actualMinutes, task.plannedMinutes),
        },
        queueIfOffline: true,
      });
      setBannerMsg(`Completed "${task.title}" (${task.plannedMinutes}m)!`);
      onCelebrate?.('Study block completed!', task.title);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not complete study block.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleTaskStatus(task: StudyTaskDTO, status: TaskStatus) {
    setBusyId(task.id);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      if (status === 'done' && bundle.activeTimer?.taskId === task.id) {
        await apiRequest(`/api/tasks/${task.id}/timer`, {
          method: 'POST',
          body: { action: 'stop', elapsedSeconds: elapsedSec },
        }).catch(() => {});
      }
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: {
          status,
          actualMinutes:
            status === 'done'
              ? Math.max(task.actualMinutes, task.plannedMinutes)
              : status === 'partly_done'
                ? Math.max(10, Math.round(task.plannedMinutes / 2))
                : task.actualMinutes,
        },
        queueIfOffline: true,
      });
      if (status === 'skipped') {
        setBannerMsg(
          `Task "${task.title}" returned to pool and plan calmly updated within daily limits.`
        );
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message === 'OFFLINE_QUEUED'
          ? 'Saved offline — will sync when reconnected.'
          : err instanceof Error
            ? err.message
            : 'Could not update task.'
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleReplan(opts: {
    preserveToday?: boolean;
    extraTodayMinutes?: number;
    lowerTargets?: boolean;
  }) {
    setBusyId('replan');
    setErrorMsg(null);
    try {
      await apiRequest('/api/plan/replan', {
        method: 'POST',
        body: opts,
      });
      setBannerMsg('Plan updated cleanly around your capacity and upcoming exams.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Replan failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveTask(task: StudyTaskDTO, moveToDate: string) {
    setBusyId(task.id);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: { moveToDate, isPinned: true },
      });
      setBannerMsg(`Moved "${task.title}" to ${formatDayShort(moveToDate)}.`);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not move task.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddTask(e: FormEvent) {
    e.preventDefault();
    setBusyId('add-task');
    setErrorMsg(null);
    try {
      const mins = Math.max(15, Math.min(120, Math.round((Number(newTaskHours) || 0.5) * 60)));
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: {
          date: newTaskDate,
          subjectId: newTaskSubjectId,
          chapterId: newTaskChapterId || null,
          title: newTaskTitle,
          category: 'practice',
          plannedMinutes: mins,
          isPinned: true,
        },
      });
      setNewTaskTitle('');
      setShowAddTask(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add task.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSubmitRecall(e: FormEvent) {
    e.preventDefault();
    if (!recallChapter) return;
    setBusyId(recallChapter.chapterId);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ result: { reason: string } }>(
        `/api/chapters/${recallChapter.chapterId}/revision`,
        {
          method: 'POST',
          body: {
            recallPercent: Number(recallPercent),
            difficulty: recallDifficulty,
            isEarly: !recallChapter.revision.isDue,
          },
        }
      );
      setBannerMsg(res.result.reason);
      setRecallChapter(null);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save revision.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleShuffleToday() {
    setBusyId('shuffle');
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      await apiRequest('/api/plan/shuffle', { method: 'POST' });
      setBannerMsg('Shuffled today’s unpinned study blocks for fresh subject and chapter order.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not shuffle today’s plan.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddTodayCustomTask(e: FormEvent) {
    e.preventDefault();
    if (!todayAddTitle.trim()) return;
    setBusyId('add-today-task');
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      const mins = Math.max(15, Math.min(180, Math.round((Number(todayAddHours) || 0.5) * 60)));
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: {
          date: bundle.today,
          subjectId: todayAddSubjectId,
          chapterId: todayAddChapterId || null,
          title: todayAddTitle.trim(),
          category: todayAddCategory,
          plannedMinutes: mins,
          isPinned: true,
        },
      });
      setTodayAddTitle('');
      setShowTodayAddTask(false);
      setBannerMsg('Custom chapter task added to Today’s plan.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add custom task.');
    } finally {
      setBusyId(null);
    }
  }

  function startEditingTask(task: StudyTaskDTO) {
    setEditingTaskId(task.id);
    setEditSubjectId(task.subjectId);
    setEditChapterId(task.chapterId || '');
    setEditCategory(task.category || 'practice');
    setEditHours(String(Math.max(0.25, Math.round((task.plannedMinutes / 60) * 4) / 4)));
    setEditTitle(task.title);
  }

  async function handleSaveEditTask(e: FormEvent, taskId: string) {
    e.preventDefault();
    if (!editTitle.trim()) return;
    setBusyId(taskId);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      const mins = Math.max(15, Math.min(180, Math.round((Number(editHours) || 0.5) * 60)));
      await apiRequest(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: {
          subjectId: editSubjectId,
          chapterId: editChapterId || null,
          title: editTitle.trim(),
          category: editCategory,
          plannedMinutes: mins,
        },
      });
      setEditingTaskId(null);
      setBannerMsg('Task updated cleanly in Today’s plan.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update task.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteTask(task: StudyTaskDTO) {
    setBusyId(task.id);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: 'DELETE' });
      if (editingTaskId === task.id) setEditingTaskId(null);
      setBannerMsg(`Removed "${task.title}" from your plan.`);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete task.');
    } finally {
      setBusyId(null);
    }
  }

  function handleQuickAiAsk(e: FormEvent) {
    e.preventDefault();
    onOpenAi({
      mode: 'chat',
      chapterId: firstActionableTask?.chapterId ?? weakChapters[0]?.chapterId ?? null,
      prompt: quickAiInput,
    });
    setQuickAiInput('');
  }

  const selectedSubjectChapters =
    bundle.subjects.find((s) => s.id === newTaskSubjectId)?.chapters ?? [];
  const todayAddSubjectChapters =
    bundle.subjects.find((s) => s.id === todayAddSubjectId)?.chapters ?? [];
  const editSubjectChapters =
    bundle.subjects.find((s) => s.id === editSubjectId)?.chapters ?? [];

  return (
    <div className="space-y-6">
      {/* Today view header with integrated Daily XP, Study Hours & Streak Saving tracker */}
      <header className="space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3.5">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              {subTab === 'today'
                ? `Today · ${formatDayShort(bundle.today)}`
                : subTab === 'planner'
                  ? 'Week planner'
                  : 'Revision calendar'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              What should I study now, and why?
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
            <ExamCountdownWidget exams={bundle.exams} onOpenExams={onOpenExams} />

            <div
              role="tablist"
              aria-label="Today views"
              className="inline-flex items-center gap-1 p-1 rounded-xl glass-card self-start sm:self-auto"
            >
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: 'planner', label: 'Week planner' },
                  { id: 'revisions', label: 'Revision calendar' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={subTab === t.id}
                  onClick={() => setSubTab(t.id)}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    subTab === t.id
                      ? 'btn-vibrant'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <DailyHeaderTracker
          todayXp={bundle.gamification.todayXp}
          dailyXpGoal={bundle.gamification.dailyXpGoal}
          totalXp={bundle.gamification.totalXp}
          level={bundle.gamification.level}
          levelName={bundle.gamification.levelName}
          studiedMinutesToday={todayStudiedMinutes}
          targetMinutesToday={todayTargetMinutes}
          streakDays={bundle.gamification.streakDays}
          streakFreezes={bundle.gamification.streakFreezes}
          streakAtRiskToday={bundle.gamification.streakAtRiskToday}
          activeFocusTitle={bundle.activeFocusSession?.chapterTitle ?? null}
          onStartFocus={() =>
            onStartFocus(firstActionableTask?.chapterId ?? weakChapters[0]?.chapterId ?? null)
          }
          onOpenSettings={onOpenExams}
        />
      </header>

      <StudyWidgetsStrip
        bundle={bundle}
        onStartFocus={onStartFocus}
        onOpenXpModal={(tab) => onOpenXpModal?.(tab)}
        onOpenSyllabus={() => onOpenSyllabus?.()}
        onOpenPractice={onOpenPractice}
        onOpenRevisions={() => setSubTab('revisions')}
      />

      {/* Quick AI Guru Bar — Personal Tuition Teacher */}
      <form
        onSubmit={handleQuickAiAsk}
        className="glass-card card-interactive animate-rise-in border-indigo-500/25 dark:border-indigo-500/30 rounded-2xl p-3.5 sm:p-4 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI Guru · Unlimited Personal Tuition Teacher</span>
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Send unlimited photos, handwritten notes &amp; PDFs · Two-way voice chat
          </span>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-sky-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </span>
            <input
              type="text"
              value={quickAiInput}
              onChange={(e) => setQuickAiInput(e.target.value)}
              placeholder="Ask AI Guru anything, attach unlimited images/PDFs, or talk hands-free…"
              aria-label="Ask AI Guru"
              className="flex-1 min-w-0 min-h-[40px] bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-xl btn-vibrant text-xs font-semibold"
            >
              Ask AI Guru
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenAi({
                  mode: 'quiz',
                  chapterId: firstActionableTask?.chapterId ?? weakChapters[0]?.chapterId ?? null,
                  quizMode: 'concept_check',
                })
              }
              className="min-h-[40px] px-3.5 rounded-xl glass-panel-muted text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-400 press-scale"
            >
              AI Quiz
            </button>
          </div>
        </div>
      </form>

      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-sm text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {bannerMsg && (
        <div role="status" className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-sm text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{bannerMsg}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-xs underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {bundle.latestPlanSummary?.calmNotice && (
        <div className="p-3.5 rounded-xl glass-card text-sm text-slate-900 dark:text-slate-100 flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <span className="font-semibold">Plan updated: </span>
            <span className="text-slate-600 dark:text-slate-300">{bundle.latestPlanSummary.calmNotice}</span>
          </div>
        </div>
      )}

      {/* Shortfall triage notice */}
      {bundle.latestPlanSummary && bundle.latestPlanSummary.shortfallMinutes > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                Workload exceeds this week’s capacity by{' '}
                <span className="tabular-nums">
                  {formatMinutesAsHours(bundle.latestPlanSummary.shortfallMinutes)}
                </span>
              </p>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                PREPZO never silently drops syllabus topics. Choose how you want to balance it:
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyId === 'replan'}
              onClick={() => handleReplan({ extraTodayMinutes: 45, preserveToday: false })}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/30 text-xs font-semibold text-slate-900 dark:text-white hover:bg-amber-500/10"
            >
              Add 0.75h (45m) today
            </button>
            <button
              type="button"
              disabled={busyId === 'replan'}
              onClick={() => handleReplan({ lowerTargets: true, preserveToday: false })}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/30 text-xs font-semibold text-slate-900 dark:text-white hover:bg-amber-500/10"
            >
              Trim blocks to 0.4h (25m)
            </button>
            <button
              type="button"
              disabled={busyId === 'replan'}
              onClick={() => handleReplan({ preserveToday: true })}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/30 text-xs font-semibold text-slate-900 dark:text-white hover:bg-amber-500/10"
            >
              Defer optional practice
            </button>
          </div>
        </div>
      )}

      {subTab === 'today' && (
        <>
          {/* Desktop 2-column Dashboard */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left column: Today's plan */}
            <section className="lg:col-span-7 glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Today’s plan
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {todayTasks.length} blocks · {formatMinutesAsHours(todayCompletedMinutes)} /{' '}
                    {formatMinutesAsHours(todayPlannedMinutes)} done
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={quickStudyMode}
                    data-testid="quick-study-toggle"
                    onClick={() => setQuickStudyMode((v) => !v)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                      quickStudyMode
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{quickStudyMode ? 'Quick study: On' : 'Quick study'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === 'shuffle'}
                    onClick={handleShuffleToday}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                  >
                    <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Shuffle plan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTodayAddTask((v) => !v)}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-indigo-500/35 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add custom task</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === 'replan'}
                    onClick={() => handleReplan({ preserveToday: false })}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Replan</span>
                  </button>
                  {!bundle.activeTimer && firstActionableTask && (
                    <button
                      type="button"
                      disabled={busyId === firstActionableTask.id}
                      onClick={() => handleStartOrStopTimer(firstActionableTask)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Start {firstActionableTask.plannedMinutes}m block</span>
                    </button>
                  )}
                </div>
              </div>

              {quickStudyMode && (
                <div
                  role="status"
                  className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Zap className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
                    <span>
                      Quick study mode active — tap <strong>Start timer</strong> on any block to run its exact countdown or 1-tap <strong>Mark done</strong>.
                    </span>
                  </span>
                  {firstActionableTask && bundle.activeTimer?.taskId !== firstActionableTask.id && (
                    <button
                      type="button"
                      disabled={busyId === firstActionableTask.id}
                      onClick={() => handleStartOrStopTimer(firstActionableTask)}
                      className="min-h-[34px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Start {firstActionableTask.plannedMinutes}m sprint</span>
                    </button>
                  )}
                </div>
              )}

              {activeTimerTask && activeCountdown && (
                <div
                  data-testid="today-active-countdown-card"
                  className="p-4 rounded-2xl bg-indigo-50/80 dark:bg-indigo-950/35 border border-indigo-500/35 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                        <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Live study countdown · {activeTimerTask.plannedMinutes}m block</span>
                      </div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">
                        {activeTimerTask.title}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        data-testid="today-active-countdown"
                        className="font-mono text-2xl font-bold tabular-nums text-indigo-600 dark:text-indigo-300"
                      >
                        {activeCountdown.formattedRemaining}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {activeCountdown.isFinished ? 'Time complete!' : `${activeCountdown.percentComplete}% elapsed`}
                      </div>
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-white/80 dark:bg-slate-900 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-500 ${
                        activeCountdown.isFinished ? 'bg-emerald-500' : 'bg-indigo-600 dark:bg-indigo-400'
                      }`}
                      style={{ width: `${activeCountdown.percentComplete}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === activeTimerTask.id}
                      onClick={() => handleStartOrStopTimer(activeTimerTask)}
                      className="min-h-[38px] px-3 rounded-xl border border-indigo-500/40 bg-white dark:bg-slate-900 text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5"
                    >
                      <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Pause timer</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === activeTimerTask.id}
                      onClick={() => handleFinishActiveBlock(activeTimerTask)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Finish &amp; mark done</span>
                    </button>
                    {activeTimerTask.chapterId && (
                      <button
                        type="button"
                        onClick={() => onStartFocus(activeTimerTask.chapterId, activeTimerTask.plannedMinutes)}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                      >
                        <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                        <span>Open Focus cockpit</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {showTodayAddTask && (
                <form
                  onSubmit={handleAddTodayCustomTask}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-indigo-500/25 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Add custom chapter task to Today
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTodayAddTask(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Subject
                      </label>
                      <select
                        value={todayAddSubjectId}
                        onChange={(e) => {
                          setTodayAddSubjectId(e.target.value);
                          setTodayAddChapterId('');
                        }}
                        className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-950"
                      >
                        {bundle.subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Chapter
                      </label>
                      <select
                        value={todayAddChapterId}
                        onChange={(e) => setTodayAddChapterId(e.target.value)}
                        className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-950"
                      >
                        <option value="">General subject block</option>
                        {todayAddSubjectChapters.map((c) => (
                          <option key={c.id} value={c.id}>
                            Ch. {c.chapterNumber}: {c.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Task title
                      </label>
                      <input
                        type="text"
                        required
                        value={todayAddTitle}
                        onChange={(e) => setTodayAddTitle(e.target.value)}
                        placeholder="e.g. Solve 15 Trigonometry identities PYQs"
                        className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        Mode
                      </label>
                      <select
                        value={todayAddCategory}
                        onChange={(e) => setTodayAddCategory(e.target.value)}
                        className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-950"
                      >
                        <option value="learn">Learn</option>
                        <option value="concept_check">Concept check</option>
                        <option value="practice">Practice</option>
                        <option value="revision">Revision</option>
                        <option value="chapter_test">Chapter test</option>
                        <option value="repair">Repair</option>
                        <option value="mock_paper">Sample paper</option>
                        <option value="mistake_review">Mistake review</option>
                      </select>
                    </div>
                    <div className="flex gap-2 items-end">
                      <div className="w-20">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Hours
                        </label>
                        <input
                          type="number"
                          min={0.25}
                          max={3}
                          step={0.25}
                          value={todayAddHours}
                          onChange={(e) => setTodayAddHours(e.target.value)}
                          className="w-full min-h-[40px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={busyId === 'add-today-task'}
                        className="flex-1 min-h-[40px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {todayTasks.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    No blocks scheduled for today yet (or today has 0.0h target).
                  </p>
                  <button
                    type="button"
                    onClick={() => handleReplan({ preserveToday: false })}
                    className="min-h-[44px] px-4 py-2 rounded-xl btn-vibrant text-xs font-semibold"
                  >
                    Generate today’s plan
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800" data-testid="today-task-list">
                  {todayTasks.map((task) => {
                    const isTimerActive = bundle.activeTimer?.taskId === task.id;
                    const isEditing = editingTaskId === task.id;
                    const taskCountdown = isTimerActive && activeCountdown
                      ? activeCountdown
                      : computeTaskCountdown({
                          plannedMinutes: task.plannedMinutes,
                          elapsedSeconds: 0,
                          priorActualMinutes: task.actualMinutes,
                        });
                    return (
                      <li key={task.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {task.subjectName}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatDurationCompact(task.plannedMinutes)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <TaskStatusIndicator status={task.status} />
                              {isTimerActive && (
                                <span
                                  data-testid={`task-countdown-${task.id}`}
                                  className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400 font-semibold"
                                >
                                  {taskCountdown.formattedRemaining} left
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => task.chapterId && onOpenChapter(task.chapterId)}
                              className="text-left text-base font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400"
                            >
                              {task.title}
                            </button>
                            {!quickStudyMode && (
                              <p className="text-xs text-slate-600 dark:text-slate-400">{task.reasonText}</p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                          {task.status !== 'done' && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === task.id}
                                onClick={() => handleStartOrStopTimer(task)}
                                data-testid={`start-timer-${task.id}`}
                                className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                                  isTimerActive
                                    ? 'bg-indigo-600 text-white hover:bg-indigo-500'
                                    : 'bg-indigo-600/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/35 hover:bg-indigo-600/20'
                                }`}
                              >
                                {isTimerActive ? (
                                  <>
                                    <Pause className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span className="font-mono tabular-nums">
                                      Pause ({taskCountdown.formattedRemaining})
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Timer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span>Start {task.plannedMinutes}m timer</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === task.id}
                                onClick={() => handleFinishActiveBlock(task)}
                                className="min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-emerald-500/35 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 inline-flex items-center justify-center gap-1 whitespace-nowrap"
                              >
                                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Mark done</span>
                              </button>
                              {!quickStudyMode && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyId === task.id}
                                    onClick={() => handleTaskStatus(task, 'partly_done')}
                                    className="min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center whitespace-nowrap"
                                  >
                                    Partly done
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyId === task.id}
                                    onClick={() => handleTaskStatus(task, 'skipped')}
                                    className="min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 inline-flex items-center justify-center gap-1 whitespace-nowrap"
                                  >
                                    <SkipForward className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span>Skip</span>
                                  </button>
                                </>
                              )}
                            </>
                          )}
                          {task.chapterId && (
                            <>
                              <button
                                type="button"
                                onClick={() => onStartFocus(task.chapterId, task.plannedMinutes)}
                                className="min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
                              >
                                <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                                <span>Focus</span>
                              </button>
                              {!quickStudyMode && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenAi({
                                      mode: 'chat',
                                      chapterId: task.chapterId,
                                      prompt: `Help me prepare for "${task.title}"`,
                                    })
                                  }
                                  className="min-h-[44px] px-3 py-1.5 rounded-xl border border-indigo-500/30 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 inline-flex items-center justify-center gap-1"
                                >
                                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Ask AI</span>
                                </button>
                              )}
                            </>
                          )}
                          {!quickStudyMode && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === task.id}
                                onClick={() => (isEditing ? setEditingTaskId(null) : startEditingTask(task))}
                                className="min-h-[44px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1 whitespace-nowrap"
                              >
                                <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>{isEditing ? 'Close' : 'Replace'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === task.id}
                                onClick={() => handleDeleteTask(task)}
                                aria-label={`Delete task ${task.title}`}
                                className="min-h-[44px] px-2.5 rounded-xl border border-rose-500/25 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center justify-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span className="sm:hidden">Delete</span>
                              </button>
                            </>
                          )}
                        </div>

                        {isEditing && (
                          <form
                            onSubmit={(e) => handleSaveEditTask(e, task.id)}
                            className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-2.5"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                                  Replace Subject
                                </label>
                                <select
                                  value={editSubjectId}
                                  onChange={(e) => {
                                    setEditSubjectId(e.target.value);
                                    setEditChapterId('');
                                  }}
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-950"
                                >
                                  {bundle.subjects.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                                  Chapter
                                </label>
                                <select
                                  value={editChapterId}
                                  onChange={(e) => setEditChapterId(e.target.value)}
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-950"
                                >
                                  <option value="">General subject block</option>
                                  {editSubjectChapters.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      Ch. {c.chapterNumber}: {c.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                                  Task Title
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={editTitle}
                                  onChange={(e) => setEditTitle(e.target.value)}
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                                  Category
                                </label>
                                <select
                                  value={editCategory}
                                  onChange={(e) => setEditCategory(e.target.value)}
                                  className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-950"
                                >
                                  <option value="learn">Learn</option>
                                  <option value="concept_check">Concept check</option>
                                  <option value="practice">Practice</option>
                                  <option value="revision">Revision</option>
                                  <option value="chapter_test">Chapter test</option>
                                  <option value="repair">Repair</option>
                                  <option value="mock_paper">Sample paper</option>
                                  <option value="mistake_review">Mistake review</option>
                                </select>
                              </div>
                              <div className="flex gap-1.5 items-end">
                                <input
                                  type="number"
                                  min={0.25}
                                  max={3}
                                  step={0.25}
                                  aria-label="Planned hours"
                                  value={editHours}
                                  onChange={(e) => setEditHours(e.target.value)}
                                  className="w-16 min-h-[38px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                                />
                                <button
                                  type="submit"
                                  disabled={busyId === task.id}
                                  className="flex-1 min-h-[38px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          </form>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Right column: Revisions, Weak chapters, Study Goals, Open Mistakes */}
            <div className="lg:col-span-5 space-y-6">
              {/* Due revisions */}
              <section className="glass-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Due revisions ({dueRevisions.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSubTab('revisions')}
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[40px] px-1"
                  >
                    View calendar
                  </button>
                </div>

                {dueRevisions.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Nothing due today. You can revise early or adjust dates in any chapter roadmap.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {dueRevisions.slice(0, 4).map((ch) => (
                      <li key={ch.chapterId} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {ch.title}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {ch.subjectName} · Step {ch.revision.currentStep + 1} ·{' '}
                            {ch.revision.intervalDays}d interval
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setRecallChapter(ch);
                            setRecallDifficulty(ch.difficulty);
                          }}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-xs font-semibold hover:bg-indigo-500/25 shrink-0"
                        >
                          Log recall
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Active Study Goals */}
              <section className="glass-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Target className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    <span>Active study goals ({activeGoals.length})</span>
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenCompete}
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[36px]"
                  >
                    Manage goals
                  </button>
                </div>
                {activeGoals.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No active study goals yet. Set target hours in the Compete tab.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {activeGoals.slice(0, 3).map((g) => {
                      const pct = Math.min(
                        100,
                        Math.round((g.completedHours / Math.max(0.5, g.targetHours)) * 100)
                      );
                      return (
                        <li key={g.id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {g.title}
                            </span>
                            <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
                              {g.completedHours.toFixed(1)}h / {g.targetHours.toFixed(1)}h
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 dark:bg-indigo-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Open Mistakes visible on Dashboard */}
              <section className="glass-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Open mistakes ({openMistakes.length})
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenPractice}
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[36px]"
                  >
                    Mistake journal
                  </button>
                </div>
                {openMistakes.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Zero open mistakes blocking Mastery right now.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {openMistakes.slice(0, 3).map((m) => (
                      <li key={m.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {m.chapterTitle}
                            </span>
                            {(m.isUnsolved || m.category === 'unsolved') && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-bold shrink-0">
                                Unsolved
                              </span>
                            )}
                          </div>
                          <span className="text-amber-700 dark:text-amber-400 font-mono tabular-nums shrink-0">
                            {m.distinctCorrectDays}/2 days
                          </span>
                        </div>
                        <div className="flex items-start gap-2.5">
                          {m.imageDataUrl && (
                            <button
                              type="button"
                              onClick={() => setZoomedMistakeImg(m.imageDataUrl)}
                              className="shrink-0 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:ring-2 hover:ring-indigo-500"
                              aria-label="Inspect uploaded mistake photo"
                            >
                              <img
                                src={m.imageDataUrl}
                                alt="Mistake photo thumbnail"
                                className="w-12 h-12 object-cover"
                              />
                            </button>
                          )}
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 flex-1">
                            {m.promptSummary}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Syllabus Remaining Tracker */}
              <section className="glass-card rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    <span>Syllabus remaining</span>
                  </h2>
                  <span className="font-mono text-xs font-bold tabular-nums text-amber-600 dark:text-amber-400">
                    {bundle.syllabusProgress.overallRemainingPercent}% left
                  </span>
                </div>
                <div className="space-y-2.5">
                  {bundle.syllabusProgress.bySubject.map((sub) => (
                    <div key={sub.subjectId} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {sub.subjectName}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {sub.completionPercent}% done · {sub.remainingPercent}% left
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 dark:bg-indigo-500"
                          style={{ width: `${sub.completionPercent}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Weakest board chapters */}
              <section className="glass-card rounded-2xl p-5 space-y-3">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Weakest board chapters
                </h2>
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {weakChapters.map((ch) => (
                    <li key={ch.chapterId} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenChapter(ch.chapterId)}
                          className="text-sm font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 text-left truncate block max-w-full"
                        >
                          {ch.title}
                        </button>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{ch.subjectName}</span>
                          <span aria-hidden="true">·</span>
                          <ChapterStateIndicator state={ch.state} repairFlag={ch.repairFlag} />
                        </div>
                      </div>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                        {ch.mastery.hasEnoughEvidence
                          ? `${ch.mastery.score}/100`
                          : ch.mastery.evidenceLevel === 'None'
                            ? 'Not enough evidence'
                            : 'Thin'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </>
      )}

      {subTab === 'planner' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {weekDates.map((dateStr) => (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedPlannerDay(dateStr)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                    selectedPlannerDay === dateStr
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {formatDayShort(dateStr)}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowAddTask((v) => !v)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add pinned task</span>
            </button>
          </div>

          {showAddTask && (
            <form
              onSubmit={handleAddTask}
              className="glass-card rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Day</label>
                <select
                  value={newTaskDate}
                  onChange={(e) => setNewTaskDate(e.target.value)}
                  className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  {weekDates.map((d) => (
                    <option key={d} value={d}>
                      {formatDayShort(d)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
                <select
                  value={newTaskSubjectId}
                  onChange={(e) => {
                    setNewTaskSubjectId(e.target.value);
                    setNewTaskChapterId('');
                  }}
                  className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  {bundle.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Chapter</label>
                <select
                  value={newTaskChapterId}
                  onChange={(e) => setNewTaskChapterId(e.target.value)}
                  className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  <option value="">General subject block</option>
                  {selectedSubjectChapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Task title</label>
                <input
                  type="text"
                  required
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="e.g. Solve 20 PYQs"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div className="flex gap-2 items-end">
                <div className="w-24">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Hours</label>
                  <input
                    type="number"
                    min={0.25}
                    max={2}
                    step={0.25}
                    aria-label="Planned hours"
                    value={newTaskHours}
                    onChange={(e) => setNewTaskHours(e.target.value)}
                    className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyId === 'add-task'}
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          {/* Day columns on desktop / selected day on phone */}
          <div className="grid grid-cols-1 lg:grid-cols-7 gap-3">
            {weekDates.map((dateStr) => {
              const dayTasks = bundle.tasks.filter((t) => t.date === dateStr);
              const daySummary = bundle.latestPlanSummary?.daySummaries?.find(
                (s) => s.date === dateStr
              );
              const scheduledMins = dayTasks.reduce((a, t) => a + t.plannedMinutes, 0);
              const capMins = daySummary?.capacityMinutes ?? 102;
              const hiddenOnMobile = selectedPlannerDay !== dateStr;

              return (
                <div
                  key={dateStr}
                  className={`glass-card rounded-2xl p-3.5 space-y-3 ${
                    hiddenOnMobile ? 'hidden lg:block' : 'block'
                  }`}
                >
                  <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {formatDayShort(dateStr)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {formatMinutesAsHours(scheduledMins)} / {formatMinutesAsHours(capMins)}
                      {daySummary?.isLightHalfDay ? ' · Light' : ''}
                    </div>
                  </div>

                  {dayTasks.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3">Free / light day</p>
                  ) : (
                    <div className="space-y-2.5">
                      {dayTasks.map((t) => (
                        <div
                          key={t.id}
                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {t.subjectName}
                            </span>
                            <span className="font-mono tabular-nums shrink-0">
                              {formatMinutesAsHours(t.plannedMinutes)}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-900 dark:text-white leading-snug">
                            {t.title}
                          </div>
                          {t.isPinned && (
                            <div className="inline-flex items-center gap-1 text-[11px] text-violet-600 dark:text-violet-400">
                              <Pin className="w-3 h-3" aria-hidden="true" />
                              <span>Pinned</span>
                            </div>
                          )}
                          {t.needsStudentChoice && (
                            <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                              Moved 2+ times — split or complete today
                            </div>
                          )}
                          {t.status !== 'done' && (
                            <select
                              aria-label={`Move ${t.title} to day`}
                              value={t.date}
                              onChange={(e) => handleMoveTask(t, e.target.value)}
                              className="w-full min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] bg-white dark:bg-slate-950"
                            >
                              {weekDates.map((wd) => (
                                <option key={wd} value={wd}>
                                  {wd === t.date ? `Stay ${formatDayShort(wd)}` : `Move → ${formatDayShort(wd)}`}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {subTab === 'revisions' && (
        <section className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Spaced revision schedule
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Intervals start at 1, 3, 7, 14, and 30 days (half-life 21d). Click any chapter in
                Syllabus to edit its next revision date.
              </p>
            </div>
            <Calendar className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-semibold">Chapter</th>
                  <th className="py-2.5 px-3 font-semibold">Subject</th>
                  <th className="py-2.5 px-3 font-semibold">Next due</th>
                  <th className="py-2.5 px-3 font-semibold">Interval</th>
                  <th className="py-2.5 px-3 font-semibold">Last 21-day slot</th>
                  <th className="py-2.5 pl-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {bundle.chapters
                  .filter((c) => c.assessmentScope === 'board_examined')
                  .sort((a, b) => a.revision.nextDueDate.localeCompare(b.revision.nextDueDate))
                  .map((ch) => (
                    <tr key={ch.chapterId} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <td className="py-3 pr-4">
                        <button
                          type="button"
                          onClick={() => onOpenChapter(ch.chapterId)}
                          className="font-medium text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 text-left"
                        >
                          {ch.title}
                        </button>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">{ch.subjectName}</td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs">
                        {ch.revision.nextDueDate}{' '}
                        {ch.revision.isDue && (
                          <span className="text-amber-600 dark:text-amber-400 font-sans font-semibold ml-1">Due</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs">
                        {ch.revision.intervalDays}d (step {ch.revision.currentStep + 1})
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {ch.revision.reserveFinalDate ?? 'Reserved on first review'}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setRecallChapter(ch);
                            setRecallDifficulty(ch.difficulty);
                          }}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg border border-indigo-500/30 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 whitespace-nowrap"
                        >
                          {ch.revision.isDue ? 'Log due recall' : 'Revise early'}
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Recall logging modal */}
      {recallChapter && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recall-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md glass-card rounded-2xl p-6 space-y-4 shadow-2xl">
            <h2 id="recall-modal-title" className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Log recall · {recallChapter.title}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {recallChapter.revision.isDue
                ? 'Logging your scheduled due revision.'
                : 'Early manual revision — counts toward your spaced interval.'}
            </p>
            <form onSubmit={handleSubmitRecall} className="space-y-4">
              <div>
                <label htmlFor="recall-score" className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1">
                  Recall accuracy ({recallPercent}%)
                </label>
                <input
                  id="recall-score"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={recallPercent}
                  onChange={(e) => setRecallPercent(e.target.value)}
                  className="w-full accent-indigo-600"
                />
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>0% (Restart &amp; repair)</span>
                  <span>60% (Advance)</span>
                  <span>85%+ (×1.2)</span>
                </div>
              </div>
              <div>
                <span className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5">
                  Perceived difficulty
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(['easy', 'medium', 'hard'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setRecallDifficulty(d)}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold capitalize ${
                        recallDifficulty === d
                          ? 'border-indigo-600 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRecallChapter(null)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === recallChapter.chapterId}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
                >
                  Save recall
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Zoomed open mistake photo lightbox */}
      {zoomedMistakeImg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Question image preview"
          onClick={() => setZoomedMistakeImg(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-700 shadow-2xl space-y-2"
          >
            <img
              src={zoomedMistakeImg}
              alt="Question preview"
              className="w-full max-h-[78vh] object-contain rounded-xl bg-slate-950"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setZoomedMistakeImg(null)}
                className="min-h-[40px] px-4 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
