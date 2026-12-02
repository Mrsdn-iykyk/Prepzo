import { useEffect } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Flame,
  Gift,
  Lock,
  Shield,
  Sparkles,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { EVOLUTION_TIERS, XP_REWARDS } from '../engine/gamification';
import type { DashboardBundle } from '../types/app';

export type XpModalTab = 'xp' | 'streak' | 'prizes';

interface XpAndStreakModalProps {
  open: boolean;
  activeTab: XpModalTab;
  onChangeTab: (tab: XpModalTab) => void;
  onClose: () => void;
  bundle: DashboardBundle;
  onStartFocus: () => void;
  onOpenCompete: () => void;
}

const HOW_TO_EARN_XP = [
  { label: 'Full Mock Paper Logged', xp: XP_REWARDS.sample_paper, detail: 'Tests tab timed paper' },
  { label: 'Chapter Test Logged', xp: XP_REWARDS.chapter_test, detail: 'Syllabus or AI Quiz' },
  { label: 'Mistake Closed (2-Day Check)', xp: XP_REWARDS.mistake_closed, detail: 'Practice → Mistake Journal' },
  { label: 'Master Focus (45m+)', xp: XP_REWARDS.focus_session + 25, detail: 'Includes +25m deep bonus' },
  { label: 'Practice Drill Logged', xp: XP_REWARDS.practice_drill, detail: 'Practice tab PYQs & sets' },
  { label: 'Concept Check Completed', xp: XP_REWARDS.concept_check, detail: 'Chapter evidence checkpoint' },
  { label: 'Master Focus Sprint (<45m)', xp: XP_REWARDS.focus_session, detail: 'Focus Mode saved session' },
  { label: 'Spaced Recall Passed', xp: XP_REWARDS.recall_pass, detail: 'Revision calendar recall' },
  { label: 'Foundation Notes / NCERT', xp: XP_REWARDS.foundation_done, detail: 'Syllabus foundation toggle' },
  { label: 'Task Completed (+25 Hard)', xp: XP_REWARDS.chapter_start, detail: 'Daily Today plan block' },
  { label: 'Syllabus Topic Checked', xp: XP_REWARDS.topic_mastered, detail: 'Per topic in Syllabus' },
  { label: 'Answer a Peer Doubt', xp: XP_REWARDS.peer_help, detail: 'Compete → Peer Q&A' },
] as const;

