import { Clock, Flame, Lock, Shield, ShieldCheck, Zap } from 'lucide-react';
import { computeDailyGoalSummary } from '../engine/gamification';

interface DailyHeaderTrackerProps {
  todayXp: number;
  dailyXpGoal: number;
  totalXp: number;
  level: number;
  levelName: string;
  studiedMinutesToday: number;
  targetMinutesToday: number;
  streakDays: number;
  streakFreezes: number;
  streakAtRiskToday: boolean;
  activeFocusTitle?: string | null;
  onStartFocus: () => void;
  onOpenSettings?: () => void;
}

interface CircularRingProps {
  percent: number;
  centerPrimary: string;
  centerSecondary: string;
  strokeClass: string;
  ariaLabel: string;
  testId: string;
}

function CircularRing({
  percent,
  centerPrimary,
  centerSecondary,
  strokeClass,
  ariaLabel,
  testId,
}: CircularRingProps) {
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, percent));
  const strokeOffset = circumference * (1 - clamped / 100);

  return (
    <div
      className="relative w-[92px] h-[92px] shrink-0 flex items-center justify-center"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel}
      data-testid={testId}
    >
      <svg className="w-[92px] h-[92px] -rotate-90" viewBox="0 0 92 92" aria-hidden="true">
        <circle
          cx="46"
          cy="46"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="6.5"
          className="text-slate-200 dark:text-slate-800"
        />
        <circle
          cx="46"
          cy="46"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeOffset}
          className={strokeClass}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight px-2">
        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
          {centerPrimary}
        </span>
        <span className="font-mono text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
          {centerSecondary}
        </span>
      </div>
    </div>
  );
}

export function DailyHeaderTracker({
  todayXp,
  dailyXpGoal,
  totalXp,
  level,
  levelName,
  studiedMinutesToday,
  targetMinutesToday,
  streakDays,
  streakFreezes,
  streakAtRiskToday,
  activeFocusTitle,
  onStartFocus,
  onOpenSettings,
}: DailyHeaderTrackerProps) {
  const summary = computeDailyGoalSummary({
    todayXp,
    dailyXpGoal,
    studiedMinutesToday,
    targetMinutesToday,
    streakDays,
    streakFreezes,
    streakAtRiskToday,
  });

  const { streakNotice } = summary;
  const isAtRisk = streakNotice.tone === 'at_risk';

  return (
    <section
      aria-label="Daily XP, study hour goal and streak tracker"
      className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
    >
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
        {/* Dual circular progress rings: Daily XP + Study Hours */}
        <div className="xl:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Daily XP Ring */}
          <div className="flex items-center gap-3.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
            <CircularRing
              percent={summary.xpPercent}
              centerPrimary={`${summary.xpPercent}%`}
              centerSecondary={`${summary.todayXp}/${summary.dailyXpGoal}`}
              strokeClass="text-indigo-600 dark:text-indigo-400"
              ariaLabel={`Daily XP goal: ${summary.todayXp} of ${summary.dailyXpGoal} XP (${summary.xpPercent}%)`}
              testId="daily-xp-ring"
            />
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                <Zap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                <span>Daily XP Goal</span>
              </div>
              <div className="font-mono text-sm font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                {summary.todayXp} / {summary.dailyXpGoal} XP
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                Lv.{level} {levelName} · {totalXp} XP total
              </div>
            </div>
          </div>

          {/* Daily Study Hour Goal Ring */}
          <div className="flex items-center gap-3.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
            <CircularRing
              percent={summary.studyPercent}
              centerPrimary={`${summary.studyPercent}%`}
              centerSecondary={`${summary.studyHoursCompleted.toFixed(1)}h/${summary.studyHoursTarget.toFixed(1)}h`}
              strokeClass="text-emerald-600 dark:text-emerald-400"
              ariaLabel={`Daily study hours goal: ${summary.studyHoursCompleted.toFixed(1)} of ${summary.studyHoursTarget.toFixed(1)} hours (${summary.studyPercent}%)`}
              testId="daily-hours-ring"
            />
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>Study Hour Goal</span>
              </div>
              <div className="font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {summary.studyHoursCompleted.toFixed(1)}h / {summary.studyHoursTarget.toFixed(1)}h
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span className="tabular-nums">
                  {Math.max(0, summary.studyHoursTarget - summary.studyHoursCompleted).toFixed(1)}h left today
                </span>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                  >
                    Edit goal
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Streak Saving Notification + Primary Action */}
        <div
          role="status"
          aria-live="polite"
          data-testid="streak-saving-notification"
          className={`xl:col-span-5 rounded-xl p-3.5 border flex flex-col sm:flex-row xl:flex-col 2xl:flex-row sm:items-center xl:items-stretch 2xl:items-center justify-between gap-3 ${
            isAtRisk
              ? 'bg-amber-500/10 border-amber-500/35'
              : 'bg-emerald-500/10 border-emerald-500/30'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                isAtRisk
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                  : 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {isAtRisk ? (
                <Flame className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span
                  className={`text-xs font-bold ${
                    isAtRisk
                      ? 'text-amber-800 dark:text-amber-300'
                      : 'text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  {streakNotice.headline}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <Shield className="w-3 h-3 text-indigo-500" aria-hidden="true" />
                  {streakFreezes} shield{streakFreezes === 1 ? '' : 's'}
                </span>
              </div>
              <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                {streakNotice.detail}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onStartFocus}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
              isAtRisk
                ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs'
                : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {activeFocusTitle ? `Resume Focus · ${activeFocusTitle}` : streakNotice.actionLabel}
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
