import { useState } from 'react';
import { Calendar, CheckCircle2, Clock, Moon, Sun } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { ThemeMode } from '../lib/theme';
import type { DashboardBundle } from '../types/app';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface OnboardingFlowProps {
  bundle: DashboardBundle;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onComplete: () => void;
}

export function OnboardingFlow({
  bundle,
  theme,
  onToggleTheme,
  onComplete,
}: OnboardingFlowProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [mathVariant, setMathVariant] = useState<'Standard' | 'Basic'>(
    bundle.profile.mathVariant === 'Basic' ? 'Basic' : 'Standard'
  );
  const [englishCourse, setEnglishCourse] = useState(bundle.profile.englishCourse);
  const [bengaliCourse, setBengaliCourse] = useState(bundle.profile.bengaliCourse);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>(bundle.selectedSubjectIds);

  const [exams, setExams] = useState(() => {
    const existingMap = new Map(bundle.exams.map((ex) => [ex.subjectId, ex]));
    return bundle.availableSubjects.map((s) => {
      const existing = existingMap.get(s.id);
      return {
        subjectId: s.id,
        subjectName: s.name,
        examDate: existing?.examDate ?? '2027-03-08',
        targetScore: existing?.targetScore || 100,
      };
    });
  });

  function toggleOnboardingSubject(id: string) {
    setSelectedSubjectIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  }

  const [availability, setAvailability] = useState(
    bundle.availability.map((a) => ({ ...a }))
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveAndFinish(skipToDefaults = false) {
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/api/onboarding', {
        method: 'POST',
        body: skipToDefaults
          ? { profile: { onboardingCompleted: true } }
          : {
              selectedSubjectIds,
              profile: {
                mathVariant,
                englishCourse,
                bengaliCourse,
                onboardingCompleted: true,
              },
              exams: exams
                .filter((e) => selectedSubjectIds.includes(e.subjectId))
                .map((e) => ({
                  subjectId: e.subjectId,
                  examDate: e.examDate,
                  targetScore: Number(e.targetScore),
                })),
              availability,
            },
      });
      onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save setup.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6FB] dark:bg-[#090D16] text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 sm:p-6 astra-grid-bg">
      <div className="w-full max-w-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              Step {step} of 3 · CBSE Class 10 Setup
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              {step === 1
                ? 'Confirm your course variants'
                : step === 2
                  ? 'Confirm 2027 exam dates & 100% target'
                  : 'Set daily target study hours'}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => saveAndFinish(true)}
              className="min-h-[44px] px-3 text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
            >
              Skip with defaults
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mt-4 p-3 rounded-xl bg-rose-500/10 text-sm text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        {step === 1 && (
          <div className="mt-6 space-y-5">
            <div>
              <span className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                Enrolled CBSE Class 10 subjects ({selectedSubjectIds.length} active)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {bundle.availableSubjects.map((subj) => {
                  const checked = selectedSubjectIds.includes(subj.id);
                  return (
                    <label
                      key={subj.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-slate-900 dark:text-white font-semibold'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOnboardingSubject(subj.id)}
                          className="w-4 h-4 accent-indigo-600 shrink-0"
                        />
                        <span className="truncate">
                          {subj.name} ({subj.code})
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {subj.chaptersCount} ch
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                Mathematics variant
              </span>
              <div className="grid grid-cols-2 gap-3">
                {(['Standard', 'Basic'] as const).map((variant) => (
                  <button
                    key={variant}
                    type="button"
                    onClick={() => setMathVariant(variant)}
                    className={`min-h-[44px] px-4 py-3 rounded-xl border text-left text-sm font-medium transition-colors ${
                      mathVariant === variant
                        ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <div>Mathematics ({variant})</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {variant === 'Standard' ? 'Code 041' : 'Code 241'}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="onb-english" className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1">
                English course code
              </label>
              <select
                id="onb-english"
                value={englishCourse}
                onChange={(e) => setEnglishCourse(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="English Language & Literature (184)">
                  English Language &amp; Literature (184)
                </option>
                <option value="English Communicative (101)">
                  English Communicative (101)
                </option>
              </select>
            </div>

            <div>
              <label htmlFor="onb-bengali" className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1">
                Second language course
              </label>
              <select
                id="onb-bengali"
                value={bengaliCourse}
                onChange={(e) => setBengaliCourse(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="Bengali (005)">Bengali (005)</option>
                <option value="Bengali Elective / Alternative">Bengali Elective / Alternative</option>
              </select>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="mt-6 space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>
                Default target score is set to 100%. Verify dates against cbse.gov.in and customise
                any subject below.
              </span>
            </p>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {exams
                .filter((ex) => selectedSubjectIds.includes(ex.subjectId))
                .map((ex) => {
                  const idx = exams.findIndex((x) => x.subjectId === ex.subjectId);
                  return (
                    <div
                      key={ex.subjectId}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="font-medium text-sm text-slate-900 dark:text-white">
                        {ex.subjectName}
                      </div>
                      <div className="flex items-center gap-3">
                        <label className="text-xs text-slate-600 dark:text-slate-400">
                          Date
                          <input
                            type="date"
                            min={bundle.today}
                            value={ex.examDate}
                            onChange={(e) => {
                              const next = [...exams];
                              next[idx] = { ...ex, examDate: e.target.value };
                              setExams(next);
                            }}
                            className="ml-2 min-h-[44px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white tabular-nums"
                          />
                        </label>
                        <label className="text-xs text-slate-600 dark:text-slate-400">
                          Target %
                          <input
                            type="number"
                            min={40}
                            max={100}
                            value={ex.targetScore}
                            onChange={(e) => {
                              const next = [...exams];
                              next[idx] = { ...ex, targetScore: Number(e.target.value) };
                              setExams(next);
                            }}
                            className="ml-2 w-16 min-h-[44px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white tabular-nums"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="mt-6 space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>
                Enter free study hours after school and coaching. PREPZO schedules up to 85% of
                free time and keeps one light half-day each week.
              </span>
            </p>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {availability.map((a, idx) => {
                const hoursVal = Number((a.freeMinutes / 60).toFixed(2));
                return (
                  <div
                    key={a.dayOfWeek}
                    className="p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <span className="text-sm font-medium text-slate-900 dark:text-white w-28">
                      {DAY_NAMES[a.dayOfWeek]}
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="text-xs text-slate-600 dark:text-slate-400">
                        Target hours
                        <input
                          type="number"
                          min={0}
                          max={10}
                          step={0.5}
                          value={hoursVal}
                          onChange={(e) => {
                            const hrs = Math.max(0, Math.min(10, Number(e.target.value) || 0));
                            const next = [...availability];
                            next[idx] = { ...a, freeMinutes: Math.round(hrs * 60) };
                            setAvailability(next);
                          }}
                          className="ml-2 w-20 min-h-[44px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white tabular-nums"
                        />
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 min-h-[44px]">
                        <input
                          type="checkbox"
                          checked={a.isLightHalfDay}
                          onChange={(e) => {
                            const next = [...availability];
                            next[idx] = { ...a, isLightHalfDay: e.target.checked };
                            setAvailability(next);
                          }}
                          className="w-4 h-4 accent-indigo-600"
                        />
                        <span>Light half-day</span>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Back
            </button>
          ) : (
            <div />
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => saveAndFinish(false)}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? 'Generating plan…' : 'Generate my study plan'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
