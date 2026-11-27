import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { ChapterState, ReadinessBand, TaskStatus } from '../engine/types';

export function ChapterStateIndicator({
  state,
  repairFlag,
}: {
  state: ChapterState;
  repairFlag?: boolean;
}) {
  if (repairFlag) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 whitespace-nowrap">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Repair needed</span>
      </span>
    );
  }

  const map: Record<ChapterState, { label: string; color: string; Icon: typeof Clock }> = {
    not_started: {
      label: 'Not started',
      color: 'text-slate-500 dark:text-slate-400',
      Icon: CircleDot,
    },
    learning: {
      label: 'Learning',
      color: 'text-indigo-600 dark:text-indigo-400',
      Icon: Clock,
    },
    practising: {
      label: 'Practising',
      color: 'text-amber-700 dark:text-amber-400',
      Icon: RefreshCw,
    },
    revising: {
      label: 'Revising',
      color: 'text-violet-700 dark:text-violet-400',
      Icon: Sparkles,
    },
    mastered: {
      label: 'Mastered',
      color: 'text-emerald-700 dark:text-emerald-400',
      Icon: CheckCircle2,
    },
  };
  const cfg = map[state];
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${cfg.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}

export function ReadinessIndicator({ band }: { band: ReadinessBand }) {
  const map: Record<ReadinessBand, { color: string; Icon: typeof CheckCircle2 }> = {
    'Not enough evidence': { color: 'text-slate-600 dark:text-slate-400', Icon: AlertTriangle },
    Building: { color: 'text-rose-700 dark:text-rose-400', Icon: AlertTriangle },
    Developing: { color: 'text-amber-700 dark:text-amber-400', Icon: Clock },
    'On track': { color: 'text-indigo-600 dark:text-indigo-400', Icon: CircleDot },
    Strong: { color: 'text-emerald-700 dark:text-emerald-400', Icon: CheckCircle2 },
  };
  const cfg = map[band];
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${cfg.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{band}</span>
    </span>
  );
}

export function TaskStatusIndicator({ status }: { status: TaskStatus }) {
  const map: Record<TaskStatus, { label: string; color: string; Icon: typeof Clock }> = {
    planned: { label: 'Planned', color: 'text-slate-600 dark:text-slate-400', Icon: Clock },
    in_progress: { label: 'In progress', color: 'text-indigo-600 dark:text-indigo-400', Icon: CircleDot },
    done: { label: 'Done', color: 'text-emerald-700 dark:text-emerald-400', Icon: CheckCircle2 },
    partly_done: { label: 'Partly done', color: 'text-amber-700 dark:text-amber-400', Icon: RefreshCw },
    skipped: { label: 'Skipped', color: 'text-rose-700 dark:text-rose-400', Icon: AlertTriangle },
    moved: { label: 'Moved', color: 'text-amber-700 dark:text-amber-400', Icon: RefreshCw },
  };
  const cfg = map[status];
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${cfg.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
