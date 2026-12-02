import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Flame,
  LayoutGrid,
  Lock,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { getStoredPreference, setStoredPreference } from '../lib/api';
import type { DashboardBundle } from '../types/app';

export type WidgetId = 'focus' | 'xp_streak' | 'syllabus' | 'mistakes_revisions';

const ALL_WIDGETS: Array<{ id: WidgetId; label: string }> = [
  { id: 'focus', label: 'Quick Focus' },
  { id: 'xp_streak', label: 'XP & Streak Fire' },
  { id: 'syllabus', label: 'Syllabus Meter' },
  { id: 'mistakes_revisions', label: 'Mistakes & Revisions' },
];

const DEFAULT_WIDGETS: WidgetId[] = ['focus', 'xp_streak', 'syllabus', 'mistakes_revisions'];

function loadSavedWidgets(): WidgetId[] {
  const raw = getStoredPreference('dashboard_widgets', '');
  if (!raw) return DEFAULT_WIDGETS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((id): id is WidgetId =>
        ALL_WIDGETS.some((w) => w.id === id)
      );
      return valid;
    }
  } catch {
    // ignore malformed preference
  }
  return DEFAULT_WIDGETS;
}

interface StudyWidgetsStripProps {
  bundle: DashboardBundle;
  onStartFocus: (chapterId?: string | null, plannedMinutes?: number | null) => void;
  onOpenXpModal: (tab: 'xp' | 'streak' | 'prizes') => void;
  onOpenSyllabus: () => void;
  onOpenPractice: () => void;
  onOpenRevisions: () => void;
}

export function StudyWidgetsStrip({
  bundle,
  onStartFocus,
  onOpenXpModal,
  onOpenSyllabus,
  onOpenPractice,
  onOpenRevisions,
}: StudyWidgetsStripProps) {
  const [enabledWidgets, setEnabledWidgets] = useState<WidgetId[]>(loadSavedWidgets);
  const [customizing, setCustomizing] = useState(false);

  const openMistakesCount = bundle.mistakes.filter((m) => m.status === 'open').length;
  const dueRevisionsCount = bundle.chapters.filter((c) => c.revision.isDue).length;

  function toggleWidget(id: WidgetId) {
    setEnabledWidgets((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      setStoredPreference('dashboard_widgets', JSON.stringify(next));
      return next;
    });
  }

  return (
    <section
      aria-label="Customizable study widgets"
      data-testid="study-widgets-strip"
      className="space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
          <LayoutGrid className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <span>Quick Study Widgets</span>
        </div>
        <button
          type="button"
          onClick={() => setCustomizing((v) => !v)}
          aria-expanded={customizing}
          data-testid="customize-widgets-btn"
          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:border-indigo-400"
        >
          <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
          <span>{customizing ? 'Done' : 'Customize Widgets'}</span>
        </button>
      </div>

      {customizing && (
        <div
          data-testid="widgets-customizer-panel"
          className="p-3 rounded-xl glass-panel-muted flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="text-slate-600 dark:text-slate-300 font-medium mr-1">Show widgets:</span>
          {ALL_WIDGETS.map((w) => {
            const active = enabledWidgets.includes(w.id);
            return (
              <label
                key={w.id}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer text-xs font-semibold transition-colors ${
                  active
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => toggleWidget(w.id)}
                  className="w-3.5 h-3.5 accent-indigo-600"
                />
                <span>{w.label}</span>
              </label>
            );
          })}
        </div>
      )}

      {enabledWidgets.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {enabledWidgets.includes('focus') && (
            <div className="p-3.5 rounded-2xl glass-card card-interactive flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>Quick Focus</span>
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {bundle.gamification.focusMinutesTotal}m total
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onStartFocus(null, 25)}
                  className="flex-1 min-h-[36px] px-2.5 rounded-xl btn-vibrant text-[11px] font-semibold"
                >
                  25m Pomodoro
                </button>
                <button
                  type="button"
                  onClick={() => onStartFocus(null, 45)}
                  className="flex-1 min-h-[36px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  45m Deep
                </button>
              </div>
            </div>
          )}

          {enabledWidgets.includes('xp_streak') && (
            <button
              type="button"
              onClick={() => onOpenXpModal('xp')}
              className="p-3.5 rounded-2xl glass-card card-interactive text-left flex flex-col justify-between gap-2 hover:border-indigo-400"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>XP &amp; Streak Fire</span>
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  {bundle.gamification.streakDays}d
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 w-full">
                <span className="font-mono text-base font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                  {bundle.gamification.totalXp} XP
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Lv.{bundle.gamification.level} · Tap for history &amp; prizes
                </span>
              </div>
            </button>
          )}

          {enabledWidgets.includes('syllabus') && (
            <button
              type="button"
              onClick={onOpenSyllabus}
              className="p-3.5 rounded-2xl glass-card card-interactive text-left flex flex-col justify-between gap-2 hover:border-sky-400"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  <span>Syllabus Meter</span>
                </span>
                <span className="font-mono text-xs font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                  {bundle.syllabusProgress.overallCompletionPercent}%
                </span>
              </div>
              <div className="space-y-1 w-full">
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-500"
                    style={{ width: `${bundle.syllabusProgress.overallCompletionPercent}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {bundle.syllabusProgress.completedChapters}/{bundle.syllabusProgress.totalChapters} chapters ·{' '}
                  {bundle.subjects.length} subjects
                </div>
              </div>
            </button>
          )}

          {enabledWidgets.includes('mistakes_revisions') && (
            <div className="p-3.5 rounded-2xl glass-card card-interactive flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>Repairs &amp; Revisions</span>
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {openMistakesCount + dueRevisionsCount} queued
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenPractice}
                  className="flex-1 min-h-[36px] px-2 rounded-xl border border-amber-500/35 bg-amber-500/10 text-[11px] font-semibold text-amber-800 dark:text-amber-300 tabular-nums"
                >
                  {openMistakesCount} Mistakes
                </button>
                <button
                  type="button"
                  onClick={onOpenRevisions}
                  className="flex-1 min-h-[36px] px-2 rounded-xl border border-indigo-500/35 bg-indigo-500/10 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 tabular-nums"
                >
                  {dueRevisionsCount} Due Rev
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
