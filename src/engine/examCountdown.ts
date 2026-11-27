export interface ExamCountdownInput {
  id: string;
  subjectName: string;
  examDate: string; // YYYY-MM-DD
  daysLeft: number;
  targetScore: number;
  isSampleSeeded: boolean;
}

export type ExamUrgencyTone = 'calm' | 'soon' | 'urgent' | 'today';

export interface NextExamCountdownSummary {
  id: string;
  subjectName: string;
  examDate: string;
  formattedDate: string;
  daysRemaining: number;
  headlineCount: string;
  unitLabel: string;
  shortBadge: string;
  urgency: ExamUrgencyTone;
  targetScore: number;
  isSampleSeeded: boolean;
  upcomingCount: number;
}

export function formatExamDateShort(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const [, y, m, d] = match;
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function classifyExamUrgency(daysRemaining: number): ExamUrgencyTone {
  if (daysRemaining <= 0) return 'today';
  if (daysRemaining <= 7) return 'urgent';
  if (daysRemaining <= 30) return 'soon';
  return 'calm';
}

export function selectNextUpcomingExam(
  exams: ExamCountdownInput[]
): NextExamCountdownSummary | null {
  const upcoming = exams
    .filter((exam) => Number.isFinite(exam.daysLeft) && exam.daysLeft >= 0)
    .sort((a, b) => {
      if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
      if (a.examDate !== b.examDate) return a.examDate.localeCompare(b.examDate);
      return a.subjectName.localeCompare(b.subjectName);
    });

  if (upcoming.length === 0) return null;

  const next = upcoming[0];
  const daysRemaining = Math.max(0, Math.round(next.daysLeft));
  const urgency = classifyExamUrgency(daysRemaining);

  const headlineCount = daysRemaining === 0 ? '0' : String(daysRemaining);
  const unitLabel =
    daysRemaining === 0 ? 'exam today' : daysRemaining === 1 ? 'day left' : 'days left';
  const shortBadge = daysRemaining === 0 ? 'Today' : `${daysRemaining}d`;

  return {
    id: next.id,
    subjectName: next.subjectName,
    examDate: next.examDate,
    formattedDate: formatExamDateShort(next.examDate),
    daysRemaining,
    headlineCount,
    unitLabel,
    shortBadge,
    urgency,
    targetScore: next.targetScore,
    isSampleSeeded: next.isSampleSeeded,
    upcomingCount: upcoming.length,
  };
}
