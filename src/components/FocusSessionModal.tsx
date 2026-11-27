import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { MistakeCategory } from '../engine/types';
import type { DashboardBundle } from '../types/app';
import { RichMathText } from './MathText';

interface FocusSessionModalProps {
  open: boolean;
  onClose: () => void;
  bundle: DashboardBundle;
  initialChapterId?: string | null;
  initialMinutes?: number | null;
  onRefresh: () => Promise<void>;
  onCelebrate?: (title: string, subtitle?: string) => void;
}

const DURATION_PRESETS = [
  { minutes: 25, label: '25m · 0.42h', xpHint: '+50 XP' },
  { minutes: 30, label: '30m · 0.50h', xpHint: '+50 XP' },
  { minutes: 45, label: '45m · 0.75h', xpHint: '+75 XP' },
  { minutes: 60, label: '60m · 1.0h', xpHint: '+75 XP' },
] as const;

export function FocusSessionModal({
  open,
  onClose,
  bundle,
  initialChapterId,
  initialMinutes,
  onRefresh,
  onCelebrate,
}: FocusSessionModalProps) {
  const activeSession = bundle.activeFocusSession;

  const defaultChapter = useMemo(() => {
    if (initialChapterId) {
      const found = bundle.chapters.find((c) => c.chapterId === initialChapterId);
      if (found) return found;
    }
    return bundle.chapters[0] ?? null;
  }, [bundle.chapters, initialChapterId]);

  const [subjectId, setSubjectId] = useState<string>(
    defaultChapter?.subjectId ?? bundle.subjects[0]?.id ?? 'subj-math'
  );
  const [chapterId, setChapterId] = useState<string>(defaultChapter?.chapterId ?? '');
  const [targetMinutes, setTargetMinutes] = useState<number>(45);
  const [customTitle, setCustomTitle] = useState('');

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completionBanner, setCompletionBanner] = useState<string | null>(null);
  const [confirmEarlyExit, setConfirmEarlyExit] = useState(false);

  // Inline AI Hint state
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiGuidance, setAiGuidance] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  // Quick mistake capture inside Focus
  const [showMistakeForm, setShowMistakeForm] = useState(false);
  const [mistakeCat, setMistakeCat] = useState<MistakeCategory>('concept');
  const [mistakePrompt, setMistakePrompt] = useState('');
  const [mistakeFix, setMistakeFix] = useState('');
  const [mistakeSaved, setMistakeSaved] = useState<string | null>(null);

  // Web Audio gentle brown noise
  const [audioOn, setAudioOn] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (open && !activeSession) {
      if (defaultChapter) {
        setSubjectId(defaultChapter.subjectId);
        setChapterId(defaultChapter.chapterId);
      }
      if (initialMinutes && initialMinutes >= 10 && initialMinutes <= 180) {
        setTargetMinutes(initialMinutes);
      } else {
        setTargetMinutes(45);
      }
      setConfirmEarlyExit(false);
      setError(null);
    }
  }, [open, activeSession, defaultChapter, initialMinutes]);

  useEffect(() => {
    if (!open || !activeSession) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, activeSession?.id]);

  // Clean up audio context when modal closes or toggles off
  useEffect(() => {
    if (!open && audioOn) {
      stopAmbientAudio();
    }
    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [open]);

  function stopAmbientAudio() {
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioOn(false);
  }

  function toggleAmbientAudio() {
    if (audioOn) {
      stopAmbientAudio();
      return;
    }
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const bufferSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 1.8;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;

      const gain = ctx.createGain();
      gain.gain.value = 0.08;

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
      audioCtxRef.current = ctx;
      setAudioOn(true);
    } catch {
      setAudioOn(false);
    }
  }

  const subjectChapters = useMemo(
    () => bundle.chapters.filter((c) => c.subjectId === subjectId),
    [bundle.chapters, subjectId]
  );

  if (!open) return null;

  const activeTotalSec = activeSession ? activeSession.targetMinutes * 60 : targetMinutes * 60;
  const elapsedSec = activeSession
    ? Math.max(0, Math.floor((nowMs - Date.parse(activeSession.startedAt)) / 1000))
    : 0;
  const remainingSec = Math.max(0, activeTotalSec - elapsedSec);
  const progressFrac = Math.min(1, elapsedSec / Math.max(1, activeTotalSec));
  const ringRadius = 62;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const strokeOffset = ringCircumference * (1 - progressFrac);

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  async function handleStartSession(e: FormEvent) {
    e.preventDefault();
    if (!chapterId) {
      setError('Choose a chapter to bind your Master Focus session.');
      return;
    }
    setBusy(true);
    setError(null);
    setCompletionBanner(null);
    setAiGuidance(null);
    try {
      await apiRequest('/api/focus/start', {
        method: 'POST',
        body: {
          subjectId,
          chapterId,
          title: customTitle.trim() || undefined,
          targetMinutes,
        },
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Master Focus session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteSession(aborted: boolean) {
    if (!activeSession) return;
    setBusy(true);
    setError(null);
    stopAmbientAudio();
    try {
      const actualMinutes = aborted
        ? Math.floor(elapsedSec / 60)
        : Math.max(1, elapsedSec >= activeTotalSec ? activeSession.targetMinutes : Math.max(Math.round(elapsedSec / 60), 1));
      const res = await apiRequest<{ xpEarned: number; session: { chapterTitle: string; actualMinutes: number } }>(
        '/api/focus/complete',
        {
          method: 'POST',
          body: {
            sessionId: activeSession.id,
            actualMinutes,
            aborted,
          },
        }
      );
      setConfirmEarlyExit(false);
      await onRefresh();
      if (aborted) {
        onClose();
      } else {
        const msg = `Master Focus complete on ${res.session.chapterTitle} (${res.session.actualMinutes}m) — +${res.xpEarned} XP earned and daily streak protected!`;
        setCompletionBanner(msg);
        onCelebrate?.('Master Focus complete!', msg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete focus session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFetchFocusHint() {
    const targetChId = activeSession?.chapterId ?? chapterId;
    if (!targetChId) return;
    setAiLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ guidance: string }>('/api/ai/step-assist', {
        method: 'POST',
        body: {
          chapterId: targetChId,
          stepId: 'focus_hint',
          customQuestion: aiQuestion.trim() || undefined,
        },
      });
      setAiGuidance(res.guidance);
      setAiQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach PREPZO AI.');
    } finally {
      setAiLoading(false);
    }
  }

  async function handleLogQuickMistake(e: FormEvent) {
    e.preventDefault();
    if (!activeSession) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest('/api/mistakes', {
        method: 'POST',
        body: {
          subjectId: activeSession.subjectId,
          chapterId: activeSession.chapterId,
          category: mistakeCat,
          promptSummary: mistakePrompt,
          fixNote: mistakeFix,
        },
      });
      setMistakePrompt('');
      setMistakeFix('');
      setShowMistakeForm(false);
      setMistakeSaved('Mistake saved to your dashboard Mistake Journal.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save mistake.');
    } finally {
      setBusy(false);
    }
  }

  function handleAttemptClose() {
    if (activeSession) {
      setConfirmEarlyExit(true);
    } else {
      onClose();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Master Focus session cockpit"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-[#0D1322] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-5 my-auto max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>MASTER FOCUS · BOUND STUDY COCKPIT</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {activeSession ? activeSession.title : 'Lock in a single-chapter focus sprint'}
            </h2>
            {activeSession && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Bound to {activeSession.subjectName} · {activeSession.chapterTitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleAttemptClose}
            aria-label="Close Master Focus"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {completionBanner && (
          <div
            role="status"
            className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-3"
          >
            <span className="font-semibold">{completionBanner}</span>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold shrink-0"
            >
              Back to dashboard
            </button>
          </div>
        )}

        {!activeSession ? (
          /* Pre-start setup */
          <form onSubmit={handleStartSession} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-500/20 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2.5">
              <Flame className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold">Zero distraction binding:</span> Choose one chapter
                right now. Completing your Master Focus session awards{' '}
                <strong className="font-mono">+50 to +75 XP</strong>, protects your{' '}
                <strong className="font-mono">{bundle.gamification.streakDays}-day streak</strong>,
                and automatically updates matching Study Goals.
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="focus-subject"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Subject
                </label>
                <select
                  id="focus-subject"
                  value={subjectId}
                  onChange={(e) => {
                    const nextSubj = e.target.value;
                    setSubjectId(nextSubj);
                    const firstCh = bundle.chapters.find((c) => c.subjectId === nextSubj);
                    setChapterId(firstCh?.chapterId ?? '');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {bundle.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="focus-chapter"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Bound chapter
                </label>
                <select
                  id="focus-chapter"
                  value={chapterId}
                  onChange={(e) => setChapterId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {subjectChapters.map((c) => (
                    <option key={c.chapterId} value={c.chapterId}>
                      Ch. {c.chapterNumber}: {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Focus block duration
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {DURATION_PRESETS.map((preset) => (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() => setTargetMinutes(preset.minutes)}
                    className={`min-h-[48px] px-3 py-2 rounded-xl border text-left transition-colors ${
                      targetMinutes === preset.minutes
                        ? 'border-indigo-600 bg-indigo-600/10 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold font-mono tabular-nums">{preset.label}</div>
                    <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">
                      {preset.xpHint}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="focus-goal-note"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Session target (optional)
              </label>
              <input
                id="focus-goal-note"
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="e.g. Solve 20 NCERT & PYQ problems without checking solutions"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>{busy ? 'Locking in…' : 'Start Master Focus'}</span>
              </button>
            </div>
          </form>
        ) : (
          /* Active bound session */
          <div className="space-y-5">
            {confirmEarlyExit && (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-bold">Bound Focus Guard active</p>
                    <p className="mt-0.5">
                      Ending early will abort this sprint without Master Focus XP. If you finished
                      your target work, click &ldquo;Complete Focus &amp; Claim XP&rdquo; instead.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmEarlyExit(false)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                  >
                    Keep focusing
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCompleteSession(true)}
                    className="min-h-[40px] px-3.5 rounded-xl border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-semibold"
                  >
                    Abort sprint
                  </button>
                </div>
              </div>
            )}

            {/* Timer ring + controls */}
            <div className="flex flex-col sm:flex-row items-center gap-6 p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800">
              <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                <svg className="w-36 h-36 -rotate-90" viewBox="0 0 144 144" aria-hidden="true">
                  <circle
                    cx="72"
                    cy="72"
                    r={ringRadius}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    className="text-slate-200 dark:text-slate-800"
                  />
                  <circle
                    cx="72"
                    cy="72"
                    r={ringRadius}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={strokeOffset}
                    className="text-indigo-600 dark:text-indigo-400 transition-all duration-700"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span
                    className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                    data-testid="focus-timer-countdown"
                  >
                    {mm}:{ss}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Target {activeSession.targetMinutes}m
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-3 text-center sm:text-left">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Stay on <strong className="text-slate-900 dark:text-white">{activeSession.chapterTitle}</strong>.
                  Every completed sprint adds hours to your study goals and earns{' '}
                  <strong className="text-indigo-600 dark:text-indigo-400">
                    +{activeSession.targetMinutes >= 45 ? 75 : 50} XP
                  </strong>
                  .
                </div>

                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <button
                    type="button"
                    onClick={toggleAmbientAudio}
                    className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                      audioOn
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {audioOn ? (
                      <Volume2 className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <VolumeX className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{audioOn ? 'Brown Noise: On' : 'Focus Audio'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowMistakeForm((v) => !v)}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Log mistake</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCompleteSession(false)}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{busy ? 'Saving…' : 'Complete Focus & Claim XP'}</span>
                </button>
              </div>
            </div>

            {mistakeSaved && (
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                {mistakeSaved}
              </div>
            )}

            {showMistakeForm && (
              <form
                onSubmit={handleLogQuickMistake}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                    <span>Quick Mistake Capture</span>
                  </span>
                  <select
                    value={mistakeCat}
                    onChange={(e) => setMistakeCat(e.target.value as MistakeCategory)}
                    className="min-h-[34px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="concept">Concept gap</option>
                    <option value="calculation">Calculation</option>
                    <option value="memory">Formula / recall</option>
                    <option value="misread">Misread prompt</option>
                    <option value="carelessness">Silly slip</option>
                  </select>
                </div>
                <input
                  type="text"
                  required
                  value={mistakePrompt}
                  onChange={(e) => setMistakePrompt(e.target.value)}
                  placeholder="What went wrong?"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={mistakeFix}
                    onChange={(e) => setMistakeFix(e.target.value)}
                    placeholder="Exact fix rule to remember"
                    className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {/* Inline AI Focus Hint */}
            <div className="p-4 rounded-xl border border-indigo-500/25 bg-indigo-500/5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Unstick yourself without leaving Focus</span>
                </span>
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={handleFetchFocusHint}
                  className="min-h-[36px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                >
                  {aiLoading ? 'Thinking…' : 'Get AI Hint'}
                </button>
              </div>
              <input
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="Optional: paste a quick doubt from this chapter before clicking Get AI Hint"
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              {aiGuidance && (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200">
                  <RichMathText text={aiGuidance} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
