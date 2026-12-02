import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Cloud,
  Eye,
  EyeOff,
  Lock,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { apiRequest, getStoredPreference, setStoredPreference, setStoredToken } from '../lib/api';
import type { ThemeMode } from '../lib/theme';
import { validateAuthPasswords } from '../engine/authValidation';
import {
  clearFirebaseConfigIssue,
  isFirebaseEmailProviderDisabledError,
  subscribeFirebaseConfigIssue,
} from '../firebase/config';
import {
  registerWithFirebaseEmail,
  restoreBackupFromFirestore,
  signInWithFirebaseEmail,
  signInWithGooglePopup,
} from '../firebase/cloudSync';
import { PWAInstallButton } from '../pwa/PWAInstallButton';
import { MathText } from './MathText';

type AuthMode = 'landing' | 'login' | 'register' | 'reset';

interface LandingAndAuthProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: () => void;
  onOpenGuestAi?: () => void;
  initialMode?: AuthMode;
}

export function LandingAndAuth({
  theme,
  onToggleTheme,
  onAuthenticated,
  onOpenGuestAi,
  initialMode = 'landing',
}: LandingAndAuthProps) {
  const [mode, setModeState] = useState<AuthMode>(() => {
    if (initialMode !== 'landing') return initialMode;
    const saved = getStoredPreference('auth_mode', 'landing');
    return saved === 'login' || saved === 'register' || saved === 'reset' ? saved : 'landing';
  });
  const setMode = (next: AuthMode) => {
    setModeState(next);
    setStoredPreference('auth_mode', next);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [firebaseIssue, setFirebaseIssue] = useState<string | null>(null);

  useEffect(() => {
    return subscribeFirebaseConfigIssue(setFirebaseIssue);
  }, []);

  // Register & auth state
  const [nickname, setNickname] = useState('');
  const [age, setAge] = useState('15');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [guardianEmail, setGuardianEmail] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<string[]>([
    'subj-math',
    'subj-sci',
    'subj-eng',
    'subj-ben',
    'subj-sst',
  ]);

  const SUBJECT_CHOICES = [
    { id: 'subj-math', label: 'Mathematics (041/241)' },
    { id: 'subj-sci', label: 'Science (086)' },
    { id: 'subj-eng', label: 'English (184)' },
    { id: 'subj-ben', label: 'Bengali (005)' },
    { id: 'subj-sst', label: 'Social Science (087)' },
    { id: 'subj-it', label: 'Information Technology (402) · Skill' },
    { id: 'subj-ai', label: 'Artificial Intelligence (417) · Skill' },
    { id: 'subj-sanskrit', label: 'Sanskrit (122 · शेमुषी) · Language' },
    { id: 'subj-hindi-a', label: 'Hindi Course A (002) · Language' },
    { id: 'subj-hindi-b', label: 'Hindi Course B (085) · Language' },
    { id: 'subj-ca', label: 'Computer Applications (165) · Skill' },
    { id: 'subj-agri', label: 'Agriculture (408) · Skill' },
  ];

  function toggleRegisterSubject(id: string) {
    setSelectedSubjectIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  }

  // Reset state
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);

  async function handleDemoLogin(demoMode: 'student' | 'admin') {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/demo', {
        method: 'POST',
        body: { mode: demoMode },
      });
      setStoredToken(res.token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    setBusy(true);
    setError(null);
    setInfoMessage(null);
    try {
      const { user, idToken } = await signInWithGooglePopup();
      clearFirebaseConfigIssue();
      const res = await apiRequest<{ token: string; isNewUser: boolean }>('/api/auth/firebase', {
        method: 'POST',
        body: { idToken, nickname: user.displayName || undefined },
      });
      setStoredToken(res.token);
      if (res.isNewUser) {
        const cloudBackup = await restoreBackupFromFirestore(user.uid).catch(() => null);
        if (cloudBackup) {
          await apiRequest('/api/cloud/restore', {
            method: 'POST',
            body: cloudBackup,
          }).catch(() => {});
        }
      }
      onAuthenticated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setStoredToken(res.token);
      try {
        await signInWithFirebaseEmail(email, password);
        clearFirebaseConfigIssue();
        setStoredPreference('fb_email_provider_disabled', null);
      } catch (fbErr) {
        if (isFirebaseEmailProviderDisabledError(fbErr)) {
          setStoredPreference('fb_email_provider_disabled', '1');
        }
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid email or password.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterSubmit(e: FormEvent) {
    e.preventDefault();
    const check = validateAuthPasswords({
      mode: 'register',
      password,
      confirmPassword,
    });
    if (!check.valid) {
      setError(check.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const parsedAge = Number.parseInt(age, 10);
      const res = await apiRequest<{ token: string }>('/api/auth/register', {
        method: 'POST',
        body: {
          nickname,
          age: Number.isNaN(parsedAge) ? 15 : parsedAge,
          email,
          password,
          guardianEmail,
          consentAccepted,
          selectedSubjectIds,
        },
      });
      setStoredToken(res.token);
      try {
        await registerWithFirebaseEmail(email, password, nickname);
        clearFirebaseConfigIssue();
        setStoredPreference('fb_email_provider_disabled', null);
      } catch (fbErr) {
        if (isFirebaseEmailProviderDisabledError(fbErr)) {
          setStoredPreference('fb_email_provider_disabled', '1');
        }
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete registration.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(e: FormEvent) {
    e.preventDefault();
    const check = validateAuthPasswords({
      mode: 'reset',
      password: resetNewPassword,
      confirmPassword: resetConfirmPassword,
    });
    if (!check.valid) {
      setError(check.error);
      return;
    }
    setBusy(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: { email, guardianEmail, newPassword: resetNewPassword },
      });
      setInfoMessage(res.message);
      setResetNewPassword('');
      setResetConfirmPassword('');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'login' || mode === 'register' || mode === 'reset') {
    return (
      <div className="min-h-screen ambient-canvas astra-grid-bg text-slate-900 dark:text-slate-100 flex flex-col">
        <header className="border-b glass-sidebar sticky top-0 z-30">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => {
                setMode('landing');
                setError(null);
                setInfoMessage(null);
              }}
              className="font-display text-lg font-bold tracking-tight gradient-text whitespace-nowrap shrink-0"
            >
              PREPZO
            </button>
            <div className="flex items-center gap-2 shrink-0">
              {onOpenGuestAi && (
                <button
                  type="button"
                  onClick={onOpenGuestAi}
                  className="min-h-[40px] px-3 rounded-xl glass-panel-muted text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5 press-scale"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Ask AI Guru</span>
                </button>
              )}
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
                onClick={() => {
                  setMode(mode === 'register' ? 'login' : 'register');
                  setError(null);
                  setShowPassword(false);
                  setShowConfirmPassword(false);
                  setConfirmPassword('');
                }}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 rounded-xl whitespace-nowrap"
              >
                {mode === 'register' ? 'Sign in instead' : 'Create account'}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-md glass-card rounded-2xl p-6 sm:p-8">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              {mode === 'register'
                ? 'Student registration'
                : mode === 'reset'
                  ? 'Reset password'
                  : 'Welcome back'}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              {mode === 'register'
                ? 'Guardian consent is collected before any study data is saved.'
                : mode === 'reset'
                  ? 'Verify both student email and guardian email to set a new password.'
                  : 'Sign in to view today’s study plan, AI tutor, and revision roadmap.'}
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs sm:text-sm text-rose-700 dark:text-rose-300 leading-relaxed"
              >
                {error}
              </div>
            )}

            {firebaseIssue && !error && (
              <div
                role="status"
                className="mt-4 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 leading-relaxed"
              >
                {firebaseIssue}
              </div>
            )}

            {infoMessage && (
              <div
                role="status"
                className="mt-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-sm text-emerald-700 dark:text-emerald-300"
              >
                {infoMessage}
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div className="mt-4 space-y-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleSignIn}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Cloud className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>Continue with Google (Cloud Sync)</span>
                </button>
                <div className="relative flex items-center justify-center text-[11px] text-slate-400">
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  <span className="px-2.5 uppercase tracking-wider">or use email (direct Firebase &amp; live sync)</span>
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                </div>
              </div>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegisterSubmit} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="reg-nickname" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                      Student nickname
                    </label>
                    <input
                      id="reg-nickname"
                      type="text"
                      required
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      placeholder="e.g. Riya M."
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-age" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                      Age
                    </label>
                    <input
                      id="reg-age"
                      type="number"
                      min={10}
                      max={25}
                      required
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Student email
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@example.com"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Password (8+ characters)
                  </label>
                  <div className="relative">
                    <input
                      id="reg-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="w-full min-h-[44px] pl-3 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-confirm-password" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Confirm password
                  </label>
                  <div className="relative">
                    <input
                      id="reg-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full min-h-[44px] pl-3 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {confirmPassword.length > 0 && confirmPassword !== password && (
                    <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                      Passwords do not match yet.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="reg-guardian" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Parent or guardian email
                  </label>
                  <input
                    id="reg-guardian"
                    type="email"
                    required
                    value={guardianEmail}
                    onChange={(e) => setGuardianEmail(e.target.value)}
                    placeholder="parent@example.com"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    No phone number or home address is required. School name can optionally be added later in your Profile.
                  </p>
                </div>

                <div>
                  <span className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                    CBSE Class 10 subjects ({selectedSubjectIds.length} selected)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SUBJECT_CHOICES.map((subj) => {
                      const checked = selectedSubjectIds.includes(subj.id);
                      return (
                        <label
                          key={subj.id}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'border-indigo-600 bg-indigo-50/80 dark:bg-indigo-950/40 text-slate-900 dark:text-white font-semibold'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRegisterSubject(subj.id)}
                            className="w-4 h-4 accent-indigo-600 shrink-0"
                          />
                          <span className="truncate">{subj.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                    className="mt-1 w-5 h-5 accent-indigo-600 shrink-0"
                  />
                  <span className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    I confirm my parent or guardian has reviewed notice{' '}
                    <span className="font-mono">DPDP-R0-2026.11</span> and gives one-time consent
                    to register with Firebase and sync my chapters, study schedule, practice logs,
                    and mistakes in real time with zero ads or tracking.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Creating account…' : 'Create account & set subjects'}
                </button>
              </form>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLoginSubmit} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@example.com"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full min-h-[44px] pl-3 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm disabled:opacity-60 transition-colors"
                >
                  {busy ? 'Signing in…' : 'Sign in'}
                </button>
                <div className="flex items-center justify-between pt-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setError(null);
                    }}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline min-h-[44px] px-1"
                  >
                    Forgot password?
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDemoLogin('student')}
                    className="text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 underline min-h-[44px] px-1"
                  >
                    Use Demo Student
                  </button>
                </div>
              </form>
            )}

            {mode === 'reset' && (
              <form onSubmit={handleResetSubmit} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="reset-email" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Student email
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label htmlFor="reset-guardian" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Registered guardian email
                  </label>
                  <input
                    id="reset-guardian"
                    type="email"
                    required
                    value={guardianEmail}
                    onChange={(e) => setGuardianEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label htmlFor="reset-newpass" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    New password (8+ characters)
                  </label>
                  <div className="relative">
                    <input
                      id="reset-newpass"
                      type={showResetPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={resetNewPassword}
                      onChange={(e) => setResetNewPassword(e.target.value)}
                      className="w-full min-h-[44px] pl-3 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword((v) => !v)}
                      aria-label={showResetPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      {showResetPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="reset-confirm-newpass" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Confirm new password
                  </label>
                  <div className="relative">
                    <input
                      id="reset-confirm-newpass"
                      type={showResetConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full min-h-[44px] pl-3 pr-11 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-base text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetConfirmPassword((v) => !v)}
                      aria-label={showResetConfirmPassword ? 'Hide confirm new password' : 'Show confirm new password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      {showResetConfirmPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm"
                >
                  {busy ? 'Updating…' : 'Update password'}
                </button>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen ambient-canvas astra-grid-bg text-slate-900 dark:text-slate-100">
      {/* Top Bar */}
      <header className="border-b glass-sidebar sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-sky-500 text-white text-xs font-bold flex items-center justify-center shadow-md shadow-indigo-500/25">
              PZ
            </span>
            <span className="gradient-text font-extrabold">PREPZO</span>
          </a>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#how-it-works" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              How it works
            </a>
            <a href="#engine" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Scientific roadmap
            </a>
            <a href="#privacy" className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Student safety
            </a>
          </nav>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            {onOpenGuestAi && (
              <button
                type="button"
                onClick={onOpenGuestAi}
                className="hidden sm:inline-flex min-h-[40px] px-3.5 rounded-xl glass-panel-muted text-xs font-semibold text-indigo-700 dark:text-indigo-300 items-center gap-1.5 press-scale"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>AI Guru</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="min-h-[44px] px-3 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 whitespace-nowrap shrink-0"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className="min-h-[44px] px-4 py-2 rounded-xl btn-vibrant text-sm font-semibold whitespace-nowrap shrink-0"
            >
              Get started
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-16">
        {/* Split Hero */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center animate-rise-in">
            <p className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 tracking-normal inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>CBSE Class 10 · 2026–27 Board AI Planner &amp; Personal Tuition</span>
            </p>
            <h1 className="mt-2 font-display text-3xl sm:text-5xl font-extrabold text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
              What should I study now, and{' '}
              <span className="gradient-text">why?</span>
            </h1>
            <p className="mt-4 text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Master all 12 CBSE Core &amp; Optional NCERT subjects (Math, Science, IT 402, AI 417,
              Sanskrit 122, Hindi A/B, Computer 165, Agriculture 408) with{' '}
              <strong className="text-slate-900 dark:text-white">AI Guru</strong> — send unlimited
              images &amp; PDFs and talk two-way like your own personal tuition teacher.
            </p>

            {error && (
              <div role="alert" className="mt-4 p-3 rounded-xl bg-rose-500/12 border border-rose-500/30 text-sm text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {onOpenGuestAi && (
                <button
                  type="button"
                  onClick={onOpenGuestAi}
                  data-testid="landing-open-ai-guru"
                  className="min-h-[46px] px-5 py-3 rounded-xl btn-vibrant font-semibold text-sm inline-flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>Talk to AI Guru (Unlimited Images &amp; PDFs)</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="min-h-[46px] px-5 py-3 rounded-xl glass-card text-slate-900 dark:text-white font-semibold text-sm inline-flex items-center gap-2 press-scale"
              >
                <Cloud className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <span>Continue with Google</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('register')}
                className="min-h-[46px] px-5 py-3 rounded-xl glass-panel-muted text-slate-900 dark:text-white font-semibold text-sm inline-flex items-center gap-2 press-scale"
              >
                <span>Create student account</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDemoLogin('student')}
                className="min-h-[46px] px-4 py-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 font-semibold text-sm hover:bg-white/60 dark:hover:bg-slate-800/60 transition-colors press-scale"
              >
                {busy ? 'Opening demo…' : 'Explore Demo Student'}
              </button>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>12 Core &amp; Optional NCERT subjects</span>
              <span aria-hidden="true">·</span>
              <span>Unlimited photos, PDFs &amp; worksheets</span>
              <span aria-hidden="true">·</span>
              <span>Talk two-way like a personal tuition teacher</span>
            </div>
          </div>

          {/* Interactive Glassmorphism Product Preview */}
          <div className="lg:col-span-6 glass-card card-interactive animate-rise-in stagger-1 rounded-2xl p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-slate-800/80">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Next exam · Mathematics (Standard) · Target 100%
                  </p>
                  <p className="font-display text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                    17 Feb 2027 · 82 days left
                  </p>
                </div>
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>2.0h daily plan</span>
                </span>
              </div>

              <div className="mt-4 space-y-3">
                <div className="p-3.5 rounded-xl glass-panel-muted">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Spaced recall: Introduction to Trigonometry
                    </span>
                    <span className="text-xs font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                      0.5h (30m)
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    Mastery 63/100 · Half-life 21d ·{' '}
                    <MathText latex="\sec^2\theta - \tan^2\theta = 1" />
                  </p>
                </div>

                <div className="p-3.5 rounded-xl glass-panel-muted">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Nationalism in India · Scientific Roadmap
                    </span>
                    <span className="text-xs font-medium text-amber-600 dark:text-amber-400 inline-flex items-center gap-1">
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>0.75h One-Shot</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    Concept Check (15%) → 20+ PYQs (25%) → Editable Recall (20%) → Chapter Test (25%).
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Free study hours calmly scheduled — never overloaded.</span>
              <button
                type="button"
                onClick={() => handleDemoLogin('admin')}
                className="text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap ml-2"
              >
                Admin verifier demo
              </button>
            </div>
          </div>
        </section>

        {/* AI Guru Personal Tuition Showcase */}
        <section className="glass-card card-interactive animate-rise-in stagger-2 rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>AI GURU · YOUR PERSONAL TUITION TEACHER</span>
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              Send unlimited photos &amp; PDFs. Ask questions like talking to your tutor.
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Snap handwritten notebook pages, upload full NCERT/sample paper PDFs or screenshots
              with zero upload caps, and speak naturally via two-way voice until you genuinely
              understand every step.
            </p>
          </div>
          {onOpenGuestAi && (
            <button
              type="button"
              onClick={onOpenGuestAi}
              className="min-h-[46px] px-5 py-3 rounded-xl btn-vibrant text-sm font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>Open AI Guru Free</span>
            </button>
          )}
        </section>

        {/* How it works */}
        <section id="how-it-works" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="glass-card card-interactive animate-rise-in stagger-2 rounded-2xl p-5">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500/20 to-sky-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Calendar className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-white">
              1. Free study hours, balanced
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Enter your daily free study hours after school and coaching. PREPZO caps daily load
              at 85% and keeps one light half-day each week.
            </p>
          </div>
          <div id="engine" className="glass-card card-interactive animate-rise-in stagger-3 rounded-2xl p-5">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500/20 to-indigo-500/20 text-violet-600 dark:text-violet-400 flex items-center justify-center">
              <Clock className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-white">
              2. Guided mastery &amp; Focus cockpit
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Start any chapter (Core + IT 402, AI 417, Sanskrit 122, Hindi A/B, Computer 165,
              Agriculture 408), lock in Focus sprints with background alerts, and build real evidence.
            </p>
          </div>
          <div id="privacy" className="glass-card card-interactive animate-rise-in stagger-4 rounded-2xl p-5">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </span>
            <h2 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-white">
              3. Built for minors’ safety &amp; sync
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Guardian email consent at sign-up, real-time Firebase cloud sync, zero ads or
              third-party trackers, one-click export, and full deletion anytime.
            </p>
          </div>
        </section>

        <footer className="pt-8 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              PREPZO is an independent study planner and is not affiliated with CBSE or NCERT. Scores
              reflect recent study evidence and never predict board marks.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <a
              href="mailto:mr.sdn29102010@gmail.com"
              className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Contact &amp; remarks: mr.sdn29102010@gmail.com
            </a>
            <span aria-hidden="true">·</span>
            <span>Sample 2027 CBSE dates included — verify on cbse.gov.in</span>
          </div>
        </footer>
      </main>
    </div>
  );
}
