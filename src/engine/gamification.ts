import { addDaysToDateString } from './revision';

export const XP_REWARDS = {
  chapter_start: 25,
  foundation_done: 40,
  topic_mastered: 20,
  focus_session: 50,
  concept_check: 60,
  practice_drill: 65,
  recall_pass: 45,
  mistake_closed: 70,
  chapter_test: 90,
  sample_paper: 100,
  hard_task_bonus: 25,
  peer_help: 15,
} as const;

export type XpSource = keyof typeof XP_REWARDS;

export interface EvolutionTier {
  level: number;
  name: string;
  minXp: number;
  nextLevelXp: number | null;
  tagline: string;
}

export const EVOLUTION_TIERS: EvolutionTier[] = [
  { level: 1, name: 'Explorer', minXp: 0, nextLevelXp: 250, tagline: 'Building daily study rhythm' },
  { level: 2, name: 'Apprentice', minXp: 250, nextLevelXp: 650, tagline: 'Turning chapters into verified evidence' },
  { level: 3, name: 'Scholar', minXp: 650, nextLevelXp: 1250, tagline: 'Consistent spaced recall & PYQ mastery' },
  { level: 4, name: 'Strategist', minXp: 1250, nextLevelXp: 2100, tagline: 'Closing mistakes & timing full papers' },
  { level: 5, name: 'Board Contender', minXp: 2100, nextLevelXp: 3200, tagline: 'High marks coverage across all subjects' },
  { level: 6, name: 'Mastery Legend', minXp: 3200, nextLevelXp: null, tagline: 'Peak CBSE Class 10 board readiness' },
];

export const SEASON_PRIZES = [
  {
    rank: 1,
    tierLabel: 'Rank 1 · Topper Vault',
    prizeTitle: 'PREPZO Champion Gift Box',
    items: [
      'Wireless Active Noise-Cancelling Study Headphones',
      'Printed CBSE Class 10 Complete PYQ & Case-Study Compendium',
      '1-Year PREPZO AI Pro Pass + Gold Topper Medal',
    ],
  },
  {
    rank: 2,
    tierLabel: 'Rank 2 · Strategist Kit',
    prizeTitle: 'PREPZO Scholar Desk Pack',
    items: [
      'Rechargeable Smart LED Study Desk Lamp with Pomodoro Timer',
      'Subject-wise Formula & Map Mastery Hardcover Set',
      '6-Month PREPZO AI Pro Pass + Silver Merit Badge',
    ],
  },
  {
    rank: 3,
    tierLabel: 'Rank 3 · Contender Box',
    prizeTitle: 'PREPZO Exam Precision Kit',
    items: [
      'Premium Exam Stationery Vault & 100-Card Active Recall Deck',
      'Sample Paper Timing Workbook',
      '3-Month PREPZO AI Pro Pass + Bronze Merit Badge',
    ],
  },
] as const;

export function computeLevelProgress(totalXp: number): {
  level: number;
  levelName: string;
  tagline: string;
  totalXp: number;
  currentTierMinXp: number;
  nextLevelXp: number | null;
  progressPercent: number;
  xpToNextLevel: number;
} {
  const safeXp = Math.max(0, Math.round(totalXp));
  let current = EVOLUTION_TIERS[0];
  for (const tier of EVOLUTION_TIERS) {
    if (safeXp >= tier.minXp) {
      current = tier;
    }
  }
  if (current.nextLevelXp === null) {
    return {
      level: current.level,
      levelName: current.name,
      tagline: current.tagline,
      totalXp: safeXp,
      currentTierMinXp: current.minXp,
      nextLevelXp: null,
      progressPercent: 100,
      xpToNextLevel: 0,
    };
  }
  const span = Math.max(1, current.nextLevelXp - current.minXp);
  const gained = safeXp - current.minXp;
  const progressPercent = Math.min(100, Math.max(0, Math.round((gained / span) * 100)));
  return {
    level: current.level,
    levelName: current.name,
    tagline: current.tagline,
    totalXp: safeXp,
    currentTierMinXp: current.minXp,
    nextLevelXp: current.nextLevelXp,
    progressPercent,
    xpToNextLevel: Math.max(0, current.nextLevelXp - safeXp),
  };
}