function formatXpSourceLabel(source: string): string {
  return source
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatEventTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleString('en-IN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function XpAndStreakModal({
  open,
  activeTab,
  onChangeTab,
  onClose,
  bundle,
  onStartFocus,
  onOpenCompete,
}: XpAndStreakModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const { gamification, competition } = bundle;
  const currentUserEntry = competition.leaderboard.find((e) => e.isCurrentUser);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="XP, Streak, Benefits and Competition Prizes"
      data-testid="xp-streak-modal"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-3xl glass-card animate-modal-in rounded-2xl p-5 sm:p-6 shadow-2xl space-y-5 my-auto max-h-[92vh] overflow-y-auto">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
              <Zap className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                LEVEL {gamification.level} · {gamification.levelName.toUpperCase()}
              </span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2.5">
              <span className="tabular-nums">{gamification.totalXp} Total XP</span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 tabular-nums">
                <Flame className="w-5 h-5" aria-hidden="true" />
                {gamification.streakDays}d Streak
              </span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">{gamification.tagline}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close XP and Streak hub"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Sub-navigation tabs */}
        <div role="tablist" aria-label="XP Hub sections" className="grid grid-cols-3 gap-2 p-1 rounded-xl glass-panel-muted">
          {(
            [
              { id: 'xp', label: 'XP & History', Icon: Zap },
              { id: 'streak', label: 'Streak & Shields', Icon: Flame },
              { id: 'prizes', label: 'Benefits & Prizes', Icon: Trophy },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`xp-modal-tab-${id}`}
                onClick={() => onChangeTab(id)}
                className={`min-h-[42px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'btn-vibrant'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: XP, Progress, How to Earn, and Full History */}
        {activeTab === 'xp' && (
          <div className="space-y-5">
            {/* Level Progress Banner */}
            <div className="p-4 rounded-2xl glass-panel-muted space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">
                  Today: <span className="font-mono text-indigo-600 dark:text-indigo-400 tabular-nums">+{gamification.todayXp} XP</span> (goal {gamification.dailyXpGoal} XP)
                </span>
                <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                  {gamification.nextLevelXp
                    ? `${gamification.xpToNextLevel} XP to Level ${gamification.level + 1}`
                    : 'Top Mastery Legend Tier Unlocked!'}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-600 via-violet-500 to-sky-500 transition-all duration-500"
                  style={{ width: `${gamification.progressPercent}%` }}
                />
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {EVOLUTION_TIERS.map((tier) => {
                  const unlocked = gamification.totalXp >= tier.minXp;
                  return (
                    <span
                      key={tier.level}
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                        unlocked
                          ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Lv.{tier.level} {tier.name} ({tier.minXp}+)
                    </span>
                  );
                })}
              </div>
            </div>

            {/* XP Earning History */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Recent XP Earning History
                </h3>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {gamification.recentXpEvents.length} recorded event(s)
                </span>
              </div>

              {gamification.recentXpEvents.length === 0 ? (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                  No XP events logged yet. Complete a chapter topic (+20 XP), finish a Today study block (+25 XP), or run a Master Focus sprint (+50 XP) to start your XP timeline!
                </div>
              ) : (
                <ul
                  data-testid="xp-history-list"
                  className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl max-h-60 overflow-y-auto"
                >
                  {gamification.recentXpEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="p-3 flex items-center justify-between gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {ev.title}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{formatXpSourceLabel(ev.source)}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            {formatEventTime(ev.createdAt)}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                        +{ev.xp} XP
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* How to Earn XP */}
            <div className="space-y-2.5">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                How to Earn XP in PREPZO
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {HOW_TO_EARN_XP.map((item) => (
                  <div
                    key={item.label}
                    className="p-3 rounded-xl glass-panel-muted flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.detail}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 shrink-0 tabular-nums">
                      +{item.xp}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Streak Fire & Freeze Shields */}
        {activeTab === 'streak' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-500/15 to-orange-500/15 border border-amber-500/30 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  <Flame className="w-4 h-4" aria-hidden="true" />
                  <span>Current Streak</span>
                </div>
                <div className="font-mono text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                  {gamification.streakDays} {gamification.streakDays === 1 ? 'Day' : 'Days'}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {gamification.streakAtRiskToday
                    ? 'Complete 1 study task or Focus sprint today to keep it alive!'
                    : 'Saved for today — great consistency!'}
                </p>
              </div>

              <div className="p-4 rounded-2xl glass-panel-muted space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  <Award className="w-4 h-4" aria-hidden="true" />
                  <span>Longest Streak</span>
                </div>
                <div className="font-mono text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                  {gamification.longestStreak} {gamification.longestStreak === 1 ? 'Day' : 'Days'}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Personal all-time consistency record.
                </p>
              </div>

              <div className="p-4 rounded-2xl glass-panel-muted space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <Shield className="w-4 h-4" aria-hidden="true" />
                  <span>Freeze Shields</span>
                </div>
                <div className="font-mono text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                  {gamification.streakFreezes} / 3
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Auto-protects your streak if you miss 1 day.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl glass-panel-muted space-y-2">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                How Streaks &amp; Protection Work
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc list-inside">
                <li>
                  Any XP action (checking a topic, logging practice/paper scores, closing a mistake, helping a peer, or saving a Master Focus sprint) extends your daily streak.
                </li>
                <li>
                  Every <strong>5 consecutive study days</strong> grants <strong>+1 bonus Freeze Shield</strong> (up to 3 shields max).
                </li>
                <li>
                  If an exam week or school day prevents studying for 1 day, one Freeze Shield automatically absorbs the gap so your streak stays intact.
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartFocus();
                }}
                className="min-h-[44px] px-5 py-2 rounded-xl btn-vibrant text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Start Master Focus to Extend Streak</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: Benefits, Badges & Season Competition Prizes */}
        {activeTab === 'prizes' && (
          <div className="space-y-5">
            <div className="p-4 rounded-2xl glass-panel-muted space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span>Benefits of Earning XP &amp; Participating in Tests</span>
                </h3>
                {currentUserEntry && (
                  <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                    Current Rank: #{currentUserEntry.rank} ({currentUserEntry.score} pts)
                  </span>
                )}
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc list-inside">
                <li>
                  <strong>Unlock Evolution Ranks:</strong> Advance through 6 mastery tiers from Explorer to Mastery Legend (Lv. 6).
                </li>
                <li>
                  <strong>Boost Compete Leaderboard Score:</strong> Your Total XP contributes 40% alongside Study Hours &amp; Verified Chapter Mastery toward seasonal rankings.
                </li>
                <li>
                  <strong>Earn Season Prizes:</strong> Top performers in timed Tests, Focus sprints, and Peer Q&amp;A qualify for Champion Vault, Scholar Desk Pack, and Exam Precision rewards below.
                </li>
                <li>
                  <strong>Unlock Milestone Badges:</strong> Track streaks, Focus hours, and mistake closures with permanent achievement badges.
                </li>
              </ul>
            </div>

            {/* Season Prizes */}
            <div className="space-y-2.5">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                <Gift className="w-4 h-4 text-amber-500" aria-hidden="true" />
                <span>Season Competition Prizes</span>
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {competition.seasonPrizes.map((prize) => (
                  <div
                    key={prize.rank}
                    className="p-4 rounded-2xl glass-panel-muted space-y-2 border border-amber-500/25"
                  >
                    <div className="text-[11px] font-mono font-bold text-amber-600 dark:text-amber-400">
                      {prize.tierLabel}
                    </div>
                    <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {prize.prizeTitle}
                    </div>
                    <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 list-disc list-inside">
                      {prize.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>

            {/* Achievement Badges */}
            <div className="space-y-2.5">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Achievement Badges ({gamification.earnedBadges.filter((b) => b.unlocked).length}/
                {gamification.earnedBadges.length} unlocked)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {gamification.earnedBadges.map((b) => (
                  <div
                    key={b.id}
                    className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                      b.unlocked
                        ? 'border-emerald-500/40 bg-emerald-500/10'
                        : 'border-slate-200 dark:border-slate-800 opacity-75'
                    }`}
                  >
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        b.unlocked ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white">{b.title}</div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">{b.description}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCompete();
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl btn-vibrant text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>View Live Compete Leaderboard</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
