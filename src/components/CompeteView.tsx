import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  Award,
  Check,
  CheckCircle2,
  Flame,
  Gift,
  HelpCircle,
  ImagePlus,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Users,
  ZoomIn,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { processUploadedImageFile } from '../lib/imageUpload';
import type { DashboardBundle } from '../types/app';
import type { AiDrawerTriggerOptions } from './AstraAiDrawer';
import { RichMathText } from './MathText';
import { shouldCelebrateGoalCompletion } from '../engine/celebrationHelpers';

interface CompeteViewProps {
  bundle: DashboardBundle;
  onRefresh: () => Promise<void>;
  onOpenChapter: (chapterId: string) => void;
  onOpenAi: (opts: AiDrawerTriggerOptions) => void;
  onCelebrate?: (title: string, subtitle?: string) => void;
}

export function CompeteView({
  bundle,
  onRefresh,
  onOpenChapter,
  onOpenAi,
  onCelebrate,
}: CompeteViewProps) {
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState<string>(bundle.subjects[0]?.id || 'subj-math');
  const [chapterId, setChapterId] = useState<string>('');
  const [targetHours, setTargetHours] = useState('2.5');
  const [dueDate, setDueDate] = useState(bundle.today);
  const [priority, setPriority] = useState<'high' | 'normal'>('high');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Community Doubt & Answer Exchange state
  const [peerFilter, setPeerFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [qSubjectId, setQSubjectId] = useState<string>(bundle.subjects[0]?.id || 'subj-math');
  const [qChapterId, setQChapterId] = useState<string>('');
  const [qTitle, setQTitle] = useState('');
  const [qBody, setQBody] = useState('');
  const [qImageDataUrl, setQImageDataUrl] = useState<string | null>(null);
  const [qImageError, setQImageError] = useState<string | null>(null);
  const [replyBodies, setReplyBodies] = useState<Record<string, string>>({});
  const [replyImages, setReplyImages] = useState<Record<string, string | null>>({});
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);

  const subjectChapters = bundle.subjects.find((s) => s.id === subjectId)?.chapters ?? [];
  const questionChapters = bundle.subjects.find((s) => s.id === qSubjectId)?.chapters ?? [];
  const filteredQuestions = useMemo(() => {
    return (bundle.competition.peerQuestions || []).filter((q) => {
      if (peerFilter === 'open') return !q.isResolved;
      if (peerFilter === 'resolved') return q.isResolved;
      return true;
    });
  }, [bundle.competition.peerQuestions, peerFilter]);

  async function handleCreateGoal(e: FormEvent) {
    e.preventDefault();
    setBusyId('create-goal');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiRequest('/api/goals', {
        method: 'POST',
        body: {
          title,
          subjectId: subjectId || null,
          chapterId: chapterId || null,
          targetHours: Number(targetHours) || 2,
          dueDate,
          priority,
        },
      });
      setTitle('');
      setStatusMsg('Study goal added in hours.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add study goal.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddGoalHours(goalId: string, addHours: number) {
    setBusyId(goalId);
    setErrorMsg(null);
    const goal = bundle.studyGoals.find((g) => g.id === goalId);
    try {
      await apiRequest(`/api/goals/${goalId}`, {
        method: 'PATCH',
        body: { addHours },
      });
      if (
        goal &&
        shouldCelebrateGoalCompletion({
          priority: goal.priority,
          prevStatus: goal.status,
          nextStatus:
            goal.completedHours + addHours >= goal.targetHours ? 'completed' : 'active',
        })
      ) {
        onCelebrate?.('High-priority study goal completed!', goal.title);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not log hours.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCompleteGoal(goalId: string) {
    setBusyId(goalId);
    const goal = bundle.studyGoals.find((g) => g.id === goalId);
    try {
      await apiRequest(`/api/goals/${goalId}`, {
        method: 'PATCH',
        body: { status: 'completed' },
      });
      if (
        goal &&
        shouldCelebrateGoalCompletion({
          priority: goal.priority,
          prevStatus: goal.status,
          nextStatus: 'completed',
        })
      ) {
        onCelebrate?.('High-priority study goal completed!', goal.title);
      }
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteGoal(goalId: string) {
    setBusyId(goalId);
    try {
      await apiRequest(`/api/goals/${goalId}`, { method: 'DELETE' });
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleLeaderboardOptIn() {
    setBusyId('opt-in');
    try {
      await apiRequest('/api/competition/opt-in', {
        method: 'PATCH',
        body: { optIn: !bundle.competition.optIn },
      });
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuestionImageChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQImageError(null);
    try {
      const processed = await processUploadedImageFile(file);
      setQImageDataUrl(processed.dataUrl);
    } catch (err) {
      setQImageError(err instanceof Error ? err.message : 'Could not load image.');
    }
  }

  async function handleReplyImageChange(questionId: string, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const processed = await processUploadedImageFile(file);
      setReplyImages((prev) => ({ ...prev, [questionId]: processed.dataUrl }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load answer photo.');
    }
  }

  async function handleCreatePeerQuestion(e: FormEvent) {
    e.preventDefault();
    setBusyId('create-peer-q');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiRequest('/api/compete/questions', {
        method: 'POST',
        body: {
          subjectId: qSubjectId,
          chapterId: qChapterId || null,
          title: qTitle.trim(),
          body: qBody.trim(),
          imageDataUrl: qImageDataUrl,
        },
      });
      setQTitle('');
      setQBody('');
      setQImageDataUrl(null);
      setStatusMsg('Question posted to the PREPZO Community Exchange.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not post question.');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePostPeerAnswer(e: FormEvent, questionId: string) {
    e.preventDefault();
    const body = (replyBodies[questionId] || '').trim();
    if (body.length < 2) return;
    setBusyId(`answer-${questionId}`);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{ xpEarned?: number }>(
        `/api/compete/questions/${questionId}/answers`,
        {
          method: 'POST',
          body: {
            body,
            imageDataUrl: replyImages[questionId] || null,
          },
        }
      );
      setReplyBodies((prev) => ({ ...prev, [questionId]: '' }));
      setReplyImages((prev) => ({ ...prev, [questionId]: null }));
      setStatusMsg(
        res.xpEarned
          ? `Answer posted! +${res.xpEarned} XP earned for helping a peer!`
          : 'Answer posted to thread.'
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not post answer.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleResolvePeerQuestion(questionId: string, acceptedAnswerId?: string) {
    setBusyId(`resolve-${questionId}`);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/compete/questions/${questionId}/resolve`, {
        method: 'PATCH',
        body: acceptedAnswerId ? { acceptedAnswerId } : {},
      });
      setStatusMsg('Doubt marked as resolved.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not resolve doubt.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeletePeerQuestion(questionId: string) {
    setBusyId(`delete-${questionId}`);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/compete/questions/${questionId}`, { method: 'DELETE' });
      setStatusMsg('Question removed from Community Exchange.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete question.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Study Goals, Leaderboard &amp; Competition
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Track your study goals in hours, compare honest progress on the cohort leaderboard, and
            inspect what chapters peers are tackling.
          </p>
        </div>

        <button
          type="button"
          disabled={busyId === 'opt-in'}
          onClick={handleToggleLeaderboardOptIn}
          className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
            bundle.competition.optIn
              ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Users className="w-4 h-4" aria-hidden="true" />
          <span>
            {bundle.competition.optIn ? 'Leaderboard visibility: On' : 'Leaderboard visibility: Hidden'}
          </span>
        </button>
      </div>

      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-sm text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div role="status" className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-sm text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Top 3 PREPZO Season Prizes & Your XP / Streak Standing */}
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Gift className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Top 3 PREPZO Season Prizes &amp; Extensive Gifts
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Stay consistent with Master Focus sprints, topic checklists, and daily streaks to finish in the Top 3.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
              <Flame className="w-4 h-4" aria-hidden="true" />
              {bundle.gamification.streakDays}d streak
            </span>
            <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
              {bundle.gamification.totalXp} XP · {bundle.gamification.levelName}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {bundle.competition.seasonPrizes.map((prize) => (
            <div
              key={prize.rank}
              className={`rounded-2xl p-4 border space-y-2.5 ${
                prize.rank === 1
                  ? 'border-amber-500/45 bg-amber-50/50 dark:bg-amber-950/20'
                  : prize.rank === 2
                    ? 'border-indigo-500/35 bg-indigo-50/40 dark:bg-indigo-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                  {prize.tierLabel}
                </span>
                <Award
                  className={`w-4 h-4 ${
                    prize.rank === 1
                      ? 'text-amber-500'
                      : prize.rank === 2
                        ? 'text-slate-400'
                        : 'text-amber-700'
                  }`}
                  aria-hidden="true"
                />
              </div>
              <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                {prize.prizeTitle}
              </div>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {prize.items.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <span className="text-indigo-500 mt-0.5" aria-hidden="true">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Study Goals Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Target className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Your Study Goals ({bundle.studyGoals.length})
              </h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">Measured in hours</span>
          </div>

          {bundle.studyGoals.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
              No study goals yet. Add your first chapter hour target on the right.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {bundle.studyGoals.map((g) => {
                const pct = Math.min(100, Math.round((g.completedHours / Math.max(0.5, g.targetHours)) * 100));
                const subjName = bundle.subjects.find((s) => s.id === g.subjectId)?.name;
                return (
                  <li key={g.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-semibold ${
                              g.status === 'completed'
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {g.title}
                          </span>
                          {g.priority === 'high' && (
                            <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                              · High priority
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {subjName ? `${subjName} · ` : ''}Due {g.dueDate} ·{' '}
                          <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                            {g.completedHours.toFixed(1)}h / {g.targetHours.toFixed(1)}h
                          </span>{' '}
                          ({pct}%)
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {g.status !== 'completed' && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === g.id}
                              onClick={() => handleAddGoalHours(g.id, 0.5)}
                              className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 tabular-nums"
                            >
                              +0.5h
                            </button>
                            <button
                              type="button"
                              disabled={busyId === g.id}
                              onClick={() => handleAddGoalHours(g.id, 1.0)}
                              className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 tabular-nums"
                            >
                              +1.0h
                            </button>
                            <button
                              type="button"
                              disabled={busyId === g.id}
                              onClick={() => handleCompleteGoal(g.id)}
                              aria-label={`Mark ${g.title} completed`}
                              className="min-h-[38px] px-2.5 rounded-lg border border-emerald-500/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Done</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busyId === g.id}
                          onClick={() => handleDeleteGoal(g.id)}
                          aria-label={`Delete goal ${g.title}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          g.status === 'completed' ? 'bg-emerald-500' : 'bg-indigo-600 dark:bg-indigo-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Create Goal Form */}
        <form
          onSubmit={handleCreateGoal}
          className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
        >
          <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <Plus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Add study goal
            </h2>
          </div>

          <div>
            <label htmlFor="goal-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Goal title
            </label>
            <input
              id="goal-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Complete Nationalism in India PYQs"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="goal-subject" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subject
              </label>
              <select
                id="goal-subject"
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setChapterId('');
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              >
                {bundle.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="goal-chapter" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Chapter (optional)
              </label>
              <select
                id="goal-chapter"
                value={chapterId}
                onChange={(e) => setChapterId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="">All chapters</option>
                {subjectChapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    Ch. {c.chapterNumber}: {c.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="goal-hours" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target hours
              </label>
              <input
                id="goal-hours"
                type="number"
                min={0.5}
                max={100}
                step={0.5}
                required
                value={targetHours}
                onChange={(e) => setTargetHours(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="goal-due" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Due date
              </label>
              <input
                id="goal-due"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="goal-priority" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Priority
            </label>
            <select
              id="goal-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'high' | 'normal')}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="high">High priority (confetti celebration on completion)</option>
              <option value="normal">Normal priority</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={busyId === 'create-goal'}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors"
          >
            {busyId === 'create-goal' ? 'Saving goal…' : 'Create study goal'}
          </button>
        </form>
      </div>

      {/* Leaderboard & Live Peer Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Leaderboard */}
        <section className="lg:col-span-7 min-w-0 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-500" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                CBSE Class 10 Cohort Leaderboard
              </h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Ranked by verified study hours &amp; mastery
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-2 font-semibold whitespace-nowrap">#</th>
                  <th className="py-2.5 px-2 font-semibold">Student</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Streak</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">XP</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Hrs</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Ch</th>
                  <th className="py-2.5 pl-2 text-right font-semibold whitespace-nowrap">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {bundle.competition.leaderboard.map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row.isCurrentUser
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                    }
                  >
                    <td className="py-3 pr-2 font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.rank === 1 ? (
                        <Award className="w-4 h-4 text-amber-500 inline" aria-label="Rank 1" />
                      ) : (
                        row.rank
                      )}
                    </td>
                    <td className="py-3 px-2 max-w-[195px]">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0"
                          style={{ backgroundColor: row.avatarColor }}
                        >
                          {row.nickname.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {row.nickname}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {row.focusNote}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-2 font-mono tabular-nums text-xs text-amber-600 dark:text-amber-400 font-semibold whitespace-nowrap">
                      {row.streakDays}d
                    </td>
                    <td className="py-3 px-2 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {row.xp}
                    </td>
                    <td className="py-3 px-2 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {row.studyHours.toFixed(1)}h
                    </td>
                    <td className="py-3 px-2 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {row.chaptersStarted}
                    </td>
                    <td className="py-3 pl-2 text-right font-mono font-bold tabular-nums text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                      {row.score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Live Peer Activity Feed */}
        <section className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Who is studying what
              </h2>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenAi({
                  mode: 'quiz',
                  chapterId: 'ch-sst-2',
                  quizMode: 'question_accuracy',
                })
              }
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>5-Q AI Challenge</span>
            </button>
          </div>

          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {bundle.competition.activityFeed.map((act) => (
              <li key={act.id} className="py-3.5 first:pt-1 last:pb-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-6 h-6 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                      style={{ backgroundColor: act.avatarColor }}
                    >
                      {act.actorName.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {act.actorName}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      · {act.subjectName}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                    +{act.pointsEarned} pts
                  </span>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-200">
                  {act.actionSummary}{' '}
                  {act.chapterId && !act.actionSummary.includes(act.chapterTitle) ? (
                    <button
                      type="button"
                      onClick={() => onOpenChapter(act.chapterId!)}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      {act.chapterTitle}
                    </button>
                  ) : act.chapterId ? (
                    <button
                      type="button"
                      onClick={() => onOpenChapter(act.chapterId!)}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline ml-1"
                    >
                      Open →
                    </button>
                  ) : null}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    {act.evidenceStatus}
                  </span>
                  <span>{act.remainingHint}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Community Doubt & Answer Exchange */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Community Doubt &amp; Answer Exchange
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload a photo or ask any CBSE Class 10 question — peers who answer earn +15 XP.
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Needs answer' },
                { id: 'resolved', label: 'Resolved' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setPeerFilter(f.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                  peerFilter === f.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Doubt Composer */}
          <form
            onSubmit={handleCreatePeerQuestion}
            className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <Plus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Ask the community
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subject
                </label>
                <select
                  value={qSubjectId}
                  onChange={(e) => {
                    setQSubjectId(e.target.value);
                    setQChapterId('');
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {bundle.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Chapter (optional)
                </label>
                <select
                  value={qChapterId}
                  onChange={(e) => setQChapterId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="">General subject doubt</option>
                  {questionChapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      Ch. {c.chapterNumber}: {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Doubt headline
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={qTitle}
                onChange={(e) => setQTitle(e.target.value)}
                placeholder="e.g. Stuck proving (tan θ + sec θ - 1) identity"
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Question details
              </label>
              <textarea
                rows={3}
                required
                minLength={4}
                value={qBody}
                onChange={(e) => setQBody(e.target.value)}
                placeholder="Describe where you got stuck or share the exact equation…"
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>{qImageDataUrl ? 'Replace photo' : 'Attach question photo'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleQuestionImageChange}
                    className="sr-only"
                  />
                </label>
                {qImageDataUrl && (
                  <button
                    type="button"
                    onClick={() => setQImageDataUrl(null)}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                  >
                    Remove photo
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Crop tightly around the question in bright light so peers can read all numbers cleanly.
              </p>
              {qImageError && (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {qImageError}
                </p>
              )}
              {qImageDataUrl && (
                <img
                  src={qImageDataUrl}
                  alt="Attached doubt preview"
                  className="max-h-36 rounded-xl border border-slate-200 dark:border-slate-700 object-contain bg-slate-100 dark:bg-slate-950"
                />
              )}
            </div>

            <button
              type="submit"
              disabled={busyId === 'create-peer-q'}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
            >
              {busyId === 'create-peer-q' ? 'Posting doubt…' : 'Post doubt to community'}
            </button>
          </form>

          {/* Community Question Threads */}
          <div className="lg:col-span-7 space-y-4">
            {filteredQuestions.length === 0 ? (
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No doubts match this filter right now. Post a question or switch tabs above.
              </div>
            ) : (
              filteredQuestions.map((q) => (
                <article
                  key={q.id}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: q.avatarColor }}
                      >
                        {q.authorName.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {q.authorName} {q.isMine ? '(You)' : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {q.subjectName}
                          {q.chapterTitle ? ` · ${q.chapterTitle}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          q.isResolved
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {q.isResolved ? 'Resolved' : 'Needs answer'}
                      </span>
                      {q.isMine && !q.isResolved && (
                        <button
                          type="button"
                          disabled={busyId === `resolve-${q.id}`}
                          onClick={() => handleResolvePeerQuestion(q.id)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-emerald-500/35 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                        >
                          Mark resolved
                        </button>
                      )}
                      {q.isMine && (
                        <button
                          type="button"
                          disabled={busyId === `delete-${q.id}`}
                          onClick={() => handleDeletePeerQuestion(q.id)}
                          aria-label={`Delete doubt ${q.title}`}
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      <RichMathText text={q.title} />
                    </h3>
                    <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      <RichMathText text={q.body} />
                    </div>
                    {q.imageDataUrl && (
                      <button
                        type="button"
                        onClick={() => setZoomedImageUrl(q.imageDataUrl)}
                        className="relative inline-block rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 hover:ring-2 hover:ring-indigo-500"
                      >
                        <img
                          src={q.imageDataUrl}
                          alt="Community question photo"
                          className="max-h-44 w-auto object-contain bg-slate-100 dark:bg-slate-950"
                        />
                        <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-semibold inline-flex items-center gap-1">
                          <ZoomIn className="w-3 h-3" aria-hidden="true" />
                          Zoom
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Existing Answers */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      <span>{q.answers.length} {q.answers.length === 1 ? 'Answer' : 'Answers'}</span>
                    </div>

                    {q.answers.map((ans) => (
                      <div
                        key={ans.id}
                        className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                          ans.isAccepted
                            ? 'border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/25'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-5 h-5 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                              style={{ backgroundColor: ans.avatarColor }}
                            >
                              {ans.authorName.slice(0, 1).toUpperCase()}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {ans.authorName}
                            </span>
                            {ans.isAccepted && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                <Check className="w-3 h-3" aria-hidden="true" />
                                Accepted solution
                              </span>
                            )}
                          </div>
                          {q.isMine && !q.isResolved && (
                            <button
                              type="button"
                              disabled={busyId === `resolve-${q.id}`}
                              onClick={() => handleResolvePeerQuestion(q.id, ans.id)}
                              className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
                            >
                              Accept &amp; Resolve
                            </button>
                          )}
                        </div>
                        <div className="text-slate-700 dark:text-slate-200 leading-relaxed">
                          <RichMathText text={ans.body} />
                        </div>
                        {ans.imageDataUrl && (
                          <button
                            type="button"
                            onClick={() => setZoomedImageUrl(ans.imageDataUrl)}
                            className="inline-block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
                          >
                            <img
                              src={ans.imageDataUrl}
                              alt="Peer solution photo"
                              className="max-h-32 w-auto object-contain"
                            />
                          </button>
                        )}
                      </div>
                    ))}

                    {/* Reply Form */}
                    <form
                      onSubmit={(e) => handlePostPeerAnswer(e, q.id)}
                      className="space-y-2 pt-1"
                    >
                      <textarea
                        rows={2}
                        value={replyBodies[q.id] || ''}
                        onChange={(e) =>
                          setReplyBodies((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Write your step-by-step explanation or hint (+15 XP)…"
                        className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <label className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer">
                            <ImagePlus className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                            <span>{replyImages[q.id] ? 'Change photo' : 'Attach solution photo'}</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => handleReplyImageChange(q.id, e)}
                              className="sr-only"
                            />
                          </label>
                          {replyImages[q.id] && (
                            <button
                              type="button"
                              onClick={() =>
                                setReplyImages((prev) => ({ ...prev, [q.id]: null }))
                              }
                              className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline"
                            >
                              Remove photo
                            </button>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={
                            busyId === `answer-${q.id}` || (replyBodies[q.id] || '').trim().length < 2
                          }
                          className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Post Answer (+15 XP)</span>
                        </button>
                      </div>
                    </form>
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Photo zoom lightbox */}
      {zoomedImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Community question photo zoom"
          onClick={() => setZoomedImageUrl(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-700 shadow-2xl space-y-2"
          >
            <img
              src={zoomedImageUrl}
              alt="Question detail preview"
              className="w-full max-h-[78vh] object-contain rounded-xl bg-slate-950"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setZoomedImageUrl(null)}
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
