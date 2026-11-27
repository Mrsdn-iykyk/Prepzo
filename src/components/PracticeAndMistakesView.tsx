import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import { MISTAKE_CONFIG } from '../engine/config';
import type { Difficulty, MistakeCategory } from '../engine/types';
import { apiRequest } from '../lib/api';
import { processUploadedImageFile } from '../lib/imageUpload';
import type { DashboardBundle, MistakeDTO } from '../types/app';
import { RichMathText } from './MathText';

interface PracticeAndMistakesViewProps {
  bundle: DashboardBundle;
  onRefresh: () => Promise<void>;
}

export function PracticeAndMistakesView({ bundle, onRefresh }: PracticeAndMistakesViewProps) {
  const [tab, setTab] = useState<'practice' | 'mistakes'>('mistakes');

  // External practice logger state
  const [subjectId, setSubjectId] = useState(bundle.subjects[0]?.id || 'subj-math');
  const subjectChapters = bundle.subjects.find((s) => s.id === subjectId)?.chapters ?? [];
  const [chapterId, setChapterId] = useState(subjectChapters[0]?.id || '');
  const [eventType, setEventType] = useState<'question_accuracy' | 'concept_check' | 'chapter_test'>(
    'question_accuracy'
  );
  const [totalItems, setTotalItems] = useState('20');
  const [correctItems, setCorrectItems] = useState('16');
  const [includesPyq, setIncludesPyq] = useState(true);
  const [textbookDone, setTextbookDone] = useState(true);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [practiceNotes, setPracticeNotes] = useState('');

  // Mistake journal state
  const [mistakeFilterStatus, setMistakeFilterStatus] = useState<'all' | 'open' | 'closed'>('open');
  const [mistakeFilterCategory, setMistakeFilterCategory] = useState<string>('all');
  const [selectedMistake, setSelectedMistake] = useState<MistakeDTO | null>(null);
  const [mSubjectId, setMSubjectId] = useState(bundle.subjects[0]?.id || 'subj-math');
  const mChapters = bundle.subjects.find((s) => s.id === mSubjectId)?.chapters ?? [];
  const [mChapterId, setMChapterId] = useState(mChapters[0]?.id || '');
  const [mCategory, setMCategory] = useState<MistakeCategory>('concept');
  const [mIsUnsolved, setMIsUnsolved] = useState(false);
  const [mPrompt, setMPrompt] = useState('');
  const [mFixNote, setMFixNote] = useState('');
  const [mImageDataUrl, setMImageDataUrl] = useState<string | null>(null);
  const [mImageSizeKb, setMImageSizeKb] = useState<number | null>(null);
  const [mImageError, setMImageError] = useState<string | null>(null);
  const [mUploadingImage, setMUploadingImage] = useState(false);
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  const [reattemptNote, setReattemptNote] = useState('');

  // AI Mistake Coach responses keyed by mistake id
  const [coachMap, setCoachMap] = useState<Record<string, { loading: boolean; advice?: string; error?: string }>>({});

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredMistakes = useMemo(() => {
    return bundle.mistakes.filter((m) => {
      if (mistakeFilterStatus !== 'all' && m.status !== mistakeFilterStatus) return false;
      if (mistakeFilterCategory !== 'all' && m.category !== mistakeFilterCategory) return false;
      return true;
    });
  }, [bundle.mistakes, mistakeFilterStatus, mistakeFilterCategory]);

  async function handlePracticeSubmit(e: FormEvent) {
    e.preventDefault();
    const targetChapterId = chapterId || subjectChapters[0]?.id;
    if (!targetChapterId) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiRequest(`/api/chapters/${targetChapterId}/practice`, {
        method: 'POST',
        body: {
          eventType,
          totalItems: Number(totalItems),
          correctItems: Number(correctItems),
          includesPyq,
          textbookDone,
          difficulty,
          notes: practiceNotes,
        },
        queueIfOffline: true,
      });
      setPracticeNotes('');
      setStatusMsg('External practice logged at 0.5× self-reported evidence weight.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to log practice.');
    } finally {
      setBusy(false);
    }
  }

  async function handleMistakeImageChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMUploadingImage(true);
    setMImageError(null);
    try {
      const processed = await processUploadedImageFile(file);
      setMImageDataUrl(processed.dataUrl);
      setMImageSizeKb(processed.sizeKb);
    } catch (err) {
      setMImageError(err instanceof Error ? err.message : 'Could not load image.');
    } finally {
      setMUploadingImage(false);
    }
  }

  async function handleAddMistake(e: FormEvent) {
    e.preventDefault();
    const targetChapterId = mChapterId || mChapters[0]?.id;
    if (!targetChapterId) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const unsolvedFlag = mIsUnsolved || mCategory === 'unsolved';
      await apiRequest('/api/mistakes', {
        method: 'POST',
        body: {
          subjectId: mSubjectId,
          chapterId: targetChapterId,
          category: unsolvedFlag ? 'unsolved' : mCategory,
          promptSummary: mPrompt,
          fixNote: mFixNote,
          isUnsolved: unsolvedFlag,
          imageDataUrl: mImageDataUrl,
        },
      });
      setMPrompt('');
      setMFixNote('');
      setMIsUnsolved(false);
      setMCategory('concept');
      setMImageDataUrl(null);
      setMImageSizeKb(null);
      setStatusMsg(
        unsolvedFlag
          ? 'Unsolved question logged to Mistake Journal & Dashboard. Click "Ask AI Coach" for a step-by-step solution.'
          : 'Mistake added to journal and Dashboard. Close it with 2 correct reattempts on different days.'
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not log mistake.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReattempt(mistakeId: string, correct: boolean) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{
        result: { status: 'open' | 'closed'; distinctCorrectDays: number; remainingToClose: number };
      }>(`/api/mistakes/${mistakeId}/reattempt`, {
        method: 'POST',
        body: { correct, note: reattemptNote },
      });
      setReattemptNote('');
      setStatusMsg(
        res.result.status === 'closed'
          ? 'Mistake closed after 2 different-day correct reattempts.'
          : `Reattempt recorded (${res.result.distinctCorrectDays}/2 distinct correct days).`
      );
      await onRefresh();
      setSelectedMistake(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save reattempt.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAskMistakeCoach(mistakeId: string) {
    setCoachMap((prev) => ({ ...prev, [mistakeId]: { loading: true } }));
    try {
      const res = await apiRequest<{ advice: string }>('/api/ai/coach', {
        method: 'POST',
        body: { mistakeId },
      });
      setCoachMap((prev) => ({ ...prev, [mistakeId]: { loading: false, advice: res.advice } }));
    } catch (err) {
      setCoachMap((prev) => ({
        ...prev,
        [mistakeId]: {
          loading: false,
          error: err instanceof Error ? err.message : 'AI coach unavailable.',
        },
      }));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Practice &amp; mistake journal
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Log practice results, track mistakes shown on your Dashboard, and ask the AI Coach for
            targeted fixes.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTab('mistakes')}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              tab === 'mistakes'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Mistake journal ({bundle.mistakes.filter((m) => m.status === 'open').length} open)
          </button>
          <button
            type="button"
            onClick={() => setTab('practice')}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              tab === 'practice'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Log external practice
          </button>
        </div>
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

      {bundle.recurringMistakeFlags.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs space-y-1">
            <p className="font-semibold text-amber-800 dark:text-amber-300">
              Recurring mistake pattern detected (3+ in 14 days)
            </p>
            {bundle.recurringMistakeFlags.map((flag, i) => {
              const ch = bundle.chapters.find((c) => c.chapterId === flag.chapterId);
              return (
                <p key={i} className="text-slate-700 dark:text-slate-300">
                  {ch?.title ?? flag.chapterId}: {flag.countIn14Days}{' '}
                  <span className="font-semibold">{flag.category}</span> mistakes in the last 14 days.
                </p>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'practice' ? (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handlePracticeSubmit}
            className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Log textbook or sample-paper practice (default 0.5h / 20 Qs)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Self-reported results count at 0.5× weight; in-app AI Quizzes count at full 1.0×
                verified weight.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
                <select
                  value={subjectId}
                  onChange={(e) => {
                    const nextSubj = e.target.value;
                    setSubjectId(nextSubj);
                    const firstCh =
                      bundle.subjects.find((s) => s.id === nextSubj)?.chapters[0]?.id || '';
                    setChapterId(firstCh);
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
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
                  value={chapterId || subjectChapters[0]?.id || ''}
                  onChange={(e) => setChapterId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  {subjectChapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.chapterNumber}. {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Activity type</label>
                <select
                  value={eventType}
                  onChange={(e) =>
                    setEventType(
                      e.target.value as 'question_accuracy' | 'concept_check' | 'chapter_test'
                    )
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  <option value="question_accuracy">Practice questions</option>
                  <option value="concept_check">Concept check</option>
                  <option value="chapter_test">Chapter test</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Total items</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  required
                  value={totalItems}
                  onChange={(e) => setTotalItems(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Correct</label>
                <input
                  type="number"
                  min={0}
                  max={200}
                  required
                  value={correctItems}
                  onChange={(e) => setCorrectItems(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 min-h-[44px]">
                <input
                  type="checkbox"
                  checked={includesPyq}
                  onChange={(e) => setIncludesPyq(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span>Included previous-year board questions (PYQs)</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 min-h-[44px]">
                <input
                  type="checkbox"
                  checked={textbookDone}
                  onChange={(e) => setTextbookDone(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span>Textbook work finished for this chapter</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Difficulty</label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Notes (optional)</label>
                <input
                  type="text"
                  value={practiceNotes}
                  onChange={(e) => setPracticeNotes(e.target.value)}
                  placeholder="e.g. Ex 8.4 Q5 proofs"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
            >
              {busy ? 'Saving…' : 'Save practice log'}
            </button>
          </form>

          <aside className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <ClipboardCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              How practice advances chapters
            </h2>
            <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <li>
                <strong className="text-slate-900 dark:text-white">Learning → Practising:</strong> textbook or lecture marked done + concept check 60% or higher.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-white">Practising → Revising:</strong> 20+ practice questions logged including previous-year board questions.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-white">Repair flag:</strong> any recall or test below 40% adds targeted repair work automatically.
              </li>
            </ul>
          </aside>
        </section>
      ) : (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Mistake Queue */}
          <div className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                {(['open', 'closed', 'all'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setMistakeFilterStatus(s)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold capitalize ${
                      mistakeFilterStatus === s
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <select
                aria-label="Filter by mistake category"
                value={mistakeFilterCategory}
                onChange={(e) => setMistakeFilterCategory(e.target.value)}
                className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-900 capitalize"
              >
                <option value="all">All categories</option>
                {MISTAKE_CONFIG.categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {filteredMistakes.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">No mistakes in this view</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Log calculation slips, sign errors, or concept gaps on the right as you study.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredMistakes.map((m) => {
                  const coach = coachMap[m.id];
                  return (
                    <li key={m.id} className="py-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-slate-900 dark:text-white">{m.chapterTitle}</strong>
                          <span>·</span>
                          <span className="capitalize">{m.category}</span>
                          {(m.isUnsolved || m.category === 'unsolved') && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                              Unsolved · Not done yet
                            </span>
                          )}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            m.status === 'closed'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {m.status === 'closed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {m.status === 'closed'
                              ? 'Closed (2/2 days)'
                              : `Open (${m.distinctCorrectDays}/2 distinct days)`}
                          </span>
                        </span>
                      </div>
                      <p className="text-sm font-medium text-slate-900 dark:text-white">
                        {m.promptSummary}
                      </p>
                      {m.imageDataUrl && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setZoomedImageUrl(m.imageDataUrl)}
                            className="group relative inline-block rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 hover:ring-2 hover:ring-indigo-500"
                          >
                            <img
                              src={m.imageDataUrl}
                              alt="Uploaded mistake photo"
                              className="max-h-36 w-auto object-contain bg-slate-100 dark:bg-slate-950"
                            />
                            <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-semibold inline-flex items-center gap-1">
                              <ZoomIn className="w-3 h-3" aria-hidden="true" />
                              Zoom
                            </span>
                          </button>
                        </div>
                      )}
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {m.fixNote ? `Fix rule: ${m.fixNote}` : 'Unsolved question — use Ask AI Coach below to generate a solution.'}
                      </p>

                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        {m.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => setSelectedMistake(m)}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-indigo-500/30 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10"
                          >
                            Log reattempt
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={coach?.loading}
                          onClick={() => handleAskMistakeCoach(m.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-violet-500/30 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:bg-violet-500/10 inline-flex items-center gap-1.5"
                        >
                          {coach?.loading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>Ask AI Coach</span>
                        </button>
                      </div>

                      {coach?.error && (
                        <div role="alert" className="p-2.5 rounded-lg bg-rose-500/10 text-xs text-rose-600 dark:text-rose-300">
                          {coach.error}
                        </div>
                      )}
                      {coach?.advice && (
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-indigo-500/20 text-xs text-slate-800 dark:text-slate-200">
                          <div className="font-semibold text-indigo-600 dark:text-indigo-400 mb-1">
                            AI Coach Fix
                          </div>
                          <RichMathText text={coach.advice} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Right: Log New Mistake */}
          <form
            onSubmit={handleAddMistake}
            className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <Plus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Log a new mistake
              </h2>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
              <select
                value={mSubjectId}
                onChange={(e) => {
                  const next = e.target.value;
                  setMSubjectId(next);
                  setMChapterId(bundle.subjects.find((s) => s.id === next)?.chapters[0]?.id || '');
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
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
                value={mChapterId || mChapters[0]?.id || ''}
                onChange={(e) => setMChapterId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
              >
                {mChapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 cursor-pointer">
              <input
                type="checkbox"
                checked={mIsUnsolved}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setMIsUnsolved(checked);
                  if (checked) {
                    setMCategory('unsolved');
                  } else if (mCategory === 'unsolved') {
                    setMCategory('concept');
                  }
                }}
                className="w-4 h-4 mt-0.5 accent-indigo-600"
              />
              <span className="text-xs text-slate-800 dark:text-slate-200 leading-snug">
                <strong>Question not done yet (Couldn’t solve)</strong>
                <span className="block text-slate-600 dark:text-slate-400 mt-0.5">
                  Log this even without a fix rule yet, and upload a photo so AI Coach can solve it step by step.
                </span>
              </span>
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Mistake category</label>
              <select
                value={mCategory}
                onChange={(e) => {
                  const cat = e.target.value as MistakeCategory;
                  setMCategory(cat);
                  setMIsUnsolved(cat === 'unsolved');
                }}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900 capitalize"
              >
                {MISTAKE_CONFIG.categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === 'unsolved' ? 'unsolved (not done yet)' : cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {mIsUnsolved ? 'Question summary or where you got stuck' : 'What went wrong?'}
              </label>
              <textarea
                rows={2}
                required
                value={mPrompt}
                onChange={(e) => setMPrompt(e.target.value)}
                placeholder={
                  mIsUnsolved
                    ? 'e.g. Q14 Ex 8.4 prove LHS = RHS — got stuck after converting to sin/cos'
                    : 'e.g. Forgot to convert cm to m before applying R = ρl/A'
                }
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {mIsUnsolved ? 'Where did you get stuck? (optional — AI Coach can solve)' : 'How to avoid next time'}
              </label>
              <textarea
                rows={2}
                required={!mIsUnsolved && mCategory !== 'unsolved'}
                value={mFixNote}
                onChange={(e) => setMFixNote(e.target.value)}
                placeholder={
                  mIsUnsolved
                    ? 'Optional: note the step where you stopped'
                    : 'e.g. Box SI units on top of every numerical before substituting'
                }
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Question photo (optional · PNG/JPG/WebP)
                </span>
                {mImageSizeKb && (
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {mImageSizeKb} KB
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                Crop tightly around the printed question or your rough work under good lighting so AI Coach reads every symbol accurately.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>{mUploadingImage ? 'Optimising photo…' : mImageDataUrl ? 'Replace photo' : 'Upload question photo'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleMistakeImageChange}
                    className="sr-only"
                  />
                </label>
                {mImageDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setMImageDataUrl(null);
                      setMImageSizeKb(null);
                      setMImageError(null);
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Remove photo</span>
                  </button>
                )}
              </div>
              {mImageError && (
                <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                  {mImageError}
                </p>
              )}
              {mImageDataUrl && (
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-2">
                  <img
                    src={mImageDataUrl}
                    alt="Selected mistake question"
                    className="max-h-40 w-auto mx-auto object-contain rounded-lg"
                  />
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={busy || mUploadingImage}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
            >
              {mIsUnsolved ? 'Log unsolved question' : 'Add to mistake journal'}
            </button>
          </form>
        </section>
      )}

      {/* Reattempt modal */}
      {selectedMistake && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reattempt-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h2 id="reattempt-title" className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Reattempt mistake
            </h2>
            <p className="text-sm text-slate-800 dark:text-slate-200">{selectedMistake.promptSummary}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Progress: {selectedMistake.distinctCorrectDays}/2 correct reattempts on different days.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Reattempt note (optional)
              </label>
              <input
                type="text"
                value={reattemptNote}
                onChange={(e) => setReattemptNote(e.target.value)}
                placeholder="How did the reattempt go?"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedMistake(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleReattempt(selectedMistake.id, false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-rose-500/35 text-xs font-semibold text-rose-600 dark:text-rose-400"
              >
                Missed again
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleReattempt(selectedMistake.id, true)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                Solved cleanly
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox modal for mistake photos */}
      {zoomedImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mistake photo zoom"
          onClick={() => setZoomedImageUrl(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-700 shadow-2xl space-y-2"
          >
            <img
              src={zoomedImageUrl}
              alt="Mistake question full view"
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
