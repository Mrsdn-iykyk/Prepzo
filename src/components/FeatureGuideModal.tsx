import { useEffect } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  ClipboardList,
  Cloud,
  FileSpreadsheet,
  FileUp,
  Home,
  Lock,
  Mail,
  Mic,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';

interface FeatureGuideModalProps {
  open: boolean;
  onClose: (dontShowAgain?: boolean) => void;
  onOpenAiGuru?: () => void;
  onStartFocus?: () => void;
}

const TASKBAR_FEATURES = [
  {
    title: 'Today (Taskbar · Daily Workspace)',
    badge: '85% Load Guard',
    Icon: Home,
    accent: 'text-indigo-600 dark:text-indigo-400',
    bg: 'from-indigo-500/15 to-violet-500/15',
    bullets: [
      'Builds your calm daily timetable capped at 85% of your free hours.',
      'Includes customizable Quick Study Widgets, Shuffle Plan, and custom chapter tasks.',
      'Tracks spaced revisions and Daily XP + Study Hour completion rings.',
    ],
  },
  {
    title: 'Syllabus (Taskbar · NCERT & Optional)',
    badge: '12 CBSE Subjects',
    Icon: BookOpen,
    accent: 'text-sky-600 dark:text-sky-400',
    bg: 'from-sky-500/15 to-cyan-500/15',
    bullets: [
      'Covers NCERT Core plus Optional subjects: IT (402), AI (417), Sanskrit (122), Hindi A/B, CA (165), Agriculture (408).',
      'Check off topics (+20 XP each), save foundation notes, and follow the 100% Chapter Mastery roadmap.',
      'Edit spaced revision target dates anytime inside any chapter.',
    ],
  },
  {
    title: 'Practice (Taskbar · Drills & Mistake Journal)',
    badge: '0.5× + 2-Day Closure',
    Icon: ClipboardList,
    accent: 'text-amber-600 dark:text-amber-400',
    bg: 'from-amber-500/15 to-orange-500/15',
    bullets: [
      'Log external PYQ & textbook practice counts and scores cleanly.',
      'Save tough or unsolved questions with photo/image upload in your Mistake Journal.',
      'Close mistakes permanently only after answering right on 2 distinct calendar days (+70 XP) with AI Mistake Coach.',
    ],
  },
  {
    title: 'Tests (Taskbar · Mock & Pre-Board Papers)',
    badge: '40% Readiness Weight',
    Icon: FileSpreadsheet,
    accent: 'text-violet-600 dark:text-violet-400',
    bg: 'from-violet-500/15 to-fuchsia-500/15',
    bullets: [
      'Record timed 3-hour CBSE sample papers and pre-board tests (+100 XP per paper).',
      'Leave long written answers marked as Pending without dragging your score down as zero.',
      'Feeds 40% into your honest subject Readiness score.',
    ],
  },
  {
    title: 'Compete (Taskbar · Leaderboard, Goals & Q&A)',
    badge: 'Prizes & +15 XP Help',
    Icon: Trophy,
    accent: 'text-emerald-600 dark:text-emerald-400',
    bg: 'from-emerald-500/15 to-teal-500/15',
    bullets: [
      'Climb the Season Leaderboard using study hours, chapter mastery, and earned XP.',
      'Set personal Study Goals and compete for Rank 1–3 Season Prizes (Topper Vault, Scholar Pack, Exam Kit).',
      'Ask doubts or answer classmates in Peer Q&A (+15 XP per helpful answer).',
    ],
  },
  {
    title: 'Progress (Taskbar · Analytics & Focus History)',
    badge: '4 Honest Lenses',
    Icon: BarChart3,
    accent: 'text-rose-600 dark:text-rose-400',
    bg: 'from-rose-500/15 to-pink-500/15',
    bullets: [
      'Tracks Activity (hours), Syllabus Progress (%), Chapter Mastery, and Exam Readiness separately.',
      'Inspect 7-day & monthly Study Activity charts and your Master Focus sprint timeline.',
      'Follow the Final Prep checklist and exam countdown dates before boards.',
    ],
  },
] as const;