export function evaluateStreakUpdate(params: {
  streakDays: number;
  longestStreak: number;
  lastStudyDate: string | null;
  streakFreezes: number;
  today: string;
}): {
  streakDays: number;
  longestStreak: number;
  lastStudyDate: string;
  streakFreezes: number;
  freezeUsed: boolean;
  earnedBonusFreeze: boolean;
} {
  const { streakDays, longestStreak, lastStudyDate, streakFreezes, today } = params;
  if (!lastStudyDate) {
    const nextStreak = Math.max(1, streakDays || 1);
    return {
      streakDays: nextStreak,
      longestStreak: Math.max(longestStreak, nextStreak),
      lastStudyDate: today,
      streakFreezes,
      freezeUsed: false,
      earnedBonusFreeze: false,
    };
  }

  if (lastStudyDate >= today) {
    const nextStreak = Math.max(1, streakDays);
    return {
      streakDays: nextStreak,
      longestStreak: Math.max(longestStreak, nextStreak),
      lastStudyDate: today,
      streakFreezes,
      freezeUsed: false,
      earnedBonusFreeze: false,
    };
  }

  const yesterday = addDaysToDateString(today, -1);
  const twoDaysAgo = addDaysToDateString(today, -2);

  let nextStreak = 1;
  let nextFreezes = streakFreezes;
  let freezeUsed = false;

  if (lastStudyDate === yesterday) {
    nextStreak = streakDays + 1;
  } else if (lastStudyDate === twoDaysAgo && streakFreezes > 0) {
    nextStreak = streakDays + 1;
    nextFreezes = streakFreezes - 1;
    freezeUsed = true;
  } else {
    nextStreak = 1;
  }

  let earnedBonusFreeze = false;
  if (nextStreak > streakDays && nextStreak % 5 === 0) {
    nextFreezes = Math.min(3, nextFreezes + 1);
    earnedBonusFreeze = true;
  }

  return {
    streakDays: nextStreak,
    longestStreak: Math.max(longestStreak, nextStreak),
    lastStudyDate: today,
    streakFreezes: nextFreezes,
    freezeUsed,
    earnedBonusFreeze,
  };
}

export interface SubjectSyllabusProgress {
  subjectId: string;
  subjectName: string;
  totalChapters: number;
  startedChapters: number;
  masteredChapters: number;
  totalTopics: number;
  completedTopics: number;
  completionPercent: number;
  remainingPercent: number;
}

export function computeSyllabusProgress(params: {
  subjects: Array<{ id: string; name: string }>;
  chapters: Array<{
    subjectId: string;
    state: string;
    topics: string[];
    completedTopics: string[];
    mastery: { score: number };
    lectureOrNcertDone?: boolean;
    samplePaperDone?: boolean;
    isCompleted?: boolean;
  }>;
}): {
  overallCompletionPercent: number;
  overallRemainingPercent: number;
  totalChapters: number;
  completedChapters: number;
  totalTopics: number;
  completedTopics: number;
  bySubject: SubjectSyllabusProgress[];
} {
  const bySubject: SubjectSyllabusProgress[] = params.subjects.map((subj) => {
    const chs = params.chapters.filter((c) => c.subjectId === subj.id);
    const totalChapters = chs.length;
    const startedChapters = chs.filter((c) => c.state !== 'not_started' || c.isCompleted).length;
    const masteredChapters = chs.filter((c) => c.state === 'mastered' || c.isCompleted).length;
    const totalTopics = chs.reduce((acc, c) => acc + Math.max(1, c.topics.length), 0);
    const completedTopics = chs.reduce(
      (acc, c) => acc + Math.min(Math.max(1, c.topics.length), c.completedTopics.length),
      0
    );

    const chapterProgressAvg =
      totalChapters > 0
        ? chs.reduce((acc, c) => {
            if (c.isCompleted) return acc + 1;
            const topicFrac = c.topics.length > 0 ? c.completedTopics.length / c.topics.length : 0;
            const masteryFrac = c.mastery.score / 100;
            const startFrac = c.state === 'not_started' ? 0 : 0.15;
            const combined = Math.min(1, Math.max(startFrac, topicFrac * 0.45 + masteryFrac * 0.55));
            return acc + combined;
          }, 0) / totalChapters
        : 0;

    const completionPercent = Math.round(chapterProgressAvg * 100);
    return {
      subjectId: subj.id,
      subjectName: subj.name,
      totalChapters,
      startedChapters,
      masteredChapters,
      totalTopics,
      completedTopics,
      completionPercent,
      remainingPercent: Math.max(0, 100 - completionPercent),
    };
  });

  const totalChapters = bySubject.reduce((a, b) => a + b.totalChapters, 0);
  const completedChapters = bySubject.reduce((a, b) => a + b.masteredChapters, 0);
  const totalTopics = bySubject.reduce((a, b) => a + b.totalTopics, 0);
  const completedTopics = bySubject.reduce((a, b) => a + b.completedTopics, 0);

  const overallCompletionPercent =
    bySubject.length > 0
      ? Math.round(
          bySubject.reduce((a, b) => a + b.completionPercent * b.totalChapters, 0) /
            Math.max(1, totalChapters)
        )
      : 0;

  return {
    overallCompletionPercent,
    overallRemainingPercent: Math.max(0, 100 - overallCompletionPercent),
    totalChapters,
    completedChapters,
    totalTopics,
    completedTopics,
    bySubject,
  };
}

