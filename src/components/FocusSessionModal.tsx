import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Flame,
  Lock,
  Minimize2,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { computeFocusElapsedSeconds, formatStudyMinutesLabel } from '../engine/timerUtils';
import type { MistakeCategory } from '../engine/types';
import type { DashboardBundle } from '../types/app';
import {
  getNotificationPermission,
  isBackgroundAlertsEnabled,
  requestTimerNotificationPermission,
  setBackgroundAlertsEnabled,
} from '../lib/timerNotifications';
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

type FocusModeType = 'deep' | 'pomodoro' | 'sprint';
type SoundscapeType = 'off' | 'brown' | 'rain' | 'tone';

const FOCUS_MODES: Array<{
  id: FocusModeType;
  label: string;
  defaultMins: number;
  desc: string;
}> = [
  { id: 'deep', label: 'Deep Study', defaultMins: 45, desc: 'Uninterrupted NCERT + PYQ block' },
  { id: 'pomodoro', label: 'Pomodoro 25', defaultMins: 25, desc: 'Fast 25m sprint · stay sharp' },
  { id: 'sprint', label: 'Exam Sprint', defaultMins: 60, desc: 'Timed 60m board paper pace' },
];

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
  const [focusMode, setFocusMode] = useState<FocusModeType>('deep');
  const [targetMinutes, setTargetMinutes] = useState<number>(45);
  const [customTitle, setCustomTitle] = useState('');

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completionBanner, setCompletionBanner] = useState<string | null>(null);
  const [confirmEarlyExit, setConfirmEarlyExit] = useState(false);

  // Notification toggle state
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());
  const [bgAlertsOn, setBgAlertsOn] = useState(() => isBackgroundAlertsEnabled());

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

  // Web Audio soundscapes
  const [soundscape, setSoundscape] = useState<SoundscapeType>('off');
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
    if (open) {
      setNotifPerm(getNotificationPermission());
      setBgAlertsOn(isBackgroundAlertsEnabled());
    }
  }, [open, activeSession, defaultChapter, initialMinutes]);

  useEffect(() => {
    if (!open || !activeSession) return;
    setNowMs(Date.now());
    if (activeSession.pausedAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, activeSession?.id, activeSession?.pausedAt]);

  useEffect(() => {
    if (!open && soundscape !== 'off') {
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
    setSoundscape('off');
  }

  function startSoundscape(nextType: SoundscapeType) {
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (nextType === 'off') {
      setSoundscape('off');
      return;
    }
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();

      if (nextType === 'tone') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 174; // Warm low calm drone
        gain.gain.value = 0.035;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
      } else {
        const bufferSize = ctx.sampleRate * 2;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          if (nextType === 'brown') {
            data[i] = (lastOut + 0.02 * white) / 1.02;
            lastOut = data[i];
            data[i] *= 1.8;
          } else {
            data[i] = (lastOut + 0.08 * white) / 1.08;
            lastOut = data[i];
            data[i] *= 1.1;
          }
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;
        noise.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = nextType === 'rain' ? 'bandpass' : 'lowpass';
        filter.frequency.value = nextType === 'rain' ? 950 : 340;

        const gain = ctx.createGain();
        gain.gain.value = nextType === 'rain' ? 0.065 : 0.08;

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start();
      }

      audioCtxRef.current = ctx;
      setSoundscape(nextType);
    } catch {
      setSoundscape('off');
    }
  }

  const subjectChapters = useMemo(
    () => bundle.chapters.filter((c) => c.subjectId === subjectId),
    [bundle.chapters, subjectId]
  );

  const boundChapter = useMemo(() => {
    const id = activeSession?.chapterId ?? chapterId;
    return bundle.chapters.find((c) => c.chapterId === id) ?? null;
  }, [bundle.chapters, activeSession?.chapterId, chapterId]);

  if (!open) return null;

  const activeTotalSec = activeSession ? activeSession.targetMinutes * 60 : targetMinutes * 60;
  const elapsedSec = activeSession
    ? computeFocusElapsedSeconds({
        startedAtIso: activeSession.startedAt,
        pausedAtIso: activeSession.pausedAt,
        pausedSeconds: activeSession.pausedSeconds,
        nowMs,
      })
    : 0;
  const remainingSec = Math.max(0, activeTotalSec - elapsedSec);
  const elapsedMinsRounded = Math.max(1, Math.round(elapsedSec / 60));
  const elapsedWholeMins = Math.floor(elapsedSec / 60);
  const progressFrac = Math.min(1, elapsedSec / Math.max(1, activeTotalSec));
  const ringRadius = 62;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const strokeOffset = ringCircumference * (1 - progressFrac);

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');
  const isPaused = Boolean(activeSession?.pausedAt);

  async function handleEnableBgAlerts() {
    const res = await requestTimerNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      setBackgroundAlertsEnabled(true);
      setBgAlertsOn(true);
    }
  }

  function handleToggleBgAlerts() {
    const next = !bgAlertsOn;
    setBackgroundAlertsEnabled(next);
    setBgAlertsOn(next);
  }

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
          mode: focusMode,
        },
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Master Focus session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePause() {
    if (!activeSession || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(isPaused ? '/api/focus/resume' : '/api/focus/pause', {
        method: 'POST',
        body: { sessionId: activeSession.id },
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update pause state.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteSession(aborted: boolean, overrideMinutes?: number) {
    if (!activeSession) return;
    setBusy(true);
    setError(null);
    stopAmbientAudio();
    try {
      const actualMinutes = aborted
        ? Math.floor(elapsedSec / 60)
        : overrideMinutes ??
          Math.max(
            1,
            elapsedSec >= activeTotalSec ? activeSession.targetMinutes : Math.max(Math.round(elapsedSec / 60), 1)
          );
      const res = await apiRequest<{ xpEarned: number; session: { chapterTitle: string; actualMinutes: number } }>(
        '/api/focus/complete',
        {
          method: 'POST',
          body: {
            sessionId: activeSession.id,
            actualMinutes,
            aborted,
            distractionCount: activeSession.distractionCount,
          },
        }
      );
      setConfirmEarlyExit(false);
      await onRefresh();
      if (aborted) {
        onClose();
      } else {
        const msg = `Saved ${res.session.actualMinutes}m on ${res.session.chapterTitle} — chapter time updated, +${res.xpEarned} XP earned!`;
        setCompletionBanner(msg);
        onCelebrate?.('Focus progress saved!', msg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete focus session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTopicInFocus(topic: string) {
    if (!boundChapter || busy) return;
    setBusy(true);
    try {
      await apiRequest(`/api/chapters/${boundChapter.chapterId}/topics`, {
        method: 'POST',
        body: { topic },
      });
      await onRefresh();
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
      <div className="w-full max-w-2xl glass-card animate-modal-in rounded-2xl p-5 sm:p-6 shadow-2xl space-y-5 my-auto max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>MASTER FOCUS · REGAIN × ASTRA COCKPIT</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white truncate">
              {activeSession ? activeSession.title : 'Lock in a single-chapter focus sprint'}
            </h2>
            {activeSession && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Bound to {activeSession.subjectName} · {activeSession.chapterTitle}
                {boundChapter ? ` (${formatStudyMinutesLabel(boundChapter.studiedMinutes)} logged)` : ''}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeSession && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Minimize Focus to floating bar"
                title="Minimize to floating bar (timer keeps running)"
                className="min-h-[38px] px-2.5 rounded-xl border border-slate-300/80 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 inline-flex items-center gap-1.5"
              >
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Minimize</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleAttemptClose}
              aria-label="Close Master Focus"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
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
            <div className="p-3.5 rounded-xl glass-panel-muted text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2.5">
              <Flame className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold">Regain-style focus + Astra AI:</span> Every completed or
                saved sprint permanently adds studied minutes to your chapter, updates Activity hours
                &amp; Study Goals, earns <strong className="font-mono">+50 to +75 XP</strong>, and stays
                active even if you close or reload the app.
              </div>
            </div>

            {/* Mode selector */}
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Focus Mode
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {FOCUS_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setFocusMode(m.id);
                      if (!initialMinutes) setTargetMinutes(m.defaultMins);
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-colors ${
                      focusMode === m.id
                        ? 'border-indigo-600 bg-indigo-600/10 text-slate-900 dark:text-white'
                        : 'border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold">{m.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{m.desc}</div>
                  </button>
                ))}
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
                      {c.studiedMinutes > 0 ? ` (${formatStudyMinutesLabel(c.studiedMinutes)})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Focus block duration
                </span>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <span>Custom (min):</span>
                  <input
                    type="number"
                    min={10}
                    max={180}
                    value={targetMinutes}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isNaN(val)) setTargetMinutes(Math.max(10, Math.min(180, val)));
                    }}
                    className="w-16 min-h-[34px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {DURATION_PRESETS.map((preset) => (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() => setTargetMinutes(preset.minutes)}
                    className={`min-h-[48px] px-3 py-2 rounded-xl border text-left transition-colors press-scale ${
                      targetMinutes === preset.minutes
                        ? 'border-indigo-600 bg-indigo-600/10 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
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
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/85 dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {notifPerm === 'default' ? (
                <button
                  type="button"
                  onClick={handleEnableBgAlerts}
                  className="min-h-[38px] px-3 rounded-xl border border-indigo-500/35 text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5"
                >
                  <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Enable background timer alerts</span>
                </button>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                  {notifPerm === 'granted' && bgAlertsOn ? (
                    <>
                      <Bell className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                      <span>Background timer alerts ready</span>
                    </>
                  ) : (
                    <>
                      <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Silent mode (no browser popup)</span>
                    </>
                  )}
                </span>
              )}

              <div className="flex flex-wrap items-center gap-2">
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
                  className="min-h-[44px] px-5 py-2 rounded-xl btn-vibrant text-sm font-semibold inline-flex items-center gap-2"
                >
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>{busy ? 'Locking in…' : 'Start Master Focus'}</span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          /* Active bound session */
          <div className="space-y-5">
            {confirmEarlyExit && (
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-bold">Keep your {elapsedMinsRounded}m study progress?</p>
                    <p className="mt-0.5">
                      You can minimize this modal to keep the timer running while using other tabs, or
                      save your elapsed {elapsedMinsRounded} minute(s) straight into{' '}
                      <strong>{activeSession.chapterTitle}</strong>.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmEarlyExit(false)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                  >
                    Keep focusing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmEarlyExit(false);
                      onClose();
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl border border-indigo-500/40 text-indigo-700 dark:text-indigo-300 text-xs font-semibold"
                  >
                    Minimize to bar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCompleteSession(false, elapsedMinsRounded)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    Save {elapsedMinsRounded}m &amp; Finish
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCompleteSession(true)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-semibold"
                  >
                    Discard sprint
                  </button>
                </div>
              </div>
            )}

            {/* Timer ring + controls */}
            <div className="flex flex-col sm:flex-row items-center gap-6 p-5 rounded-2xl glass-panel-muted relative overflow-hidden">
              <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                {!isPaused && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-2 rounded-full bg-gradient-to-tr from-indigo-500/25 via-violet-500/20 to-sky-400/25 blur-lg animate-aura-breathe pointer-events-none"
                  />
                )}
                <svg className="relative w-36 h-36 -rotate-90" viewBox="0 0 144 144" aria-hidden="true">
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
                    className={`transition-all duration-700 ${
                      isPaused ? 'text-amber-500' : 'text-indigo-600 dark:text-indigo-400'
                    }`}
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
                    {isPaused ? 'PAUSED' : `Target ${activeSession.targetMinutes}m`}
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-3 text-center sm:text-left">
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Focus Shield:{' '}
                      {activeSession.distractionCount === 0
                        ? '0 tab switches'
                        : `${activeSession.distractionCount} switch${activeSession.distractionCount === 1 ? '' : 'es'}`}
                    </span>
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {elapsedWholeMins}m elapsed
                  </span>
                  {soundscape !== 'off' && (
                    <span className="inline-flex items-end gap-0.5 h-3.5" aria-label="Soundscape playing">
                      <span className="w-1 h-2.5 rounded-full bg-indigo-500 voice-wave-bar" />
                      <span className="w-1 h-3.5 rounded-full bg-violet-500 voice-wave-bar" style={{ animationDelay: '180ms' }} />
                      <span className="w-1 h-2 rounded-full bg-sky-500 voice-wave-bar" style={{ animationDelay: '340ms' }} />
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleTogglePause}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 press-scale"
                  >
                    {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isPaused ? 'Resume' : 'Pause'}</span>
                  </button>

                  <select
                    aria-label="Ambient focus soundscape"
                    value={soundscape}
                    onChange={(e) => startSoundscape(e.target.value as SoundscapeType)}
                    className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <option value="off">Audio: Off</option>
                    <option value="brown">Audio: Brown Noise</option>
                    <option value="rain">Audio: Soft Rain</option>
                    <option value="tone">Audio: Calm Drone</option>
                  </select>

                  <button
                    type="button"
                    onClick={soundscape === 'off' ? () => startSoundscape('brown') : stopAmbientAudio}
                    aria-label={soundscape === 'off' ? 'Mute off' : 'Mute audio'}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 press-scale"
                  >
                    {soundscape === 'off' ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-indigo-500" />}
                  </button>

                  {notifPerm === 'default' ? (
                    <button
                      type="button"
                      onClick={handleEnableBgAlerts}
                      className="min-h-[38px] px-2.5 rounded-xl border border-indigo-500/35 text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>Alerts</span>
                    </button>
                  ) : notifPerm === 'granted' ? (
                    <button
                      type="button"
                      onClick={handleToggleBgAlerts}
                      className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                    >
                      {bgAlertsOn ? <Bell className="w-3.5 h-3.5 text-emerald-500" /> : <BellOff className="w-3.5 h-3.5" />}
                      <span>{bgAlertsOn ? 'Alerts On' : 'Alerts Off'}</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setShowMistakeForm((v) => !v)}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Log mistake</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCompleteSession(false)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {busy
                        ? 'Saving…'
                        : elapsedSec >= activeTotalSec
                          ? 'Complete Focus & Claim XP'
                          : `Save ${elapsedMinsRounded}m & Complete`}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* In-Focus Chapter Topic Checklist */}
            {boundChapter && boundChapter.topics.length > 0 && (
              <div className="p-4 rounded-xl glass-panel-muted space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Chapter Topics ({boundChapter.completedTopics.length}/{boundChapter.topics.length} done)
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Check off topics as you cover them (+20 XP each)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {boundChapter.topics.map((topic) => {
                    const checked = boundChapter.completedTopics.includes(topic);
                    return (
                      <button
                        key={topic}
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggleTopicInFocus(topic)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors text-left ${
                          checked
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-300/80 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-500/50'
                        }`}
                      >
                        {checked ? '✓ ' : ''}
                        {topic}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {mistakeSaved && (
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                {mistakeSaved}
              </div>
            )}

            {showMistakeForm && (
              <form
                onSubmit={handleLogQuickMistake}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 glass-panel-muted space-y-2.5"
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

            {/* Inline Astra AI Micro-Coach */}
            <div className="p-4 rounded-xl border border-indigo-500/25 bg-indigo-500/5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Astra AI Focus Coach · Unstick yourself without leaving Focus</span>
                </span>
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={handleFetchFocusHint}
                  className="min-h-[36px] px-3 rounded-lg btn-vibrant text-xs font-semibold"
                >
                  {aiLoading ? 'Thinking…' : 'Get AI Hint'}
                </button>
              </div>
              <input
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="Optional: paste a quick doubt from this chapter before clicking Get AI Hint"
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-slate-950 text-xs"
              />
              {aiGuidance && (
                <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200">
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
