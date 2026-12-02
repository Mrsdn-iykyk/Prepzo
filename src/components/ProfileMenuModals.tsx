import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  Check,
  Cloud,
  Copy,
  Download,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { apiRequest, clearAllLocalAppStorage, getStoredPreference } from '../lib/api';
import type { ThemeMode } from '../lib/theme';
import {
  getNotificationPermission,
  isBackgroundAlertsEnabled,
  isNotificationSupported,
  requestTimerNotificationPermission,
  setBackgroundAlertsEnabled,
} from '../lib/timerNotifications';
import type { DashboardBundle, ProfileModalTab } from '../types/app';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { auth, formatFirebaseClientError, isFirebaseApiKeyError } from '../firebase/config';
import {
  deleteCloudAccountData,
  deleteFirebaseAuthAccount,
  signOutFirebase,
} from '../firebase/cloudSync';

interface ProfileMenuModalsProps {
  bundle: DashboardBundle;
  activeTab: ProfileModalTab;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onAccountDeleted: () => void;
  firebaseEmail?: string | null;
  firebaseEmailVerified?: boolean;
  cloudSyncState?: 'idle' | 'syncing' | 'synced' | 'error';
  lastCloudSyncAt?: string | null;
  syncBusy?: boolean;
  syncError?: string | null;
  onConnectGoogle?: () => Promise<void>;
  onManualBackup?: () => Promise<void>;
  onManualRestore?: () => Promise<void>;
  onRefreshVerification?: () => Promise<void>;
  onResendVerification?: () => Promise<void>;
  onOpenFeatureGuide?: () => void;
}

const SAMPLE_IMPORT_JSON = JSON.stringify(
  {
    board: 'CBSE',
    classLevel: 'Class 10',
    session: '2026-27',
    versionLabel: 'CBSE 2026-27 Verified Update',
    sourceLabel: 'CBSE Academic Official Curriculum 2026-27',
    sourceUrl: 'https://cbseacademic.nic.in/curriculum_2027.html',
    verifierName: 'Curriculum Reviewer',
    verifiedAt: '2026-11-27',
    publishNow: false,
    subjects: [
      {
        code: '041',
        name: 'Mathematics',
        courseVariant: 'Standard (041)',
        chapters: [
          {
            chapterNumber: 1,
            title: 'Real Numbers',
            marksWeight: 6,
            assessmentScope: 'board_examined',
            topics: ['Fundamental Theorem of Arithmetic'],
          },
        ],
      },
    ],
  },
  null,
  2
);