export interface DailyGoalSummary {
  todayXp: number;
  dailyXpGoal: number;
  xpPercent: number;
  studiedMinutes: number;
  targetMinutes: number;
  studyHoursCompleted: number;
  studyHoursTarget: number;
  studyPercent: number;
  streakNotice: {
    tone: 'at_risk' | 'saved' | 'goal_met';
    headline: string;
    detail: string;
    actionLabel: string;
  };
}

export function toIstDateString(isoTimestamp: string): string {
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export function computeDailyGoalSummary(params: {
  todayXp: number;
  dailyXpGoal: number;
  studiedMinutesToday: number;
  targetMinutesToday: number;
  streakDays: number;
  streakFreezes: number;
  streakAtRiskToday: boolean;
}): DailyGoalSummary {
  const dailyXpGoal = Math.max(20, params.dailyXpGoal || 120);
  const todayXp = Math.max(0, Math.round(params.todayXp));
  const xpPercent = Math.min(100, Math.max(0, Math.round((todayXp / dailyXpGoal) * 100)));

  const targetMinutes = Math.max(30, Math.round(params.targetMinutesToday || 120));
  const studiedMinutes = Math.max(0, Math.round(params.studiedMinutesToday));
  const studyPercent = Math.min(100, Math.max(0, Math.round((studiedMinutes / targetMinutes) * 100)));

  const studyHoursCompleted = Number((studiedMinutes / 60).toFixed(2));
  const studyHoursTarget = Number((targetMinutes / 60).toFixed(2));

  const shieldNote =
    params.streakFreezes > 0
      ? `${params.streakFreezes} freeze shield${params.streakFreezes === 1 ? '' : 's'} available`
      : '0 freeze shields left';

  if (params.streakAtRiskToday) {
    return {
      todayXp,
      dailyXpGoal,
      xpPercent,
      studiedMinutes,
      targetMinutes,
      studyHoursCompleted,
      studyHoursTarget,
      studyPercent,
      streakNotice: {
        tone: 'at_risk',
        headline:
          params.streakDays > 0
            ? `Streak saving alert · Save your ${params.streakDays}-day streak`
            : 'Streak saving alert · Start your study streak today',
        detail: `Finish 1 study block, topic check, or Master Focus sprint today (${shieldNote}).`,
        actionLabel: 'Save streak with Focus',
      },
    };
  }

  if (xpPercent >= 100 && studyPercent >= 100) {
    return {
      todayXp,
      dailyXpGoal,
      xpPercent,
      studiedMinutes,
      targetMinutes,
      studyHoursCompleted,
      studyHoursTarget,
      studyPercent,
      streakNotice: {
        tone: 'goal_met',
        headline: `${params.streakDays}-day streak saved · Daily target achieved`,
        detail: `You cleared ${todayXp} XP and ${studyHoursCompleted.toFixed(1)}h today. Keep the momentum going!`,
        actionLabel: 'Bonus Master Focus',
      },
    };
  }

  const remainingXp = Math.max(0, dailyXpGoal - todayXp);
  const remainingHrs = Math.max(0, studyHoursTarget - studyHoursCompleted).toFixed(1);
  return {
    todayXp,
    dailyXpGoal,
    xpPercent,
    studiedMinutes,
    targetMinutes,
    studyHoursCompleted,
    studyHoursTarget,
    studyPercent,
    streakNotice: {
      tone: 'saved',
      headline: `${params.streakDays}-day streak saved for today`,
      detail:
        remainingXp > 0
          ? `${remainingXp} XP and ${remainingHrs}h left to hit both daily rings.`
          : `${remainingHrs}h left to complete your daily study hour ring.`,
      actionLabel: 'Continue Master Focus',
    },
  };
}

