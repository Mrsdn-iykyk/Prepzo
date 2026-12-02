import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  ExternalLink,
  Flag,
  Info,
  Lock,
  PlayCircle,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Target,
  Zap,
} from 'lucide-react';
import { CHAPTER_STAGE_CHECKLIST } from '../engine/config';
import { OPTIONAL_SUBJECT_IDS } from '../db/seedData';
import {
  shouldCelebrateChapterCompletion,
  shouldCelebrateGoalCompletion,
} from '../engine/celebrationHelpers';
import { buildChapterRoadmap } from '../engine/roadmap';
import { formatStudyMinutesLabel } from '../engine/timerUtils';
import type { ChapterEntryPath, ChapterStudyMode } from '../engine/types';
import { apiRequest, getStoredPreference, setStoredPreference } from '../lib/api';
import type { DashboardBundle, StudyGoalDTO, SubjectChapterDTO } from '../types/app';
import { ChapterStateIndicator } from './StatusBadge';
import { MathText, RichMathText } from './MathText';
import type { AiDrawerTriggerOptions } from './AstraAiDrawer';

interface SyllabusViewProps {
  bundle: DashboardBundle;
  selectedChapterId: string | null;
  onSelectChapter: (chapterId: string | null) => void;
  onRefresh: () => Promise<void>;
  onOpenAi: (opts?: AiDrawerTriggerOptions) => void;
  onStartFocus: (chapterId?: string | null, plannedMinutes?: number | null) => void;
  onOpenSubjectsModal?: () => void;
  onCelebrate?: (title: string, subtitle?: string) => void;
}

