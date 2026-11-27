import { Calendar, ChevronRight } from 'lucide-react';
import { selectNextUpcomingExam, type ExamCountdownInput } from '../engine/examCountdown';

interface ExamCountdownWidgetProps {
  exams: ExamCountdownInput[];
  onOpenExams: () => void;
}

const TONE_CLASSES = {
  calm: {
    container:
      'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 hover:border-indigo-400/70 dark:hover:border-indigo-500/60',
    badge:
      'bg-indigo-600/10 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20',
    eyebrow: 'text-indigo-600 dark:text-indigo-400',
  },
  soon: {
    container:
      'bg-white dark:bg-[#111827] border-amber-500/35 hover:border-amber-500/70',
    badge:
      'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/25',
    eyebrow: 'text-amber-700 dark:text-amber-400',
  },
  urgent: {
    container:
      'bg-white dark:bg-[#111827] border-rose-500/40 hover:border-rose-500/75',
    badge:
      'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
    eyebrow: 'text-rose-600 dark:text-rose-400',
  },
  today: {
    container:
      'bg-rose-500/10 border-rose-500/50 hover:border-rose-500',
    badge:
      'bg-rose-600 text-white border border-rose-500',
    eyebrow: 'text-rose-700 dark:text-rose-300',
  },
} as const;

export function ExamCountdownWidget({ exams, onOpenExams }: ExamCountdownWidgetProps) {
  const next = selectNextUpcomingExam(exams);

  if (!next) {
    return (
      <button
        type="button"
        onClick={onOpenExams}
        data-testid="next-exam-countdown-widget"
        className="w-full sm:w-auto min-h-[52px] px-3.5 py-2 rounded-2xl bg-white dark:bg-[#111827] border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 text-left flex items-center gap-2.5 transition-colors group"
      >
        <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
          <Calendar className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Board exams
          </div>
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            Set upcoming exam dates
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-500 shrink-0 ml-1" aria-hidden="true" />
      </button>
    );
  }

  const tone = TONE_CLASSES[next.urgency];

  return (
    <button
      type="button"
      onClick={onOpenExams}
      data-testid="next-exam-countdown-widget"
      aria-label={`Next upcoming board exam: ${next.subjectName} in ${next.daysRemaining} ${next.unitLabel} on ${next.formattedDate}. Click to edit exam dates.`}
      className={`w-full sm:w-auto sm:min-w-[244px] max-w-full rounded-2xl border px-3 py-2 flex items-center gap-3 text-left transition-colors shadow-xs group ${tone.container}`}
    >
      <div
        className={`min-w-[54px] h-11 px-2 rounded-xl flex flex-col items-center justify-center shrink-0 ${tone.badge}`}
      >
        <span
          data-testid="next-exam-days-count"
          className="font-mono text-lg font-extrabold tabular-nums leading-none"
        >
          {next.headlineCount}
        </span>
        <span className="text-[9px] font-bold uppercase tracking-wider leading-tight mt-0.5 whitespace-nowrap">
          {next.daysRemaining === 0
            ? 'today'
            : next.daysRemaining === 1
              ? 'day left'
              : 'days left'}
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
          <span className={tone.eyebrow}>Next board exam</span>
          {next.isSampleSeeded && (
            <span className="text-slate-400 dark:text-slate-500 font-semibold normal-case tracking-normal">
              · Sample
            </span>
          )}
        </div>
        <div
          data-testid="next-exam-subject"
          className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate leading-snug"
        >
          {next.subjectName}
        </div>
        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
          {next.formattedDate} · {next.targetScore}% target
        </div>
      </div>

      <ChevronRight
        className="w-4 h-4 text-slate-400 group-hover:text-indigo-500 transition-colors shrink-0"
        aria-hidden="true"
      />
    </button>
  );
}