const CORE_TOOLS_AND_DISCLAIMER = [
  'AI Guru Personal Tuition Teacher: Send unlimited images, handwritten notes, worksheets, or PDFs and talk two-way by voice.',
  'Master Focus Cockpit & Streak Fire: Run Pomodoro (25m), Deep Study (45m), or custom sprints with background alerts — every saved minute updates your chapter.',
  'Real-Time Cloud Sync & Updates: All changes save and sync in real-time across sessions (offline edits queue safely).',
  'Active Development & Roadmap: Our backend team is actively working and more features are coming soon.',
  '100% Free Access: Every current feature in PREPZO is completely free for students.',
  'Independent Planner Disclaimer: Not affiliated with CBSE or NCERT; verify sample 2027 dates on cbse.gov.in. Readiness reflects logged practice and never predicts guaranteed board marks.',
] as const;

export function FeatureGuideModal({
  open,
  onClose,
  onOpenAiGuru,
  onStartFocus,
}: FeatureGuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PREPZO Features and How-To-Use Guide"
      data-testid="feature-guide-modal"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl glass-card animate-modal-in rounded-2xl p-5 sm:p-6 shadow-2xl space-y-5 my-auto max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>PREPZO · TASKBAR FEATURES &amp; HOW-TO-USE GUIDE</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              What every feature does — in clear bullet points
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label="Close How-To Guide"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* All 6 Taskbar Features Explained in Points */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {TASKBAR_FEATURES.map((card) => {
            const Icon = card.Icon;
            return (
              <div
                key={card.title}
                className="p-4 rounded-2xl glass-panel-muted space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`w-8 h-8 rounded-xl bg-gradient-to-br ${card.bg} ${card.accent} flex items-center justify-center shrink-0`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                    {card.badge}
                  </span>
                </div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {card.title}
                </h3>
                <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-disc list-inside leading-relaxed">
                  {card.bullets.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>

        {/* Bulleted Disclaimer, Real-Time Sync, Free Access & Roadmap */}
        <div className="p-4 rounded-2xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300">
            <Cloud className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>AI Guru, Focus Mode, Updates &amp; Important Disclaimer</span>
          </div>
          <ul
            data-testid="guide-disclaimer-bullets"
            className="text-xs text-slate-700 dark:text-slate-200 space-y-1.5 list-disc list-inside leading-relaxed"
          >
            {CORE_TOOLS_AND_DISCLAIMER.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>

        <div className="p-3.5 rounded-xl glass-panel-muted flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700 dark:text-slate-200">
            <span className="inline-flex items-center gap-1.5">
              <FileUp className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>Unlimited photos &amp; PDFs in AI Guru</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              <span>Two-way voice tuition</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>Reopen anytime via Sidebar → App Guide</span>
            </span>
          </div>
          <a
            href="mailto:mr.sdn29102010@gmail.com?subject=PREPZO%20Feedback%20%2F%20Support"
            className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            <span>mr.sdn29102010@gmail.com</span>
          </a>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {onOpenAiGuru && (
              <button
                type="button"
                onClick={() => {
                  onClose(true);
                  onOpenAiGuru();
                }}
                className="min-h-[42px] px-4 rounded-xl glass-panel-muted text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5 hover:border-indigo-400 press-scale"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Talk to AI Guru</span>
              </button>
            )}
            {onStartFocus && (
              <button
                type="button"
                onClick={() => {
                  onClose(true);
                  onStartFocus();
                }}
                className="min-h-[42px] px-4 rounded-xl glass-panel-muted text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 hover:border-emerald-400 press-scale"
              >
                <Target className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Start Focus Sprint</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => onClose(true)}
            data-testid="feature-guide-dismiss"
            className="min-h-[44px] px-5 py-2 rounded-xl btn-vibrant text-sm font-semibold"
          >
            Got it — Let’s Study
          </button>
        </div>
      </div>
    </div>
  );
}
