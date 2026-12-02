import { useState } from 'react';
import { Award, BookOpen, CheckCircle2, CheckSquare, Clock, Flame, Lock, Square, Trophy } from 'lucide-react';
import { EVOLUTION_TIERS } from '../engine/gamification';
import { formatMinutesAsHours } from '../engine/roadmap';
import { computeActivityTotals, formatStudyMinutesLabel } from '../engine/timerUtils';
import { apiRequest } from '../lib/api';
import type { DashboardBundle } from '../types/app';
import { ReadinessIndicator } from './StatusBadge';

interface ProgressViewProps {
  bundle: DashboardBundle;
  onRefresh: () => Promise<void>;
  onOpenChapter: (chapterId: string) => void;
}

export function ProgressView({ bundle, onRefresh, onOpenChapter }: ProgressViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const activityTotals = computeActivityTotals({
    tasks: bundle.tasks,
    focusHistory: bundle.focusHistory,
  });
  const completedFocusSprints = bundle.focusHistory.filter((f) => f.status === 'completed');
  const recentFocusSprints = completedFocusSprints.slice(0, 8);
  const topStudiedChapters = [...bundle.chapters]
    .filter((c) => c.studiedMinutes > 0 || c.focusSessionsCount > 0)
    .sort((a, b) => b.studiedMinutes - a.studiedMinutes)
    .slice(0, 6);

  const chaptersStartedOrDone = bundle.chapters.filter((c) => c.state !== 'not_started').length;
  const chaptersMastered = bundle.chapters.filter((c) => c.state === 'mastered').length;

  const avgMastery =
    bundle.chapters.length > 0
      ? Math.round(
          bundle.chapters.reduce((a, c) => a + c.mastery.score, 0) / bundle.chapters.length
        )
      : 0;

  const sortedExams = [...bundle.exams].sort((a, b) => a.examDate.localeCompare(b.examDate));

  async function handleToggleChecklist(itemId: string) {
    setBusyId(itemId);
    try {
      await apiRequest(`/api/final-prep/${itemId}/toggle`, { method: 'POST' });
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Progress &amp; final preparation
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Four separate lenses: Activity (in hours), Progress, Mastery, and Readiness. Scores never
          predict board marks.
        </p>
      </div>

      {/* 4 distinct measures */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Activity</div>
          <div
            data-testid="progress-activity-hours"
            className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
          >
            {formatMinutesAsHours(activityTotals.totalMinutes)}
          </div>
          <div
            data-testid="progress-activity-counts"
            className="text-xs text-slate-600 dark:text-slate-300 tabular-nums"
          >
            {activityTotals.completedTaskBlocks} tasks + {activityTotals.completedFocusSessions} focus sprints completed
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Progress</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {chaptersStartedOrDone}/{bundle.chapters.length}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            {chaptersMastered} chapters mastered
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Mastery</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {avgMastery}/100
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Recent evidence across chapters (half-life 21d)
          </div>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Readiness</div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {bundle.subjectReadiness.filter((s) => s.score !== null).length}/
            {bundle.subjectReadiness.length}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Subjects with enough paper + mastery evidence
          </div>
        </div>
      </section>

      {/* Master Focus History & Chapter Study Hours */}
      <section
        data-testid="progress-focus-history"
        className="glass-card rounded-2xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Focus Sprints &amp; Chapter Study Time
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every completed Focus Mode sprint and manual chapter log rolls into your study hours.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
            {formatStudyMinutesLabel(activityTotals.focusMinutes)} in Focus Mode
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Recent Master Focus Sprints ({completedFocusSprints.length})
            </h3>
            {recentFocusSprints.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 p-3 rounded-xl glass-panel-muted">
                No completed focus sprints yet. Start a Deep Study or Pomodoro sprint from Today or Syllabus.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {recentFocusSprints.map((s) => (
                  <li
                    key={s.id}
                    className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                        <Lock className="w-3 h-3 text-indigo-500 shrink-0" aria-hidden="true" />
                        <span>{s.chapterTitle || 'General Focus Study'}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {s.mode === 'pomodoro'
                          ? 'Pomodoro 25'
                          : s.mode === 'sprint'
                            ? 'Exam Sprint'
                            : 'Deep Study'}{' '}
                        · {s.distractionCount === 0 ? 'Zero tab switches' : `${s.distractionCount} tab switch${s.distractionCount === 1 ? '' : 'es'}`}
                        {s.endedAt ? ` · ${s.endedAt.slice(0, 10)}` : ''}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                      {formatStudyMinutesLabel(s.actualMinutes)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Most Studied Chapters
            </h3>
            {topStudiedChapters.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 p-3 rounded-xl glass-panel-muted">
                Chapter study time will appear here as soon as you finish a Focus sprint or log chapter hours.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {topStudiedChapters.map((ch) => (
                  <li key={ch.chapterId}>
                    <button
                      type="button"
                      onClick={() => onOpenChapter(ch.chapterId)}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left text-xs hover:bg-slate-50/70 dark:hover:bg-slate-900/60 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {ch.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {ch.subjectName} · {ch.focusSessionsCount} sprint
                          {ch.focusSessionsCount === 1 ? '' : 's'}
                          {ch.isCompleted ? ' · Completed ✓' : ''}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 shrink-0 tabular-nums">
                        {formatStudyMinutesLabel(ch.studiedMinutes)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Up-to-Board Evolution Journey & Badges */}
      <section className="glass-card rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Trophy className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Up-to-Board Evolution Journey · Lv.{bundle.gamification.level} {bundle.gamification.levelName}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {bundle.gamification.tagline} ·{' '}
                {bundle.gamification.nextLevelXp !== null
                  ? `${bundle.gamification.xpToNextLevel} XP to next tier`
                  : 'Top tier reached'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
              <Flame className="w-4 h-4" aria-hidden="true" />
              {bundle.gamification.streakDays}d streak (best {bundle.gamification.longestStreak}d)
            </span>
            <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
              {bundle.gamification.totalXp} XP
            </span>
          </div>
        </div>

        {/* 6-tier horizontal evolution track */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {EVOLUTION_TIERS.map((tier) => {
            const unlocked = bundle.gamification.totalXp >= tier.minXp;
            const current = bundle.gamification.level === tier.level;
            return (
              <div
                key={tier.level}
                className={`p-3 rounded-xl border space-y-1 ${
                  current
                    ? 'border-indigo-600 bg-indigo-50/80 dark:bg-indigo-950/40'
                    : unlocked
                      ? 'border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 opacity-75'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="font-bold text-slate-700 dark:text-slate-300">
                    Lv.{tier.level}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">{tier.minXp}+ XP</span>
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1">
                  {unlocked && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{tier.name}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                  {tier.tagline}
                </div>
              </div>
            );
          })}
        </div>

        {/* Earned Badges & Recent XP Events */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
              <span>Journey Badges</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {bundle.gamification.earnedBadges.map((badge) => (
                <div
                  key={badge.id}
                  className={`p-2.5 rounded-xl border text-xs ${
                    badge.unlocked
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 opacity-70'
                  }`}
                >
                  <div className="font-semibold">
                    {badge.unlocked ? '✓ ' : ''}
                    {badge.title}
                  </div>
                  <div className="text-[11px] mt-0.5">{badge.description}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Recent XP Log ({bundle.gamification.focusSessionsCompleted} focus sprints)
            </h3>
            {bundle.gamification.recentXpEvents.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Complete a topic, quiz, or Master Focus sprint to earn XP.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {bundle.gamification.recentXpEvents.slice(0, 5).map((ev) => (
                  <li key={ev.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-800 dark:text-slate-200 truncate">{ev.title}</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                      +{ev.xp} XP
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Overall & Per-Subject Syllabus Remaining Tracker */}
      <section className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Syllabus Completed vs Remaining
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {bundle.syllabusProgress.completedTopics}/{bundle.syllabusProgress.totalTopics} topics
                mastered · {bundle.syllabusProgress.completedChapters}/{bundle.syllabusProgress.totalChapters} chapters
                mastered
              </p>
            </div>
          </div>
          <div className="font-mono text-sm font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
            {bundle.syllabusProgress.overallCompletionPercent}% done ·{' '}
            <span className="text-amber-600 dark:text-amber-400">
              {bundle.syllabusProgress.overallRemainingPercent}% remaining
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {bundle.syllabusProgress.bySubject.map((sub) => (
            <div
              key={sub.subjectId}
              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-900 dark:text-white">{sub.subjectName}</span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {sub.completionPercent}% done ·{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    {sub.remainingPercent}% left
                  </strong>
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all"
                  style={{ width: `${sub.completionPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  {sub.startedChapters}/{sub.totalChapters} chapters started ({sub.masteredChapters} mastered)
                </span>
                <span>
                  {sub.completedTopics}/{sub.totalTopics} topics
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Subject Focus */}
      <section className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Which subject needs focus before its exam?
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              60% marks-weighted chapter Mastery + 40% recent full-paper scores, beside exam days
              left.
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {bundle.subjectReadiness.map((sr) => {
            const weakestChapter = [...bundle.chapters]
              .filter((c) => c.subjectId === sr.subjectId)
              .sort((a, b) => a.mastery.score - b.mastery.score)[0];
            return (
              <div key={sr.subjectId} className="py-4 first:pt-1 last:pb-1 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {sr.subjectName}
                    </span>
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {sr.examDate} · {sr.daysLeft} days left
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {sr.score !== null ? `${sr.score}/100` : `Mastery ${sr.weightedMastery}/100`}
                    </span>
                    <ReadinessIndicator band={sr.band} />
                  </div>
                </div>

                <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 dark:bg-indigo-500"
                    style={{ width: `${Math.min(100, sr.score ?? sr.weightedMastery)}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="tabular-nums">
                    Marks covered: {Math.round(sr.marksCoverageFraction * 100)}% · Full papers:{' '}
                    {sr.fullPapersCount}
                  </span>
                  {weakestChapter && (
                    <button
                      type="button"
                      onClick={() => onOpenChapter(weakestChapter.chapterId)}
                      className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline"
                    >
                      Action: Improve {weakestChapter.title} →
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Final-preparation centre ordered by exam date */}
      <section className="glass-card rounded-2xl p-5 space-y-4">
        <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Final preparation audit (ordered by exam date)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Audits syllabus, textbook coverage, formulas, definitions, diagrams, maps, previous-year
            papers, and open mistakes.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sortedExams.map((ex) => {
            const items = bundle.finalPrepChecklist.filter((i) => i.subjectId === ex.subjectId);
            const doneCount = items.filter((i) => i.completed).length;
            const openMistakesCount = bundle.mistakes.filter(
              (m) => m.subjectId === ex.subjectId && m.status === 'open'
            ).length;

            return (
              <div
                key={ex.subjectId}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {ex.subjectName}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {ex.examDate} ({ex.daysLeft}d left) · Target {ex.targetScore}% ·{' '}
                      {openMistakesCount} open mistakes
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                    {doneCount}/{items.length}
                  </span>
                </div>

                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleToggleChecklist(item.id)}
                        className="w-full min-h-[44px] py-2 flex items-center gap-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-900 rounded-lg px-1"
                      >
                        {item.completed ? (
                          <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                        )}
                        <span
                          className={
                            item.completed
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-800 dark:text-slate-200'
                          }
                        >
                          {item.label}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
