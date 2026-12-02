import { useCallback, useEffect, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Cloud,
  FileSpreadsheet,
  Flame,
  HelpCircle,
  Home,
  Lock,
  LogOut,
  Mail,
  Moon,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trophy,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  ApiHttpError,
  apiRequest,
  clearAllLocalAppStorage,
  flushOfflineQueue,
  getOfflineQueue,
  getStoredPreference,
  getStoredToken,
  setStoredPreference,
  setStoredToken,
} from './lib/api';
import { useTheme } from './lib/theme';
import { selectNextUpcomingExam } from './engine/examCountdown';
import type { DashboardBundle, PrimaryTab, ProfileModalTab } from './types/app';
import {
  auth,
  clearFirebaseConfigIssue,
  formatFirebaseClientError,
  isFirebaseApiKeyError,
  subscribeFirebaseConfigIssue,
} from './firebase/config';
import {
  backupBundleToFirestore,
  buildCloudSnapshotFromBundle,
  clearCloudSyncMemoryCache,
  reloadFirebaseVerificationStatus,
  resendFirebaseVerificationEmail,
  restoreBackupFromFirestore,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeCloudStateRealtime,
  subscribeFirebaseAuth,
} from './firebase/cloudSync';
import { PWAInstallButton } from './pwa/PWAInstallButton';
import { OfflineIndicator } from './pwa/OfflineIndicator';
import { LandingAndAuth } from './components/LandingAndAuth';
import { OnboardingFlow } from './components/OnboardingFlow';
import { TodayView } from './components/TodayView';
import { SyllabusView } from './components/SyllabusView';
import { PracticeAndMistakesView } from './components/PracticeAndMistakesView';
import { TestsView } from './components/TestsView';
import { CompeteView } from './components/CompeteView';
import { ProgressView } from './components/ProgressView';
import { ProfileMenuModals } from './components/ProfileMenuModals';
import { AstraAiDrawer, type AiDrawerTriggerOptions } from './components/AstraAiDrawer';
import { FocusSessionModal } from './components/FocusSessionModal';
import { FocusMiniBar } from './components/FocusMiniBar';
import { FeatureGuideModal } from './components/FeatureGuideModal';
import { XpAndStreakModal, type XpModalTab } from './components/XpAndStreakModal';
import { ConfettiCelebration, type CelebrationEvent } from './components/ConfettiCelebration';
import {
  computeFocusElapsedSeconds,
  computeTaskCountdown,
  formatCountdownClock,
} from './engine/timerUtils';
import {
  getNotificationPermission,
  isBackgroundAlertsEnabled,
  isNotificationSupported,
  playCompletionChime,
  showTimerNotification,
} from './lib/timerNotifications';

