import { useState, type FormEvent } from 'react';
import { FileCheck2, Info, Plus } from 'lucide-react';
import { formatDurationCompact } from '../engine/roadmap';
import { apiRequest } from '../lib/api';
import type { DashboardBundle } from '../types/app';
import { ReadinessIndicator } from './StatusBadge';

interface TestsViewProps {
  bundle: DashboardBundle;
  onRefresh: () => Promise<void>;
}

export function TestsView({ bundle, onRefresh }: TestsViewProps) {
  const [subjectId, setSubjectId] = useState(bundle.subjects[0]?.id || 'subj-math');
  const [title, setTitle] = useState('');
  const [testDate, setTestDate] = useState(bundle.today);
  const [durationHours, setDurationHours] = useState('3.0');
  const [marksScored, setMarksScored] = useState('68');
  const [maxMarks, setMaxMarks] = useState('80');
  const [pendingWrittenMarks, setPendingWrittenMarks] = useState('0');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const durationMinutes = Math.max(
        15,
        Math.min(300, Math.round((Number(durationHours) || 3) * 60))
      );
      await apiRequest('/api/papers', {
        method: 'POST',
        body: {
          subjectId,
          title,
          sourceLabel: 'Student self-logged',
          testDate,
          durationMinutes,
          marksScored: Number(marksScored),
          maxMarks: Number(maxMarks),
          pendingWrittenMarks: Number(pendingWrittenMarks) || 0,
          notes,
        },
        queueIfOffline: true,
      });
      setTitle('');
      setNotes('');
      setOkMsg('Paper score saved and subject Readiness updated.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save paper score.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Tests &amp; full-paper scores
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Log full-paper timed sample papers (40% of subject Readiness). Unmarked written sections
          show as Pending, never zero.
        </p>
      </div>

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
        <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
        <span>
          Track timed 3.0h CBSE sample papers and pre-boards here, or run quick AI chapter tests
          directly from the Syllabus roadmap.
        </span>
      </div>

      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-sm text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {okMsg && (
        <div role="status" className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-sm text-emerald-700 dark:text-emerald-300">
          {okMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Log Paper Score Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
        >
          <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <Plus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Log sample paper score
            </h2>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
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
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Paper title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. CBSE Sample Paper Set 2"
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Test date</label>
              <input
                type="date"
                required
                value={testDate}
                onChange={(e) => setTestDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Duration (hours)</label>
              <input
                type="number"
                min={0.25}
                max={5}
                step={0.25}
                required
                value={durationHours}
                onChange={(e) => setDurationHours(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Scored</label>
              <input
                type="number"
                min={0}
                max={200}
                step="0.5"
                required
                value={marksScored}
                onChange={(e) => setMarksScored(e.target.value)}
                className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Max marks</label>
              <input
                type="number"
                min={1}
                max={200}
                required
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Pending</label>
              <input
                type="number"
                min={0}
                max={200}
                value={pendingWrittenMarks}
                onChange={(e) => setPendingWrittenMarks(e.target.value)}
                className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Reflection notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Time pacing, sections skipped, or topics to revise"
              className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
          >
            {busy ? 'Saving…' : 'Save paper score'}
          </button>
        </form>

        {/* Logged Papers & Subject Readiness */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Logged full papers ({bundle.paperScores.length})
            </h2>
            {bundle.paperScores.length === 0 ? (
              <div className="py-8 text-center space-y-1">
                <FileCheck2 className="w-6 h-6 text-indigo-600 dark:text-indigo-400 mx-auto" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-900 dark:text-white">No full papers logged yet</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Log at least one timed paper per subject to unlock its Readiness band.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {bundle.paperScores.map((p) => {
                  const pct = Math.round((p.marksScored / Math.max(1, p.maxMarks)) * 100);
                  return (
                    <li key={p.id} className="py-3.5 flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-900 dark:text-white">{p.subjectName}</span> ·{' '}
                          <span className="tabular-nums">{p.testDate}</span> ·{' '}
                          <span className="tabular-nums">{formatDurationCompact(p.durationMinutes)}</span> ·{' '}
                          <span>{p.sourceLabel}</span>
                        </div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">{p.title}</div>
                        {p.notes && <p className="text-xs text-slate-600 dark:text-slate-300">{p.notes}</p>}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                          {p.marksScored}/{p.maxMarks} ({pct}%)
                        </div>
                        {p.pendingWrittenMarks > 0 && (
                          <div className="text-xs text-amber-600 dark:text-amber-400 font-medium tabular-nums">
                            {p.pendingWrittenMarks} marks marking pending
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              How papers feed subject Readiness
            </h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {bundle.subjectReadiness.map((sr) => (
                <div key={sr.subjectId} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">{sr.subjectName}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {Math.round(sr.marksCoverageFraction * 100)}% marks evidenced ·{' '}
                      {sr.fullPapersCount} paper(s)
                    </div>
                  </div>
                  <ReadinessIndicator band={sr.band} />
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