export function ProfileMenuModals({
  bundle,
  activeTab,
  theme,
  onToggleTheme,
  onClose,
  onRefresh,
  onAccountDeleted,
  firebaseEmail = null,
  firebaseEmailVerified = false,
  cloudSyncState = 'idle',
  lastCloudSyncAt = null,
  syncBusy = false,
  syncError = null,
  onConnectGoogle,
  onManualBackup,
  onManualRestore,
  onRefreshVerification,
  onResendVerification,
  onOpenFeatureGuide,
}: ProfileMenuModalsProps) {
  const [exams, setExams] = useState(
    bundle.exams.map((e) => ({
      subjectId: e.subjectId,
      subjectName: e.subjectName,
      examDate: e.examDate,
      targetScore: e.targetScore,
    }))
  );
  const [nickname, setNickname] = useState(bundle.profile.nickname);
  const [age, setAge] = useState(String(bundle.profile.age ?? 15));
  const [classLevel, setClassLevel] = useState(bundle.profile.classLevel || 'Class 10');
  const [school, setSchool] = useState(bundle.profile.school || '');
  const [avatarColor, setAvatarColor] = useState(bundle.profile.avatarColor || '#3D4EE8');
  const [mathVariant, setMathVariant] = useState<'Standard' | 'Basic'>(
    bundle.profile.mathVariant === 'Basic' ? 'Basic' : 'Standard'
  );
  const [prefs, setPrefs] = useState(bundle.preferences);

  const [confirmDeleteText, setConfirmDeleteText] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Background timer notifications & developer contact copy state
  const [bgAlertsEnabled, setBgAlertsEnabled] = useState(() => isBackgroundAlertsEnabled());
  const [notifPermission, setNotifPermission] = useState(() => getNotificationPermission());
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Admin state
  const [adminJson, setAdminJson] = useState(SAMPLE_IMPORT_JSON);
  const [adminOverview, setAdminOverview] = useState<{
    versions: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>(
    bundle.selectedSubjectIds
  );

  useEffect(() => {
    setSelectedSubjectIds(bundle.selectedSubjectIds);
    setNickname(bundle.profile.nickname);
    setAge(String(bundle.profile.age ?? 15));
    setClassLevel(bundle.profile.classLevel || 'Class 10');
    setSchool(bundle.profile.school || '');
    setAvatarColor(bundle.profile.avatarColor || '#3D4EE8');
    setMathVariant(bundle.profile.mathVariant === 'Basic' ? 'Basic' : 'Standard');
    setExams(
      bundle.exams.map((e) => ({
        subjectId: e.subjectId,
        subjectName: e.subjectName,
        examDate: e.examDate,
        targetScore: e.targetScore,
      }))
    );
  }, [bundle.exams, bundle.profile, bundle.selectedSubjectIds]);

  useEffect(() => {
    if (activeTab === 'admin' && bundle.user.role === 'admin') {
      apiRequest<{
        versions: Array<Record<string, unknown>>;
        auditLogs: Array<Record<string, unknown>>;
      }>('/api/admin/syllabus')
        .then(setAdminOverview)
        .catch(() => {});
    }
  }, [activeTab, bundle.user.role]);

  if (!activeTab) return null;

  async function saveSubjectSelection(nextIds: string[]) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/api/subjects/selection', {
        method: 'POST',
        body: { selectedSubjectIds: nextIds },
      });
      setMsg('Enrolled CBSE Class 10 subjects updated.');
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not update subjects.');
    } finally {
      setBusy(false);
    }
  }

  async function saveExams(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/api/onboarding', {
        method: 'POST',
        body: {
          selectedSubjectIds,
          exams: exams.map((x) => ({
            subjectId: x.subjectId,
            examDate: x.examDate,
            targetScore: Number(x.targetScore),
          })),
        },
      });
      setMsg('Exam dates saved and study plan updated.');
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Invalid exam date.');
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    const parsedAge = Number.parseInt(age, 10);
    const safeAge = Number.isNaN(parsedAge) ? 15 : Math.max(10, Math.min(25, parsedAge));
    try {
      await apiRequest('/api/onboarding', {
        method: 'POST',
        body: {
          profile: {
            nickname: nickname.trim(),
            age: safeAge,
            classLevel: classLevel.trim() || 'Class 10',
            school: school.trim(),
            avatarColor,
            mathVariant,
          },
        },
      });
      setMsg('Student profile updated and synced.');
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not update profile.');
    } finally {
      setBusy(false);
    }
  }

  async function savePreferences(markAllRead = false) {
    setBusy(true);
    setErr(null);
    try {
      await apiRequest('/api/preferences', {
        method: 'PATCH',
        body: { ...prefs, markAllRead },
      });
      setMsg(markAllRead ? 'All notifications marked read.' : 'Preferences saved.');
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to update preferences.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    setBusy(true);
    try {
      const data = await apiRequest('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'prepzo-study-export.json';
      a.click();
      URL.revokeObjectURL(url);
      setMsg('Export downloaded.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAccount() {
    if (confirmDeleteText !== 'DELETE') return;
    setBusy(true);
    setErr(null);
    try {
      const fbUser = auth.currentUser;
      if (fbUser && fbUser.emailVerified) {
        try {
          await deleteCloudAccountData(fbUser.uid);
        } catch (cloudErr) {
          if (!isFirebaseApiKeyError(cloudErr)) {
            throw new Error(formatFirebaseClientError(cloudErr));
          }
        }
      }

      await apiRequest('/api/account', { method: 'DELETE' });

      if (auth.currentUser) {
        try {
          await deleteFirebaseAuthAccount();
        } catch (authErr) {
          if (!isFirebaseApiKeyError(authErr)) {
            await signOutFirebase().catch(() => {});
          }
        }
      }

      clearAllLocalAppStorage();
      onAccountDeleted();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not delete account.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdrawConsent() {
    setBusy(true);
    try {
      await apiRequest('/api/consent/withdraw', { method: 'POST' });
      setMsg('Consent withdrawal recorded.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminImport(publishNow: boolean) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const parsed = JSON.parse(adminJson);
      parsed.publishNow = publishNow;
      const res = await apiRequest<{ versionId: string; status: string }>('/api/admin/syllabus', {
        method: 'POST',
        body: parsed,
      });
      setMsg(`Syllabus ${res.versionId} saved with status: ${res.status}.`);
      const overview = await apiRequest<{
        versions: Array<Record<string, unknown>>;
        auditLogs: Array<Record<string, unknown>>;
      }>('/api/admin/syllabus');
      setAdminOverview(overview);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Syllabus import failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Account and configuration panel"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl glass-card animate-modal-in rounded-2xl p-6 space-y-5 my-auto max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2 capitalize">
            {activeTab === 'exams' && <Calendar className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />}
            {activeTab === 'notifications' && <Bell className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />}
            {activeTab === 'profile' && <User className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />}
            {activeTab === 'admin' && <ShieldCheck className="w-5 h-5 text-violet-600 dark:text-violet-400" aria-hidden="true" />}
            <span>
              {activeTab === 'exams'
                ? 'Exam date sheet & targets'
                : activeTab === 'notifications'
                  ? 'Notifications & quiet hours'
                  : activeTab === 'settings'
                    ? 'Appearance, privacy & account'
                    : activeTab === 'admin'
                      ? 'Admin syllabus verification'
                      : 'Student profile'}
            </span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {err && (
          <div role="alert" className="p-3 rounded-xl bg-rose-500/10 text-xs text-rose-600 dark:text-rose-300">
            {err}
          </div>
        )}
        {msg && (
          <div role="status" className="p-3 rounded-xl bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
            {msg}
          </div>
        )}

        {activeTab === 'exams' && (
          <form onSubmit={saveExams} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Enrolled CBSE Class 10 subjects ({selectedSubjectIds.length} active)
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveSubjectSelection(selectedSubjectIds)}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Apply subjects
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {bundle.availableSubjects.map((subj) => {
                  const checked = selectedSubjectIds.includes(subj.id);
                  return (
                    <label
                      key={subj.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                        checked
                          ? 'border-indigo-600 bg-indigo-50/80 dark:bg-indigo-950/40 text-slate-900 dark:text-white font-semibold'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? selectedSubjectIds.length > 1
                                ? selectedSubjectIds.filter((id) => id !== subj.id)
                                : selectedSubjectIds
                              : [...selectedSubjectIds, subj.id];
                            setSelectedSubjectIds(next);
                          }}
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

            <p className="text-xs text-slate-600 dark:text-slate-400">
              Default exam target is 100%. Past dates are rejected automatically and saving triggers a
              full plan recalculation.
            </p>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {exams.map((ex, idx) => (
                <div
                  key={ex.subjectId}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">{ex.subjectName}</span>
                  <div className="flex items-center gap-3">
                    <input
                      type="date"
                      aria-label={`${ex.subjectName} exam date`}
                      value={ex.examDate}
                      onChange={(e) => {
                        const next = [...exams];
                        next[idx] = { ...ex, examDate: e.target.value };
                        setExams(next);
                      }}
                      className="min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
                    />
                    <input
                      type="number"
                      min={33}
                      max={100}
                      aria-label={`${ex.subjectName} target score`}
                      value={ex.targetScore}
                      onChange={(e) => {
                        const next = [...exams];
                        next[idx] = { ...ex, targetScore: Number(e.target.value) };
                        setExams(next);
                      }}
                      className="w-16 min-h-[44px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
                    />
                  </div>
                </div>
              ))}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
            >
              Save dates &amp; replan
            </button>
          </form>
        )}

        {activeTab === 'profile' && (
          <form onSubmit={saveProfile} className="space-y-4">
            {/* Student Snapshot Card */}
            <div className="p-4 rounded-2xl glass-panel-muted flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-12 h-12 rounded-2xl text-white text-lg font-extrabold flex items-center justify-center shrink-0 shadow-sm"
                  style={{ backgroundColor: avatarColor }}
                >
                  {(nickname || bundle.profile.nickname).slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                    {nickname || bundle.profile.nickname}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                    {classLevel} · {bundle.profile.boardCode}
                    {school.trim() ? ` · ${school.trim()}` : ''}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="px-2.5 py-1.5 rounded-xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80">
                  <div className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                    {bundle.gamification.totalXp} XP
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    Lv.{bundle.gamification.level}
                  </div>
                </div>
                <div className="px-2.5 py-1.5 rounded-xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80">
                  <div className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                    {bundle.gamification.streakDays}d
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Streak</div>
                </div>
                <div className="px-2.5 py-1.5 rounded-xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80">
                  <div className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {bundle.syllabusProgress.overallCompletionPercent}%
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Syllabus</div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="profile-nickname" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Student name / nickname
                </label>
                <input
                  id="profile-nickname"
                  type="text"
                  required
                  maxLength={60}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label htmlFor="profile-age" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Age (10–25)
                </label>
                <input
                  id="profile-age"
                  type="number"
                  min={10}
                  max={25}
                  required
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="profile-class" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Class
                </label>
                <select
                  id="profile-class"
                  value={classLevel}
                  onChange={(e) => setClassLevel(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  <option value="Class 10">Class 10 (CBSE Board)</option>
                  <option value="Class 9">Class 9</option>
                  <option value="Class 11">Class 11</option>
                  <option value="Class 12">Class 12</option>
                </select>
              </div>
              <div>
                <label htmlFor="profile-math" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Mathematics course variant
                </label>
                <select
                  id="profile-math"
                  value={mathVariant}
                  onChange={(e) => setMathVariant(e.target.value as 'Standard' | 'Basic')}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-900"
                >
                  <option value="Standard">Mathematics Standard (041)</option>
                  <option value="Basic">Mathematics Basic (241)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="profile-school" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                School name (optional)
              </label>
              <input
                id="profile-school"
                type="text"
                maxLength={120}
                value={school}
                onChange={(e) => setSchool(e.target.value)}
                placeholder="e.g. Kendriya Vidyalaya / Delhi Public School"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Profile avatar accent
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {['#3D4EE8', '#059669', '#7C3AED', '#D97706', '#E11D48', '#0284C7'].map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`Select avatar color ${color}`}
                    onClick={() => setAvatarColor(color)}
                    className={`w-8 h-8 rounded-full border-2 transition-transform ${
                      avatarColor === color
                        ? 'border-slate-900 dark:border-white scale-110'
                        : 'border-transparent opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
              Account: {bundle.user.email} · Board: {bundle.profile.boardCode} · Timezone:{' '}
              {bundle.profile.timezone} · Focus Time: {bundle.gamification.focusMinutesTotal}m
            </div>
            <button
              type="submit"
              disabled={busy}
              data-testid="save-profile-btn"
              className="min-h-[44px] px-5 py-2 rounded-xl btn-vibrant text-sm font-semibold"
            >
              {busy ? 'Saving…' : 'Save profile'}
            </button>
          </form>
        )}

        {activeTab === 'notifications' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                In-app notices ({bundle.notifications.filter((n) => !n.isRead).length} unread)
              </span>
              <div className="flex items-center gap-2">
                {onOpenFeatureGuide && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenFeatureGuide();
                    }}
                    className="min-h-[38px] px-3 rounded-xl btn-vibrant text-xs font-semibold"
                  >
                    Open App Guide
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => savePreferences(true)}
                  className="min-h-[40px] px-3 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Mark all read
                </button>
              </div>
            </div>
            <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {bundle.notifications.length === 0 ? (
                <li className="p-4 text-xs text-slate-500 dark:text-slate-400">All caught up.</li>
              ) : (
                bundle.notifications.map((n) => (
                  <li key={n.id} className="p-3.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{n.title}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {n.isRead ? 'Read' : 'Unread'}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{n.body}</p>
                  </li>
                ))
              )}
            </ul>

            <div className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                    <BellRing className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    <span>Background Timer Notifications &amp; Chime</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Get a gentle alert when Focus Mode or a study timer keeps running in the background or finishes, plus live countdown in the browser tab.
                  </p>
                </div>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  {notifPermission === 'granted'
                    ? 'Allowed'
                    : notifPermission === 'denied'
                      ? 'Blocked in browser'
                      : notifPermission === 'unsupported'
                        ? 'Tab-only'
                        : 'Not asked'}
                </span>
              </div>

              <label className="flex items-center justify-between text-xs min-h-[38px]">
                <span>Enable background timer alerts</span>
                <input
                  type="checkbox"
                  checked={bgAlertsEnabled}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setBgAlertsEnabled(next);
                    setBackgroundAlertsEnabled(next);
                  }}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              {isNotificationSupported() && notifPermission !== 'granted' && (
                <button
                  type="button"
                  onClick={async () => {
                    const status = await requestTimerNotificationPermission();
                    setNotifPermission(status);
                    if (status === 'granted') {
                      setBgAlertsEnabled(true);
                      setBackgroundAlertsEnabled(true);
                      setMsg('Background browser notifications enabled.');
                    }
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Allow browser notifications</span>
                </button>
              )}
            </div>

            <div className="pt-2 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Quiet hours &amp; switches</h3>
              <label className="flex items-center justify-between text-xs min-h-[40px]">
                <span>Daily digest (max 1/day)</span>
                <input
                  type="checkbox"
                  checked={prefs.dailyDigestEnabled}
                  onChange={(e) => setPrefs({ ...prefs, dailyDigestEnabled: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>
              <label className="flex items-center justify-between text-xs min-h-[40px]">
                <span>Exam reminders</span>
                <input
                  type="checkbox"
                  checked={prefs.examRemindersEnabled}
                  onChange={(e) => setPrefs({ ...prefs, examRemindersEnabled: e.target.checked })}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs">
                  Quiet start
                  <input
                    type="time"
                    value={prefs.quietHoursStart}
                    onChange={(e) => setPrefs({ ...prefs, quietHoursStart: e.target.value })}
                    className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
                <label className="text-xs">
                  Quiet end
                  <input
                    type="time"
                    value={prefs.quietHoursEnd}
                    onChange={(e) => setPrefs({ ...prefs, quietHoursEnd: e.target.value })}
                    className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => savePreferences(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                Save preferences
              </button>
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Appearance theme
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Switch between dark mode and light mode anytime.
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleTheme}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {theme === 'dark' ? (
                  <>
                    <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
                    <span>Switch to Light mode</span>
                  </>
                ) : (
                  <>
                    <Moon className="w-4 h-4 text-indigo-600" aria-hidden="true" />
                    <span>Switch to Dark mode</span>
                  </>
                )}
              </button>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="font-semibold text-slate-900 dark:text-white">Parental / guardian consent</div>
              {bundle.consent ? (
                <>
                  <p className="text-slate-600 dark:text-slate-300">
                    Guardian: {bundle.consent.guardianEmail} · Notice {bundle.consent.noticeVersion}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    Status:{' '}
                    {bundle.consent.withdrawnAt
                      ? `Withdrawn on ${bundle.consent.withdrawnAt.slice(0, 10)}`
                      : `Active (consented ${bundle.consent.consentedAt.slice(0, 10)})`}
                  </p>
                  {!bundle.consent.withdrawnAt && (
                    <button
                      type="button"
                      onClick={handleWithdrawConsent}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 font-semibold"
                    >
                      Record consent withdrawal
                    </button>
                  )}
                </>
              ) : (
                <p>No consent record found.</p>
              )}
            </div>

            <div className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                    <Cloud className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    <span>Real-Time Cloud Sync &amp; Cross-Device Backup</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {firebaseEmail && firebaseEmailVerified
                      ? `Live real-time upload active (${firebaseEmail}). Every chapter completion, topic toggle, XP gain, and mistake uploads automatically without needing manual backups.`
                      : firebaseEmail && !firebaseEmailVerified
                        ? `Firebase account linked (${firebaseEmail}). Click the verification link sent to your inbox so Firestore security rules allow real-time cloud uploads—or use Google Sign-In for instant verified sync.`
                        : getStoredPreference('fb_email_provider_disabled') === '1'
                          ? 'Your study data saves automatically on this server in real time. To enable automatic email-based Firebase Cloud Sync as well, turn on Email/Password in Firebase Console → Authentication → Sign-in method (or connect Google below).'
                          : 'Connect Google or sign in with a verified email account so your chapter progress, XP, streaks, and mistakes upload to Google Cloud Firestore in real time.'}
                  </p>
                  {firebaseEmail && firebaseEmailVerified && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium mt-1">
                      {cloudSyncState === 'syncing'
                        ? 'Uploading latest chapter & study changes in real time…'
                        : lastCloudSyncAt
                          ? `Real-time sync active · Last uploaded at ${new Date(lastCloudSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : 'Real-time sync connected and ready.'}
                    </p>
                  )}
                  {syncError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{syncError}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {!firebaseEmail ? (
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={() => onConnectGoogle?.()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{syncBusy ? 'Connecting…' : 'Connect Google for Cloud Sync'}</span>
                  </button>
                ) : !firebaseEmailVerified ? (
                  <>
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => onRefreshVerification?.()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{syncBusy ? 'Checking…' : "I've verified — activate live sync"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => onResendVerification?.()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <span>Resend verification email</span>
                    </button>
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => onConnectGoogle?.()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-indigo-500/40 text-indigo-600 dark:text-indigo-400 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Use Google instead</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => onManualBackup?.()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{syncBusy ? 'Syncing…' : 'Backup to Google Cloud now'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={() => onManualRestore?.()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Restore from Cloud Backup</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    <span>Install Mobile App &amp; Play Store APK / AAB</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Install PREPZO right now on Android/iOS as a standalone app, or package your published URL for Google Play Store.
                  </p>
                </div>
                <PWAInstallButton />
              </div>
              <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-decimal list-inside bg-slate-50 dark:bg-slate-900/70 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <li>
                  <strong>Direct mobile install (PWA):</strong> Open your published PREPZO link in Chrome (Android) or Safari (iOS) and tap <em>Install App</em> / <em>Add to Home Screen</em>.
                </li>
                <li>
                  <strong>Android Play Store (.apk / .aab):</strong> Paste your published HTTPS URL into <strong>PWABuilder.com</strong>, select Android (Trusted Web Activity), download the signed <code className="font-mono">.aab</code> / <code className="font-mono">.apk</code> + <code className="font-mono">assetlinks.json</code>, and upload to Google Play Console.
                </li>
              </ol>
            </div>

            <div className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/20 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>Feedback, Changes &amp; Developer Contact</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Have suggestions, bug reports, or feature requests? Email{' '}
                  <a
                    href="mailto:mr.sdn29102010@gmail.com"
                    className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 underline"
                  >
                    mr.sdn29102010@gmail.com
                  </a>
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText('mr.sdn29102010@gmail.com').catch(() => {});
                  setCopiedEmail(true);
                  window.setTimeout(() => setCopiedEmail(false), 2500);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {copiedEmail ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy email</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">Export your study data</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Download all tasks, mastery evidence, study goals, mistakes, and paper logs as JSON.
                </div>
              </div>
              <button
                type="button"
                onClick={handleExport}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Download JSON</span>
              </button>
            </div>

            <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-rose-600 dark:text-rose-400">Delete account &amp; all data</div>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    Permanently erases your account, profile, tasks, goals, mastery evidence, mistakes, paper logs, Google Cloud Firestore backup, and local device cache.
                  </div>
                </div>
                {!showDeleteConfirm && (
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(true)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    <span>Delete account</span>
                  </button>
                )}
              </div>

              {showDeleteConfirm && (
                <div className="space-y-2.5 pt-2 border-t border-rose-500/20">
                  <label className="block text-xs font-medium text-slate-800 dark:text-slate-200">
                    Type <span className="font-mono font-bold">DELETE</span> to permanently erase
                    your account:
                    <input
                      type="text"
                      value={confirmDeleteText}
                      onChange={(e) => setConfirmDeleteText(e.target.value)}
                      className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-rose-500/40 bg-white dark:bg-slate-900 text-sm"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(false)}
                      className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={confirmDeleteText !== 'DELETE' || busy}
                      onClick={handleDeleteAccount}
                      className="min-h-[44px] px-4 rounded-xl bg-rose-600 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Confirm permanent deletion
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'admin' && (
          <div className="space-y-4">
            {bundle.user.role !== 'admin' ? (
              <p className="text-sm text-rose-600 dark:text-rose-400">
                Administrator role required to import or verify syllabus versions.
              </p>
            ) : (
              <>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Import versioned curriculum JSON with source URL and verifier fields. Unverified
                  versions are strictly blocked from publishing.
                </p>
                <textarea
                  rows={10}
                  aria-label="Syllabus JSON payload"
                  value={adminJson}
                  onChange={(e) => setAdminJson(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAdminImport(false)}
                    className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
                  >
                    Save as draft / reviewed
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAdminImport(true)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                  >
                    Verify &amp; publish version
                  </button>
                </div>

                {adminOverview && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Recent audit logs ({adminOverview.auditLogs.length})
                    </h3>
                    <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {adminOverview.auditLogs.slice(0, 5).map((log) => (
                        <li key={String(log.id)}>
                          <span className="font-mono">{String(log.action)}</span> ·{' '}
                          {String(log.target_id)} · {String(log.created_at).slice(0, 16)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