const NAV_ITEMS: Array<{ id: PrimaryTab; label: string; Icon: typeof Home }> = [
  { id: 'today', label: 'Today', Icon: Home },
  { id: 'syllabus', label: 'Syllabus', Icon: BookOpen },
  { id: 'practice', label: 'Practice', Icon: ClipboardList },
  { id: 'tests', label: 'Tests', Icon: FileSpreadsheet },
  { id: 'compete', label: 'Compete', Icon: Trophy },
  { id: 'progress', label: 'Progress', Icon: BarChart3 },
];

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [bundle, setBundle] = useState<DashboardBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTabState] = useState<PrimaryTab>(() => {
    const saved = getStoredPreference('active_tab', 'today');
    return ['today', 'syllabus', 'practice', 'tests', 'compete', 'progress'].includes(saved)
      ? (saved as PrimaryTab)
      : 'today';
  });
  const [selectedChapterId, setSelectedChapterIdState] = useState<string | null>(() => {
    const saved = getStoredPreference('selected_chapter', '');
    return saved || null;
  });

  const setActiveTab = useCallback((tab: PrimaryTab) => {
    setActiveTabState(tab);
    setStoredPreference('active_tab', tab);
  }, []);

  const setSelectedChapterId = useCallback((chapterId: string | null) => {
    setSelectedChapterIdState(chapterId);
    setStoredPreference('selected_chapter', chapterId);
  }, []);

  const [profileModal, setProfileModalState] = useState<ProfileModalTab>(() => {
    const saved = getStoredPreference('profile_modal', '');
    return saved === 'exams' ||
      saved === 'notifications' ||
      saved === 'settings' ||
      saved === 'profile' ||
      saved === 'admin'
      ? saved
      : null;
  });
  const setProfileModal = useCallback((tab: ProfileModalTab) => {
    setProfileModalState(tab);
    setStoredPreference('profile_modal', tab);
  }, []);

  const [xpModalTab, setXpModalTabState] = useState<XpModalTab | null>(() => {
    const saved = getStoredPreference('xp_modal', '');
    return saved === 'xp' || saved === 'streak' || saved === 'prizes' ? saved : null;
  });
  const setXpModalTab = useCallback((tab: XpModalTab | null) => {
    setXpModalTabState(tab);
    setStoredPreference('xp_modal', tab);
  }, []);

  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  // Global Astra AI Drawer state
  const [guestAiOpen, setGuestAiOpen] = useState(false);
  const [aiOpen, setAiOpenState] = useState(() => getStoredPreference('ai_open', '') === '1');
  const setAiOpen = useCallback((open: boolean) => {
    setAiOpenState(open);
    setStoredPreference('ai_open', open ? '1' : null);
  }, []);
  const [aiMode, setAiMode] = useState<'chat' | 'quiz'>(() =>
    getStoredPreference('ai_mode', 'chat') === 'quiz' ? 'quiz' : 'chat'
  );
  const [aiChapterId, setAiChapterId] = useState<string | null>(null);
  const [aiQuizMode, setAiQuizMode] = useState<
    'concept_check' | 'question_accuracy' | 'chapter_test'
  >('concept_check');
  const [aiPrompt, setAiPrompt] = useState('');

  // Bound Master Focus cockpit state
  const [focusOpen, setFocusOpen] = useState(false);
  const [focusInitialChapterId, setFocusInitialChapterId] = useState<string | null>(null);
  const [focusInitialMinutes, setFocusInitialMinutes] = useState<number | null>(null);

  // Global celebratory confetti banner
  const [celebration, setCelebration] = useState<CelebrationEvent | null>(null);
  const triggerCelebration = useCallback((title: string, subtitle?: string) => {
    setCelebration({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      subtitle,
    });
  }, []);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineCount, setOfflineCount] = useState(() => getOfflineQueue().length);

  // Firebase Cloud Sync state
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [firebaseEmailVerified, setFirebaseEmailVerified] = useState(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [firebaseConfigIssue, setFirebaseConfigIssue] = useState<string | null>(null);
  const lastSyncedSigRef = useRef<string>('');
  const lastOwnUploadAtRef = useRef<number>(0);
  const isUploadingRef = useRef<boolean>(false);
  const queuedSyncRef = useRef<boolean>(false);
  const syncDebounceRef = useRef<number | null>(null);
  const latestSyncTargetRef = useRef<{
    uid: string;
    email: string;
    bundle: DashboardBundle;
    sig: string;
  } | null>(null);

  const firebaseAuthReadyRef = useRef<boolean>(false);
  const autoRecoveredUidRef = useRef<string | null>(null);
  const autoAuthSwapUidRef = useRef<string | null>(null);
  const autoOpenedFocusIdRef = useRef<string | null>(null);
  const notifiedFinishedIdRef = useRef<string | null>(null);
  const lastBgNotifAtRef = useRef<number>(0);
  const lastDistractionAtRef = useRef<number>(0);

  const loadBundle = useCallback(async (checkSessionFirst = false) => {
    setLoadError(null);
    try {
      if (checkSessionFirst) {
        let session: { authenticated: boolean } | null = null;
        let lastSessionErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            session = await apiRequest<{ authenticated: boolean }>('/api/auth/session');
            lastSessionErr = null;
            break;
          } catch (sessionErr) {
            lastSessionErr = sessionErr;
            const status = sessionErr instanceof ApiHttpError ? sessionErr.status : 0;
            if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
              break;
            }
            if (attempt < 2) {
              await new Promise((r) => window.setTimeout(r, attempt === 0 ? 300 : 800));
            }
          }
        }
        if (lastSessionErr) {
          const status = lastSessionErr instanceof ApiHttpError ? lastSessionErr.status : 0;
          if (status === 401) {
            session = { authenticated: false };
          } else {
            throw lastSessionErr;
          }
        }
        if (!session?.authenticated) {
          // Wait cleanly for Firebase persistence to hydrate IndexedDB before assuming logged out
          if (!firebaseAuthReadyRef.current && typeof auth.authStateReady === 'function') {
            await Promise.race([
              auth.authStateReady().catch(() => {}),
              new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
            ]);
            firebaseAuthReadyRef.current = true;
          }
          let fbUser = auth.currentUser;
          if (!fbUser && !firebaseAuthReadyRef.current) {
            fbUser = await new Promise<FirebaseUser | null>((resolve) => {
              const timer = window.setTimeout(() => resolve(auth.currentUser), 2000);
              const unsub = subscribeFirebaseAuth((u) => {
                firebaseAuthReadyRef.current = true;
                window.clearTimeout(timer);
                unsub();
                resolve(u);
              });
            });
          }
          if (fbUser && fbUser.emailVerified) {
            try {
              const idToken = await fbUser.getIdToken();
              const authRes = await apiRequest<{ token: string; isNewUser: boolean }>('/api/auth/firebase', {
                method: 'POST',
                body: { idToken, nickname: fbUser.displayName || undefined },
              });
              setStoredToken(authRes.token);
              if (authRes.isNewUser) {
                const cloudBackup = await restoreBackupFromFirestore(fbUser.uid).catch(() => null);
                if (cloudBackup) {
                  await apiRequest('/api/cloud/restore', {
                    method: 'POST',
                    body: cloudBackup,
                  }).catch(() => {});
                }
              }
            } catch (err) {
              if (isFirebaseApiKeyError(err)) {
                setSyncError(formatFirebaseClientError(err));
                void signOutFirebase().catch(() => {});
              }
              setStoredToken('');
              setAuthed(false);
              setBundle(null);
              return;
            }
          } else {
            setStoredToken('');
            setAuthed(false);
            setBundle(null);
            return;
          }
        }
      }
      const data = await apiRequest<DashboardBundle>('/api/me');
      setBundle(data);
      setAuthed(true);
      setStoredPreference('auth_mode', null);
      setOfflineCount(getOfflineQueue().length);
    } catch (err) {
      const status = err instanceof ApiHttpError ? err.status : 0;
      const msg = err instanceof Error ? err.message : '';
      if (status === 401 || msg.toLowerCase().includes('authentication required')) {
        setStoredToken('');
        setAuthed(false);
        setBundle(null);
      } else {
        setLoadError(msg || 'Could not load study plan.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const prevTabRef = useRef<PrimaryTab>(activeTab);
  const restoredScrollRef = useRef(false);

  useEffect(() => {
    if (prevTabRef.current !== activeTab) {
      prevTabRef.current = activeTab;
      window.scrollTo({ top: 0 });
    }
  }, [activeTab]);

  // Save scroll position per tab and restore on page reload without jumping back to top
  useEffect(() => {
    if (!authed || loading || !bundle) return;
    if (!restoredScrollRef.current) {
      restoredScrollRef.current = true;
      try {
        const savedY = Number(sessionStorage.getItem(`prepzo_scroll_${activeTab}`) || '0');
        if (savedY > 0) {
          window.requestAnimationFrame(() => window.scrollTo({ top: savedY }));
        }
      } catch {
        // ignore
      }
    }
    let scrollTimer: number | null = null;
    const onScroll = () => {
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        try {
          sessionStorage.setItem(`prepzo_scroll_${activeTab}`, String(Math.round(window.scrollY)));
        } catch {
          // ignore
        }
      }, 150);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [authed, loading, bundle, activeTab]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      if (getStoredToken()) {
        loadBundle(true).catch(() =>
          apiRequest<{ token: string }>('/api/auth/demo', {
            method: 'POST',
            body: { mode: 'student' },
          })
            .then((res) => {
              setStoredToken(res.token);
              return loadBundle(false);
            })
            .catch(() => {})
        );
      } else {
        apiRequest<{ token: string }>('/api/auth/demo', {
          method: 'POST',
          body: { mode: 'student' },
        })
          .then((res) => {
            setStoredToken(res.token);
            return loadBundle(false);
          })
          .catch(() => loadBundle(true));
      }
    } else {
      loadBundle(true);
    }
  }, [loadBundle]);

  useEffect(() => {
    const onOnline = async () => {
      setIsOnline(true);
      const flushed = await flushOfflineQueue();
      setOfflineCount(getOfflineQueue().length);
      if (flushed > 0) loadBundle();
    };
    const onOffline = () => {
      setIsOnline(false);
      setOfflineCount(getOfflineQueue().length);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [loadBundle]);

  useEffect(() => {
    const unsub = subscribeFirebaseAuth((user) => {
      firebaseAuthReadyRef.current = true;
      setFirebaseUser(user);
      setFirebaseEmailVerified(Boolean(user?.emailVerified));
    });
    return () => unsub();
  }, []);

  // Reactive cold-start Firebase -> backend session recovery if Firebase resolves after initial load
  useEffect(() => {
    if (loading || authed || !firebaseUser || !firebaseEmailVerified || firebaseConfigIssue) return;
    if (autoAuthSwapUidRef.current === firebaseUser.uid) return;
    autoAuthSwapUidRef.current = firebaseUser.uid;
    firebaseUser
      .getIdToken()
      .then((idToken) =>
        apiRequest<{ token: string; isNewUser: boolean }>('/api/auth/firebase', {
          method: 'POST',
          body: { idToken, nickname: firebaseUser.displayName || undefined },
        })
      )
      .then(async (authRes) => {
        setStoredToken(authRes.token);
        if (authRes.isNewUser) {
          const cloudBackup = await restoreBackupFromFirestore(firebaseUser.uid).catch(() => null);
          if (cloudBackup) {
            await apiRequest('/api/cloud/restore', {
              method: 'POST',
              body: cloudBackup,
            }).catch(() => {});
          }
        }
        await loadBundle(false);
      })
      .catch(() => {
        autoAuthSwapUidRef.current = null;
      });
  }, [loading, authed, firebaseUser, firebaseEmailVerified, firebaseConfigIssue, loadBundle]);

  // Auto-resume active Focus session on cold reopen / refresh so students return directly to Focus
  useEffect(() => {
    const activeFocus = bundle?.activeFocusSession;
    if (!activeFocus) {
      autoOpenedFocusIdRef.current = null;
      return;
    }
    if (autoOpenedFocusIdRef.current !== activeFocus.id) {
      autoOpenedFocusIdRef.current = activeFocus.id;
      setFocusInitialChapterId(activeFocus.chapterId);
      setFocusInitialMinutes(activeFocus.targetMinutes);
      setFocusOpen(true);
    }
  }, [bundle?.activeFocusSession]);

  // Live title countdown, completion chime, background timer notifications & Focus Shield distraction tracking
  useEffect(() => {
    const activeFocus = bundle?.activeFocusSession ?? null;
    const activeTimer = bundle?.activeTimer ?? null;
    const defaultTitle = 'PREPZO — CBSE Class 10 Study Planner';

    if (!authed || (!activeFocus && !activeTimer)) {
      document.title = defaultTitle;
      return;
    }

    const activeTask = activeTimer
      ? bundle?.tasks.find((t) => t.id === activeTimer.taskId) ?? null
      : null;

    const tick = () => {
      if (activeFocus) {
        const totalSec = activeFocus.targetMinutes * 60;
        const elapsedSec = computeFocusElapsedSeconds({
          startedAtIso: activeFocus.startedAt,
          pausedAtIso: activeFocus.pausedAt,
          pausedSeconds: activeFocus.pausedSeconds,
        });
        const remainingSec = Math.max(0, totalSec - elapsedSec);
        const clock = formatCountdownClock(remainingSec);
        document.title = activeFocus.pausedAt
          ? `Paused (${clock}) · Focus — PREPZO`
          : `${clock} · Focus — PREPZO`;

        if (remainingSec === 0 && !activeFocus.pausedAt && notifiedFinishedIdRef.current !== activeFocus.id) {
          notifiedFinishedIdRef.current = activeFocus.id;
          playCompletionChime();
          void showTimerNotification({
            title: 'Master Focus sprint complete!',
            body: `Target ${activeFocus.targetMinutes}m finished on ${activeFocus.chapterTitle}. Tap to save your chapter time & claim XP.`,
            tag: `focus-done-${activeFocus.id}`,
          });
        }
        return;
      }

      if (activeTimer) {
        const startMs = Date.parse(activeTimer.startedAt);
        const elapsedSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
        const countdown = computeTaskCountdown({
          plannedMinutes: activeTask?.plannedMinutes ?? 30,
          elapsedSeconds: elapsedSec,
          priorActualMinutes: activeTask?.actualMinutes ?? 0,
        });
        document.title = `${countdown.formattedRemaining} · Timer — PREPZO`;

        if (countdown.isFinished && notifiedFinishedIdRef.current !== activeTimer.sessionId) {
          notifiedFinishedIdRef.current = activeTimer.sessionId;
          playCompletionChime();
          void showTimerNotification({
            title: 'Study block timer complete!',
            body: `Finished planned time on ${activeTask?.title ?? 'your study block'}. Reopen PREPZO to mark done.`,
            tag: `task-done-${activeTimer.sessionId}`,
          });
        }
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 1000);

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      const now = Date.now();

      if (activeFocus && !activeFocus.pausedAt) {
        if (now - lastDistractionAtRef.current > 5000) {
          lastDistractionAtRef.current = now;
          void apiRequest('/api/focus/distraction', {
            method: 'POST',
            body: { sessionId: activeFocus.id },
          }).catch(() => {});
        }
        if (now - lastBgNotifAtRef.current > 300_000) {
          lastBgNotifAtRef.current = now;
          const totalSec = activeFocus.targetMinutes * 60;
          const elapsedSec = computeFocusElapsedSeconds({
            startedAtIso: activeFocus.startedAt,
            pausedAtIso: activeFocus.pausedAt,
            pausedSeconds: activeFocus.pausedSeconds,
            nowMs: now,
          });
          const rem = formatCountdownClock(Math.max(0, totalSec - elapsedSec));
          void showTimerNotification({
            title: `Focus running in background (${rem} left)`,
            body: `${activeFocus.subjectName}: ${activeFocus.chapterTitle}. Stay locked in — reopen anytime to pause or save.`,
            tag: 'prepzo-active-timer',
            silent: true,
          });
        }
      } else if (activeTimer && now - lastBgNotifAtRef.current > 300_000) {
        lastBgNotifAtRef.current = now;
        void showTimerNotification({
          title: 'Study timer running in background',
          body: `${activeTask?.title ?? 'Study block'} timer continues in the background.`,
          tag: 'prepzo-active-timer',
          silent: true,
        });
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.title = defaultTitle;
    };
  }, [authed, bundle]);

  useEffect(() => subscribeFirebaseConfigIssue(setFirebaseConfigIssue), []);

  // Automatically re-check verification status when student returns to tab after verifying email
  useEffect(() => {
    if (!firebaseUser || firebaseEmailVerified) return;
    const onFocus = async () => {
      try {
        const verified = await reloadFirebaseVerificationStatus();
        if (verified) {
          setFirebaseEmailVerified(true);
          setSyncError(null);
        }
      } catch {
        // ignore transient refresh error
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [firebaseUser, firebaseEmailVerified]);

  // Auto-restore from Firestore once if local account is brand-new / empty after refresh
  useEffect(() => {
    if (!authed || !bundle || !firebaseUser || !firebaseEmailVerified || firebaseConfigIssue) return;
    if (autoRecoveredUidRef.current === firebaseUser.uid) return;
    const isLocallyEmpty =
      !bundle.profile.onboardingCompleted &&
      bundle.gamification.totalXp === 0 &&
      bundle.mistakes.length === 0 &&
      bundle.paperScores.length === 0 &&
      bundle.studyGoals.length === 0;
    if (!isLocallyEmpty) {
      autoRecoveredUidRef.current = firebaseUser.uid;
      return;
    }
    autoRecoveredUidRef.current = firebaseUser.uid;
    restoreBackupFromFirestore(firebaseUser.uid)
      .then(async (snap) => {
        if (snap && (snap.profile.onboardingCompleted || snap.profile.totalXp > 0 || snap.chapterProgress.length > 0)) {
          lastOwnUploadAtRef.current = Date.now();
          await apiRequest('/api/cloud/restore', { method: 'POST', body: snap });
          await loadBundle(false);
          setLastCloudSyncAt(new Date().toISOString());
          setCloudSyncState('synced');
        }
      })
      .catch((err) => {
        if (isFirebaseApiKeyError(err)) {
          setSyncError(formatFirebaseClientError(err));
          void signOutFirebase().catch(() => {});
        }
      });
  }, [authed, bundle, firebaseUser, firebaseEmailVerified, firebaseConfigIssue, loadBundle]);

  // Real-time Firestore listener for cross-device updates (skips our own pending/recent writes)
  useEffect(() => {
    if (!authed || !firebaseUser || !firebaseEmailVerified || firebaseConfigIssue) return;
    let active = true;
    const unsub = subscribeCloudStateRealtime(firebaseUser.uid, async (remoteSnap) => {
      if (!active || isUploadingRef.current) return;
      if (Date.now() - lastOwnUploadAtRef.current < 3500) return;
      const remoteSig = JSON.stringify(remoteSnap);
      if (remoteSig === lastSyncedSigRef.current) return;
      try {
        lastSyncedSigRef.current = remoteSig;
        lastOwnUploadAtRef.current = Date.now();
        await apiRequest('/api/cloud/restore', { method: 'POST', body: remoteSnap });
        if (active) {
          await loadBundle(false);
          setLastCloudSyncAt(new Date().toISOString());
          setCloudSyncState('synced');
        }
      } catch {
        // ignore transient remote restore error
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [authed, firebaseUser, firebaseEmailVerified, firebaseConfigIssue, loadBundle]);

  // First-run Features, How-To-Use & Disclaimer pop-up within ~3.5s on clean dashboard open
  useEffect(() => {
    if (!authed || !bundle?.profile.onboardingCompleted) return;
    if (focusOpen || aiOpen || profileModal || guideOpen) return;
    if (getStoredPreference('feature_guide_seen_v1', '') === '1') return;

    const timer = window.setTimeout(() => {
      setStoredPreference('feature_guide_seen_v1', '1');
      setGuideOpen(true);
      if (
        isNotificationSupported() &&
        getNotificationPermission() === 'granted' &&
        isBackgroundAlertsEnabled()
      ) {
        void showTimerNotification({
          title: 'Welcome to PREPZO — Quick Start Guide',
          body: 'Tap AI Guru for unlimited image/PDF tuition, explore 12 CBSE subjects, and use Master Focus to auto-save study hours.',
          tag: 'prepzo-welcome-guide',
          silent: true,
        });
      }
    }, 3500);

    return () => window.clearTimeout(timer);
  }, [authed, bundle?.profile.onboardingCompleted, focusOpen, aiOpen, profileModal, guideOpen]);

  // Coalesced real-time Cloud Firestore upload (1500ms trailing debounce + single-flight queue + hide/pagehide flush)
  useEffect(() => {
    if (!authed || !bundle || !firebaseUser || !firebaseEmailVerified || !firebaseUser.email || firebaseConfigIssue) {
      latestSyncTargetRef.current = null;
      return;
    }

    const snapshot = buildCloudSnapshotFromBundle(bundle);
    const sig = JSON.stringify(snapshot);
    latestSyncTargetRef.current = {
      uid: firebaseUser.uid,
      email: firebaseUser.email,
      bundle,
      sig,
    };

    if (sig === lastSyncedSigRef.current) return;

    const drainSyncQueue = async () => {
      const target = latestSyncTargetRef.current;
      if (!target || target.sig === lastSyncedSigRef.current) return;

      if (isUploadingRef.current) {
        queuedSyncRef.current = true;
        return;
      }

      isUploadingRef.current = true;
      queuedSyncRef.current = false;
      setCloudSyncState('syncing');

      try {
        lastSyncedSigRef.current = target.sig;
        lastOwnUploadAtRef.current = Date.now();
        await backupBundleToFirestore(target.uid, target.email, target.bundle);
        lastOwnUploadAtRef.current = Date.now();
        setLastCloudSyncAt(new Date().toISOString());
        setCloudSyncState('synced');
        setSyncError(null);
      } catch (err) {
        lastSyncedSigRef.current = '';
        setCloudSyncState('error');
        setSyncError(formatFirebaseClientError(err));
        if (isFirebaseApiKeyError(err)) {
          void signOutFirebase().catch(() => {});
        }
      } finally {
        isUploadingRef.current = false;
        const nextTarget = latestSyncTargetRef.current;
        if (queuedSyncRef.current || (nextTarget && nextTarget.sig !== lastSyncedSigRef.current)) {
          queuedSyncRef.current = false;
          window.setTimeout(() => {
            void drainSyncQueue();
          }, 250);
        }
      }
    };

    if (syncDebounceRef.current !== null) {
      window.clearTimeout(syncDebounceRef.current);
    }
    syncDebounceRef.current = window.setTimeout(() => {
      syncDebounceRef.current = null;
      void drainSyncQueue();
    }, 1500);

    const flushOnHide = () => {
      if (document.visibilityState === 'hidden') {
        if (syncDebounceRef.current !== null) {
          window.clearTimeout(syncDebounceRef.current);
          syncDebounceRef.current = null;
        }
        void drainSyncQueue();
      }
    };
    const flushImmediately = () => {
      if (syncDebounceRef.current !== null) {
        window.clearTimeout(syncDebounceRef.current);
        syncDebounceRef.current = null;
      }
      void drainSyncQueue();
    };

    document.addEventListener('visibilitychange', flushOnHide);
    window.addEventListener('pagehide', flushImmediately);

    return () => {
      if (syncDebounceRef.current !== null) {
        window.clearTimeout(syncDebounceRef.current);
        syncDebounceRef.current = null;
      }
      document.removeEventListener('visibilitychange', flushOnHide);
      window.removeEventListener('pagehide', flushImmediately);
    };
  }, [authed, bundle, firebaseUser, firebaseEmailVerified, firebaseConfigIssue]);

  async function handleConnectGoogle() {
    setSyncBusy(true);
    setSyncError(null);
    try {
      const { user } = await signInWithGooglePopup();
      clearFirebaseConfigIssue();
      setFirebaseEmailVerified(Boolean(user.emailVerified));
      if (bundle && user.email) {
        const isLocallyEmpty =
          !bundle.profile.onboardingCompleted &&
          bundle.gamification.totalXp === 0 &&
          bundle.mistakes.length === 0 &&
          bundle.paperScores.length === 0 &&
          bundle.studyGoals.length === 0;
        if (isLocallyEmpty) {
          const existingCloud = await restoreBackupFromFirestore(user.uid).catch(() => null);
          if (
            existingCloud &&
            (existingCloud.profile.onboardingCompleted ||
              existingCloud.profile.totalXp > 0 ||
              existingCloud.chapterProgress.length > 0)
          ) {
            lastOwnUploadAtRef.current = Date.now();
            await apiRequest('/api/cloud/restore', { method: 'POST', body: existingCloud });
            await loadBundle(false);
            setLastCloudSyncAt(new Date().toISOString());
            setCloudSyncState('synced');
            return;
          }
        }
        const snap = buildCloudSnapshotFromBundle(bundle);
        lastSyncedSigRef.current = JSON.stringify(snap);
        lastOwnUploadAtRef.current = Date.now();
        await backupBundleToFirestore(user.uid, user.email, bundle);
        setLastCloudSyncAt(new Date().toISOString());
        setCloudSyncState('synced');
      }
    } catch (err) {
      const msg = formatFirebaseClientError(err);
      if (!msg.includes('popup-closed-by-user')) {
        setSyncError(msg);
        setCloudSyncState('error');
      }
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleManualBackup() {
    if (!firebaseUser?.email || !bundle) return;
    setSyncBusy(true);
    setCloudSyncState('syncing');
    setSyncError(null);
    try {
      const snap = buildCloudSnapshotFromBundle(bundle);
      lastSyncedSigRef.current = JSON.stringify(snap);
      lastOwnUploadAtRef.current = Date.now();
      await backupBundleToFirestore(firebaseUser.uid, firebaseUser.email, bundle);
      setLastCloudSyncAt(new Date().toISOString());
      setCloudSyncState('synced');
    } catch (err) {
      lastSyncedSigRef.current = '';
      setSyncError(formatFirebaseClientError(err));
      setCloudSyncState('error');
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleManualRestore() {
    if (!firebaseUser) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      const snap = await restoreBackupFromFirestore(firebaseUser.uid);
      if (!snap) {
        setSyncError('No Google Cloud backup snapshot found for this account yet.');
        return;
      }
      lastSyncedSigRef.current = JSON.stringify(snap);
      lastOwnUploadAtRef.current = Date.now();
      await apiRequest('/api/cloud/restore', { method: 'POST', body: snap });
      await loadBundle(false);
      setLastCloudSyncAt(new Date().toISOString());
      setCloudSyncState('synced');
    } catch (err) {
      setSyncError(formatFirebaseClientError(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleRefreshVerification() {
    setSyncBusy(true);
    setSyncError(null);
    try {
      const verified = await reloadFirebaseVerificationStatus();
      setFirebaseEmailVerified(verified);
      if (!verified) {
        setSyncError('Email verification link has not been clicked yet. Check your inbox (or use Google Sign-In for instant verified sync).');
      }
    } catch (err) {
      setSyncError(formatFirebaseClientError(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleResendVerification() {
    setSyncBusy(true);
    setSyncError(null);
    try {
      await resendFirebaseVerificationEmail();
    } catch (err) {
      setSyncError(formatFirebaseClientError(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleLogout() {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await signOutFirebase().catch(() => {});
    clearCloudSyncMemoryCache();
    clearAllLocalAppStorage();
    lastSyncedSigRef.current = '';
    latestSyncTargetRef.current = null;
    queuedSyncRef.current = false;
    autoRecoveredUidRef.current = null;
    setLastCloudSyncAt(null);
    setCloudSyncState('idle');
    setFirebaseEmailVerified(false);
    setAuthed(false);
    setBundle(null);
    setProfileMenuOpen(false);
  }

  function handleOpenChapter(chapterId: string) {
    setSelectedChapterId(chapterId);
    setActiveTab('syllabus');
  }

  function handleOpenAi(opts: AiDrawerTriggerOptions = {}) {
    const nextMode = opts.mode ?? 'chat';
    setAiMode(nextMode);
    setStoredPreference('ai_mode', nextMode);
    setAiChapterId(opts.chapterId ?? selectedChapterId ?? bundle?.chapters[0]?.chapterId ?? null);
    setAiQuizMode(opts.quizMode ?? 'concept_check');
    setAiPrompt(opts.prompt ?? '');
    setAiOpen(true);
  }

  function handleStartFocus(chapterId?: string | null, plannedMinutes?: number | null) {
    setFocusInitialChapterId(chapterId ?? selectedChapterId ?? bundle?.chapters[0]?.chapterId ?? null);
    setFocusInitialMinutes(plannedMinutes ?? null);
    setFocusOpen(true);
  }

  if (loading) {
    return (
      <div className="min-h-screen ambient-canvas astra-grid-bg p-6 max-w-5xl mx-auto space-y-4">
        <div className="h-10 w-40 bg-slate-200/70 dark:bg-slate-800/70 rounded-xl animate-pulse" />
        <div className="h-28 glass-card rounded-2xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 glass-card rounded-2xl animate-pulse" />
          <div className="lg:col-span-5 h-72 glass-card rounded-2xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (!authed && loadError) {
    return (
      <div className="min-h-screen ambient-canvas astra-grid-bg flex items-center justify-center p-6">
        <div className="max-w-md w-full glass-card rounded-2xl p-6 space-y-4 text-center">
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Temporary server reconnection
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{loadError}</p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                loadBundle(true);
              }}
              className="min-h-[44px] px-5 py-2 rounded-xl btn-vibrant text-sm font-semibold"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => {
                setStoredToken('');
                setLoadError(null);
                setAuthed(false);
                setBundle(null);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200"
            >
              Back to Sign In
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!authed || !bundle) {
    return (
      <>
        <LandingAndAuth
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenGuestAi={() => setGuestAiOpen(true)}
          onAuthenticated={() => {
            setGuestAiOpen(false);
            setLoading(true);
            loadBundle();
          }}
        />
        <AstraAiDrawer
          open={guestAiOpen}
          onClose={() => setGuestAiOpen(false)}
          isGuest
        />
      </>
    );
  }

  if (!bundle.profile.onboardingCompleted) {
    return (
      <OnboardingFlow
        bundle={bundle}
        theme={theme}
        onToggleTheme={toggleTheme}
        onComplete={loadBundle}
      />
    );
  }

  const unreadCount = bundle.notifications.filter((n) => !n.isRead).length;
  const nextExamSummary = selectNextUpcomingExam(bundle.exams);

  return (
    <div className="min-h-screen ambient-canvas astra-grid-bg text-slate-900 dark:text-slate-100 flex flex-col md:flex-row">
      {/* Desktop Sidebar & Tablet Narrow Rail */}
      <aside className="hidden md:flex md:flex-col md:w-20 lg:w-64 shrink-0 glass-sidebar border-r sticky top-0 h-screen justify-between">
        <div className="p-3 lg:p-5 space-y-5">
          <div className="px-2 flex items-center justify-between gap-2">
            <span className="font-display text-lg font-extrabold tracking-tight gradient-text hidden lg:inline">
              PREPZO
            </span>
            <span className="font-display text-base font-extrabold gradient-text lg:hidden block text-center w-full">
              PZ
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="hidden lg:flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-indigo-600" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => handleOpenAi({ mode: 'chat' })}
              className="w-full min-h-[44px] px-3 py-2.5 rounded-xl btn-vibrant flex items-center justify-center lg:justify-start gap-2.5 text-sm font-semibold"
            >
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Ask AI Guru</span>
            </button>

            <button
              type="button"
              onClick={() => handleStartFocus()}
              className={`w-full min-h-[42px] px-3 py-2 rounded-xl border flex items-center justify-center lg:justify-start gap-2.5 text-xs font-semibold transition-colors ${
                bundle.activeFocusSession
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Lock className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span className="hidden lg:inline truncate">
                {bundle.activeFocusSession ? 'Focus Active · Resume' : 'Master Focus'}
              </span>
            </button>
          </div>

          <nav aria-label="Primary navigation" className="space-y-1">
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveTab(id);
                    window.scrollTo({ top: 0 });
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center justify-center lg:justify-start gap-3 text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-indigo-600/10 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span className="hidden lg:inline">{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Profile & Secondary menu */}
        <div className="p-3 lg:p-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="lg:hidden w-full min-h-[40px] px-3 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setProfileModal('exams')}
            className="w-full min-h-[40px] px-3 rounded-xl flex items-center justify-center lg:justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-3">
              <Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Exams</span>
            </span>
            {nextExamSummary && (
              <span className="hidden lg:inline font-mono text-[11px] font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                {nextExamSummary.shortBadge}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setProfileModal('notifications')}
            className="w-full min-h-[40px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">
              Notifications{unreadCount > 0 ? ` (${unreadCount})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setProfileModal('settings')}
            className="w-full min-h-[40px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">Settings</span>
          </button>
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            data-testid="sidebar-app-guide-btn"
            className="w-full min-h-[40px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10"
          >
            <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">App Guide</span>
          </button>
          {bundle.user.role === 'admin' && (
            <button
              type="button"
              onClick={() => setProfileModal('admin')}
              className="w-full min-h-[40px] px-3 rounded-xl flex items-center justify-center lg:justify-start gap-3 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:bg-violet-500/10"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Admin verifier</span>
            </button>
          )}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 px-1">
            <div className="hidden lg:flex items-center justify-between gap-2">
              <PWAInstallButton compact />
              {firebaseUser && (
                <span
                  title={lastCloudSyncAt ? `Real-time sync active · Last uploaded ${lastCloudSyncAt.slice(11, 16)}` : 'Real-time Cloud Sync'}
                  className={`inline-flex items-center gap-1 text-[10px] font-medium ${
                    firebaseEmailVerified
                      ? cloudSyncState === 'syncing'
                        ? 'text-indigo-600 dark:text-indigo-400 animate-pulse'
                        : 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <Cloud className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {!firebaseEmailVerified
                      ? 'Verify'
                      : cloudSyncState === 'syncing'
                        ? 'Syncing…'
                        : 'Live Sync'}
                  </span>
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setProfileModal('profile')}
                className="min-h-[44px] flex items-center gap-2 text-left min-w-0"
              >
                <span
                  className="w-7 h-7 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: bundle.profile.avatarColor }}
                >
                  {bundle.profile.nickname.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden lg:block text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {bundle.profile.nickname}
                </span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign out"
                className="hidden lg:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-500"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <a
              href="mailto:mr.sdn29102010@gmail.com?subject=PREPZO%20Feedback%20%2F%20Change%20Request"
              className="hidden lg:flex items-center gap-1.5 px-1 pt-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 truncate"
              title="Contact developer / send remarks: mr.sdn29102010@gmail.com"
            >
              <Mail className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">mr.sdn29102010@gmail.com</span>
            </a>
          </div>
        </div>
      </aside>

      {/* Mobile Compact Header with Streak Fire & Total XP */}
      <header className="md:hidden sticky top-0 z-30 h-[56px] glass-sidebar border-b px-2.5 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-display text-sm sm:text-base font-extrabold gradient-text shrink-0">
            PREPZO
          </span>
          <button
            type="button"
            onClick={() => setXpModalTab('streak')}
            data-testid="mobile-streak-btn"
            aria-label={`${bundle.gamification.streakDays} day streak — open streak details`}
            className="min-h-[34px] px-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-mono font-bold inline-flex items-center gap-1 tabular-nums shrink-0"
          >
            <Flame className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
            <span>{bundle.gamification.streakDays}d</span>
          </button>
          <button
            type="button"
            onClick={() => setXpModalTab('xp')}
            data-testid="mobile-xp-btn"
            aria-label={`${bundle.gamification.totalXp} Total XP — open XP history and prizes`}
            className="min-h-[34px] px-2 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-[11px] font-mono font-bold inline-flex items-center gap-1 tabular-nums shrink-0"
          >
            <Zap className="w-3 h-3 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>{bundle.gamification.totalXp}</span>
          </button>
        </div>
        <div className="flex items-center gap-1 min-w-0">
          <div className="hidden sm:block">
            <PWAInstallButton compact />
          </div>
          <button
            type="button"
            onClick={() => handleStartFocus()}
            aria-label="Open Master Focus"
            className="min-h-[36px] px-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 shrink-0"
          >
            <Lock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span className="hidden xs:inline">Focus</span>
          </button>
          <button
            type="button"
            onClick={() => handleOpenAi({ mode: 'chat' })}
            aria-label="Open AI Guru"
            className="min-h-[36px] px-2.5 rounded-xl btn-vibrant text-xs font-semibold inline-flex items-center gap-1 shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4 text-indigo-600" aria-hidden="true" />
            )}
          </button>
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              aria-expanded={profileMenuOpen}
              aria-label="Open profile menu"
              className="min-h-[38px] px-1.5 flex items-center gap-1 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <span
                className="w-7 h-7 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: bundle.profile.avatarColor }}
              >
                {bundle.profile.nickname.slice(0, 1).toUpperCase()}
              </span>
            </button>
            {profileMenuOpen && (
              <div className="absolute right-0 mt-1 w-56 glass-card rounded-xl shadow-xl p-1.5 z-50">
                <button
                  type="button"
                  onClick={() => {
                    setXpModalTab('xp');
                    setProfileMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-semibold text-indigo-600 dark:text-indigo-400 rounded-lg hover:bg-indigo-500/10"
                >
                  XP History, Streak &amp; Prizes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileModal('exams');
                    setProfileMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Exams date sheet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileModal('notifications');
                    setProfileMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Notifications ({unreadCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileModal('profile');
                    setProfileMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Profile
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileModal('settings');
                    setProfileMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Settings &amp; data export
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGuideOpen(true);
                    setProfileMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-medium text-indigo-600 dark:text-indigo-400 rounded-lg hover:bg-indigo-500/10"
                >
                  Features &amp; How-To Guide
                </button>
                {bundle.user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileModal('admin');
                      setProfileMenuOpen(false);
                    }}
                    className="w-full min-h-[42px] px-3 text-left text-xs font-semibold text-violet-600 dark:text-violet-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Admin verifier
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full min-h-[42px] px-3 text-left text-xs font-semibold text-rose-600 dark:text-rose-400 rounded-lg hover:bg-rose-500/10"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Column with Desktop Top Utility Bar */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          data-testid="desktop-top-bar"
          className="hidden md:flex sticky top-0 z-30 h-14 glass-sidebar border-b px-6 lg:px-8 items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-base font-extrabold tracking-tight gradient-text">
              PREPZO
            </span>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 capitalize">
              {activeTab}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 hidden xl:inline truncate">
              · {bundle.profile.classLevel} ({bundle.profile.boardCode})
              {bundle.profile.school ? ` · ${bundle.profile.school}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Streak Fire Button */}
            <button
              type="button"
              onClick={() => setXpModalTab('streak')}
              data-testid="topbar-streak-btn"
              title="Open streak details & freeze shields"
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 tabular-nums transition-colors press-scale ${
                bundle.gamification.streakAtRiskToday
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                  : 'border-orange-500/35 bg-gradient-to-r from-amber-500/15 to-orange-500/15 text-amber-700 dark:text-amber-300 hover:border-amber-400'
              }`}
            >
              <Flame className="w-4 h-4 text-amber-500" aria-hidden="true" />
              <span>{bundle.gamification.streakDays}d Streak</span>
            </button>

            {/* Total XP + History + Benefits & Prizes Button */}
            <button
              type="button"
              onClick={() => setXpModalTab('xp')}
              data-testid="topbar-xp-btn"
              title="View Total XP, XP earning history, benefits & competition prizes"
              className="min-h-[38px] px-3 rounded-xl border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-bold inline-flex items-center gap-1.5 tabular-nums transition-colors press-scale"
            >
              <Zap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>{bundle.gamification.totalXp} XP</span>
              <span className="text-[10px] font-mono opacity-80">· Lv.{bundle.gamification.level}</span>
            </button>

            {/* Profile Button */}
            <button
              type="button"
              onClick={() => setProfileModal('profile')}
              data-testid="topbar-profile-btn"
              className="min-h-[38px] pl-1.5 pr-3 rounded-xl glass-panel-muted hover:border-indigo-400 inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white transition-colors"
            >
              <span
                className="w-6 h-6 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: bundle.profile.avatarColor }}
              >
                {bundle.profile.nickname.slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-[120px] truncate">{bundle.profile.nickname}</span>
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10 max-w-6xl w-full mx-auto space-y-4">
        {(!isOnline || offlineCount > 0) && (
          <div
            role="status"
            className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between gap-3"
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {!isOnline
                  ? 'You are offline — unsent study updates are safely kept locally.'
                  : `${offlineCount} offline update(s) waiting to sync.`}
              </span>
            </span>
            {isOnline && offlineCount > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await flushOfflineQueue();
                  setOfflineCount(getOfflineQueue().length);
                  await loadBundle();
                }}
                className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-900 border border-amber-500/30 font-semibold"
              >
                Sync now
              </button>
            )}
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between"
          >
            <span>{loadError}</span>
            <button type="button" onClick={() => loadBundle(false)} className="underline font-semibold">
              Retry
            </button>
          </div>
        )}

        {activeTab === 'today' && (
          <TodayView
            bundle={bundle}
            onRefresh={loadBundle}
            onOpenChapter={handleOpenChapter}
            onOpenSyllabus={() => setActiveTab('syllabus')}
            onOpenXpModal={(tab) => setXpModalTab(tab)}
            onOpenExams={() => setProfileModal('exams')}
            onOpenCompete={() => setActiveTab('compete')}
            onOpenPractice={() => setActiveTab('practice')}
            onOpenAi={handleOpenAi}
            onStartFocus={handleStartFocus}
            onCelebrate={triggerCelebration}
          />
        )}
        {activeTab === 'syllabus' && (
          <SyllabusView
            bundle={bundle}
            selectedChapterId={selectedChapterId}
            onSelectChapter={setSelectedChapterId}
            onRefresh={loadBundle}
            onOpenAi={handleOpenAi}
            onStartFocus={handleStartFocus}
            onOpenSubjectsModal={() => setProfileModal('exams')}
            onCelebrate={triggerCelebration}
          />
        )}
        {activeTab === 'practice' && (
          <PracticeAndMistakesView bundle={bundle} onRefresh={loadBundle} />
        )}
        {activeTab === 'tests' && <TestsView bundle={bundle} onRefresh={loadBundle} />}
        {activeTab === 'compete' && (
          <CompeteView
            bundle={bundle}
            onRefresh={loadBundle}
            onOpenChapter={handleOpenChapter}
            onOpenAi={handleOpenAi}
            onCelebrate={triggerCelebration}
          />
        )}
        {activeTab === 'progress' && (
          <ProgressView
            bundle={bundle}
            onRefresh={loadBundle}
            onOpenChapter={handleOpenChapter}
          />
        )}

        <footer className="pt-8 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>PREPZO · Independent CBSE Class 10 planner (not affiliated with CBSE)</span>
          </span>
          <a
            href="mailto:mr.sdn29102010@gmail.com?subject=PREPZO%20Feedback%20%2F%20Remarks"
            className="inline-flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
          >
            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Feedback / Contact: mr.sdn29102010@gmail.com</span>
          </a>
        </footer>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (6 items, 62px height) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[62px] glass-sidebar border-t grid grid-cols-6 items-center"
      >
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active
                  ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <ProfileMenuModals
        bundle={bundle}
        activeTab={profileModal}
        theme={theme}
        onToggleTheme={toggleTheme}
        onClose={() => setProfileModal(null)}
        onRefresh={loadBundle}
        onAccountDeleted={() => {
          clearCloudSyncMemoryCache();
          lastSyncedSigRef.current = '';
          latestSyncTargetRef.current = null;
          queuedSyncRef.current = false;
          autoRecoveredUidRef.current = null;
          setLastCloudSyncAt(null);
          setActiveTabState('today');
          setSelectedChapterIdState(null);
          setAuthed(false);
          setBundle(null);
          setProfileModal(null);
        }}
        firebaseEmail={firebaseUser?.email ?? null}
        firebaseEmailVerified={firebaseEmailVerified}
        cloudSyncState={cloudSyncState}
        lastCloudSyncAt={lastCloudSyncAt}
        syncBusy={syncBusy}
        syncError={syncError || firebaseConfigIssue}
        onConnectGoogle={handleConnectGoogle}
        onManualBackup={handleManualBackup}
        onManualRestore={handleManualRestore}
        onRefreshVerification={handleRefreshVerification}
        onResendVerification={handleResendVerification}
        onOpenFeatureGuide={() => {
          setProfileModal(null);
          setGuideOpen(true);
        }}
      />

      <FeatureGuideModal
        open={guideOpen}
        onClose={() => {
          setStoredPreference('feature_guide_seen_v1', '1');
          setGuideOpen(false);
        }}
        onOpenAiGuru={() => handleOpenAi({ mode: 'chat' })}
        onStartFocus={() => handleStartFocus()}
      />

      <XpAndStreakModal
        open={xpModalTab !== null}
        activeTab={xpModalTab ?? 'xp'}
        onChangeTab={(tab) => setXpModalTab(tab)}
        onClose={() => setXpModalTab(null)}
        bundle={bundle}
        onStartFocus={() => handleStartFocus()}
        onOpenCompete={() => setActiveTab('compete')}
      />

      <AstraAiDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        bundle={bundle}
        initialMode={aiMode}
        initialChapterId={aiChapterId}
        initialQuizMode={aiQuizMode}
        initialPrompt={aiPrompt}
        onRefresh={loadBundle}
      />

      <FocusSessionModal
        open={focusOpen}
        onClose={() => setFocusOpen(false)}
        bundle={bundle}
        initialChapterId={focusInitialChapterId}
        initialMinutes={focusInitialMinutes}
        onRefresh={loadBundle}
        onCelebrate={triggerCelebration}
      />

      <FocusMiniBar
        bundle={bundle}
        focusModalOpen={focusOpen}
        onExpandFocus={() => setFocusOpen(true)}
        onJumpToToday={() => setActiveTab('today')}
        onRefresh={loadBundle}
        onCelebrate={triggerCelebration}
      />

      <ConfettiCelebration
        celebration={celebration}
        onDismiss={() => setCelebration(null)}
      />

      <OfflineIndicator />
    </div>
  );
}