export function SyllabusView({
  bundle,
  selectedChapterId,
  onSelectChapter,
  onRefresh,
  onOpenAi,
  onStartFocus,
  onOpenSubjectsModal,
  onCelebrate,
}: SyllabusViewProps) {
  const [viewMode, setViewModeState] = useState<'syllabus' | 'mastery'>(() =>
    getStoredPreference('syllabus_view_mode', 'syllabus') === 'mastery' ? 'mastery' : 'syllabus'
  );
  const [quickStudyMode, setQuickStudyModeState] = useState(
    () => getStoredPreference('quick_study_mode', '') === '1'
  );
  const [activeSubjectId, setActiveSubjectIdState] = useState<string>(() => {
    const saved = getStoredPreference('syllabus_subject_id', '');
    if (saved && bundle.subjects.some((s) => s.id === saved)) return saved;
    return bundle.subjects[0]?.id || 'subj-math';
  });
  const setViewMode = (next: 'syllabus' | 'mastery') => {
    setViewModeState(next);
    setStoredPreference('syllabus_view_mode', next);
  };
  const setQuickStudyMode = (updater: boolean | ((prev: boolean) => boolean)) => {
    setQuickStudyModeState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      setStoredPreference('quick_study_mode', next ? '1' : '0');
      return next;
    });
  };
  const setActiveSubjectId = (id: string) => {
    setActiveSubjectIdState(id);
    setStoredPreference('syllabus_subject_id', id);
  };
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [customStudyMinutes, setCustomStudyMinutes] = useState('30');
  const [showOptionalPicker, setShowOptionalPicker] = useState(false);

  // Study goals in Syllabus
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTargetHours, setGoalTargetHours] = useState('2');
  const [goalPriority, setGoalPriority] = useState<'high' | 'normal'>('high');
  const [goalBusy, setGoalBusy] = useState(false);

  // Quick concept-check / test form inside chapter detail
  const [checkType, setCheckType] = useState<'concept_check' | 'question_accuracy' | 'chapter_test'>(
    'concept_check'
  );
  const [totalItems, setTotalItems] = useState('5');
  const [correctItems, setCorrectItems] = useState('4');
  const [includesPyq, setIncludesPyq] = useState(false);

  // Editable revision date state
  const [editRevDate, setEditRevDate] = useState('');

  // Per-step inline AI assist state
  const [stepAiLoadingId, setStepAiLoadingId] = useState<string | null>(null);
  const [stepAiGuidance, setStepAiGuidance] = useState<Record<string, string>>({});
  const [stepAiError, setStepAiError] = useState<string | null>(null);

  useEffect(() => {
    if (!bundle.subjects.some((s) => s.id === activeSubjectId) && bundle.subjects[0]) {
      setActiveSubjectId(bundle.subjects[0].id);
    }
  }, [bundle.subjects, activeSubjectId]);

  const selectedChapter: SubjectChapterDTO | null = useMemo(() => {
    if (!selectedChapterId) return null;
    return bundle.chapters.find((c) => c.chapterId === selectedChapterId) ?? null;
  }, [bundle.chapters, selectedChapterId]);

  useEffect(() => {
    if (selectedChapter) {
      setEditRevDate(selectedChapter.revision.nextDueDate);
      setFeedback(null);
      setStepAiGuidance({});
      setStepAiError(null);
    }
  }, [selectedChapter?.chapterId, selectedChapter?.revision.nextDueDate]);

  const filteredChapters = useMemo(() => {
    return bundle.chapters.filter((ch) => {
      if (viewMode === 'syllabus' && ch.subjectId !== activeSubjectId) return false;
      if (stateFilter === 'repair') return ch.repairFlag;
      if (stateFilter === 'due') return ch.revision.isDue;
      if (stateFilter !== 'all') return ch.state === stateFilter;
      return true;
    });
  }, [bundle.chapters, viewMode, activeSubjectId, stateFilter]);

  const masterySorted = useMemo(() => {
    return [...filteredChapters].sort((a, b) => a.mastery.score - b.mastery.score);
  }, [filteredChapters]);

  const roadmap = useMemo(() => {
    if (!selectedChapter) return null;
    return buildChapterRoadmap({
      entryPath: selectedChapter.entryPath,
      studyMode: selectedChapter.studyMode,
      lectureOrNcertDone: selectedChapter.lectureOrNcertDone,
      samplePaperDone: selectedChapter.samplePaperDone,
      totalQuestionsPractised: selectedChapter.totalQuestionsPractised,
      pyqQuestionsPractised: selectedChapter.pyqQuestionsPractised,
      openMistakesTotal: selectedChapter.openMistakesTotal,
      lastConceptCheckScore: selectedChapter.lastConceptCheckScore,
      lastTestScore: selectedChapter.lastTestScore,
      mastery: selectedChapter.mastery,
      nextDueDate: selectedChapter.revision.nextDueDate,
    });
  }, [selectedChapter]);

  async function handleRoadmapPatch(
    chapterId: string,
    payload: {
      entryPath?: ChapterEntryPath;
      studyMode?: ChapterStudyMode;
      lectureOrNcertDone?: boolean;
      samplePaperDone?: boolean;
      markCompleted?: boolean;
      studiedMinutesToAdd?: number;
    }
  ) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/chapters/${chapterId}/roadmap`, {
        method: 'PATCH',
        body: payload,
      });
      setFeedback(
        payload.studiedMinutesToAdd && payload.studiedMinutesToAdd > 0
          ? `Logged +${payload.studiedMinutesToAdd}m of study time!`
          : payload.markCompleted === true
            ? 'Chapter marked completed! Confetti & +60 XP unlocked.'
            : payload.markCompleted === false
              ? 'Chapter completion cleared.'
              : 'Chapter roadmap updated.'
      );
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update roadmap.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleChapterCompleted(ch: SubjectChapterDTO) {
    const nextCompleted = !ch.isCompleted;
    await handleRoadmapPatch(ch.chapterId, { markCompleted: nextCompleted });
    if (
      shouldCelebrateChapterCompletion({
        wasCompleted: ch.isCompleted,
        nowCompleted: nextCompleted,
        justCompletedAllTopics: false,
        completedTopicsCount: ch.completedTopics.length,
        totalTopicsCount: ch.topics.length,
      })
    ) {
      onCelebrate?.('Chapter completed!', `${ch.title} marked complete (+60 XP)`);
    }
  }

  async function handleUpdateRevisionDate(chapterId: string, resetToScientific = false) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/chapters/${chapterId}/revision-date`, {
        method: 'PATCH',
        body: resetToScientific ? { resetToScientific: true } : { nextDueDate: editRevDate },
      });
      setFeedback(
        resetToScientific
          ? 'Revision date reset to scientific spaced schedule.'
          : 'Revision date updated.'
      );
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update revision date.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleChecklist(chapterId: string, itemId: string) {
    setBusy(true);
    try {
      await apiRequest(`/api/chapters/${chapterId}/checklist`, {
        method: 'POST',
        body: { checklistId: itemId },
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickEvidenceSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedChapter) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/chapters/${selectedChapter.chapterId}/practice`, {
        method: 'POST',
        body: {
          eventType: checkType,
          totalItems: Number(totalItems),
          correctItems: Number(correctItems),
          includesPyq,
          textbookDone: selectedChapter.textbookDone || checkType === 'concept_check',
        },
      });
      setFeedback('Evidence logged and Mastery updated.');
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not save evidence.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTopic(chapterId: string, topic: string) {
    setBusy(true);
    setFeedback(null);
    const targetChapter = bundle.chapters.find((c) => c.chapterId === chapterId);
    const prevDone = targetChapter?.completedTopics.length ?? 0;
    const total = targetChapter?.topics.length ?? 0;
    try {
      const res = await apiRequest<{ added: boolean; xpEarned: number }>(
        `/api/chapters/${chapterId}/topics`,
        {
          method: 'POST',
          body: { topic },
        }
      );
      if (res.added && res.xpEarned > 0) {
        setFeedback(`Topic "${topic}" mastered (+${res.xpEarned} XP)!`);
      }
      if (
        res.added &&
        shouldCelebrateChapterCompletion({
          wasCompleted: targetChapter?.isCompleted ?? false,
          nowCompleted: targetChapter?.isCompleted ?? false,
          justCompletedAllTopics: total > 0 && prevDone + 1 >= total,
          completedTopicsCount: prevDone + 1,
          totalTopicsCount: total,
        })
      ) {
        onCelebrate?.('All chapter topics mastered!', targetChapter?.title ?? 'Chapter completed');
      }
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update topic.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSyllabusGoal(e: FormEvent) {
    e.preventDefault();
    if (!goalTitle.trim()) return;
    setGoalBusy(true);
    setFeedback(null);
    const baseDate = new Date(`${bundle.today}T00:00:00Z`);
    baseDate.setUTCDate(baseDate.getUTCDate() + 7);
    const defaultDueDate = baseDate.toISOString().slice(0, 10);
    try {
      await apiRequest('/api/goals', {
        method: 'POST',
        body: {
          title: goalTitle.trim(),
          subjectId: selectedChapter?.subjectId ?? activeSubjectId ?? null,
          chapterId: selectedChapter?.chapterId ?? null,
          targetHours: Number(goalTargetHours) || 2,
          dueDate: defaultDueDate,
          priority: goalPriority,
        },
      });
      setGoalTitle('');
      setFeedback(
        goalPriority === 'high'
          ? 'High-priority study goal added to your syllabus.'
          : 'Study goal added to your syllabus.'
      );
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not create study goal.');
    } finally {
      setGoalBusy(false);
    }
  }

  async function handleToggleGoalStatus(g: StudyGoalDTO) {
    setGoalBusy(true);
    setFeedback(null);
    const nextStatus = g.status === 'completed' ? 'active' : 'completed';
    try {
      await apiRequest(`/api/goals/${g.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      if (
        shouldCelebrateGoalCompletion({
          prevStatus: g.status,
          nextStatus,
          priority: g.priority,
        })
      ) {
        onCelebrate?.('High-priority study goal finished!', g.title);
        setFeedback(`High-priority goal "${g.title}" completed!`);
      } else if (nextStatus === 'completed') {
        setFeedback(`Study goal "${g.title}" marked complete.`);
      }
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update goal status.');
    } finally {
      setGoalBusy(false);
    }
  }

  async function handleToggleGoalPriority(g: StudyGoalDTO) {
    setGoalBusy(true);
    setFeedback(null);
    const nextPriority = g.priority === 'high' ? 'normal' : 'high';
    try {
      await apiRequest(`/api/goals/${g.id}`, {
        method: 'PATCH',
        body: { priority: nextPriority },
      });
      setFeedback(
        nextPriority === 'high'
          ? `"${g.title}" promoted to High priority.`
          : `"${g.title}" set to Normal priority.`
      );
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update goal priority.');
    } finally {
      setGoalBusy(false);
    }
  }

  async function handleAddOptionalSubject(subjectId: string) {
    const subjMeta = bundle.availableSubjects.find((s) => s.id === subjectId);
    setBusy(true);
    setFeedback(null);
    setShowOptionalPicker(false);
    try {
      const next = [...new Set([...bundle.selectedSubjectIds, subjectId])];
      await apiRequest('/api/subjects/selection', {
        method: 'POST',
        body: { selectedSubjectIds: next },
      });
      await onRefresh();
      setActiveSubjectId(subjectId);
      setFeedback(
        subjMeta
          ? `${subjMeta.name} (${subjMeta.code}) added to your CBSE Class 10 syllabus.`
          : 'Optional subject added to your CBSE Class 10 syllabus.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not add optional subject.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStepAiHelp(chapterId: string, stepId: string) {
    setStepAiLoadingId(stepId);
    setStepAiError(null);
    try {
      const res = await apiRequest<{ guidance: string }>('/api/ai/step-assist', {
        method: 'POST',
        body: { chapterId, stepId },
      });
      setStepAiGuidance((prev) => ({ ...prev, [stepId]: res.guidance }));
    } catch (err) {
      setStepAiError(err instanceof Error ? err.message : 'AI step helper unavailable.');
    } finally {
      setStepAiLoadingId(null);
    }
  }

  const activeSubjectProgress = bundle.syllabusProgress.bySubject.find(
    (s) => s.subjectId === activeSubjectId
  );
  const optionalSubjectSet = new Set<string>(OPTIONAL_SUBJECT_IDS);
  const unenrolledOptionalSubjects = bundle.availableSubjects.filter(
    (s) =>
      (optionalSubjectSet.has(s.id) || !bundle.selectedSubjectIds.includes(s.id)) &&
      !bundle.selectedSubjectIds.includes(s.id)
  );

  return (
    <div className="space-y-6">
      {/* Header & Mode switch */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {viewMode === 'syllabus' ? 'Syllabus & Chapter Roadmap' : 'Mastery centre'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {bundle.curriculumVersion.version_label} · {bundle.curriculumVersion.source_label} ·{' '}
            {bundle.chapters.length} complete CBSE units
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={quickStudyMode}
            data-testid="syllabus-quick-study-toggle"
            onClick={() => setQuickStudyMode((prev) => !prev)}
            className={`min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              quickStudyMode
                ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs'
                : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-amber-500/50'
            }`}
          >
            <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{quickStudyMode ? 'Quick study ON' : 'Quick study'}</span>
          </button>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-card">
            <button
              type="button"
              onClick={() => setViewMode('syllabus')}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                viewMode === 'syllabus'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Syllabus &amp; Roadmap
            </button>
            <button
              type="button"
              onClick={() => setViewMode('mastery')}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                viewMode === 'mastery'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Mastery centre
            </button>
          </div>
        </div>
      </div>

      {quickStudyMode && (
        <div
          role="status"
          data-testid="syllabus-quick-study-banner"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Zap className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>
              <strong>Quick study active:</strong> 1-tap Mark chapter completed with confetti, or launch a fast 25m focus sprint on any chapter below.
            </span>
          </span>
        </div>
      )}

      {/* Source & honesty attribution bar */}
      <div className="glass-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <span>
            Verified by: <strong className="text-slate-900 dark:text-white">{bundle.curriculumVersion.verifier_name || 'Pending'}</strong> ·
            Complete rationalised NCERT list (no textbook prose hosted).
          </span>
        </div>
        <a
          href={bundle.curriculumVersion.source_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
        >
          <span>Official curriculum link</span>
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        </a>
      </div>

      {/* Subject tabs + Agriculture quick enroll + state filter */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {viewMode === 'syllabus' && (
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              {bundle.subjects.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveSubjectId(s.id)}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                    activeSubjectId === s.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {s.name} ({s.chapters.length})
                </button>
              ))}
              {unenrolledOptionalSubjects.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="add-optional-subject-btn"
                    onClick={() => setShowOptionalPicker((v) => !v)}
                    className="min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border border-dashed border-emerald-500/60 text-emerald-700 dark:text-emerald-300 bg-emerald-500/5 hover:bg-emerald-500/15 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Optional Subject ({unenrolledOptionalSubjects.length})</span>
                  </button>
                  {showOptionalPicker && (
                    <div className="absolute left-0 mt-1.5 w-72 glass-card animate-modal-in rounded-2xl p-2 shadow-2xl z-30 space-y-1">
                      <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        CBSE Class 10 Additional &amp; Optional Subjects
                      </p>
                      {unenrolledOptionalSubjects.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={busy}
                          onClick={() => handleAddOptionalSubject(opt.id)}
                          className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl text-left text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-indigo-500/10 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            {opt.name} ({opt.code})
                          </span>
                          <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 shrink-0">
                            {opt.chaptersCount} ch
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {onOpenSubjectsModal && (
                <button
                  type="button"
                  onClick={onOpenSubjectsModal}
                  className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                >
                  Manage subjects
                </button>
              )}
            </div>
          )}

          <label className="text-xs text-slate-600 dark:text-slate-300 inline-flex items-center gap-2">
            <span>Filter:</span>
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white"
            >
              <option value="all">All states</option>
              <option value="repair">Repair needed</option>
              <option value="due">Due revision</option>
              <option value="not_started">Not started</option>
              <option value="learning">Learning</option>
              <option value="practising">Practising</option>
              <option value="revising">Revising</option>
              <option value="mastered">Mastered</option>
            </select>
          </label>
        </div>

        {/* Active Subject Syllabus Remaining Progress Bar */}
        {viewMode === 'syllabus' && activeSubjectProgress && (
          <div className="glass-card rounded-2xl p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-900 dark:text-white">
                {activeSubjectProgress.subjectName} Syllabus Tracker
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {activeSubjectProgress.completedTopics}/{activeSubjectProgress.totalTopics} topics ·{' '}
                <strong className="text-indigo-600 dark:text-indigo-400">
                  {activeSubjectProgress.completionPercent}% completed
                </strong>{' '}
                ·{' '}
                <strong className="text-amber-600 dark:text-amber-400">
                  {activeSubjectProgress.remainingPercent}% remaining
                </strong>
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-600 via-violet-500 to-sky-500 progress-shimmer transition-all duration-500"
                style={{ width: `${activeSubjectProgress.completionPercent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {viewMode === 'syllabus' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Chapter List */}
          <section className="lg:col-span-5 glass-card rounded-2xl divide-y divide-slate-200 dark:divide-slate-800">
            {filteredChapters.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
                No chapters match this filter.
              </div>
            ) : (
              filteredChapters.map((ch) => {
                const isSelected = selectedChapter?.chapterId === ch.chapterId;
                const topicTotal = Math.max(1, ch.topics.length);
                const topicDone = Math.min(topicTotal, ch.completedTopics.length);
                const journeyPct = ch.isCompleted
                  ? 100
                  : Math.min(
                      100,
                      Math.round(
                        Math.max(
                          ch.state === 'not_started' ? 0 : 12,
                          (topicDone / topicTotal) * 50 + (ch.mastery.score / 100) * 50
                        )
                      )
                    );
                return (
                  <div
                    key={ch.chapterId}
                    className={`w-full p-4 flex items-center justify-between gap-3 transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                      isSelected
                        ? 'bg-indigo-50/80 dark:bg-indigo-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectChapter(ch.chapterId)}
                      className="min-w-0 flex-1 text-left space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="tabular-nums">Ch. {ch.chapterNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{ch.marksWeight} marks</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {ch.assessmentScope === 'school_assessed_only'
                            ? 'School-assessed only'
                            : 'Board-examined'}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                        <span>{ch.title}</span>
                        {ch.isCompleted && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Completed</span>
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        <ChapterStateIndicator state={ch.state} repairFlag={ch.repairFlag} />
                        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {topicDone}/{ch.topics.length} topics · {100 - journeyPct}% left
                        </span>
                        {(ch.studiedMinutes > 0 || ch.focusSessionsCount > 0) && (
                          <span
                            data-testid={`chapter-studied-${ch.chapterId}`}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums"
                          >
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {formatStudyMinutesLabel(ch.studiedMinutes)} studied
                              {ch.focusSessionsCount > 0
                                ? ` · ${ch.focusSessionsCount} sprint${ch.focusSessionsCount === 1 ? '' : 's'}`
                                : ''}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-[240px]">
                        <div
                          className={`h-full ${
                            ch.isCompleted ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-indigo-600 dark:bg-indigo-500'
                          }`}
                          style={{ width: `${journeyPct}%` }}
                        />
                      </div>
                    </button>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <div className="text-right">
                        <div className="font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                          {ch.mastery.hasEnoughEvidence ? `${ch.mastery.score}` : '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {ch.mastery.evidenceLevel}
                        </div>
                      </div>
                      {quickStudyMode && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            data-testid={`quick-complete-chapter-${ch.chapterId}`}
                            onClick={() => handleToggleChapterCompleted(ch)}
                            className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                              ch.isCompleted
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500'
                            }`}
                          >
                            {ch.isCompleted ? 'Completed ✓' : 'Mark done'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onStartFocus(ch.chapterId, 25)}
                            className="min-h-[30px] px-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] font-semibold"
                          >
                            25m
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          {/* Chapter Detail & Scientific Mastery Roadmap */}
          <section className="lg:col-span-7 glass-card rounded-2xl p-5 space-y-5">
            {!selectedChapter || !roadmap ? (
              <div className="py-12 text-center space-y-2">
                <BookOpen className="w-6 h-6 text-indigo-600 dark:text-indigo-400 mx-auto" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Select a chapter to start your guided Mastery Roadmap
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Choose New to you (One-Shot Lecture or NCERT), Previously studied, or Revision —
                  then follow every scientific step to 100% readiness.
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedChapter.subjectName} · Chapter {selectedChapter.chapterNumber} ·{' '}
                      {selectedChapter.marksWeight} marks
                    </div>
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-0.5">
                      {selectedChapter.title}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3">
                      <ChapterStateIndicator
                        state={selectedChapter.state}
                        repairFlag={selectedChapter.repairFlag}
                      />
                      {selectedChapter.isCompleted && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          <Award className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Chapter completed ✓</span>
                        </span>
                      )}
                      <span
                        data-testid="selected-chapter-studied"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums"
                      >
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {formatStudyMinutesLabel(selectedChapter.studiedMinutes)} studied ·{' '}
                          {selectedChapter.focusSessionsCount} sprint
                          {selectedChapter.focusSessionsCount === 1 ? '' : 's'}
                        </span>
                      </span>
                      <span className="text-xs text-slate-600 dark:text-slate-300">
                        Topics: {selectedChapter.topics.join(', ')}
                      </span>
                    </div>
                  </div>
                  <div className="text-right space-y-1.5">
                    <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {selectedChapter.mastery.hasEnoughEvidence
                        ? `${selectedChapter.mastery.score}/100`
                        : 'Not enough evidence'}
                    </div>
                    <div className="text-xs text-violet-600 dark:text-violet-400 font-medium">
                      Next gain: {selectedChapter.mastery.topGainAction}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={busy}
                        data-testid="mark-chapter-completed-btn"
                        onClick={() => handleToggleChapterCompleted(selectedChapter)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border transition-colors ${
                          selectedChapter.isCompleted
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-emerald-600 bg-emerald-600 hover:bg-emerald-500 text-white'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{selectedChapter.isCompleted ? 'Completed ✓' : 'Mark chapter completed'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStartFocus(selectedChapter.chapterId, quickStudyMode ? 25 : 45)
                        }
                        className="min-h-[34px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        <span>{quickStudyMode ? 'Quick 25m Focus' : 'Master Focus'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenAi({
                            mode: 'chat',
                            chapterId: selectedChapter.chapterId,
                            prompt: `Teach me the key concepts of ${selectedChapter.title} and how to score full marks.`,
                          })
                        }
                        className="min-h-[34px] px-3 rounded-lg border border-indigo-500/30 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 inline-flex items-center gap-1"
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Ask AI Tutor</span>
                      </button>
                    </div>

                    {/* Quick manual study time logger */}
                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Log study time:
                      </span>
                      {[15, 30, 45].map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          disabled={busy}
                          data-testid={`log-study-${mins}m-btn`}
                          onClick={() =>
                            handleRoadmapPatch(selectedChapter.chapterId, {
                              studiedMinutesToAdd: mins,
                            })
                          }
                          className="min-h-[30px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          +{mins}m
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={600}
                        value={customStudyMinutes}
                        onChange={(e) => setCustomStudyMinutes(e.target.value)}
                        aria-label="Custom study minutes"
                        className="w-14 min-h-[30px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] font-mono tabular-nums text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        data-testid="log-study-custom-btn"
                        onClick={() => {
                          const mins = Math.max(1, Math.min(600, Math.round(Number(customStudyMinutes) || 0)));
                          if (mins > 0) {
                            handleRoadmapPatch(selectedChapter.chapterId, {
                              studiedMinutesToAdd: mins,
                            });
                          }
                        }}
                        className="min-h-[30px] px-2.5 rounded-lg bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white text-[11px] font-semibold"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </div>

                {feedback && (
                  <div role="status" className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                    {feedback}
                  </div>
                )}

                {stepAiError && (
                  <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300">
                    {stepAiError}
                  </div>
                )}

                {/* Interactive Topics Mastery Bar & Checklist */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-3">
                  {(() => {
                    const total = Math.max(1, selectedChapter.topics.length);
                    const done = selectedChapter.completedTopics.length;
                    const pct = Math.min(100, Math.round((done / total) * 100));
                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">
                            Topic coverage ({done}/{selectedChapter.topics.length} topics mastered · +20 XP each)
                          </span>
                          <span className="font-mono text-xs font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                            {pct}% done · {100 - pct}% left
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {selectedChapter.topics.map((topic) => {
                            const checked = selectedChapter.completedTopics.includes(topic);
                            return (
                              <button
                                key={topic}
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggleTopic(selectedChapter.chapterId, topic)}
                                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-left text-xs flex items-center gap-2 transition-colors ${
                                  checked
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-medium'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-indigo-400'
                                }`}
                              >
                                {checked ? (
                                  <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                ) : (
                                  <Square className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                                )}
                                <span className={checked ? 'line-through opacity-80' : ''}>{topic}</span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* Guided Entry Selector */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      1. How are you approaching this chapter?
                    </h3>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      Est. remaining: {roadmap.estimatedRemainingHours}h
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'new', label: 'New to you', sub: 'Lecture or NCERT first' },
                        { id: 'studied', label: 'Previously studied', sub: 'Jump to Concept Check' },
                        { id: 'revision', label: 'Revision', sub: 'Recall & PYQ focus' },
                      ] as const
                    ).map((opt) => {
                      const active = selectedChapter.entryPath === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleRoadmapPatch(selectedChapter.chapterId, { entryPath: opt.id })
                          }
                          className={`min-h-[48px] px-3 py-2 rounded-xl border text-left transition-colors ${
                            active
                              ? 'border-indigo-600 bg-indigo-600/10 text-slate-900 dark:text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                          }`}
                        >
                          <div className="text-xs font-semibold">{opt.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{opt.sub}</div>
                        </button>
                      );
                    })}
                  </div>

                  {selectedChapter.entryPath === 'new' && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Choose your foundation path:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleRoadmapPatch(selectedChapter.chapterId, { studyMode: 'lecture' })
                          }
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs flex items-center justify-between gap-2 ${
                            selectedChapter.studyMode === 'lecture'
                              ? 'border-indigo-600 bg-indigo-600/10 text-indigo-700 dark:text-indigo-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <PlayCircle className="w-4 h-4" aria-hidden="true" />
                            <span>Watch One-Shot Lecture</span>
                          </span>
                          <span className="font-mono tabular-nums">0.75h</span>
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleRoadmapPatch(selectedChapter.chapterId, { studyMode: 'ncert' })
                          }
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs flex items-center justify-between gap-2 ${
                            selectedChapter.studyMode === 'ncert'
                              ? 'border-indigo-600 bg-indigo-600/10 text-indigo-700 dark:text-indigo-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <BookOpen className="w-4 h-4" aria-hidden="true" />
                            <span>Read NCERT</span>
                          </span>
                          <span className="font-mono tabular-nums">1.0h</span>
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {selectedChapter.lectureOrNcertDone
                            ? 'Foundation marked done — move to Concept Check!'
                            : 'Finished watching/reading? Mark foundation done:'}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            handleRoadmapPatch(selectedChapter.chapterId, {
                              lectureOrNcertDone: !selectedChapter.lectureOrNcertDone,
                            })
                          }
                          className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold ${
                            selectedChapter.lectureOrNcertDone
                              ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                              : 'bg-indigo-600 text-white'
                          }`}
                        >
                          {selectedChapter.lectureOrNcertDone ? 'Completed' : 'Mark foundation done'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Vertical Scientific Mastery Roadmap */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      2. Scientific Mastery Roadmap ({roadmap.completedStepsCount}/{roadmap.steps.length} complete)
                    </h3>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Half-life 21 days
                    </span>
                  </div>

                  <ol className="space-y-2.5" data-testid="chapter-roadmap-steps">
                    {roadmap.steps.map((step) => {
                      const statusRing =
                        step.status === 'completed'
                          ? 'border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-950/25'
                          : step.status === 'current'
                            ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/35'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50';

                      return (
                        <li key={step.id} className={`p-3.5 rounded-xl border ${statusRing} space-y-2`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5 flex-1 min-w-0">
                              <span
                                className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                                  step.status === 'completed'
                                    ? 'bg-emerald-600 text-white'
                                    : step.status === 'current'
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {step.status === 'completed' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  step.stepNumber
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {step.title}
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                                  {step.subtitle}
                                </p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                                {step.defaultHoursLabel}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {step.weightLabel}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pl-8 text-xs">
                            <span className="text-slate-600 dark:text-slate-300">{step.actionHint}</span>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={stepAiLoadingId === step.id}
                                onClick={() => handleStepAiHelp(selectedChapter.chapterId, step.id)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-indigo-500/35 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <Sparkles className="w-3 h-3" aria-hidden="true" />
                                <span>{stepAiLoadingId === step.id ? 'Thinking…' : 'AI Help'}</span>
                              </button>
                              {step.aiActionType && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenAi({
                                      mode: 'quiz',
                                      chapterId: selectedChapter.chapterId,
                                      quizMode: step.aiActionType,
                                    })
                                  }
                                  className="min-h-[34px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <Sparkles className="w-3 h-3" aria-hidden="true" />
                                  <span>Start AI {step.id === 'concept_check' ? 'Check' : step.id === 'practice' ? 'Drill' : 'Test'}</span>
                                </button>
                              )}
                              {step.id === 'sample_paper' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    handleRoadmapPatch(selectedChapter.chapterId, {
                                      samplePaperDone: !selectedChapter.samplePaperDone,
                                    })
                                  }
                                  className={`min-h-[34px] px-3 rounded-lg border text-[11px] font-semibold ${
                                    selectedChapter.samplePaperDone
                                      ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  {selectedChapter.samplePaperDone
                                    ? 'Sample paper done'
                                    : 'Mark sample paper done'}
                                </button>
                              )}
                            </div>
                          </div>

                          {stepAiGuidance[step.id] && (
                            <div className="ml-8 p-3 rounded-xl bg-white dark:bg-slate-950 border border-indigo-500/25 text-xs text-slate-800 dark:text-slate-200">
                              <RichMathText text={stepAiGuidance[step.id]} />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>

                {/* Editable Spaced Revision Date */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      <span>Next spaced revision date (editable)</span>
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      Interval: {selectedChapter.revision.intervalDays}d
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      aria-label="Next revision date"
                      min={bundle.today}
                      value={editRevDate}
                      onChange={(e) => setEditRevDate(e.target.value)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={busy || !editRevDate}
                      onClick={() => handleUpdateRevisionDate(selectedChapter.chapterId, false)}
                      className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                    >
                      Save date
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleUpdateRevisionDate(selectedChapter.chapterId, true)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reset to scientific date</span>
                    </button>
                  </div>
                </div>

                {selectedChapter.chapterId === 'ch-math-6' && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200">
                    Key identities:{' '}
                    <MathText latex="\sin^2\theta + \cos^2\theta = 1, \quad \sec^2\theta - \tan^2\theta = 1" />
                  </div>
                )}

                {/* 6-Part Mastery Breakdown */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Mastery breakdown (half-life 21 days · self-reported at 0.5× weight)
                  </h3>
                  <div className="space-y-2">
                    {selectedChapter.mastery.breakdown.map((b) => (
                      <div key={b.type} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {b.label} ({Math.round(b.weight * 100)}%)
                          </span>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {b.contributionPoints.toFixed(1)} pts · {b.gapText}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all"
                            style={{ width: `${Math.round(b.coverageRatio * b.rawScore * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Quick Log Concept Check / Practice / Chapter Test */}
                <form
                  onSubmit={handleQuickEvidenceSubmit}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Log manual concept check, practice, or chapter test (0.5× weight)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      aria-label="Evidence type"
                      value={checkType}
                      onChange={(e) =>
                        setCheckType(
                          e.target.value as 'concept_check' | 'question_accuracy' | 'chapter_test'
                        )
                      }
                      className="min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
                    >
                      <option value="concept_check">Concept check</option>
                      <option value="question_accuracy">Practice questions</option>
                      <option value="chapter_test">Chapter test</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      aria-label="Total items"
                      value={totalItems}
                      onChange={(e) => setTotalItems(e.target.value)}
                      placeholder="Total"
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      aria-label="Correct items"
                      value={correctItems}
                      onChange={(e) => setCorrectItems(e.target.value)}
                      placeholder="Correct"
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 min-h-[44px]">
                      <input
                        type="checkbox"
                        checked={includesPyq}
                        onChange={(e) => setIncludesPyq(e.target.checked)}
                        className="w-4 h-4 accent-indigo-600"
                      />
                      <span>Includes previous-year board questions</span>
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                    >
                      Save evidence
                    </button>
                  </div>
                </form>

                {/* 14-Stage Checklist */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Study checklist ({selectedChapter.checklistCompletedIds.length}/14 complete)
                  </h3>
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {CHAPTER_STAGE_CHECKLIST.map((item) => {
                      const checked = selectedChapter.checklistCompletedIds.includes(item.id);
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleToggleChecklist(selectedChapter.chapterId, item.id)}
                            className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
                          >
                            <span className="flex items-center gap-2.5 text-xs text-slate-900 dark:text-slate-100">
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                              )}
                              <span className={checked ? 'line-through text-slate-400' : ''}>
                                {item.label}
                              </span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 capitalize shrink-0">
                              {item.state}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </>
            )}
          </section>
        </div>
      ) : (
        /* Mastery Centre Matrix */
        <section className="glass-card rounded-2xl p-5 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Chapter (weakest first)</th>
                <th className="py-2.5 px-3 font-semibold">Subject</th>
                <th className="py-2.5 px-3 font-semibold">State</th>
                <th className="py-2.5 px-3 font-semibold">Mastery</th>
                <th className="py-2.5 px-3 font-semibold">Evidence</th>
                <th className="py-2.5 pl-3 font-semibold">Highest-impact next step</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {masterySorted.map((ch) => (
                <tr key={ch.chapterId} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                  <td className="py-3 pr-4">
                    <button
                      type="button"
                      onClick={() => {
                        setViewMode('syllabus');
                        setActiveSubjectId(ch.subjectId);
                        onSelectChapter(ch.chapterId);
                      }}
                      className="font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 text-left"
                    >
                      {ch.title}
                    </button>
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">{ch.subjectName}</td>
                  <td className="py-3 px-3">
                    <ChapterStateIndicator state={ch.state} repairFlag={ch.repairFlag} />
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {ch.mastery.hasEnoughEvidence ? `${ch.mastery.score}/100` : 'Not enough evidence'}
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">{ch.mastery.evidenceLevel}</td>
                  <td className="py-3 pl-3 text-xs text-indigo-600 dark:text-indigo-400">{ch.mastery.topGainAction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Priority Study Goals inside Syllabus */}
      <section
        data-testid="syllabus-goals-section"
        className="glass-card rounded-2xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Target className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>Syllabus Study Goals &amp; High-Priority Targets</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Finishing a high-priority study goal triggers a celebratory milestone burst.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {bundle.studyGoals.filter((g) => g.status === 'active' && g.priority === 'high').length}{' '}
            high-priority active
          </span>
        </div>

        <form
          onSubmit={handleCreateSyllabusGoal}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
        >
          <input
            type="text"
            value={goalTitle}
            onChange={(e) => setGoalTitle(e.target.value)}
            placeholder={
              selectedChapter
                ? `Goal for ${selectedChapter.title} (e.g. Finish NCERT + 15 PYQs)`
                : 'Add a study goal (e.g. Master Bholi & Footprints summary)'
            }
            aria-label="Study goal title"
            className="sm:col-span-6 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
          />
          <input
            type="number"
            min={0.5}
            max={100}
            step={0.5}
            value={goalTargetHours}
            onChange={(e) => setGoalTargetHours(e.target.value)}
            aria-label="Target study hours"
            className="sm:col-span-2 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums text-slate-900 dark:text-white"
          />
          <select
            aria-label="Goal priority"
            value={goalPriority}
            onChange={(e) => setGoalPriority(e.target.value as 'high' | 'normal')}
            className="sm:col-span-2 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-900 dark:text-white"
          >
            <option value="high">High priority</option>
            <option value="normal">Normal priority</option>
          </select>
          <button
            type="submit"
            disabled={goalBusy || !goalTitle.trim()}
            className="sm:col-span-2 min-h-[42px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add goal</span>
          </button>
        </form>

        {bundle.studyGoals.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No study goals yet — create a high-priority goal above to track chapter targets.
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
            {[...bundle.studyGoals]
              .sort((a, b) => {
                if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
                if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
                return 0;
              })
              .map((g) => {
                const isHigh = g.priority === 'high';
                const isDone = g.status === 'completed';
                return (
                  <li
                    key={g.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`font-semibold ${
                            isDone
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {g.title}
                        </span>
                        {isHigh && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                            <Flag className="w-3 h-3" aria-hidden="true" />
                            <span>High priority</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {bundle.subjects.find((s) => s.id === g.subjectId)?.name ?? 'General'} ·{' '}
                        {g.completedHours.toFixed(1)}h / {g.targetHours.toFixed(1)}h
                        {g.dueDate ? ` · Due ${g.dueDate}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={goalBusy}
                        onClick={() => handleToggleGoalPriority(g)}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold ${
                          isHigh
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isHigh ? 'High priority' : 'Set high priority'}
                      </button>
                      <button
                        type="button"
                        disabled={goalBusy}
                        data-testid={`syllabus-complete-goal-${g.id}`}
                        onClick={() => handleToggleGoalStatus(g)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border transition-colors ${
                          isDone
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : isHigh
                              ? 'border-emerald-600 bg-emerald-600 hover:bg-emerald-500 text-white'
                              : 'border-indigo-600 bg-indigo-600 hover:bg-indigo-500 text-white'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isDone ? 'Completed ✓' : 'Finish goal'}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
          </ul>
        )}
      </section>
    </div>
  );
}
