import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { initializeSchema } from './schema';
import {
  FINAL_PREP_CHECKLIST_ITEMS,
  CORE_SUBJECT_IDS,
  SAMPLE_SUBJECTS,
  SAMPLE_SYLLABUS_META,
} from './seedData';
import {
  computeChapterSnapshot,
  evaluateSubjectReadiness,
} from '../engine/mastery';
import {
  addDaysToDateString,
  computeNextRevision,
  diffDaysDateString,
} from '../engine/revision';
import { buildWeekDates, generateStudyPlan } from '../engine/planner';
import { detectRecurringMistakes, evaluateMistakeStatus } from '../engine/mistakes';
import {
  XP_REWARDS,
  SEASON_PRIZES,
  computeLevelProgress,
  computeSyllabusProgress,
  evaluateStreakUpdate,
  type XpSource,
} from '../engine/gamification';
import { ENGINE_VERSION } from '../engine/config';
import { computeFocusElapsedSeconds } from '../engine/timerUtils';
import type {
  AvailabilityDayRule,
  ChapterProgressSnapshot,
  ChapterState,
  Difficulty,
  EvidenceEventInput,
  MistakeCategory,
  MistakeRecord,
  PlannedTaskOutput,
  PlannerCandidateItem,
  TaskStatus,
} from '../engine/types';

export const CONSENT_NOTICE_VERSION = 'DPDP-R0-2026.11';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getTodayDateInIst(now = new Date()): string {
  // Deterministic YYYY-MM-DD in Asia/Kolkata
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export class PrepzoStore {
  public readonly db: DatabaseSync;

  constructor(dbPath = 'prepzo.db') {
    this.db = new DatabaseSync(dbPath);
    initializeSchema(this.db);
    this.seedBaseCurriculum();
    this.seedDemoAccount();
  }

  private seedBaseCurriculum(): void {
    const tx = this.db.prepare.bind(this.db);
    this.db.exec('BEGIN');
    try {
      tx(
        `INSERT OR REPLACE INTO syllabus_versions
          (id, board, class_level, session, version_label, source_label, source_url, verifier_name, verified_at, status, is_sample, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM syllabus_versions WHERE id = ?), ?))`
      ).run(
        SAMPLE_SYLLABUS_META.id,
        SAMPLE_SYLLABUS_META.board,
        SAMPLE_SYLLABUS_META.classLevel,
        SAMPLE_SYLLABUS_META.session,
        SAMPLE_SYLLABUS_META.versionLabel,
        SAMPLE_SYLLABUS_META.sourceLabel,
        SAMPLE_SYLLABUS_META.sourceUrl,
        SAMPLE_SYLLABUS_META.verifierName,
        SAMPLE_SYLLABUS_META.verifiedAt,
        SAMPLE_SYLLABUS_META.status,
        1,
        SAMPLE_SYLLABUS_META.id,
        new Date().toISOString()
      );

      SAMPLE_SUBJECTS.forEach((subj, idx) => {
        tx(
          `INSERT OR REPLACE INTO subjects (id, syllabus_version_id, code, name, course_variant, sort_order)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(subj.id, SAMPLE_SYLLABUS_META.id, subj.code, subj.name, subj.courseVariant, idx);

        for (const ch of subj.chapters) {
          tx(
            `INSERT OR REPLACE INTO chapters (id, subject_id, chapter_number, title, marks_weight, assessment_scope, topics_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(
            ch.id,
            subj.id,
            ch.chapterNumber,
            ch.title,
            ch.marksWeight,
            ch.assessmentScope,
            JSON.stringify(ch.topics)
          );
        }
      });

      // Backfill missing chapter_progress & revision_states for existing users when new NCERT chapters are added
      const existingUsers = this.db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;
      const nowIso = new Date().toISOString();
      const today = getTodayDateInIst();
      const progStmt = tx(
        `INSERT OR IGNORE INTO chapter_progress (user_id, chapter_id, state, updated_at)
         VALUES (?, ?, 'not_started', ?)`
      );
      const revStmt = tx(
        `INSERT OR IGNORE INTO revision_states (user_id, chapter_id, current_step, interval_days, next_due_date)
         VALUES (?, ?, 0, 1, ?)`
      );
      const examBackfillStmt = tx(
        `INSERT OR IGNORE INTO exams (id, user_id, subject_id, subject_name, exam_date, target_score, is_sample_seeded, source_note, updated_at)
         SELECT ?, ?, ?, ?, ?, 100, 1, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM exams WHERE user_id = ? AND subject_id = ?)`
      );
      const welcomeBackfillCheck = this.db.prepare(
        `SELECT 1 FROM notifications WHERE user_id = ? AND type = 'welcome_guide' LIMIT 1`
      );
      const welcomeInsertStmt = tx(
        `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
         VALUES (?, ?, 'welcome_guide', ?, ?, 0, ?)`
      );
      for (const u of existingUsers) {
        for (const s of SAMPLE_SUBJECTS) {
          examBackfillStmt.run(
            crypto.randomUUID(),
            u.id,
            s.id,
            s.name,
            s.defaultExamDate,
            'Pre-filled 2027 CBSE date sheet (verify against cbse.gov.in)',
            nowIso,
            u.id,
            s.id
          );
          for (const ch of s.chapters) {
            progStmt.run(u.id, ch.id, nowIso);
            revStmt.run(u.id, ch.id, addDaysToDateString(today, 3));
          }
        }
        const hasGuide = welcomeBackfillCheck.get(u.id);
        if (!hasGuide) {
          welcomeInsertStmt.run(
            crypto.randomUUID(),
            u.id,
            'Welcome to PREPZO — Features & How-To Guide',
            'Explore AI Guru (unlimited image/PDF uploads & two-way voice tuition), Optional CBSE Subjects (IT 402, AI 417, Sanskrit 122, Hindi A/B, Computer 165, Agriculture 408), Master Focus cockpit with background alerts, and real-time Cloud Sync. Tap "Open App Guide" anytime.',
            nowIso
          );
        }
      }

      // Upgrade default sample target_score from 85 -> 100 if untouched sample row
      this.db
        .prepare(`UPDATE exams SET target_score = 100 WHERE is_sample_seeded = 1 AND target_score = 85`)
        .run();

      // Seed pseudonymous peer activity & study cohort feed if empty
      const peerCountRow = this.db
        .prepare('SELECT COUNT(*) as cnt FROM peer_activity')
        .get() as { cnt: number };
      if (peerCountRow.cnt === 0) {
        const peerStmt = tx(
          `INSERT INTO peer_activity
            (id, user_id, actor_name, avatar_color, subject_name, chapter_id, chapter_title, action_summary, evidence_status, remaining_hint, points_earned, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const h1 = new Date(Date.now() - 25 * 60 * 1000).toISOString();
        const h2 = new Date(Date.now() - 90 * 60 * 1000).toISOString();
        const h3 = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
        const h4 = new Date(Date.now() - 6 * 3600 * 1000).toISOString();

        peerStmt.run(
          crypto.randomUUID(),
          null,
          'Ananya K.',
          '#7C3AED',
          'Social Science',
          'ch-sst-1',
          'Nationalism in India (History)',
          'Started Nationalism in India (New to chapter · Lecture path)',
          'Not enough evidence',
          'Needs 20 more questions · Concept check 15% · Recall 20% (half-life 21d)',
          45,
          h1
        );
        peerStmt.run(
          crypto.randomUUID(),
          null,
          'Rohan V.',
          '#2563EB',
          'Mathematics',
          'ch-math-6',
          'Introduction to Trigonometry',
          'Completed 5-question AI Concept Check (80%)',
          'Developing evidence',
          'Needs 8 more questions & 1 timed chapter test',
          140,
          h2
        );
        peerStmt.run(
          crypto.randomUUID(),
          null,
          'Meera P.',
          '#059669',
          'Science',
          'ch-sci-5',
          'Light — Reflection and Refraction',
          'Logged 24 PYQs & closed 2 sign-convention mistakes',
          'Strong evidence (84/100)',
          'Next spaced revision in 7 days',
          220,
          h3
        );
        peerStmt.run(
          crypto.randomUUID(),
          null,
          'Ishaan D.',
          '#D97706',
          'Mathematics',
          'ch-math-4',
          'Quadratic Equations',
          'Solved timed chapter test (90%)',
          'On track (78/100)',
          'Sample paper practice queued next',
          185,
          h4
        );
      }

      // Seed starter peer doubts if empty
      const pqCountRow = this.db
        .prepare('SELECT COUNT(*) as cnt FROM peer_questions')
        .get() as { cnt: number };
      if (pqCountRow.cnt === 0) {
        const q1Id = 'pq-seed-trig-001';
        const q2Id = 'pq-seed-sci-002';
        const h1 = new Date(Date.now() - 4 * 3600 * 1000).toISOString();
        const h2 = new Date(Date.now() - 2 * 3600 * 1000).toISOString();

        tx(
          `INSERT INTO peer_questions
            (id, user_id, author_name, avatar_color, subject_id, subject_name, chapter_id, chapter_title, title, body, image_data_url, resolved, accepted_answer_id, created_at)
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, ?)`
        ).run(
          q1Id,
          'Rohan V.',
          '#2563EB',
          'subj-math',
          'Mathematics',
          'ch-math-6',
          'Introduction to Trigonometry',
          'How do I prove $(\\sec A + \\tan A)(1 - \\sin A) = \\cos A$ without getting stuck?',
          'I converted $\\sec A$ and $\\tan A$ into $\\sin A$ and $\\cos A$, got $(1 + \\sin A)(1 - \\sin A) / \\cos A$, and wasn’t sure how to simplify the numerator quickly.',
          h1
        );

        tx(
          `INSERT INTO peer_answers
            (id, question_id, user_id, author_name, avatar_color, body, image_data_url, created_at)
           VALUES (?, ?, NULL, ?, ?, ?, NULL, ?)`
        ).run(
          'pa-seed-trig-001',
          q1Id,
          'Meera P.',
          '#059669',
          'You are 1 step away! Use $(a+b)(a-b) = a^2 - b^2$: the numerator becomes $1 - \\sin^2 A$. By the identity $\\sin^2 A + \\cos^2 A = 1$, replace $1 - \\sin^2 A$ with $\\cos^2 A$, then cancel one $\\cos A$ with the denominator to leave $\\cos A$.',
          new Date(Date.now() - 3 * 3600 * 1000).toISOString()
        );

        tx(
          `INSERT INTO peer_questions
            (id, user_id, author_name, avatar_color, subject_id, subject_name, chapter_id, chapter_title, title, body, image_data_url, resolved, accepted_answer_id, created_at)
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, ?)`
        ).run(
          q2Id,
          'Ananya K.',
          '#7C3AED',
          'subj-sci',
          'Science',
          'ch-sci-5',
          'Light — Reflection and Refraction',
          'Sign convention for focal length $f$ of convex lens vs concave mirror?',
          'Keep mixing up $+f$ and $-f$ in lens/mirror numericals when image is virtual. Any clean trick to verify sign before substituting into $\\frac{1}{v} - \\frac{1}{u} = \\frac{1}{f}$?',
          h2
        );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private seedDemoAccount(): void {
    const demoEmail = 'aarav.demo@prepzo.local';
    const existing = this.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(demoEmail) as { id: string } | undefined;
    if (existing) {
      const nowIso = new Date().toISOString();
      const chkStmt = this.db.prepare(
        `INSERT OR IGNORE INTO final_prep_checklist (id, user_id, subject_id, item_key, label, completed, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`
      );
      for (const s of SAMPLE_SUBJECTS) {
        const cntRow = this.db
          .prepare('SELECT COUNT(*) as cnt FROM final_prep_checklist WHERE user_id = ? AND subject_id = ?')
          .get(existing.id, s.id) as { cnt: number };
        if (cntRow.cnt === 0) {
          for (const item of FINAL_PREP_CHECKLIST_ITEMS) {
            chkStmt.run(crypto.randomUUID(), existing.id, s.id, item.key, item.label, nowIso);
          }
        }
      }
      const highGoalCountRow = this.db
        .prepare("SELECT COUNT(*) as cnt FROM study_goals WHERE user_id = ? AND priority = 'high'")
        .get(existing.id) as { cnt: number };
      if (highGoalCountRow.cnt === 0) {
        this.db
          .prepare(
            `UPDATE study_goals SET priority = 'high'
             WHERE id = (
               SELECT id FROM study_goals WHERE user_id = ? ORDER BY status ASC, created_at ASC LIMIT 1
             )`
          )
          .run(existing.id);
      }
      return;
    }

    const demoId = 'demo-student-aarav-001';
    const adminEmail = 'admin.demo@prepzo.local';
    const nowIso = new Date().toISOString();
    const today = getTodayDateInIst();

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(demoId, demoEmail, hashPassword('DemoPrepzo2027!'), 'student', nowIso);

      this.db
        .prepare('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('demo-admin-001', adminEmail, hashPassword('AdminPrepzo2027!'), 'admin', nowIso);

      this.db
        .prepare(
          `INSERT INTO profiles
            (user_id, nickname, avatar_color, class_level, board_code, timezone, age, math_variant, english_course, bengali_course, onboarding_completed, selected_subjects_json, total_xp, today_xp, xp_date, streak_days, longest_streak, last_study_date, streak_freezes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          demoId,
          'Aarav S.',
          '#3D4EE8',
          'Class 10',
          'CBSE',
          'Asia/Kolkata',
          15,
          'Standard',
          'English Language & Literature (184)',
          'Bengali (005)',
          1,
          JSON.stringify(CORE_SUBJECT_IDS),
          420,
          0,
          today,
          4,
          6,
          addDaysToDateString(today, -1),
          1,
          nowIso
        );

      this.db
        .prepare(
          `INSERT INTO profiles
            (user_id, nickname, avatar_color, class_level, board_code, timezone, age, math_variant, english_course, bengali_course, onboarding_completed, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'demo-admin-001',
          'Curriculum Verifier',
          '#7447D6',
          'Class 10',
          'CBSE',
          'Asia/Kolkata',
          28,
          'Standard',
          'English Language & Literature (184)',
          'Bengali (005)',
          1,
          nowIso
        );

      this.db
        .prepare(
          `INSERT INTO consents (id, user_id, guardian_email, notice_version, consented_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(crypto.randomUUID(), demoId, 'parent.aarav@example.com', CONSENT_NOTICE_VERSION, nowIso);

      this.db
        .prepare(
          `INSERT INTO consents (id, user_id, guardian_email, notice_version, consented_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(crypto.randomUUID(), 'demo-admin-001', 'self-adult@example.com', CONSENT_NOTICE_VERSION, nowIso);

      this.initializeUserDefaults(demoId, nowIso, today, true);
      this.initializeUserDefaults('demo-admin-001', nowIso, today, false);

      // Seed rich sample learning evidence for Aarav so dashboard, mastery, revisions, mistakes & readiness are informative
      const tenDaysAgo = addDaysToDateString(today, -10) + 'T10:00:00.000Z';
      const fiveDaysAgo = addDaysToDateString(today, -5) + 'T14:00:00.000Z';
      const twoDaysAgo = addDaysToDateString(today, -2) + 'T16:00:00.000Z';

      // Math ch1 (Real Numbers): Mastered-ready or Revising
      this.db
        .prepare(
          `UPDATE chapter_progress SET state = 'revising', textbook_done = 1, lecture_or_ncert_done = 1, entry_path = 'studied', learning_started_at = ?,
           last_concept_check_score = 0.85, last_recall_score = 0.80, last_test_score = 0.82, last_test_at = ?,
           total_questions_practised = 24, pyq_questions_practised = 5,
           completed_topics_json = ?, checklist_json = ? WHERE user_id = ? AND chapter_id = 'ch-math-1'`
        )
        .run(
          tenDaysAgo,
          twoDaysAgo,
          JSON.stringify(['Fundamental Theorem of Arithmetic', 'HCF & LCM']),
          JSON.stringify([
            'overview_read',
            'textbook_concepts',
            'examples_worked',
            'definitions_formulas',
            'concept_check_passed',
            'exercise_drill',
            'pyq_attempted',
            'twenty_questions',
            'recall_r1',
            'timed_chapter_test',
          ]),
          demoId
        );

      // Math ch6 (Trigonometry): Learning -> Practising with Blueprint example (M = 63, 8 more questions)
      this.db
        .prepare(
          `UPDATE chapter_progress SET state = 'practising', textbook_done = 1, lecture_or_ncert_done = 1, entry_path = 'new', study_mode = 'lecture', learning_started_at = ?,
           last_concept_check_score = 0.80, last_recall_score = 0.70, last_test_score = 0.70, last_test_at = ?,
           total_questions_practised = 12, pyq_questions_practised = 2, difficulty = 'hard',
           completed_topics_json = ?, checklist_json = ? WHERE user_id = ? AND chapter_id = 'ch-math-6'`
        )
        .run(
          tenDaysAgo,
          fiveDaysAgo,
          JSON.stringify(['Trigonometric ratios']),
          JSON.stringify([
            'overview_read',
            'textbook_concepts',
            'examples_worked',
            'concept_check_passed',
          ]),
          demoId
        );

      // Seed starter XP & Focus session for Aarav
      this.db
        .prepare(
          `INSERT INTO xp_events (id, user_id, source, title, xp, chapter_id, created_at)
           VALUES (?, ?, 'focus_session', 'Master Focus: Introduction to Trigonometry', 75, 'ch-math-6', ?)`
        )
        .run(crypto.randomUUID(), demoId, twoDaysAgo);
      this.db
        .prepare(
          `INSERT INTO xp_events (id, user_id, source, title, xp, chapter_id, created_at)
           VALUES (?, ?, 'chapter_test', 'Real Numbers Timed Test (82%)', 90, 'ch-math-1', ?)`
        )
        .run(crypto.randomUUID(), demoId, twoDaysAgo);
      this.db
        .prepare(
          `INSERT INTO focus_sessions (id, user_id, subject_id, chapter_id, title, target_minutes, actual_minutes, status, started_at, ended_at)
           VALUES (?, ?, 'subj-math', 'ch-math-6', 'Trigonometric identities deep focus', 45, 45, 'completed', ?, ?)`
        )
        .run(crypto.randomUUID(), demoId, twoDaysAgo, twoDaysAgo);

      // Science ch5 (Light): Learning
      this.db
        .prepare(
          `UPDATE chapter_progress SET state = 'learning', textbook_done = 1, learning_started_at = ?,
           last_concept_check_score = 0.75, total_questions_practised = 6, pyq_questions_practised = 1
           WHERE user_id = ? AND chapter_id = 'ch-sci-5'`
        )
        .run(fiveDaysAgo, demoId);

      // Science ch6 (Electricity): Revising with repair flag (<40% recall)
      this.db
        .prepare(
          `UPDATE chapter_progress SET state = 'learning', repair_flag = 1, textbook_done = 1, learning_started_at = ?,
           last_concept_check_score = 0.65, last_recall_score = 0.35, total_questions_practised = 15, pyq_questions_practised = 2,
           difficulty = 'hard'
           WHERE user_id = ? AND chapter_id = 'ch-sci-6'`
        )
        .run(tenDaysAgo, demoId);

      // Seed evidence events
      const evStmt = this.db.prepare(
        `INSERT INTO evidence_events (id, user_id, chapter_id, type, score, count, is_self_reported, includes_pyq, on_time, notes, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-1', 'concept_check', 0.85, 5, 0, 0, 1, 'NCERT in-text concept check', tenDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-1', 'recall', 0.8, 3, 0, 0, 1, 'Three recall sessions', fiveDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-1', 'question_accuracy', 0.84, 24, 1, 1, 1, 'Sample PYQ drill set', fiveDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-1', 'chapter_test', 0.82, 1, 1, 1, 1, '30-min timed test', twoDaysAgo);

      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-6', 'concept_check', 0.8, 5, 0, 0, 1, 'Trig ratios check', tenDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-6', 'recall', 0.7, 3, 0, 0, 1, 'Identity recall', fiveDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-6', 'question_accuracy', 0.75, 12, 0, 1, 1, 'Identities worksheet', twoDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-math-6', 'chapter_test', 0.7, 1, 0, 1, 1, 'Unit test', twoDaysAgo);

      evStmt.run(crypto.randomUUID(), demoId, 'ch-sci-5', 'concept_check', 0.75, 5, 1, 0, 1, 'Sign convention quiz', fiveDaysAgo);
      evStmt.run(crypto.randomUUID(), demoId, 'ch-sci-6', 'recall', 0.35, 1, 1, 0, 1, 'Series/parallel formulas missed', twoDaysAgo);

      // Due revisions
      this.db
        .prepare(`UPDATE revision_states SET current_step = 2, interval_days = 7, next_due_date = ?, last_reviewed_date = ? WHERE user_id = ? AND chapter_id = 'ch-math-1'`)
        .run(today, addDaysToDateString(today, -7), demoId);
      this.db
        .prepare(`UPDATE revision_states SET current_step = 1, interval_days = 3, next_due_date = ?, last_reviewed_date = ? WHERE user_id = ? AND chapter_id = 'ch-math-6'`)
        .run(today, addDaysToDateString(today, -3), demoId);

      // Seed 2 mistakes
      const m1 = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO mistakes (id, user_id, subject_id, chapter_id, chapter_title, category, prompt_summary, fix_note, status, logged_at)
           VALUES (?, ?, 'subj-math', 'ch-math-6', 'Introduction to Trigonometry', 'calculation',
           'Dropped negative sign when applying sec²θ − tan²θ = 1', 'Write parenthesised identity before substituting', 'open', ?)`
        )
        .run(m1, demoId, fiveDaysAgo);
      this.db
        .prepare(`INSERT INTO mistake_reattempts (id, user_id, mistake_id, attempt_date, correct, note) VALUES (?, ?, ?, ?, 1, ?)`)
        .run(crypto.randomUUID(), demoId, m1, addDaysToDateString(today, -2), 'Solved cleanly once');

      this.db
        .prepare(
          `INSERT INTO mistakes (id, user_id, subject_id, chapter_id, chapter_title, category, prompt_summary, fix_note, status, logged_at)
           VALUES (?, ?, 'subj-sci', 'ch-sci-5', 'Light — Reflection and Refraction', 'concept',
           'Used u > 0 instead of New Cartesian sign convention for concave mirror', 'Object distance u is always negative when object is left of pole', 'open', ?)`
        )
        .run(crypto.randomUUID(), demoId, twoDaysAgo);

      // Seed 1 paper score for Science
      this.db
        .prepare(
          `INSERT INTO paper_scores (id, user_id, subject_id, subject_name, title, source_label, test_date, duration_minutes, marks_scored, max_marks, pending_written_marks, notes, created_at)
           VALUES (?, ?, 'subj-sci', 'Science', 'Sample Pre-Board Full Paper 1', 'Student self-logged', ?, 180, 62, 80, 0, 'Lost marks in Electricity numericals and Ray diagrams', ?)`
        )
        .run(crypto.randomUUID(), demoId, addDaysToDateString(today, -4), fourDaysAgoIso(today));

      // Seed notification
      this.db
        .prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
           VALUES (?, ?, 'daily_digest', 'Today’s study plan is ready', '2 due revisions and 1 repair focus chapter scheduled within your daily capacity.', 0, ?)`
        )
        .run(crypto.randomUUID(), demoId, nowIso);

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    // Generate initial plan for demo student
    this.replanForUser(demoId, { preserveToday: false, missedDaysCount: 0 });
  }

  private initializeUserDefaults(
    userId: string,
    nowIso: string,
    today: string,
    seedNotifications: boolean
  ): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO preferences
          (user_id, daily_digest_enabled, exam_reminders_enabled, revision_reminders_enabled, quiet_hours_start, quiet_hours_end, updated_at)
         VALUES (?, 1, 1, 1, '22:00', '07:00', ?)`
      )
      .run(userId, nowIso);

    // Default availability (Mon-Sat 120m, Sun 90m light half-day)
    const availStmt = this.db.prepare(
      `INSERT OR IGNORE INTO availability_rules (user_id, day_of_week, free_minutes, is_light_half_day)
       VALUES (?, ?, ?, ?)`
    );
    for (let dow = 0; dow <= 6; dow++) {
      availStmt.run(userId, dow, dow === 0 ? 100 : 120, dow === 0 ? 1 : 0);
    }

    // Default exams (target defaults to 100%)
    const examStmt = this.db.prepare(
      `INSERT OR IGNORE INTO exams (id, user_id, subject_id, subject_name, exam_date, target_score, is_sample_seeded, source_note, updated_at)
       VALUES (?, ?, ?, ?, ?, 100, 1, ?, ?)`
    );
    for (const s of SAMPLE_SUBJECTS) {
      examStmt.run(
        crypto.randomUUID(),
        userId,
        s.id,
        s.name,
        s.defaultExamDate,
        'Pre-filled 2027 CBSE date sheet (verify against cbse.gov.in)',
        nowIso
      );
    }

    // Seed 2 starter study goals in hours
    const goalCount = this.db
      .prepare('SELECT COUNT(*) as cnt FROM study_goals WHERE user_id = ?')
      .get(userId) as { cnt: number };
    if (goalCount.cnt === 0) {
      const gStmt = this.db.prepare(
        `INSERT INTO study_goals (id, user_id, subject_id, chapter_id, title, target_hours, completed_hours, due_date, priority, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      );
      gStmt.run(
        crypto.randomUUID(),
        userId,
        'subj-math',
        'ch-math-6',
        'Master Trigonometry identities & 20 PYQs',
        4.0,
        1.5,
        addDaysToDateString(today, 7),
        'high',
        nowIso
      );
      gStmt.run(
        crypto.randomUUID(),
        userId,
        'subj-sst',
        'ch-sst-1',
        'Complete Nationalism in India roadmap & map work',
        3.0,
        0.5,
        addDaysToDateString(today, 5),
        'normal',
        nowIso
      );
    }

    // Default chapter progress & revision state
    const progStmt = this.db.prepare(
      `INSERT OR IGNORE INTO chapter_progress (user_id, chapter_id, state, updated_at)
       VALUES (?, ?, 'not_started', ?)`
    );
    const revStmt = this.db.prepare(
      `INSERT OR IGNORE INTO revision_states (user_id, chapter_id, current_step, interval_days, next_due_date)
       VALUES (?, ?, 0, 1, ?)`
    );
    for (const s of SAMPLE_SUBJECTS) {
      for (const ch of s.chapters) {
        progStmt.run(userId, ch.id, nowIso);
        revStmt.run(userId, ch.id, addDaysToDateString(today, 3));
      }
    }

    // Final prep checklist items
    const chkStmt = this.db.prepare(
      `INSERT OR IGNORE INTO final_prep_checklist (id, user_id, subject_id, item_key, label, completed, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`
    );
    for (const s of SAMPLE_SUBJECTS) {
      for (const item of FINAL_PREP_CHECKLIST_ITEMS) {
        chkStmt.run(crypto.randomUUID(), userId, s.id, item.key, item.label, nowIso);
      }
    }

    if (seedNotifications) {
      this.db
        .prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
           VALUES (?, ?, 'welcome_guide', 'Welcome to PREPZO — Features & How-To Guide', 'Explore AI Guru (unlimited image/PDF uploads & two-way voice tuition), Optional CBSE Subjects (IT 402, AI 417, Sanskrit 122, Hindi A/B, Computer 165, Agriculture 408), Master Focus cockpit with background alerts, and real-time Cloud Sync. Tap "Open App Guide" anytime.', 0, ?)`
        )
        .run(crypto.randomUUID(), userId, nowIso);
      this.db
        .prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
           VALUES (?, ?, 'exam_reminder', 'Verify your 2027 CBSE date sheet', 'Pre-filled exam dates are sample estimates. Confirm against cbse.gov.in in Exams.', 0, ?)`
        )
        .run(crypto.randomUUID(), userId, nowIso);
    }
  }

  public registerUser(params: {
    email: string;
    password: string;
    nickname: string;
    age: number;
    guardianEmail: string;
    consentAccepted: boolean;
    selectedSubjectIds?: string[];
  }): { userId: string; token: string; role: string } {
    if (!params.consentAccepted) {
      throw new Error('Parental or guardian consent is required before creating an account.');
    }
    const existing = this.db
      .prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
      .get(params.email);
    if (existing) {
      throw new Error('ACCOUNT_EXISTS');
    }

    const userId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const today = getTodayDateInIst();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const validIds = new Set(SAMPLE_SUBJECTS.map((s) => s.id));
    const chosen = (params.selectedSubjectIds ?? []).filter((id) => validIds.has(id));
    const selectedSubjectIds = chosen.length > 0 ? chosen : [...CORE_SUBJECT_IDS];

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(userId, params.email.trim().toLowerCase(), hashPassword(params.password), 'student', nowIso);

      this.db
        .prepare(
          `INSERT INTO profiles (user_id, nickname, age, onboarding_completed, selected_subjects_json, xp_date, updated_at)
           VALUES (?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
          userId,
          params.nickname.trim(),
          params.age,
          JSON.stringify(selectedSubjectIds),
          today,
          nowIso
        );

      this.db
        .prepare(
          `INSERT INTO consents (id, user_id, guardian_email, notice_version, consented_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(crypto.randomUUID(), userId, params.guardianEmail.trim().toLowerCase(), CONSENT_NOTICE_VERSION, nowIso);

      this.db
        .prepare('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run(tokenHash, userId, nowIso, expiresAt);

      this.initializeUserDefaults(userId, nowIso, today, true);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.replanForUser(userId, { preserveToday: false, missedDaysCount: 0 });
    return { userId, token: rawToken, role: 'student' };
  }

  public loginUser(email: string, password: string): { userId: string; token: string; role: string } | null {
    const user = this.db
      .prepare('SELECT id, password_hash, role FROM users WHERE lower(email) = lower(?)')
      .get(email.trim()) as { id: string; password_hash: string; role: string } | undefined;
    if (!user || !verifyPassword(password, user.password_hash)) {
      return null;
    }
    const rawToken = crypto.randomBytes(32).toString('hex');
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    this.db
      .prepare('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(rawToken), user.id, nowIso, expiresAt);
    return { userId: user.id, token: rawToken, role: user.role };
  }

  public getUserByToken(rawToken: string): { userId: string; email: string; role: string } | null {
    if (!rawToken) return null;
    const row = this.db
      .prepare(
        `SELECT u.id as userId, u.email as email, u.role as role, s.expires_at as expiresAt
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(hashToken(rawToken)) as
      | { userId: string; email: string; role: string; expiresAt: string }
      | undefined;
    if (!row) return null;
    if (Date.parse(row.expiresAt) < Date.now()) {
      this.db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashToken(rawToken));
      return null;
    }
    return { userId: row.userId, email: row.email, role: row.role };
  }

  public logoutToken(rawToken: string): void {
    this.db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashToken(rawToken));
  }

  public resetPassword(email: string, guardianEmail: string, newPassword: string): boolean {
    const user = this.db
      .prepare(
        `SELECT u.id FROM users u
         JOIN consents c ON c.user_id = u.id
         WHERE lower(u.email) = lower(?) AND lower(c.guardian_email) = lower(?)`
      )
      .get(email.trim(), guardianEmail.trim()) as { id: string } | undefined;
    if (!user) return false;
    this.db
      .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .run(hashPassword(newPassword), user.id);
    this.db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
    return true;
  }

  public loginOrRegisterWithFirebase(params: {
    uid: string;
    email: string;
    nickname?: string;
  }): { userId: string; token: string; role: string; isNewUser: boolean } {
    const cleanEmail = params.email.trim().toLowerCase();
    const existing = this.db
      .prepare('SELECT id, role FROM users WHERE lower(email) = lower(?)')
      .get(cleanEmail) as { id: string; role: string } | undefined;

    const rawToken = crypto.randomBytes(32).toString('hex');
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    if (existing) {
      this.db
        .prepare('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run(hashToken(rawToken), existing.id, nowIso, expiresAt);
      return { userId: existing.id, token: rawToken, role: existing.role, isNewUser: false };
    }

    const userId = `fb-${params.uid}`;
    const today = getTodayDateInIst();
    const displayNick = (params.nickname?.trim() || cleanEmail.split('@')[0] || 'Student').slice(0, 60);
    // Random non-loginable password hash because auth happens via Firebase Google Sign-In
    const randomPass = crypto.randomBytes(24).toString('hex');

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(userId, cleanEmail, hashPassword(randomPass), 'student', nowIso);

      this.db
        .prepare(
          `INSERT INTO profiles (user_id, nickname, age, onboarding_completed, selected_subjects_json, xp_date, updated_at)
           VALUES (?, ?, 15, 0, ?, ?, ?)`
        )
        .run(userId, displayNick, JSON.stringify([...CORE_SUBJECT_IDS]), today, nowIso);

      this.db
        .prepare(
          `INSERT INTO consents (id, user_id, guardian_email, notice_version, consented_at)
           VALUES (?, ?, 'firebase-google@verified', ?, ?)`
        )
        .run(crypto.randomUUID(), userId, CONSENT_NOTICE_VERSION, nowIso);

      this.db
        .prepare('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
        .run(hashToken(rawToken), userId, nowIso, expiresAt);

      this.initializeUserDefaults(userId, nowIso, today, true);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.replanForUser(userId, { preserveToday: false, missedDaysCount: 0 });
    return { userId, token: rawToken, role: 'student', isNewUser: true };
  }

  public restoreCloudSnapshot(
    userId: string,
    snapshot: {
      selectedSubjectIds?: string[];
      profile?: {
        nickname?: string;
        mathVariant?: string;
        englishCourse?: string;
        bengaliCourse?: string;
        onboardingCompleted?: boolean;
        totalXp?: number;
        streakDays?: number;
        longestStreak?: number;
        lastStudyDate?: string;
        streakFreezes?: number;
        leaderboardOptIn?: boolean;
      };
      exams?: Array<{
        subjectId: string;
        examDate: string;
        targetScore: number;
        sourceNote?: string;
      }>;
      availability?: Array<{
        dayOfWeek: number;
        freeMinutes: number;
        isLightHalfDay: boolean;
      }>;
      chapterProgress?: Array<{
        chapterId: string;
        state: string;
        difficulty: string;
        completedTopics?: string[];
        textbookDone?: boolean;
        entryPath?: string | null;
        studyMode?: string | null;
        lectureOrNcertDone?: boolean;
        samplePaperDone?: boolean;
        isCompleted?: boolean;
        lastConceptCheckScore?: number | null;
        lastRecallScore?: number | null;
        lastTestScore?: number | null;
        totalQuestionsPractised?: number;
        pyqQuestionsPractised?: number;
        checklistCompletedIds?: string[];
        studiedMinutes?: number;
        focusSessionsCount?: number;
      }>;
      studyGoals?: Array<{
        subjectId: string | null;
        chapterId: string | null;
        title: string;
        targetHours: number;
        completedHours: number;
        dueDate: string;
        priority?: string;
        status: string;
      }>;
      paperScores?: Array<{
        subjectId: string;
        title: string;
        sourceLabel: string;
        testDate: string;
        durationMinutes: number;
        marksScored: number;
        maxMarks: number;
        pendingWrittenMarks?: number;
        notes?: string;
      }>;
      mistakes?: Array<{
        subjectId: string;
        chapterId: string;
        category: string;
        promptSummary: string;
        fixNote: string;
        isUnsolved?: boolean;
        status: string;
        loggedAt: string;
      }>;
      completedFinalPrepKeys?: string[];
      pinnedTasks?: Array<{
        date: string;
        subjectId: string;
        chapterId?: string | null;
        title: string;
        category: string;
        plannedMinutes: number;
        actualMinutes?: number;
        status: string;
        isPinned?: boolean;
      }>;
      focusHistory?: Array<{
        subjectId: string;
        chapterId: string;
        title: string;
        mode?: string;
        targetMinutes: number;
        actualMinutes: number;
        status?: string;
        startedAt: string;
        endedAt?: string | null;
      }>;
    }
  ) {
    const nowIso = new Date().toISOString();
    const today = getTodayDateInIst();
    const validSubjects = new Set(SAMPLE_SUBJECTS.map((s) => s.id));
    const selectedIds = (snapshot.selectedSubjectIds ?? []).filter((id) => validSubjects.has(id));

    this.db.exec('BEGIN');
    try {
      if (snapshot.profile) {
        const p = snapshot.profile;
        const normalizedMath =
          p.mathVariant?.toLowerCase() === 'basic'
            ? 'Basic'
            : p.mathVariant?.toLowerCase() === 'standard'
              ? 'Standard'
              : p.mathVariant;
        this.db
          .prepare(
            `UPDATE profiles SET
              nickname = COALESCE(?, nickname),
              math_variant = COALESCE(?, math_variant),
              english_course = COALESCE(?, english_course),
              bengali_course = COALESCE(?, bengali_course),
              onboarding_completed = COALESCE(?, onboarding_completed),
              selected_subjects_json = COALESCE(?, selected_subjects_json),
              total_xp = COALESCE(?, total_xp),
              streak_days = COALESCE(?, streak_days),
              longest_streak = COALESCE(?, longest_streak),
              last_study_date = COALESCE(?, last_study_date),
              streak_freezes = COALESCE(?, streak_freezes),
              leaderboard_opt_in = COALESCE(?, leaderboard_opt_in),
              updated_at = ?
             WHERE user_id = ?`
          )
          .run(
            p.nickname?.slice(0, 60) ?? null,
            normalizedMath ?? null,
            p.englishCourse?.slice(0, 80) ?? null,
            p.bengaliCourse?.slice(0, 80) ?? null,
            p.onboardingCompleted !== undefined ? (p.onboardingCompleted ? 1 : 0) : null,
            selectedIds.length > 0 ? JSON.stringify([...new Set(selectedIds)]) : null,
            p.totalXp !== undefined ? Math.max(0, Math.round(p.totalXp)) : null,
            p.streakDays !== undefined ? Math.max(0, Math.round(p.streakDays)) : null,
            p.longestStreak !== undefined ? Math.max(0, Math.round(p.longestStreak)) : null,
            p.lastStudyDate ?? null,
            p.streakFreezes !== undefined ? Math.max(0, Math.round(p.streakFreezes)) : null,
            p.leaderboardOptIn !== undefined ? (p.leaderboardOptIn ? 1 : 0) : null,
            nowIso,
            userId
          );
      } else if (selectedIds.length > 0) {
        this.db
          .prepare('UPDATE profiles SET selected_subjects_json = ?, updated_at = ? WHERE user_id = ?')
          .run(JSON.stringify([...new Set(selectedIds)]), nowIso, userId);
      }

      if (snapshot.exams) {
        for (const ex of snapshot.exams) {
          if (!validSubjects.has(ex.subjectId)) continue;
          this.db
            .prepare(
              `UPDATE exams SET exam_date = ?, target_score = ?, source_note = ?, is_sample_seeded = 0, updated_at = ?
               WHERE user_id = ? AND subject_id = ?`
            )
            .run(
              ex.examDate,
              Math.max(33, Math.min(100, Math.round(ex.targetScore))),
              ex.sourceNote || 'Synced from cloud backup',
              nowIso,
              userId,
              ex.subjectId
            );
        }
      }

      if (snapshot.availability) {
        for (const a of snapshot.availability) {
          if (a.dayOfWeek < 0 || a.dayOfWeek > 6) continue;
          this.db
            .prepare(
              `INSERT OR REPLACE INTO availability_rules (user_id, day_of_week, free_minutes, is_light_half_day)
               VALUES (?, ?, ?, ?)`
            )
            .run(userId, a.dayOfWeek, Math.max(0, Math.min(600, Math.round(a.freeMinutes))), a.isLightHalfDay ? 1 : 0);
        }
      }

      if (snapshot.chapterProgress) {
        for (const cp of snapshot.chapterProgress) {
          const chExists = this.db.prepare('SELECT id FROM chapters WHERE id = ?').get(cp.chapterId);
          if (!chExists) continue;
          this.db
            .prepare(
              `INSERT OR REPLACE INTO chapter_progress
                (user_id, chapter_id, state, difficulty, completed_topics_json, textbook_done, entry_path, study_mode,
                 lecture_or_ncert_done, sample_paper_done, is_completed, last_concept_check_score, last_recall_score, last_test_score,
                 total_questions_practised, pyq_questions_practised, checklist_json, studied_minutes, focus_sessions_count, learning_started_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT learning_started_at FROM chapter_progress WHERE user_id = ? AND chapter_id = ?), ?), ?)`
            )
            .run(
              userId,
              cp.chapterId,
              cp.state || 'not_started',
              cp.difficulty || 'medium',
              JSON.stringify(cp.completedTopics ?? []),
              cp.textbookDone ? 1 : 0,
              cp.entryPath ?? null,
              cp.studyMode ?? null,
              cp.lectureOrNcertDone ? 1 : 0,
              cp.samplePaperDone ? 1 : 0,
              cp.isCompleted ? 1 : 0,
              cp.lastConceptCheckScore ?? null,
              cp.lastRecallScore ?? null,
              cp.lastTestScore ?? null,
              cp.totalQuestionsPractised ?? 0,
              cp.pyqQuestionsPractised ?? 0,
              JSON.stringify(cp.checklistCompletedIds ?? []),
              Math.max(0, Math.round(cp.studiedMinutes ?? 0)),
              Math.max(0, Math.round(cp.focusSessionsCount ?? 0)),
              userId,
              cp.chapterId,
              cp.state && cp.state !== 'not_started' ? nowIso : null,
              nowIso
            );
        }
      }

      if (snapshot.studyGoals && snapshot.studyGoals.length > 0) {
        this.db.prepare('DELETE FROM study_goals WHERE user_id = ?').run(userId);
        for (const g of snapshot.studyGoals) {
          this.db
            .prepare(
              `INSERT INTO study_goals (id, user_id, subject_id, chapter_id, title, target_hours, completed_hours, due_date, priority, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              userId,
              g.subjectId,
              g.chapterId,
              g.title.slice(0, 160),
              Math.max(0.5, g.targetHours),
              Math.max(0, g.completedHours),
              g.dueDate || today,
              g.priority === 'high' ? 'high' : 'normal',
              g.status === 'completed' ? 'completed' : 'active',
              nowIso
            );
        }
      }

      if (snapshot.paperScores && snapshot.paperScores.length > 0) {
        this.db.prepare('DELETE FROM paper_scores WHERE user_id = ?').run(userId);
        for (const p of snapshot.paperScores) {
          const subj = this.db.prepare('SELECT name FROM subjects WHERE id = ?').get(p.subjectId) as
            | { name: string }
            | undefined;
          if (!subj) continue;
          this.db
            .prepare(
              `INSERT INTO paper_scores
                (id, user_id, subject_id, subject_name, title, source_label, test_date, duration_minutes, marks_scored, max_marks, pending_written_marks, notes, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              userId,
              p.subjectId,
              subj.name,
              p.title.slice(0, 150),
              p.sourceLabel.slice(0, 120),
              p.testDate || today,
              p.durationMinutes || 180,
              p.marksScored,
              Math.max(1, p.maxMarks),
              p.pendingWrittenMarks ?? 0,
              p.notes ?? null,
              nowIso
            );
        }
      }

      if (snapshot.mistakes && snapshot.mistakes.length > 0) {
        this.db.prepare('DELETE FROM mistake_reattempts WHERE user_id = ?').run(userId);
        this.db.prepare('DELETE FROM mistakes WHERE user_id = ?').run(userId);
        for (const m of snapshot.mistakes) {
          const ch = this.db.prepare('SELECT title FROM chapters WHERE id = ?').get(m.chapterId) as
            | { title: string }
            | undefined;
          if (!ch) continue;
          this.db
            .prepare(
              `INSERT INTO mistakes (id, user_id, subject_id, chapter_id, chapter_title, category, prompt_summary, fix_note, is_unsolved, status, logged_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              userId,
              m.subjectId,
              m.chapterId,
              ch.title,
              m.category,
              m.promptSummary.slice(0, 400),
              m.fixNote.slice(0, 400),
              m.isUnsolved ? 1 : 0,
              m.status === 'closed' ? 'closed' : 'open',
              m.loggedAt || nowIso
            );
        }
      }

      if (snapshot.completedFinalPrepKeys && snapshot.completedFinalPrepKeys.length > 0) {
        const keySet = new Set(snapshot.completedFinalPrepKeys);
        const rows = this.db
          .prepare('SELECT id, subject_id, item_key FROM final_prep_checklist WHERE user_id = ?')
          .all(userId) as Array<{ id: string; subject_id: string; item_key: string }>;
        for (const row of rows) {
          const completed = keySet.has(`${row.subject_id}::${row.item_key}`) ? 1 : 0;
          this.db
            .prepare('UPDATE final_prep_checklist SET completed = ? WHERE id = ?')
            .run(completed, row.id);
        }
      }

      if (snapshot.pinnedTasks && snapshot.pinnedTasks.length > 0) {
        this.db
          .prepare("DELETE FROM study_tasks WHERE user_id = ? AND (is_pinned = 1 OR status IN ('done', 'partly_done'))")
          .run(userId);
        for (const t of snapshot.pinnedTasks) {
          const subj = this.db.prepare('SELECT name FROM subjects WHERE id = ?').get(t.subjectId) as
            | { name: string }
            | undefined;
          if (!subj) continue;
          const ch = t.chapterId
            ? (this.db.prepare('SELECT title FROM chapters WHERE id = ?').get(t.chapterId) as
                | { title: string }
                | undefined)
            : undefined;
          const safeStatus = ['planned', 'in_progress', 'done', 'partly_done', 'skipped', 'moved'].includes(t.status)
            ? t.status
            : 'planned';
          this.db
            .prepare(
              `INSERT INTO study_tasks
                (id, user_id, plan_date, subject_id, subject_name, chapter_id, chapter_title, title, category,
                 priority_class, planned_minutes, actual_minutes, priority_score, status, difficulty, is_pinned,
                 is_fixed, move_count, needs_student_choice, reason_code, reason_text, notes, completed_at, engine_version, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'core', ?, ?, 80, ?, 'medium', ?, 0, 0, 0, 'CLOUD_RESTORE', 'Restored from Google Cloud backup.', '', ?, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              userId,
              t.date || today,
              t.subjectId,
              subj.name,
              ch && t.chapterId ? t.chapterId : null,
              ch ? ch.title : 'General Study',
              t.title.slice(0, 160),
              t.category || 'practice',
              Math.max(10, Math.min(180, Math.round(t.plannedMinutes || 30))),
              Math.max(0, Math.round(t.actualMinutes || 0)),
              safeStatus,
              t.isPinned ? 1 : 0,
              safeStatus === 'done' || safeStatus === 'partly_done' ? nowIso : null,
              ENGINE_VERSION,
              nowIso
            );
        }
      }

      if (snapshot.focusHistory && snapshot.focusHistory.length > 0) {
        this.db
          .prepare("DELETE FROM focus_sessions WHERE user_id = ? AND status = 'completed'")
          .run(userId);
        for (const fh of snapshot.focusHistory.slice(0, 30)) {
          const chExists = this.db
            .prepare('SELECT id FROM chapters WHERE id = ? AND subject_id = ?')
            .get(fh.chapterId, fh.subjectId);
          if (!chExists) continue;
          const safeMode =
            fh.mode === 'pomodoro' || fh.mode === 'sprint' ? fh.mode : 'deep';
          this.db
            .prepare(
              `INSERT INTO focus_sessions
                (id, user_id, subject_id, chapter_id, title, mode, target_minutes, actual_minutes, status, started_at, paused_at, paused_seconds, distraction_count, ended_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, NULL, 0, 0, ?)`
            )
            .run(
              crypto.randomUUID(),
              userId,
              fh.subjectId,
              fh.chapterId,
              (fh.title || 'Master Focus').slice(0, 160),
              safeMode,
              Math.max(10, Math.min(180, Math.round(fh.targetMinutes || 45))),
              Math.max(1, Math.min(240, Math.round(fh.actualMinutes || 25))),
              fh.startedAt || nowIso,
              fh.endedAt ?? fh.startedAt ?? nowIso
            );
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.replanForUser(userId, { preserveToday: false });
  }

  public getPublishedCurriculum(): {
    version: Record<string, unknown>;
    subjects: Array<{
      id: string;
      code: string;
      name: string;
      courseVariant: string;
      chapters: Array<{
        id: string;
        chapterNumber: number;
        title: string;
        marksWeight: number;
        assessmentScope: 'board_examined' | 'school_assessed_only';
        topics: string[];
      }>;
    }>;
  } {
    const version = this.db
      .prepare(
        `SELECT * FROM syllabus_versions WHERE status = 'published' ORDER BY created_at DESC LIMIT 1`
      )
      .get() as Record<string, unknown>;

    const subjectsRows = this.db
      .prepare(
        `SELECT id, code, name, course_variant as courseVariant FROM subjects WHERE syllabus_version_id = ? ORDER BY sort_order ASC`
      )
      .all(String(version.id)) as Array<{
      id: string;
      code: string;
      name: string;
      courseVariant: string;
    }>;

    const subjects = subjectsRows.map((s) => {
      const chRows = this.db
        .prepare(
          `SELECT id, chapter_number as chapterNumber, title, marks_weight as marksWeight,
                  assessment_scope as assessmentScope, topics_json as topicsJson
           FROM chapters WHERE subject_id = ? ORDER BY chapter_number ASC`
        )
        .all(s.id) as Array<{
        id: string;
        chapterNumber: number;
        title: string;
        marksWeight: number;
        assessmentScope: 'board_examined' | 'school_assessed_only';
        topicsJson: string;
      }>;
      return {
        ...s,
        chapters: chRows.map((c) => ({
          id: c.id,
          chapterNumber: c.chapterNumber,
          title: c.title,
          marksWeight: c.marksWeight,
          assessmentScope: c.assessmentScope,
          topics: JSON.parse(c.topicsJson) as string[],
        })),
      };
    });

    return { version, subjects };
  }

  public getUserDashboardBundle(userId: string) {
    const today = getTodayDateInIst();
    const nowIso = new Date().toISOString();

    const userRow = this.db
      .prepare('SELECT id, email, role, created_at FROM users WHERE id = ?')
      .get(userId) as { id: string; email: string; role: string; created_at: string } | undefined;
    if (!userRow) throw new Error('User not found');

    const profile = this.db
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(userId) as Record<string, unknown>;
    const consent = this.db
      .prepare('SELECT * FROM consents WHERE user_id = ? ORDER BY consented_at DESC LIMIT 1')
      .get(userId) as Record<string, unknown>;
    const preferences = this.db
      .prepare('SELECT * FROM preferences WHERE user_id = ?')
      .get(userId) as Record<string, unknown>;

    const curriculum = this.getPublishedCurriculum();
    let selectedSubjectIds: string[] = [...CORE_SUBJECT_IDS];
    try {
      const parsedSel = JSON.parse(String(profile.selected_subjects_json || '[]')) as string[];
      if (Array.isArray(parsedSel) && parsedSel.length > 0) {
        selectedSubjectIds = parsedSel;
      }
    } catch {
      selectedSubjectIds = [...CORE_SUBJECT_IDS];
    }
    const selectedSet = new Set(selectedSubjectIds);
    const availableSubjects = curriculum.subjects.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      courseVariant: s.courseVariant,
      chaptersCount: s.chapters.length,
    }));
    const activeSubjects = curriculum.subjects.filter((s) => selectedSet.has(s.id));
    const subjectsForUser = activeSubjects.length > 0 ? activeSubjects : curriculum.subjects;

    const exams = (
      this.db
        .prepare('SELECT * FROM exams WHERE user_id = ? ORDER BY exam_date ASC')
        .all(userId) as Array<{
        id: string;
        subject_id: string;
        subject_name: string;
        exam_date: string;
        target_score: number;
        is_sample_seeded: number;
        source_note: string;
      }>
    ).filter((e) => selectedSet.has(e.subject_id));

    const availability = this.db
      .prepare('SELECT day_of_week as dayOfWeek, free_minutes as freeMinutes, is_light_half_day as isLightHalfDay FROM availability_rules WHERE user_id = ? ORDER BY day_of_week ASC')
      .all(userId) as Array<{ dayOfWeek: number; freeMinutes: number; isLightHalfDay: number }>;

    const progressRows = this.db
      .prepare('SELECT * FROM chapter_progress WHERE user_id = ?')
      .all(userId) as Array<Record<string, unknown>>;
    const progressMap = new Map(progressRows.map((r) => [String(r.chapter_id), r]));

    const eventRows = this.db
      .prepare('SELECT * FROM evidence_events WHERE user_id = ? ORDER BY occurred_at ASC')
      .all(userId) as Array<Record<string, unknown>>;

    const mistakeRows = this.db
      .prepare('SELECT * FROM mistakes WHERE user_id = ? ORDER BY logged_at DESC')
      .all(userId) as Array<Record<string, unknown>>;

    const reattemptRows = this.db
      .prepare('SELECT * FROM mistake_reattempts WHERE user_id = ? ORDER BY attempt_date ASC')
      .all(userId) as Array<Record<string, unknown>>;

    const mistakesEnriched = mistakeRows.map((m) => {
      const reattempts = reattemptRows
        .filter((r) => r.mistake_id === m.id)
        .map((r) => ({
          id: String(r.id),
          date: String(r.attempt_date),
          correct: Number(r.correct) === 1,
          note: r.note ? String(r.note) : '',
        }));
      const evalRes = evaluateMistakeStatus({
        id: String(m.id),
        chapterId: String(m.chapter_id),
        category: m.category as MistakeCategory,
        loggedAt: String(m.logged_at),
        status: m.status as 'open' | 'closed',
        reattempts,
      });
      return {
        id: String(m.id),
        subjectId: String(m.subject_id),
        chapterId: String(m.chapter_id),
        chapterTitle: String(m.chapter_title),
        category: m.category as MistakeCategory,
        promptSummary: String(m.prompt_summary),
        fixNote: String(m.fix_note),
        isUnsolved: Number(m.is_unsolved ?? 0) === 1,
        imageDataUrl: m.image_data_url ? String(m.image_data_url) : null,
        status: evalRes.status,
        distinctCorrectDays: evalRes.distinctCorrectDays,
        remainingToClose: evalRes.remainingToClose,
        loggedAt: String(m.logged_at),
        reattempts,
      };
    });

    const recurringFlags = detectRecurringMistakes(
      mistakesEnriched.map((m) => ({
        id: m.id,
        chapterId: m.chapterId,
        category: m.category,
        loggedAt: m.loggedAt,
        status: m.status,
        reattempts: m.reattempts,
      })),
      today
    );

    const revisionRows = this.db
      .prepare('SELECT * FROM revision_states WHERE user_id = ?')
      .all(userId) as Array<Record<string, unknown>>;
    const revisionMap = new Map(revisionRows.map((r) => [String(r.chapter_id), r]));

    const chapterSnapshots: Array<
      ChapterProgressSnapshot & {
        subjectName: string;
        chapterNumber: number;
        assessmentScope: 'board_examined' | 'school_assessed_only';
        topics: string[];
        completedTopics: string[];
        isCompleted: boolean;
        studiedMinutes: number;
        focusSessionsCount: number;
        revision: {
          currentStep: number;
          intervalDays: number;
          nextDueDate: string;
          lastReviewedDate: string | null;
          reserveFinalDate: string | null;
          isDue: boolean;
        };
      }
    > = [];

    for (const subj of subjectsForUser) {
      for (const ch of subj.chapters) {
        const prog = progressMap.get(ch.id);
        const chEvents: EvidenceEventInput[] = eventRows
          .filter((e) => e.chapter_id === ch.id)
          .map((e) => ({
            id: String(e.id),
            chapterId: ch.id,
            type: e.type as EvidenceEventInput['type'],
            score: Number(e.score),
            count: Number(e.count),
            isSelfReported: Number(e.is_self_reported) === 1,
            includesPyq: Number(e.includes_pyq) === 1,
            onTime: Number(e.on_time) === 1,
            occurredAt: String(e.occurred_at),
          }));

        const chMistakes = mistakesEnriched.filter((m) => m.chapterId === ch.id);
        const openMistakesTotal = chMistakes.filter((m) => m.status === 'open').length;
        const resolvedMistakesTotal = chMistakes.filter((m) => m.status === 'closed').length;
        const openConceptualMistakes = chMistakes.filter(
          (m) => m.status === 'open' && m.category === 'concept'
        ).length;

        const snap = computeChapterSnapshot({
          chapterId: ch.id,
          subjectId: subj.id,
          title: ch.title,
          marksWeight: ch.marksWeight,
          currentState: (prog ? String(prog.state) : 'not_started') as ChapterState,
          hasStartedStudyTask: prog ? String(prog.state) !== 'not_started' : false,
          textbookDone: prog ? Number(prog.textbook_done) === 1 : false,
          entryPath: prog?.entry_path ? (String(prog.entry_path) as 'new' | 'studied' | 'revision') : null,
          studyMode: prog?.study_mode ? (String(prog.study_mode) as 'lecture' | 'ncert') : null,
          lectureOrNcertDone: prog ? Number(prog.lecture_or_ncert_done) === 1 : false,
          samplePaperDone: prog ? Number(prog.sample_paper_done) === 1 : false,
          learningStartedAt: prog?.learning_started_at ? String(prog.learning_started_at) : null,
          lastConceptCheckScore:
            prog?.last_concept_check_score !== null && prog?.last_concept_check_score !== undefined
              ? Number(prog.last_concept_check_score)
              : null,
          lastRecallScore:
            prog?.last_recall_score !== null && prog?.last_recall_score !== undefined
              ? Number(prog.last_recall_score)
              : null,
          lastTestScore:
            prog?.last_test_score !== null && prog?.last_test_score !== undefined
              ? Number(prog.last_test_score)
              : null,
          lastTestAt: prog?.last_test_at ? String(prog.last_test_at) : null,
          totalQuestionsPractised: prog ? Number(prog.total_questions_practised) : 0,
          pyqQuestionsPractised: prog ? Number(prog.pyq_questions_practised) : 0,
          openConceptualMistakes,
          openMistakesTotal,
          resolvedMistakesTotal,
          checklistCompletedIds: prog?.checklist_json
            ? (JSON.parse(String(prog.checklist_json)) as string[])
            : [],
          difficulty: (prog?.difficulty ? String(prog.difficulty) : 'medium') as Difficulty,
          events: chEvents,
          nowIso,
        });

        const rev = revisionMap.get(ch.id);
        const nextDueDate = rev ? String(rev.next_due_date) : addDaysToDateString(today, 3);
        let completedTopics: string[] = [];
        try {
          completedTopics = prog?.completed_topics_json
            ? (JSON.parse(String(prog.completed_topics_json)) as string[])
            : [];
        } catch {
          completedTopics = [];
        }
        chapterSnapshots.push({
          ...snap,
          entryPath: prog?.entry_path ? (String(prog.entry_path) as 'new' | 'studied' | 'revision') : null,
          studyMode: prog?.study_mode ? (String(prog.study_mode) as 'lecture' | 'ncert') : null,
          lectureOrNcertDone: prog ? Number(prog.lecture_or_ncert_done) === 1 : false,
          samplePaperDone: prog ? Number(prog.sample_paper_done) === 1 : false,
          isCompleted: (prog ? Number(prog.is_completed ?? 0) === 1 : false) || snap.state === 'mastered',
          studiedMinutes: prog ? Number(prog.studied_minutes ?? 0) : 0,
          focusSessionsCount: prog ? Number(prog.focus_sessions_count ?? 0) : 0,
          subjectName: subj.name,
          chapterNumber: ch.chapterNumber,
          assessmentScope: ch.assessmentScope,
          topics: ch.topics,
          completedTopics,
          revision: {
            currentStep: rev ? Number(rev.current_step) : 0,
            intervalDays: rev ? Number(rev.interval_days) : 1,
            nextDueDate,
            lastReviewedDate: rev?.last_reviewed_date ? String(rev.last_reviewed_date) : null,
            reserveFinalDate: rev?.reserve_final_date ? String(rev.reserve_final_date) : null,
            isDue: nextDueDate <= today && snap.state !== 'not_started',
          },
        });
      }
    }

    const paperScores = this.db
      .prepare('SELECT * FROM paper_scores WHERE user_id = ? ORDER BY test_date DESC')
      .all(userId) as Array<Record<string, unknown>>;

    const subjectReadiness = subjectsForUser.map((subj) => {
      const subjChapters = chapterSnapshots.filter((c) => c.subjectId === subj.id);
      const subjPapers = paperScores
        .filter((p) => p.subject_id === subj.id)
        .map((p) => (Number(p.marks_scored) / Math.max(1, Number(p.max_marks))) * 100);
      const readiness = evaluateSubjectReadiness({
        chapters: subjChapters.map((c) => ({
          marksWeight: c.marksWeight,
          masteryScore: c.mastery.score,
          hasEvidence: c.mastery.hasEnoughEvidence || c.mastery.score > 0,
        })),
        fullPaperPercentages: subjPapers,
      });
      const exam = exams.find((e) => e.subject_id === subj.id);
      return {
        subjectId: subj.id,
        subjectName: subj.name,
        examDate: exam?.exam_date ?? '2027-02-17',
        daysLeft: exam ? diffDaysDateString(today, exam.exam_date) : 90,
        ...readiness,
      };
    });

    const syllabusProgress = computeSyllabusProgress({
      subjects: subjectsForUser.map((s) => ({ id: s.id, name: s.name })),
      chapters: chapterSnapshots,
    });

    const tasks = this.db
      .prepare('SELECT * FROM study_tasks WHERE user_id = ? ORDER BY plan_date ASC, priority_score DESC')
      .all(userId) as Array<Record<string, unknown>>;

    const latestPlanRun = this.db
      .prepare('SELECT * FROM plan_runs WHERE user_id = ? ORDER BY run_at DESC LIMIT 1')
      .get(userId) as Record<string, unknown> | undefined;

    const recentChanges = this.db
      .prepare('SELECT * FROM task_changes WHERE user_id = ? ORDER BY changed_at DESC LIMIT 15')
      .all(userId) as Array<Record<string, unknown>>;

    const checklistRows = (
      this.db
        .prepare('SELECT * FROM final_prep_checklist WHERE user_id = ?')
        .all(userId) as Array<Record<string, unknown>>
    ).filter((c) => selectedSet.has(String(c.subject_id)));

    const notifications = this.db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(userId) as Array<Record<string, unknown>>;

    const activeTimer = this.db
      .prepare('SELECT * FROM study_sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1')
      .get(userId) as Record<string, unknown> | undefined;

    const studyGoalRows = this.db
      .prepare('SELECT * FROM study_goals WHERE user_id = ? ORDER BY status ASC, due_date ASC')
      .all(userId) as Array<Record<string, unknown>>;

    const focusRows = this.db
      .prepare(
        `SELECT f.*, s.name as subject_name, c.title as chapter_title
         FROM focus_sessions f
         JOIN subjects s ON s.id = f.subject_id
         JOIN chapters c ON c.id = f.chapter_id
         WHERE f.user_id = ?
         ORDER BY f.started_at DESC LIMIT 20`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const activeFocusRow = focusRows.find((f) => f.status === 'active');
    const completedFocusRows = focusRows.filter((f) => f.status === 'completed');
    const focusMinutesTotal = completedFocusRows.reduce((acc, f) => acc + Number(f.actual_minutes), 0);

    const xpEventRows = this.db
      .prepare('SELECT * FROM xp_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 12')
      .all(userId) as Array<Record<string, unknown>>;

    const totalXp = Number(profile.total_xp ?? 0);
    const storedXpDate = profile.xp_date ? String(profile.xp_date) : null;
    const todayXp = storedXpDate === today ? Number(profile.today_xp ?? 0) : 0;
    const streakDays = Number(profile.streak_days ?? 0);
    const longestStreak = Number(profile.longest_streak ?? 0);
    const lastStudyDate = profile.last_study_date ? String(profile.last_study_date) : null;
    const streakFreezes = Number(profile.streak_freezes ?? 1);
    const streakAtRiskToday = lastStudyDate !== today;
    const levelInfo = computeLevelProgress(totalXp);

    const earnedBadges = [
      {
        id: 'badge-first-step',
        title: 'First Step',
        description: 'Start your first CBSE Class 10 chapter roadmap',
        unlocked: chapterSnapshots.some((c) => c.state !== 'not_started'),
      },
      {
        id: 'badge-streak-3',
        title: 'Streak Keeper',
        description: 'Hold a 3-day or longer consecutive study streak',
        unlocked: longestStreak >= 3,
      },
      {
        id: 'badge-deep-focus',
        title: 'Master Focus',
        description: 'Complete at least 1 bound Master Focus session',
        unlocked: completedFocusRows.length >= 1,
      },
      {
        id: 'badge-mistake-hunter',
        title: 'Mistake Closer',
        description: 'Resolve a mistake across 2 separate days',
        unlocked: mistakesEnriched.some((m) => m.status === 'closed'),
      },
      {
        id: 'badge-scholar-xp',
        title: 'Board Scholar',
        description: 'Earn 650+ XP across chapters, quizzes & focus sessions',
        unlocked: totalXp >= 650,
      },
    ];

    const gamification = {
      ...levelInfo,
      todayXp,
      dailyXpGoal: 120,
      streakDays,
      longestStreak,
      lastStudyDate,
      streakFreezes,
      streakAtRiskToday,
      focusMinutesTotal,
      focusSessionsCompleted: completedFocusRows.length,
      earnedBadges,
      recentXpEvents: xpEventRows.map((x) => ({
        id: String(x.id),
        source: String(x.source),
        title: String(x.title),
        xp: Number(x.xp),
        chapterId: x.chapter_id ? String(x.chapter_id) : null,
        createdAt: String(x.created_at),
      })),
    };

    const competition = this.getCompetitionAndLeaderboard(
      userId,
      String(profile.nickname),
      String(profile.avatar_color),
      Number(profile.leaderboard_opt_in ?? 1) === 1,
      chapterSnapshots,
      tasks,
      totalXp,
      streakDays,
      focusMinutesTotal
    );

    return {
      today,
      user: {
        id: userRow.id,
        email: userRow.email,
        role: userRow.role,
        createdAt: userRow.created_at,
      },
      profile: {
        nickname: String(profile.nickname),
        avatarColor: String(profile.avatar_color),
        classLevel: String(profile.class_level),
        boardCode: String(profile.board_code),
        timezone: String(profile.timezone),
        age: Number(profile.age),
        school: String(profile.school ?? ''),
        mathVariant: String(profile.math_variant),
        englishCourse: String(profile.english_course),
        bengaliCourse: String(profile.bengali_course),
        onboardingCompleted: Number(profile.onboarding_completed) === 1,
        leaderboardOptIn: Number(profile.leaderboard_opt_in ?? 1) === 1,
      },
      consent: consent
        ? {
            guardianEmail: String(consent.guardian_email),
            noticeVersion: String(consent.notice_version),
            consentedAt: String(consent.consented_at),
            withdrawnAt: consent.withdrawn_at ? String(consent.withdrawn_at) : null,
          }
        : null,
      preferences: {
        dailyDigestEnabled: Number(preferences.daily_digest_enabled) === 1,
        examRemindersEnabled: Number(preferences.exam_reminders_enabled) === 1,
        revisionRemindersEnabled: Number(preferences.revision_reminders_enabled) === 1,
        quietHoursStart: String(preferences.quiet_hours_start),
        quietHoursEnd: String(preferences.quiet_hours_end),
      },
      curriculumVersion: curriculum.version,
      selectedSubjectIds,
      availableSubjects,
      subjects: subjectsForUser,
      exams: exams.map((e) => ({
        id: e.id,
        subjectId: e.subject_id,
        subjectName: e.subject_name,
        examDate: e.exam_date,
        targetScore: e.target_score,
        isSampleSeeded: Number(e.is_sample_seeded) === 1,
        sourceNote: e.source_note,
        daysLeft: diffDaysDateString(today, e.exam_date),
      })),
      availability: availability.map((a) => ({
        dayOfWeek: a.dayOfWeek,
        freeMinutes: a.freeMinutes,
        isLightHalfDay: a.isLightHalfDay === 1,
      })),
      chapters: chapterSnapshots,
      syllabusProgress,
      subjectReadiness,
      tasks: tasks.map((t) => ({
        id: String(t.id),
        date: String(t.plan_date),
        subjectId: String(t.subject_id),
        subjectName: String(t.subject_name),
        chapterId: t.chapter_id ? String(t.chapter_id) : null,
        chapterTitle: String(t.chapter_title),
        title: String(t.title),
        category: String(t.category),
        priorityClass: String(t.priority_class),
        plannedMinutes: Number(t.planned_minutes),
        actualMinutes: Number(t.actual_minutes),
        priorityScore: Number(t.priority_score),
        status: String(t.status) as TaskStatus,
        difficulty: String(t.difficulty) as Difficulty,
        isPinned: Number(t.is_pinned) === 1,
        isFixed: Number(t.is_fixed) === 1,
        moveCount: Number(t.move_count),
        needsStudentChoice: Number(t.needs_student_choice) === 1,
        reasonCode: String(t.reason_code),
        reasonText: String(t.reason_text),
        notes: t.notes ? String(t.notes) : '',
        completedAt: t.completed_at ? String(t.completed_at) : null,
      })),
      latestPlanSummary: latestPlanRun
        ? {
            runAt: String(latestPlanRun.run_at),
            engineVersion: String(latestPlanRun.engine_version),
            shortfallMinutes: Number(latestPlanRun.shortfall_minutes),
            calmNotice: latestPlanRun.calm_notice ? String(latestPlanRun.calm_notice) : null,
            ...JSON.parse(String(latestPlanRun.summary_json)),
          }
        : null,
      recentChanges: recentChanges.map((c) => ({
        id: String(c.id),
        taskId: String(c.task_id),
        taskTitle: String(c.task_title),
        fromDate: c.from_date ? String(c.from_date) : null,
        toDate: String(c.to_date),
        reasonCode: String(c.reason_code),
        reasonText: String(c.reason_text),
        changedAt: String(c.changed_at),
      })),
      mistakes: mistakesEnriched,
      recurringMistakeFlags: recurringFlags,
      paperScores: paperScores.map((p) => ({
        id: String(p.id),
        subjectId: String(p.subject_id),
        subjectName: String(p.subject_name),
        title: String(p.title),
        sourceLabel: String(p.source_label),
        testDate: String(p.test_date),
        durationMinutes: Number(p.duration_minutes),
        marksScored: Number(p.marks_scored),
        maxMarks: Number(p.max_marks),
        pendingWrittenMarks: Number(p.pending_written_marks),
        chapterSplits: JSON.parse(String(p.chapter_splits_json)),
        notes: p.notes ? String(p.notes) : '',
      })),
      finalPrepChecklist: checklistRows.map((c) => ({
        id: String(c.id),
        subjectId: String(c.subject_id),
        itemKey: String(c.item_key),
        label: String(c.label),
        completed: Number(c.completed) === 1,
      })),
      studyGoals: studyGoalRows.map((g) => ({
        id: String(g.id),
        subjectId: g.subject_id ? String(g.subject_id) : null,
        chapterId: g.chapter_id ? String(g.chapter_id) : null,
        title: String(g.title),
        targetHours: Number(g.target_hours),
        completedHours: Number(g.completed_hours),
        dueDate: String(g.due_date),
        priority: String(g.priority ?? 'normal') === 'high' ? ('high' as const) : ('normal' as const),
        status: String(g.status) as 'active' | 'completed',
        createdAt: String(g.created_at),
      })),
      gamification,
      activeFocusSession: activeFocusRow
        ? {
            id: String(activeFocusRow.id),
            subjectId: String(activeFocusRow.subject_id),
            subjectName: String(activeFocusRow.subject_name),
            chapterId: String(activeFocusRow.chapter_id),
            chapterTitle: String(activeFocusRow.chapter_title),
            title: String(activeFocusRow.title),
            mode: (activeFocusRow.mode === 'pomodoro' || activeFocusRow.mode === 'sprint'
              ? activeFocusRow.mode
              : 'deep') as 'deep' | 'pomodoro' | 'sprint',
            targetMinutes: Number(activeFocusRow.target_minutes),
            actualMinutes: Number(activeFocusRow.actual_minutes),
            status: String(activeFocusRow.status) as 'active' | 'completed' | 'aborted',
            startedAt: String(activeFocusRow.started_at),
            pausedAt: activeFocusRow.paused_at ? String(activeFocusRow.paused_at) : null,
            pausedSeconds: Number(activeFocusRow.paused_seconds ?? 0),
            distractionCount: Number(activeFocusRow.distraction_count ?? 0),
            endedAt: activeFocusRow.ended_at ? String(activeFocusRow.ended_at) : null,
          }
        : null,
      focusHistory: focusRows.map((f) => ({
        id: String(f.id),
        subjectId: String(f.subject_id),
        subjectName: String(f.subject_name),
        chapterId: String(f.chapter_id),
        chapterTitle: String(f.chapter_title),
        title: String(f.title),
        mode: (f.mode === 'pomodoro' || f.mode === 'sprint'
          ? f.mode
          : 'deep') as 'deep' | 'pomodoro' | 'sprint',
        targetMinutes: Number(f.target_minutes),
        actualMinutes: Number(f.actual_minutes),
        status: String(f.status) as 'active' | 'completed' | 'aborted',
        startedAt: String(f.started_at),
        pausedAt: f.paused_at ? String(f.paused_at) : null,
        pausedSeconds: Number(f.paused_seconds ?? 0),
        distractionCount: Number(f.distraction_count ?? 0),
        endedAt: f.ended_at ? String(f.ended_at) : null,
      })),
      competition,
      notifications: notifications.map((n) => ({
        id: String(n.id),
        type: String(n.type),
        title: String(n.title),
        body: String(n.body),
        isRead: Number(n.is_read) === 1,
        createdAt: String(n.created_at),
      })),
      activeTimer: activeTimer
        ? {
            sessionId: String(activeTimer.id),
            taskId: String(activeTimer.task_id),
            startedAt: String(activeTimer.started_at),
          }
        : null,
    };
  }

  public replanForUser(
    userId: string,
    opts: { preserveToday?: boolean; missedDaysCount?: number; extraTodayMinutes?: number; lowerTargets?: boolean } = {}
  ) {
    const today = getTodayDateInIst();
    const nowIso = new Date().toISOString();
    const bundle = this.getUserDashboardBundle(userId);

    const weekDates = buildWeekDates(today, 7);
    const examDatesBySubject: Record<string, string> = {};
    for (const ex of bundle.exams) {
      examDatesBySubject[ex.subjectId] = ex.examDate;
    }

    const availMap = new Map(bundle.availability.map((a) => [a.dayOfWeek, a]));
    const days: AvailabilityDayRule[] = weekDates.map((dateStr, idx) => {
      const [y, m, d] = dateStr.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const rule = availMap.get(dow);
      const extra = idx === 0 && opts.extraTodayMinutes ? opts.extraTodayMinutes : 0;
      return {
        date: dateStr,
        freeMinutes: (rule?.freeMinutes ?? 120) + extra,
        isLightHalfDay: rule?.isLightHalfDay ?? dow === 0,
        hasExam: bundle.exams.some((e) => e.examDate === dateStr),
      };
    });

    // Count missed past tasks if not explicitly passed
    const missedPastTasks = bundle.tasks.filter(
      (t) => t.date < today && (t.status === 'planned' || t.status === 'in_progress')
    );
    const missedDaysCount =
      opts.missedDaysCount ?? new Set(missedPastTasks.map((t) => t.date)).size;

    const lockedTasks: PlannedTaskOutput[] = bundle.tasks
      .filter(
        (t) =>
          t.status === 'done' ||
          t.status === 'partly_done' ||
          (opts.preserveToday !== false && t.date === today && t.status !== 'skipped' && t.status !== 'moved')
      )
      .map((t) => ({
        id: t.id,
        date: t.date,
        subjectId: t.subjectId,
        subjectName: t.subjectName,
        chapterId: t.chapterId,
        chapterTitle: t.chapterTitle,
        title: t.title,
        category: t.category as PlannedTaskOutput['category'],
        priorityClass: t.priorityClass as PlannedTaskOutput['priorityClass'],
        plannedMinutes: t.plannedMinutes,
        priorityScore: t.priorityScore,
        status: t.status,
        isPinned: t.isPinned,
        isFixed: t.isFixed,
        moveCount: t.moveCount,
        needsStudentChoice: t.needsStudentChoice,
        wasSplit: false,
        reasonCode: t.reasonCode as PlannedTaskOutput['reasonCode'],
        reasonText: t.reasonText,
        engineVersion: ENGINE_VERSION,
      }));

    // Build candidate pool from:
    // 1. Pinned future tasks & missed tasks returned to pool
    // 2. Repair chapters & due revisions
    // 3. Top priority unmastered chapters
    const candidates: PlannerCandidateItem[] = [];
    const seenChapterAction = new Set<string>();

    for (const t of bundle.tasks) {
      if (lockedTasks.some((l) => l.id === t.id)) continue;
      if (t.status === 'skipped' || t.date < today || t.isPinned || t.isFixed) {
        const ch = bundle.chapters.find((c) => c.chapterId === t.chapterId);
        const daysLeft = examDatesBySubject[t.subjectId]
          ? diffDaysDateString(today, examDatesBySubject[t.subjectId])
          : 60;
        candidates.push({
          id: t.id,
          existingTaskId: t.id,
          subjectId: t.subjectId,
          subjectName: t.subjectName,
          chapterId: t.chapterId,
          chapterTitle: t.chapterTitle,
          title: t.title,
          category: t.category as PlannerCandidateItem['category'],
          priorityClass: t.priorityClass as PlannerCandidateItem['priorityClass'],
          plannedMinutes: opts.lowerTargets ? Math.min(25, t.plannedMinutes) : t.plannedMinutes,
          chapterMasteryScore: ch?.mastery.score ?? 40,
          marksWeight: (ch?.marksWeight ?? 5) / 25,
          daysUntilExam: Math.max(1, daysLeft),
          overdueDays: t.date < today ? diffDaysDateString(t.date, today) : 0,
          isPinned: t.isPinned,
          isFixed: t.isFixed,
          fixedDate: t.isPinned || t.isFixed ? t.date : undefined,
          status: t.date < today ? 'skipped' : t.status,
          moveCount: t.moveCount,
        });
        if (t.chapterId) seenChapterAction.add(`${t.chapterId}:${t.category}`);
      }
    }

    // Add repair & due revisions & next logical study blocks
    const sortedChapters = [...bundle.chapters].sort((a, b) => {
      if (a.repairFlag !== b.repairFlag) return a.repairFlag ? -1 : 1;
      if (a.revision.isDue !== b.revision.isDue) return a.revision.isDue ? -1 : 1;
      return b.marksWeight - a.marksWeight;
    });

    for (const ch of sortedChapters) {
      if (ch.assessmentScope === 'school_assessed_only') continue;
      const daysLeft = examDatesBySubject[ch.subjectId]
        ? diffDaysDateString(today, examDatesBySubject[ch.subjectId])
        : 60;
      if (daysLeft <= 0) continue;

      if (ch.repairFlag && !seenChapterAction.has(`${ch.chapterId}:repair`)) {
        candidates.push({
          id: `cand-repair-${ch.chapterId}`,
          subjectId: ch.subjectId,
          subjectName: ch.subjectName,
          chapterId: ch.chapterId,
          chapterTitle: ch.title,
          title: `Repair focus: ${ch.title}`,
          category: 'repair',
          priorityClass: 'critical',
          plannedMinutes: opts.lowerTargets ? 25 : 35,
          chapterMasteryScore: ch.mastery.score,
          marksWeight: ch.marksWeight / 25,
          daysUntilExam: daysLeft,
          overdueDays: 2,
        });
        seenChapterAction.add(`${ch.chapterId}:repair`);
      } else if (ch.revision.isDue && !seenChapterAction.has(`${ch.chapterId}:revision`)) {
        candidates.push({
          id: `cand-rev-${ch.chapterId}`,
          subjectId: ch.subjectId,
          subjectName: ch.subjectName,
          chapterId: ch.chapterId,
          chapterTitle: ch.title,
          title: `Spaced recall: ${ch.title}`,
          category: 'revision',
          priorityClass: 'due_revision',
          plannedMinutes: opts.lowerTargets ? 25 : 30,
          chapterMasteryScore: ch.mastery.score,
          marksWeight: ch.marksWeight / 25,
          daysUntilExam: daysLeft,
          overdueDays: Math.max(0, diffDaysDateString(ch.revision.nextDueDate, today)),
        });
        seenChapterAction.add(`${ch.chapterId}:revision`);
      } else if (ch.state !== 'mastered' && candidates.length < 14) {
        const category: PlannerCandidateItem['category'] =
          ch.state === 'not_started'
            ? 'learn'
            : ch.state === 'learning'
              ? 'concept_check'
              : ch.state === 'practising'
                ? 'practice'
                : 'chapter_test';
        if (!seenChapterAction.has(`${ch.chapterId}:${category}`)) {
          candidates.push({
            id: `cand-${category}-${ch.chapterId}`,
            subjectId: ch.subjectId,
            subjectName: ch.subjectName,
            chapterId: ch.chapterId,
            chapterTitle: ch.title,
            title:
              category === 'learn'
                ? `Learn core concepts: ${ch.title}`
                : category === 'concept_check'
                  ? `Concept check: ${ch.title}`
                  : category === 'practice'
                    ? `Practice PYQs & problems: ${ch.title}`
                    : `Timed chapter test: ${ch.title}`,
            category,
            priorityClass: ch.state === 'learning' || ch.state === 'practising' ? 'flexible' : 'optional',
            plannedMinutes: opts.lowerTargets ? 25 : 40,
            chapterMasteryScore: ch.mastery.score,
            marksWeight: ch.marksWeight / 25,
            daysUntilExam: daysLeft,
            overdueDays: 0,
          });
          seenChapterAction.add(`${ch.chapterId}:${category}`);
        }
      }
    }

    const plan = generateStudyPlan({
      todayDate: today,
      nowIso,
      days,
      examDatesBySubject,
      completedOrLockedTasks: lockedTasks,
      candidates,
      missedDaysCount,
      preserveToday: opts.preserveToday ?? true,
    });

    this.db.exec('BEGIN');
    try {
      // Remove unlocked/uncompleted planned tasks in the horizon before inserting new plan
      const keepIds = new Set(lockedTasks.map((t) => t.id));
      const existingTasks = this.db
        .prepare('SELECT id FROM study_tasks WHERE user_id = ?')
        .all(userId) as Array<{ id: string }>;
      for (const row of existingTasks) {
        if (!keepIds.has(row.id)) {
          this.db.prepare('DELETE FROM study_tasks WHERE id = ? AND user_id = ?').run(row.id, userId);
        }
      }

      const insertStmt = this.db.prepare(
        `INSERT OR REPLACE INTO study_tasks
          (id, user_id, plan_date, subject_id, subject_name, chapter_id, chapter_title, title, category,
           priority_class, planned_minutes, actual_minutes, priority_score, status, difficulty, is_pinned,
           is_fixed, move_count, needs_student_choice, reason_code, reason_text, engine_version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'medium', ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const t of plan.tasks) {
        if (keepIds.has(t.id)) continue;
        insertStmt.run(
          t.id,
          userId,
          t.date,
          t.subjectId,
          t.subjectName,
          t.chapterId,
          t.chapterTitle,
          t.title,
          t.category,
          t.priorityClass,
          t.plannedMinutes,
          t.priorityScore,
          t.status,
          t.isPinned ? 1 : 0,
          t.isFixed ? 1 : 0,
          t.moveCount,
          t.needsStudentChoice ? 1 : 0,
          t.reasonCode,
          t.reasonText,
          plan.engineVersion,
          nowIso
        );
      }

      for (const chg of plan.planChanges) {
        this.db
          .prepare(
            `INSERT INTO task_changes (id, user_id, task_id, task_title, from_date, to_date, reason_code, reason_text, changed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            chg.taskId,
            chg.taskTitle,
            chg.fromDate,
            chg.toDate,
            chg.reasonCode,
            chg.reasonText,
            nowIso
          );
      }

      this.db
        .prepare(
          `INSERT INTO plan_runs (id, user_id, run_at, engine_version, shortfall_minutes, calm_notice, summary_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          nowIso,
          plan.engineVersion,
          plan.shortfallMinutes,
          plan.calmMissedDayNotice,
          JSON.stringify({
            shortfallHours: plan.shortfallHours,
            shortfallChoices: plan.shortfallChoices,
            unscheduledCount: plan.unscheduled.length,
            daySummaries: plan.daySummaries,
          })
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return plan;
  }

  public updateTaskStatus(
    userId: string,
    taskId: string,
    input: {
      status?: TaskStatus;
      actualMinutes?: number;
      difficulty?: Difficulty;
      notes?: string;
      isPinned?: boolean;
      moveToDate?: string;
    }
  ): boolean {
    const row = this.db
      .prepare('SELECT * FROM study_tasks WHERE id = ? AND user_id = ?')
      .get(taskId, userId) as Record<string, unknown> | undefined;
    if (!row) return false;

    const nowIso = new Date().toISOString();
    const nextStatus = input.status ?? (String(row.status) as TaskStatus);
    const nextDate = input.moveToDate ?? String(row.plan_date);
    const wasMoved = input.moveToDate && input.moveToDate !== String(row.plan_date);
    const nextMoveCount = wasMoved ? Number(row.move_count) + 1 : Number(row.move_count);
    const nextPinned = input.isPinned !== undefined ? (input.isPinned ? 1 : 0) : Number(row.is_pinned);
    const completedAt =
      nextStatus === 'done' || nextStatus === 'partly_done' ? nowIso : row.completed_at;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `UPDATE study_tasks SET
            status = ?,
            plan_date = ?,
            actual_minutes = ?,
            difficulty = ?,
            notes = ?,
            is_pinned = ?,
            move_count = ?,
            needs_student_choice = ?,
            reason_code = ?,
            reason_text = ?,
            completed_at = ?,
            updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .run(
          nextStatus,
          nextDate,
          input.actualMinutes ?? Number(row.actual_minutes),
          input.difficulty ?? String(row.difficulty),
          input.notes !== undefined ? input.notes : row.notes ? String(row.notes) : null,
          nextPinned,
          nextMoveCount,
          nextMoveCount >= 2 ? 1 : 0,
          wasMoved ? 'PINNED_BY_STUDENT' : String(row.reason_code),
          wasMoved ? `Moved to ${nextDate} by you.` : String(row.reason_text),
          completedAt ? String(completedAt) : null,
          nowIso,
          taskId,
          userId
        );

      // Stop active timer for this task if finished
      if (nextStatus === 'done' || nextStatus === 'partly_done' || nextStatus === 'skipped') {
        this.db
          .prepare('UPDATE study_sessions SET ended_at = ? WHERE user_id = ? AND task_id = ? AND ended_at IS NULL')
          .run(nowIso, userId, taskId);
      }

      // If starting or completing a chapter task, ensure chapter transitions out of not_started
      if (row.chapter_id && (nextStatus === 'in_progress' || nextStatus === 'done' || nextStatus === 'partly_done')) {
        const chId = String(row.chapter_id);
        const prog = this.db
          .prepare('SELECT * FROM chapter_progress WHERE user_id = ? AND chapter_id = ?')
          .get(userId, chId) as Record<string, unknown> | undefined;
        if (prog && String(prog.state) === 'not_started') {
          this.db
            .prepare(
              `UPDATE chapter_progress SET state = 'learning', learning_started_at = COALESCE(learning_started_at, ?), updated_at = ?
               WHERE user_id = ? AND chapter_id = ?`
            )
            .run(nowIso, nowIso, userId, chId);
        }
      }

      if (wasMoved) {
        this.db
          .prepare(
            `INSERT INTO task_changes (id, user_id, task_id, task_title, from_date, to_date, reason_code, reason_text, changed_at)
             VALUES (?, ?, ?, ?, ?, ?, 'PINNED_BY_STUDENT', ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            taskId,
            String(row.title),
            String(row.plan_date),
            nextDate,
            `Moved to ${nextDate} by you.`,
            nowIso
          );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (nextStatus === 'skipped') {
      this.replanForUser(userId, { preserveToday: true });
    }
    if (
      (nextStatus === 'done' || nextStatus === 'partly_done') &&
      String(row.status) !== 'done'
    ) {
      const bonus = input.difficulty === 'hard' ? XP_REWARDS.hard_task_bonus : 0;
      this.awardXpAndUpdateStreak(
        userId,
        'foundation_done',
        `Completed task: ${String(row.title)}`,
        row.chapter_id ? String(row.chapter_id) : null,
        bonus
      );
    }
    return true;
  }

  public startOrStopTimer(userId: string, taskId: string, action: 'start' | 'stop', elapsedSeconds = 0) {
    const task = this.db
      .prepare('SELECT id, chapter_id FROM study_tasks WHERE id = ? AND user_id = ?')
      .get(taskId, userId) as { id: string; chapter_id: string | null } | undefined;
    if (!task) return null;

    const nowIso = new Date().toISOString();
    if (action === 'start') {
      this.db
        .prepare('UPDATE study_sessions SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL')
        .run(nowIso, userId);
      const sessionId = crypto.randomUUID();
      this.db
        .prepare('INSERT INTO study_sessions (id, user_id, task_id, started_at) VALUES (?, ?, ?, ?)')
        .run(sessionId, userId, taskId, nowIso);
      this.updateTaskStatus(userId, taskId, { status: 'in_progress' });
      return { sessionId, taskId, startedAt: nowIso };
    } else {
      this.db
        .prepare(
          'UPDATE study_sessions SET ended_at = ?, duration_seconds = ? WHERE user_id = ? AND task_id = ? AND ended_at IS NULL'
        )
        .run(nowIso, elapsedSeconds, userId, taskId);
      const mins = Math.max(1, Math.round(elapsedSeconds / 60));
      this.db
        .prepare('UPDATE study_tasks SET actual_minutes = actual_minutes + ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(mins, nowIso, taskId, userId);
      if (task.chapter_id) {
        this.db
          .prepare(
            `UPDATE chapter_progress SET studied_minutes = COALESCE(studied_minutes, 0) + ?, updated_at = ?
             WHERE user_id = ? AND chapter_id = ?`
          )
          .run(mins, nowIso, userId, task.chapter_id);
      }
      return { stopped: true, addedMinutes: mins };
    }
  }

  public addManualTask(
    userId: string,
    input: {
      date: string;
      subjectId: string;
      chapterId: string | null;
      title: string;
      category: string;
      plannedMinutes: number;
      isPinned: boolean;
    }
  ) {
    const subject = this.db
      .prepare('SELECT id, name FROM subjects WHERE id = ?')
      .get(input.subjectId) as { id: string; name: string } | undefined;
    if (!subject) throw new Error('Invalid subject');
    const chapter = input.chapterId
      ? (this.db
          .prepare('SELECT id, title FROM chapters WHERE id = ?')
          .get(input.chapterId) as { id: string; title: string } | undefined)
      : undefined;

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO study_tasks
          (id, user_id, plan_date, subject_id, subject_name, chapter_id, chapter_title, title, category,
           priority_class, planned_minutes, priority_score, status, is_pinned, is_fixed, reason_code, reason_text, engine_version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'flexible', ?, 0.75, 'planned', ?, 0, 'PINNED_BY_STUDENT', ?, ?, ?)`
      )
      .run(
        id,
        userId,
        input.date,
        subject.id,
        subject.name,
        chapter?.id ?? null,
        chapter?.title ?? subject.name,
        input.title,
        input.category,
        input.plannedMinutes,
        input.isPinned ? 1 : 0,
        input.isPinned ? `Pinned to ${input.date} by you.` : `Added to ${input.date} by you.`,
        ENGINE_VERSION,
        nowIso
      );
    return id;
  }

  public shuffleTodayTasks(userId: string): { shuffledCount: number; message: string } {
    const today = getTodayDateInIst();
    const nowIso = new Date().toISOString();
    const bundle = this.getUserDashboardBundle(userId);
    const pendingToday = bundle.tasks.filter(
      (t) => t.date === today && (t.status === 'planned' || t.status === 'in_progress') && !t.isPinned
    );

    if (pendingToday.length === 0) {
      return { shuffledCount: 0, message: 'No unpinned pending tasks for today to shuffle.' };
    }

    const activeChapters = bundle.chapters.filter(
      (c) => c.assessmentScope === 'board_examined' && c.state !== 'mastered'
    );
    if (activeChapters.length === 0) {
      return { shuffledCount: 0, message: 'All active board chapters are already mastered.' };
    }

    const usedTodayIds = new Set(bundle.tasks.filter((t) => t.date === today).map((t) => t.chapterId).filter(Boolean));
    const freshPool = activeChapters.filter((c) => !usedTodayIds.has(c.chapterId));
    const pool = freshPool.length >= pendingToday.length ? freshPool : activeChapters;

    // Shuffle pool using Fisher-Yates
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    let updatedCount = 0;
    this.db.exec('BEGIN');
    try {
      pendingToday.forEach((task, idx) => {
        const candidate = shuffled[idx % shuffled.length];
        if (!candidate) return;
        const category =
          candidate.repairFlag
            ? 'repair'
            : candidate.revision.isDue
              ? 'revision'
              : candidate.state === 'not_started'
                ? 'learn'
                : candidate.state === 'learning'
                  ? 'concept_check'
                  : 'practice';
        const verb =
          category === 'repair'
            ? 'Repair focus'
            : category === 'revision'
              ? 'Spaced recall'
              : category === 'learn'
                ? 'Learn core concepts'
                : category === 'concept_check'
                  ? 'Concept check'
                  : 'Practice PYQs & problems';
        const nextTitle = `${verb}: ${candidate.title}`;

        this.db
          .prepare(
            `UPDATE study_tasks SET
              subject_id = ?,
              subject_name = ?,
              chapter_id = ?,
              chapter_title = ?,
              title = ?,
              category = ?,
              reason_code = 'SHUFFLED_BY_STUDENT',
              reason_text = 'Shuffled for fresh subject variety today.',
              priority_score = ?,
              updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(
            candidate.subjectId,
            candidate.subjectName,
            candidate.chapterId,
            candidate.title,
            nextTitle,
            category,
            Number((0.9 - idx * 0.05).toFixed(2)),
            nowIso,
            task.id,
            userId
          );

        this.db
          .prepare(
            `INSERT INTO task_changes (id, user_id, task_id, task_title, from_date, to_date, reason_code, reason_text, changed_at)
             VALUES (?, ?, ?, ?, ?, ?, 'SHUFFLED_BY_STUDENT', ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            task.id,
            nextTitle,
            today,
            today,
            `Swapped "${task.title}" with "${nextTitle}".`,
            nowIso
          );
        updatedCount += 1;
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      shuffledCount: updatedCount,
      message: `Shuffled ${updatedCount} pending task${updatedCount === 1 ? '' : 's'} for today.`,
    };
  }

  public replaceOrEditTask(
    userId: string,
    taskId: string,
    patch: {
      subjectId?: string;
      chapterId?: string | null;
      title?: string;
      category?: string;
      plannedMinutes?: number;
      date?: string;
    }
  ): boolean {
    const existing = this.db
      .prepare('SELECT * FROM study_tasks WHERE id = ? AND user_id = ?')
      .get(taskId, userId) as Record<string, unknown> | undefined;
    if (!existing) return false;

    const nextSubjectId = patch.subjectId ?? String(existing.subject_id);
    const subj = this.db
      .prepare('SELECT id, name FROM subjects WHERE id = ?')
      .get(nextSubjectId) as { id: string; name: string } | undefined;
    if (!subj) throw new Error('Invalid subject');

    const nextChapterId =
      patch.chapterId !== undefined
        ? patch.chapterId
        : existing.chapter_id
          ? String(existing.chapter_id)
          : null;
    const ch = nextChapterId
      ? (this.db.prepare('SELECT id, title FROM chapters WHERE id = ?').get(nextChapterId) as
          | { id: string; title: string }
          | undefined)
      : undefined;

    const nextTitle = patch.title?.trim() || String(existing.title);
    const nextCategory = patch.category ?? String(existing.category);
    const nextMinutes =
      patch.plannedMinutes !== undefined
        ? Math.max(10, Math.min(180, Math.round(patch.plannedMinutes)))
        : Number(existing.planned_minutes);
    const nextDate = patch.date ?? String(existing.plan_date);
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE study_tasks SET
          plan_date = ?,
          subject_id = ?,
          subject_name = ?,
          chapter_id = ?,
          chapter_title = ?,
          title = ?,
          category = ?,
          planned_minutes = ?,
          is_pinned = 1,
          reason_code = 'PINNED_BY_STUDENT',
          reason_text = 'Customised and pinned by you.',
          updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(
        nextDate,
        subj.id,
        subj.name,
        ch?.id ?? null,
        ch?.title ?? subj.name,
        nextTitle,
        nextCategory,
        nextMinutes,
        nowIso,
        taskId,
        userId
      );

    return true;
  }

  public deleteTask(userId: string, taskId: string): boolean {
    const nowIso = new Date().toISOString();
    this.db
      .prepare('UPDATE study_sessions SET ended_at = ? WHERE user_id = ? AND task_id = ? AND ended_at IS NULL')
      .run(nowIso, userId, taskId);
    const res = this.db
      .prepare('DELETE FROM study_tasks WHERE id = ? AND user_id = ?')
      .run(taskId, userId);
    return res.changes > 0;
  }

  public logChapterPracticeOrCheck(
    userId: string,
    input: {
      chapterId: string;
      eventType: 'concept_check' | 'question_accuracy' | 'chapter_test';
      totalItems: number;
      correctItems: number;
      includesPyq: boolean;
      textbookDone?: boolean;
      difficulty?: Difficulty;
      notes?: string;
    }
  ) {
    const ch = this.db
      .prepare('SELECT id, subject_id FROM chapters WHERE id = ?')
      .get(input.chapterId) as { id: string; subject_id: string } | undefined;
    if (!ch) throw new Error('Chapter not found');

    const nowIso = new Date().toISOString();
    const score = input.totalItems > 0 ? Math.min(1, Math.max(0, input.correctItems / input.totalItems)) : 0;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO evidence_events
            (id, user_id, chapter_id, type, score, count, is_self_reported, includes_pyq, on_time, notes, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          input.chapterId,
          input.eventType,
          score,
          input.totalItems,
          input.includesPyq ? 1 : 0,
          input.notes ?? null,
          nowIso
        );

      const prog = this.db
        .prepare('SELECT * FROM chapter_progress WHERE user_id = ? AND chapter_id = ?')
        .get(userId, input.chapterId) as Record<string, unknown>;

      const nextTextbook = input.textbookDone !== undefined ? (input.textbookDone ? 1 : 0) : Number(prog.textbook_done);
      const nextConcept = input.eventType === 'concept_check' ? score : prog.last_concept_check_score;
      const nextTest = input.eventType === 'chapter_test' ? score : prog.last_test_score;
      const nextTestAt = input.eventType === 'chapter_test' ? nowIso : prog.last_test_at;
      const nextQuestions =
        Number(prog.total_questions_practised) +
        (input.eventType === 'question_accuracy' ? input.totalItems : 0);
      const nextPyq =
        Number(prog.pyq_questions_practised) +
        (input.eventType === 'question_accuracy' && input.includesPyq ? input.totalItems : 0);

      this.db
        .prepare(
          `UPDATE chapter_progress SET
            state = CASE WHEN state = 'not_started' THEN 'learning' ELSE state END,
            learning_started_at = COALESCE(learning_started_at, ?),
            textbook_done = ?,
            last_concept_check_score = ?,
            last_test_score = ?,
            last_test_at = ?,
            total_questions_practised = ?,
            pyq_questions_practised = ?,
            difficulty = COALESCE(?, difficulty),
            updated_at = ?
           WHERE user_id = ? AND chapter_id = ?`
        )
        .run(
          nowIso,
          nextTextbook,
          nextConcept !== null && nextConcept !== undefined ? Number(nextConcept) : null,
          nextTest !== null && nextTest !== undefined ? Number(nextTest) : null,
          nextTestAt ? String(nextTestAt) : null,
          nextQuestions,
          nextPyq,
          input.difficulty ?? null,
          nowIso,
          userId,
          input.chapterId
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    // Sync evaluated state back to chapter_progress
    const updated = this.getUserDashboardBundle(userId).chapters.find(
      (c) => c.chapterId === input.chapterId
    );
    if (updated) {
      this.db
        .prepare('UPDATE chapter_progress SET state = ?, repair_flag = ? WHERE user_id = ? AND chapter_id = ?')
        .run(updated.state, updated.repairFlag ? 1 : 0, userId, input.chapterId);
      const xpSource: XpSource =
        input.eventType === 'concept_check'
          ? 'concept_check'
          : input.eventType === 'chapter_test'
            ? 'chapter_test'
            : 'practice_drill';
      this.awardXpAndUpdateStreak(
        userId,
        xpSource,
        `${updated.title}: ${input.correctItems}/${input.totalItems} ${input.eventType.replace('_', ' ')}`,
        input.chapterId
      );
    }
    return updated;
  }

  public submitRevision(
    userId: string,
    input: { chapterId: string; recallPercent: number; difficulty: Difficulty; isEarly: boolean }
  ) {
    const today = getTodayDateInIst();
    const nowIso = new Date().toISOString();

    const rev = this.db
      .prepare('SELECT * FROM revision_states WHERE user_id = ? AND chapter_id = ?')
      .get(userId, input.chapterId) as Record<string, unknown> | undefined;
    const ch = this.db
      .prepare('SELECT id, subject_id FROM chapters WHERE id = ?')
      .get(input.chapterId) as { id: string; subject_id: string } | undefined;
    if (!rev || !ch) throw new Error('Revision state not found');

    const exam = this.db
      .prepare('SELECT exam_date FROM exams WHERE user_id = ? AND subject_id = ?')
      .get(userId, ch.subject_id) as { exam_date: string } | undefined;

    const daysUntilExam = exam ? Math.max(1, diffDaysDateString(today, exam.exam_date)) : 60;
    const onTime = today <= String(rev.next_due_date);

    const result = computeNextRevision({
      currentStep: Number(rev.current_step),
      previousIntervalDays: Number(rev.interval_days),
      recallPercent: input.recallPercent,
      difficulty: input.difficulty,
      daysUntilExam,
      lastReviewedDate: today,
      isManualEarly: input.isEarly,
    });

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `UPDATE revision_states SET current_step = ?, interval_days = ?, next_due_date = ?, last_reviewed_date = ?, reserve_final_date = ?
           WHERE user_id = ? AND chapter_id = ?`
        )
        .run(
          result.nextStep,
          result.intervalDays,
          result.nextDueDate,
          today,
          result.reserveFinalWindowDate,
          userId,
          input.chapterId
        );

      this.db
        .prepare(
          `INSERT INTO revision_logs (id, user_id, chapter_id, recall_percent, difficulty, is_early, action, next_due_date, reason, logged_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          input.chapterId,
          input.recallPercent,
          input.difficulty,
          input.isEarly ? 1 : 0,
          result.action,
          result.nextDueDate,
          result.reason,
          nowIso
        );

      this.db
        .prepare(
          `INSERT INTO evidence_events (id, user_id, chapter_id, type, score, count, is_self_reported, on_time, occurred_at)
           VALUES (?, ?, ?, 'recall', ?, 1, 1, ?, ?)`
        )
        .run(crypto.randomUUID(), userId, input.chapterId, input.recallPercent / 100, onTime ? 1 : 0, nowIso);

      this.db
        .prepare(
          `INSERT INTO evidence_events (id, user_id, chapter_id, type, score, count, is_self_reported, on_time, occurred_at)
           VALUES (?, ?, ?, 'revision_on_time', ?, 1, 0, ?, ?)`
        )
        .run(crypto.randomUUID(), userId, input.chapterId, onTime ? 1 : 0, onTime ? 1 : 0, nowIso);

      this.db
        .prepare(
          `UPDATE chapter_progress SET last_recall_score = ?, repair_flag = ?, difficulty = ?, updated_at = ?
           WHERE user_id = ? AND chapter_id = ?`
        )
        .run(
          input.recallPercent / 100,
          result.repairTriggered ? 1 : 0,
          input.difficulty,
          nowIso,
          userId,
          input.chapterId
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (result.repairTriggered) {
      this.replanForUser(userId, { preserveToday: true });
    }
    this.awardXpAndUpdateStreak(
      userId,
      'recall_pass',
      `Spaced recall (${Math.round(input.recallPercent)}%)`,
      input.chapterId
    );
    return result;
  }

  public toggleChapterChecklist(userId: string, chapterId: string, checklistId: string, textbookDone?: boolean) {
    const prog = this.db
      .prepare('SELECT checklist_json, textbook_done, state FROM chapter_progress WHERE user_id = ? AND chapter_id = ?')
      .get(userId, chapterId) as { checklist_json: string; textbook_done: number; state: string } | undefined;
    if (!prog) return null;

    const list = new Set<string>(JSON.parse(prog.checklist_json || '[]'));
    if (list.has(checklistId)) list.delete(checklistId);
    else list.add(checklistId);

    const nowIso = new Date().toISOString();
    const nextTextbook =
      textbookDone !== undefined
        ? textbookDone
          ? 1
          : 0
        : list.has('textbook_concepts')
          ? 1
          : prog.textbook_done;

    this.db
      .prepare(
        `UPDATE chapter_progress SET
          checklist_json = ?,
          textbook_done = ?,
          state = CASE WHEN state = 'not_started' THEN 'learning' ELSE state END,
          learning_started_at = COALESCE(learning_started_at, ?),
          updated_at = ?
         WHERE user_id = ? AND chapter_id = ?`
      )
      .run(JSON.stringify([...list]), nextTextbook, nowIso, nowIso, userId, chapterId);

    return [...list];
  }

  public logMistake(
    userId: string,
    input: {
      subjectId: string;
      chapterId: string;
      category: MistakeCategory;
      promptSummary: string;
      fixNote?: string;
      isUnsolved?: boolean;
      imageDataUrl?: string | null;
    }
  ) {
    const ch = this.db
      .prepare('SELECT title FROM chapters WHERE id = ?')
      .get(input.chapterId) as { title: string } | undefined;
    if (!ch) throw new Error('Chapter not found');

    const isUnsolved = Boolean(input.isUnsolved || input.category === 'unsolved');
    const cleanFixNote =
      input.fixNote?.trim() ||
      (isUnsolved ? 'Not solved yet — review step-by-step with AI Coach or peers.' : 'Review solution rule carefully.');
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO mistakes (id, user_id, subject_id, chapter_id, chapter_title, category, prompt_summary, fix_note, is_unsolved, image_data_url, status, logged_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      )
      .run(
        id,
        userId,
        input.subjectId,
        input.chapterId,
        ch.title,
        isUnsolved && !input.category ? 'unsolved' : input.category,
        input.promptSummary.trim(),
        cleanFixNote,
        isUnsolved ? 1 : 0,
        input.imageDataUrl ?? null,
        nowIso
      );
    return id;
  }

  public logMistakeReattempt(userId: string, mistakeId: string, correct: boolean, note?: string, dateOverride?: string) {
    const m = this.db
      .prepare('SELECT * FROM mistakes WHERE id = ? AND user_id = ?')
      .get(mistakeId, userId) as Record<string, unknown> | undefined;
    if (!m) return null;

    const attemptDate = dateOverride ?? getTodayDateInIst();
    this.db
      .prepare(
        `INSERT INTO mistake_reattempts (id, user_id, mistake_id, attempt_date, correct, note)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(crypto.randomUUID(), userId, mistakeId, attemptDate, correct ? 1 : 0, note ?? null);

    const allReattempts = this.db
      .prepare('SELECT attempt_date as date, correct FROM mistake_reattempts WHERE user_id = ? AND mistake_id = ?')
      .all(userId, mistakeId) as Array<{ date: string; correct: number }>;

    const evalRes = evaluateMistakeStatus({
      id: mistakeId,
      chapterId: String(m.chapter_id),
      category: m.category as MistakeCategory,
      loggedAt: String(m.logged_at),
      status: String(m.status) as 'open' | 'closed',
      reattempts: allReattempts.map((r) => ({ date: r.date, correct: r.correct === 1 })),
    });

    this.db
      .prepare('UPDATE mistakes SET status = ? WHERE id = ? AND user_id = ?')
      .run(evalRes.status, mistakeId, userId);

    if (evalRes.status === 'closed' && String(m.status) !== 'closed') {
      this.awardXpAndUpdateStreak(
        userId,
        'mistake_closed',
        `Closed mistake in ${String(m.chapter_title)}`,
        String(m.chapter_id)
      );
    }

    return evalRes;
  }

  public logPaperScore(
    userId: string,
    input: {
      subjectId: string;
      title: string;
      sourceLabel: string;
      testDate: string;
      durationMinutes: number;
      marksScored: number;
      maxMarks: number;
      pendingWrittenMarks?: number;
      notes?: string;
    }
  ) {
    const subj = this.db
      .prepare('SELECT name FROM subjects WHERE id = ?')
      .get(input.subjectId) as { name: string } | undefined;
    if (!subj) throw new Error('Subject not found');

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO paper_scores
          (id, user_id, subject_id, subject_name, title, source_label, test_date, duration_minutes, marks_scored, max_marks, pending_written_marks, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        userId,
        input.subjectId,
        subj.name,
        input.title,
        input.sourceLabel,
        input.testDate,
        input.durationMinutes,
        input.marksScored,
        input.maxMarks,
        input.pendingWrittenMarks ?? 0,
        input.notes ?? null,
        nowIso
      );
    return id;
  }

  public updateExamsAndAvailability(
    userId: string,
    input: {
      selectedSubjectIds?: string[];
      exams?: Array<{ subjectId: string; examDate: string; targetScore: number }>;
      availability?: Array<{ dayOfWeek: number; freeMinutes: number; isLightHalfDay: boolean }>;
      profile?: {
        nickname?: string;
        avatarColor?: string;
        age?: number;
        classLevel?: string;
        school?: string;
        mathVariant?: string;
        englishCourse?: string;
        bengaliCourse?: string;
        onboardingCompleted?: boolean;
      };
    }
  ) {
    const today = getTodayDateInIst();
    const nowIso = new Date().toISOString();

    if (input.exams) {
      for (const ex of input.exams) {
        if (ex.examDate < today) {
          throw new Error(`Exam date ${ex.examDate} cannot be in the past.`);
        }
      }
    }

    let validSubjectIds: string[] | null = null;
    if (input.selectedSubjectIds && input.selectedSubjectIds.length > 0) {
      const known = new Set(SAMPLE_SUBJECTS.map((s) => s.id));
      const filtered = input.selectedSubjectIds.filter((id) => known.has(id));
      if (filtered.length > 0) {
        validSubjectIds = [...new Set(filtered)];
      }
    }

    this.db.exec('BEGIN');
    try {
      if (validSubjectIds) {
        this.db
          .prepare('UPDATE profiles SET selected_subjects_json = ?, updated_at = ? WHERE user_id = ?')
          .run(JSON.stringify(validSubjectIds), nowIso, userId);
      }

      if (input.exams) {
        for (const ex of input.exams) {
          this.db
            .prepare(
              `UPDATE exams SET exam_date = ?, target_score = ?, is_sample_seeded = 0, source_note = 'Confirmed by student', updated_at = ?
               WHERE user_id = ? AND subject_id = ?`
            )
            .run(ex.examDate, ex.targetScore, nowIso, userId, ex.subjectId);
        }
      }

      if (input.availability) {
        for (const a of input.availability) {
          this.db
            .prepare(
              `INSERT OR REPLACE INTO availability_rules (user_id, day_of_week, free_minutes, is_light_half_day)
               VALUES (?, ?, ?, ?)`
            )
            .run(userId, a.dayOfWeek, Math.max(0, a.freeMinutes), a.isLightHalfDay ? 1 : 0);
        }
      }

      if (input.profile) {
        const p = input.profile;
        const nextAge =
          typeof p.age === 'number' && Number.isFinite(p.age)
            ? Math.max(10, Math.min(25, Math.round(p.age)))
            : null;
        const nextClassLevel =
          typeof p.classLevel === 'string' && p.classLevel.trim().length > 0
            ? p.classLevel.trim().slice(0, 30)
            : null;
        const nextSchool =
          typeof p.school === 'string' ? p.school.trim().slice(0, 120) : null;
        this.db
          .prepare(
            `UPDATE profiles SET
              nickname = COALESCE(?, nickname),
              avatar_color = COALESCE(?, avatar_color),
              age = COALESCE(?, age),
              class_level = COALESCE(?, class_level),
              school = COALESCE(?, school),
              math_variant = COALESCE(?, math_variant),
              english_course = COALESCE(?, english_course),
              bengali_course = COALESCE(?, bengali_course),
              onboarding_completed = COALESCE(?, onboarding_completed),
              updated_at = ?
             WHERE user_id = ?`
          )
          .run(
            p.nickname ? p.nickname.trim().slice(0, 60) : null,
            p.avatarColor ?? null,
            nextAge,
            nextClassLevel,
            nextSchool,
            p.mathVariant ?? null,
            p.englishCourse ?? null,
            p.bengaliCourse ?? null,
            p.onboardingCompleted !== undefined ? (p.onboardingCompleted ? 1 : 0) : null,
            nowIso,
            userId
          );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.replanForUser(userId, { preserveToday: false });
  }

  public updateSelectedSubjects(userId: string, subjectIds: string[]): string[] {
    const known = new Set(SAMPLE_SUBJECTS.map((s) => s.id));
    const filtered = [...new Set(subjectIds.filter((id) => known.has(id)))];
    if (filtered.length === 0) {
      throw new Error('Select at least one CBSE Class 10 subject.');
    }
    const nowIso = new Date().toISOString();
    this.db
      .prepare('UPDATE profiles SET selected_subjects_json = ?, updated_at = ? WHERE user_id = ?')
      .run(JSON.stringify(filtered), nowIso, userId);

    // Ensure progress/revision/exam rows exist for all selected chapters
    const today = getTodayDateInIst();
    const progStmt = this.db.prepare(
      `INSERT OR IGNORE INTO chapter_progress (user_id, chapter_id, state, difficulty, updated_at)
       VALUES (?, ?, 'not_started', 'medium', ?)`
    );
    const revStmt = this.db.prepare(
      `INSERT OR IGNORE INTO revision_states (user_id, chapter_id, current_step, interval_days, next_due_date)
       VALUES (?, ?, 0, 1, ?)`
    );
    for (const subj of SAMPLE_SUBJECTS) {
      if (!filtered.includes(subj.id)) continue;
      const existingExam = this.db
        .prepare('SELECT id FROM exams WHERE user_id = ? AND subject_id = ?')
        .get(userId, subj.id);
      if (!existingExam) {
        this.db
          .prepare(
            `INSERT INTO exams (id, user_id, subject_id, subject_name, exam_date, target_score, is_sample_seeded, source_note, updated_at)
             VALUES (?, ?, ?, ?, ?, 100, 1, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            subj.id,
            subj.name,
            subj.defaultExamDate,
            'Pre-filled sample date — confirm against CBSE 2027 timetable',
            nowIso
          );
      }
      for (const ch of subj.chapters) {
        progStmt.run(userId, ch.id, nowIso);
        revStmt.run(userId, ch.id, addDaysToDateString(today, 3));
      }
      const existingChk = this.db
        .prepare('SELECT COUNT(*) as cnt FROM final_prep_checklist WHERE user_id = ? AND subject_id = ?')
        .get(userId, subj.id) as { cnt: number };
      if (existingChk.cnt === 0) {
        const chkStmt = this.db.prepare(
          `INSERT OR IGNORE INTO final_prep_checklist (id, user_id, subject_id, item_key, label, completed, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?)`
        );
        for (const item of FINAL_PREP_CHECKLIST_ITEMS) {
          chkStmt.run(crypto.randomUUID(), userId, subj.id, item.key, item.label, nowIso);
        }
      }
    }

    this.replanForUser(userId, { preserveToday: true });
    return filtered;
  }

  public toggleFinalPrepChecklist(userId: string, itemId: string): boolean {
    const row = this.db
      .prepare('SELECT completed FROM final_prep_checklist WHERE id = ? AND user_id = ?')
      .get(itemId, userId) as { completed: number } | undefined;
    if (!row) return false;
    const next = row.completed === 1 ? 0 : 1;
    this.db
      .prepare('UPDATE final_prep_checklist SET completed = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(next, new Date().toISOString(), itemId, userId);
    return true;
  }

  public updatePreferencesAndNotifications(
    userId: string,
    input: {
      markReadId?: string;
      markAllRead?: boolean;
      dailyDigestEnabled?: boolean;
      examRemindersEnabled?: boolean;
      revisionRemindersEnabled?: boolean;
      quietHoursStart?: string;
      quietHoursEnd?: string;
    }
  ) {
    if (input.markReadId) {
      this.db
        .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
        .run(input.markReadId, userId);
    }
    if (input.markAllRead) {
      this.db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
    }
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE preferences SET
          daily_digest_enabled = COALESCE(?, daily_digest_enabled),
          exam_reminders_enabled = COALESCE(?, exam_reminders_enabled),
          revision_reminders_enabled = COALESCE(?, revision_reminders_enabled),
          quiet_hours_start = COALESCE(?, quiet_hours_start),
          quiet_hours_end = COALESCE(?, quiet_hours_end),
          updated_at = ?
         WHERE user_id = ?`
      )
      .run(
        input.dailyDigestEnabled !== undefined ? (input.dailyDigestEnabled ? 1 : 0) : null,
        input.examRemindersEnabled !== undefined ? (input.examRemindersEnabled ? 1 : 0) : null,
        input.revisionRemindersEnabled !== undefined ? (input.revisionRemindersEnabled ? 1 : 0) : null,
        input.quietHoursStart ?? null,
        input.quietHoursEnd ?? null,
        nowIso,
        userId
      );
  }

  public importAndVerifySyllabus(
    actorUserId: string,
    actorRole: string,
    payload: {
      board: string;
      classLevel: string;
      session: string;
      versionLabel: string;
      sourceLabel: string;
      sourceUrl: string;
      verifierName?: string;
      verifiedAt?: string;
      publishNow: boolean;
      subjects: Array<{
        code: string;
        name: string;
        courseVariant: string;
        chapters: Array<{
          chapterNumber: number;
          title: string;
          marksWeight: number;
          assessmentScope: 'board_examined' | 'school_assessed_only';
          topics: string[];
        }>;
      }>;
    }
  ) {
    if (actorRole !== 'admin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }

    const isVerified = Boolean(
      payload.verifierName &&
        payload.verifierName.trim().length >= 2 &&
        payload.verifiedAt &&
        payload.sourceUrl &&
        payload.sourceUrl.startsWith('http')
    );

    if (payload.publishNow && !isVerified) {
      throw new Error('UNVERIFIED_SYLLABUS_BLOCKED');
    }

    const versionId = `syl-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const status = payload.publishNow ? 'published' : isVerified ? 'reviewed' : 'draft';

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO syllabus_versions
            (id, board, class_level, session, version_label, source_label, source_url, verifier_name, verified_at, status, is_sample, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          versionId,
          payload.board,
          payload.classLevel,
          payload.session,
          payload.versionLabel,
          payload.sourceLabel,
          payload.sourceUrl,
          payload.verifierName ?? null,
          payload.verifiedAt ?? null,
          status,
          nowIso
        );

      payload.subjects.forEach((subj, idx) => {
        const subjId = `${versionId}-subj-${idx + 1}`;
        this.db
          .prepare(
            `INSERT INTO subjects (id, syllabus_version_id, code, name, course_variant, sort_order)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(subjId, versionId, subj.code, subj.name, subj.courseVariant, idx);

        for (const ch of subj.chapters) {
          this.db
            .prepare(
              `INSERT INTO chapters (id, subject_id, chapter_number, title, marks_weight, assessment_scope, topics_json)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              `${subjId}-ch-${ch.chapterNumber}`,
              subjId,
              ch.chapterNumber,
              ch.title,
              ch.marksWeight,
              ch.assessmentScope,
              JSON.stringify(ch.topics)
            );
        }
      });

      this.db
        .prepare(
          `INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, details_json, created_at)
           VALUES (?, ?, ?, 'syllabus_version', ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          actorUserId,
          payload.publishNow ? 'PUBLISH_SYLLABUS' : 'IMPORT_SYLLABUS_DRAFT',
          versionId,
          JSON.stringify({ versionLabel: payload.versionLabel, status }),
          nowIso
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { versionId, status };
  }

  public getAdminOverview(actorRole: string) {
    if (actorRole !== 'admin') {
      throw new Error('FORBIDDEN_ADMIN_ONLY');
    }
    const versions = this.db
      .prepare('SELECT * FROM syllabus_versions ORDER BY created_at DESC')
      .all();
    const auditLogs = this.db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 30')
      .all();
    return { versions, auditLogs };
  }

  public withdrawConsent(userId: string): void {
    this.db
      .prepare('UPDATE consents SET withdrawn_at = ? WHERE user_id = ? AND withdrawn_at IS NULL')
      .run(new Date().toISOString(), userId);
  }

  public exportUserData(userId: string) {
    const bundle = this.getUserDashboardBundle(userId);
    return {
      exportedAt: new Date().toISOString(),
      notice: 'PREPZO personal study export (JSON). No other student rows included.',
      ...bundle,
    };
  }

  public deleteAccount(userId: string): boolean {
    const existing = this.db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!existing) return false;
    this.db.exec('BEGIN');
    try {
      // ON DELETE CASCADE covers all child tables with user_id FK, and explicit delete ensures completeness
      const tables = [
        'auth_sessions',
        'profiles',
        'consents',
        'preferences',
        'exams',
        'availability_rules',
        'blocked_dates',
        'chapter_progress',
        'evidence_events',
        'revision_states',
        'revision_logs',
        'study_tasks',
        'study_sessions',
        'plan_runs',
        'task_changes',
        'paper_scores',
        'mistake_reattempts',
        'mistakes',
        'final_prep_checklist',
        'study_goals',
        'xp_events',
        'focus_sessions',
        'peer_answers',
        'peer_questions',
        'peer_activity',
        'notifications',
      ];
      for (const tbl of tables) {
        this.db.prepare(`DELETE FROM ${tbl} WHERE user_id = ?`).run(userId);
      }
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public updateChapterRoadmap(
    userId: string,
    chapterId: string,
    input: {
      entryPath?: 'new' | 'studied' | 'revision';
      studyMode?: 'lecture' | 'ncert';
      lectureOrNcertDone?: boolean;
      samplePaperDone?: boolean;
      markCompleted?: boolean;
      studiedMinutesToAdd?: number;
    }
  ) {
    const ch = this.db
      .prepare(
        `SELECT c.id, c.title, c.subject_id, c.topics_json, s.name as subject_name
         FROM chapters c JOIN subjects s ON s.id = c.subject_id
         WHERE c.id = ?`
      )
      .get(chapterId) as { id: string; title: string; subject_id: string; topics_json: string; subject_name: string } | undefined;
    if (!ch) throw new Error('Chapter not found');

    const nowIso = new Date().toISOString();
    const prog = this.db
      .prepare('SELECT * FROM chapter_progress WHERE user_id = ? AND chapter_id = ?')
      .get(userId, chapterId) as Record<string, unknown> | undefined;
    if (!prog) throw new Error('Chapter progress not found');

    const prevCompleted = Number(prog.is_completed ?? 0) === 1;
    const nextCompleted =
      input.markCompleted !== undefined ? (input.markCompleted ? 1 : 0) : prevCompleted ? 1 : 0;

    const nextEntryPath = input.entryPath ?? (prog.entry_path ? String(prog.entry_path) : null);
    const nextStudyMode = input.studyMode ?? (prog.study_mode ? String(prog.study_mode) : null);
    const nextLectureDone =
      nextCompleted === 1
        ? 1
        : input.lectureOrNcertDone !== undefined
          ? input.lectureOrNcertDone
            ? 1
            : 0
          : Number(prog.lecture_or_ncert_done ?? 0);
    const nextSampleDone =
      input.samplePaperDone !== undefined
        ? input.samplePaperDone
          ? 1
          : 0
        : Number(prog.sample_paper_done ?? 0);
    const nextTextbook =
      nextCompleted === 1 || nextLectureDone === 1 || nextEntryPath === 'studied' || nextEntryPath === 'revision'
        ? 1
        : Number(prog.textbook_done ?? 0);

    const prevState = String(prog.state);
    const nextState =
      nextCompleted === 1 && prevState === 'not_started'
        ? 'learning'
        : prevState === 'not_started' && (input.studiedMinutesToAdd ?? 0) > 0
          ? 'learning'
          : prevState === 'not_started' && (input.entryPath || input.studyMode || input.lectureOrNcertDone)
            ? 'learning'
            : prevState;

    const allTopics: string[] = JSON.parse(String(ch.topics_json || '[]'));
    const nextTopicsJson =
      input.markCompleted === true && allTopics.length > 0
        ? JSON.stringify(allTopics)
        : String(prog.completed_topics_json ?? '[]');

    const addedMinutes =
      typeof input.studiedMinutesToAdd === 'number' && input.studiedMinutesToAdd > 0
        ? Math.min(600, Math.round(input.studiedMinutesToAdd))
        : 0;
    const nextStudiedMinutes = Number(prog.studied_minutes ?? 0) + addedMinutes;

    this.db
      .prepare(
        `UPDATE chapter_progress SET
          state = ?,
          learning_started_at = COALESCE(learning_started_at, ?),
          entry_path = ?,
          study_mode = ?,
          lecture_or_ncert_done = ?,
          sample_paper_done = ?,
          is_completed = ?,
          completed_topics_json = ?,
          textbook_done = ?,
          studied_minutes = ?,
          updated_at = ?
         WHERE user_id = ? AND chapter_id = ?`
      )
      .run(
        nextState,
        nowIso,
        nextEntryPath,
        nextStudyMode,
        nextLectureDone,
        nextSampleDone,
        nextCompleted,
        nextTopicsJson,
        nextTextbook,
        nextStudiedMinutes,
        nowIso,
        userId,
        chapterId
      );

    if (addedMinutes > 0) {
      const hoursAdded = Number((addedMinutes / 60).toFixed(2));
      const matchingGoals = this.db
        .prepare(
          `SELECT id, completed_hours, target_hours FROM study_goals
           WHERE user_id = ? AND status = 'active'
           AND (chapter_id = ? OR subject_id = ? OR subject_id IS NULL)`
        )
        .all(userId, ch.id, ch.subject_id) as Array<{
          id: string;
          completed_hours: number;
          target_hours: number;
        }>;
      for (const g of matchingGoals) {
        const nextHrs = Number((g.completed_hours + hoursAdded).toFixed(2));
        this.db
          .prepare('UPDATE study_goals SET completed_hours = ?, status = ? WHERE id = ? AND user_id = ?')
          .run(nextHrs, nextHrs >= g.target_hours ? 'completed' : 'active', g.id, userId);
      }
    }

    // Log pseudonymous peer activity if user started or updated roadmap and opted into leaderboard
    const profile = this.db
      .prepare('SELECT nickname, avatar_color, leaderboard_opt_in FROM profiles WHERE user_id = ?')
      .get(userId) as { nickname: string; avatar_color: string; leaderboard_opt_in: number } | undefined;

    if (profile && Number(profile.leaderboard_opt_in ?? 1) === 1 && (input.entryPath || input.markCompleted === true)) {
      const pathLabel =
        input.markCompleted === true
          ? 'Completed full chapter'
          : input.entryPath === 'new'
            ? input.studyMode === 'ncert'
              ? 'New to chapter · Reading NCERT'
              : 'New to chapter · Watching Lecture'
            : input.entryPath === 'studied'
              ? 'Previously studied · Verifying concepts'
              : 'Revision sprint';
      this.db
        .prepare(
          `INSERT INTO peer_activity
            (id, user_id, actor_name, avatar_color, subject_name, chapter_id, chapter_title, action_summary, evidence_status, remaining_hint, points_earned, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          profile.nickname,
          profile.avatar_color,
          ch.subject_name,
          ch.id,
          ch.title,
          input.markCompleted === true ? `Completed ${ch.title}` : `Started ${ch.title} (${pathLabel})`,
          Number(prog.total_questions_practised ?? 0) >= 20 ? 'Developing evidence' : 'Not enough evidence',
          `Needs ${Math.max(0, 20 - Number(prog.total_questions_practised ?? 0))} more questions`,
          input.markCompleted === true ? 60 : 25,
          nowIso
        );
    }

    if (input.markCompleted === true && !prevCompleted) {
      this.awardXpAndUpdateStreak(userId, 'concept_check', `Completed chapter: ${ch.title}`, chapterId);
    } else if (input.samplePaperDone === true && Number(prog.sample_paper_done ?? 0) === 0) {
      this.awardXpAndUpdateStreak(userId, 'sample_paper', `Sample paper completed: ${ch.title}`, chapterId);
    } else if (input.lectureOrNcertDone === true && Number(prog.lecture_or_ncert_done ?? 0) === 0) {
      this.awardXpAndUpdateStreak(userId, 'foundation_done', `Foundation done: ${ch.title}`, chapterId);
    } else if (input.entryPath && prevState === 'not_started') {
      this.awardXpAndUpdateStreak(userId, 'chapter_start', `Started ${ch.title}`, chapterId);
    }

    return this.getUserDashboardBundle(userId).chapters.find((c) => c.chapterId === chapterId);
  }

  public toggleChapterTopic(userId: string, chapterId: string, topic: string) {
    const ch = this.db
      .prepare('SELECT id, title, topics_json FROM chapters WHERE id = ?')
      .get(chapterId) as { id: string; title: string; topics_json: string } | undefined;
    if (!ch) throw new Error('Chapter not found');

    const topicsList: string[] = JSON.parse(ch.topics_json || '[]');
    if (!topicsList.includes(topic)) {
      throw new Error('Topic does not belong to this chapter');
    }

    const prog = this.db
      .prepare('SELECT completed_topics_json, state FROM chapter_progress WHERE user_id = ? AND chapter_id = ?')
      .get(userId, chapterId) as { completed_topics_json: string; state: string } | undefined;
    if (!prog) throw new Error('Chapter progress not found');

    const current = new Set<string>(JSON.parse(prog.completed_topics_json || '[]'));
    const added = !current.has(topic);
    if (added) current.add(topic);
    else current.delete(topic);

    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE chapter_progress SET
          completed_topics_json = ?,
          state = CASE WHEN state = 'not_started' THEN 'learning' ELSE state END,
          learning_started_at = COALESCE(learning_started_at, ?),
          updated_at = ?
         WHERE user_id = ? AND chapter_id = ?`
      )
      .run(JSON.stringify([...current]), nowIso, nowIso, userId, chapterId);

    let xpAward = 0;
    if (added) {
      const res = this.awardXpAndUpdateStreak(
        userId,
        'topic_mastered',
        `Mastered topic: ${topic}`,
        chapterId
      );
      xpAward = res.xpEarned;
    }

    return { completedTopics: [...current], added, xpEarned: xpAward };
  }

  public updateChapterRevisionDate(
    userId: string,
    chapterId: string,
    input: { nextDueDate?: string; resetToScientific?: boolean }
  ) {
    const today = getTodayDateInIst();
    const rev = this.db
      .prepare('SELECT * FROM revision_states WHERE user_id = ? AND chapter_id = ?')
      .get(userId, chapterId) as Record<string, unknown> | undefined;
    const ch = this.db
      .prepare('SELECT id, subject_id FROM chapters WHERE id = ?')
      .get(chapterId) as { id: string; subject_id: string } | undefined;
    if (!rev || !ch) throw new Error('Revision state not found');

    if (input.resetToScientific) {
      const exam = this.db
        .prepare('SELECT exam_date FROM exams WHERE user_id = ? AND subject_id = ?')
        .get(userId, ch.subject_id) as { exam_date: string } | undefined;
      const daysUntilExam = exam ? Math.max(1, diffDaysDateString(today, exam.exam_date)) : 60;
      const calc = computeNextRevision({
        currentStep: Number(rev.current_step),
        previousIntervalDays: Number(rev.interval_days),
        recallPercent: 75,
        difficulty: 'medium',
        daysUntilExam,
        lastReviewedDate: today,
      });
      this.db
        .prepare(
          `UPDATE revision_states SET next_due_date = ?, interval_days = ?, reserve_final_date = ?
           WHERE user_id = ? AND chapter_id = ?`
        )
        .run(calc.nextDueDate, calc.intervalDays, calc.reserveFinalWindowDate, userId, chapterId);
      return { nextDueDate: calc.nextDueDate, mode: 'scientific', reason: calc.reason };
    }

    if (!input.nextDueDate || input.nextDueDate < today) {
      throw new Error('Revision date must be today or in the future.');
    }

    const intervalDays = Math.max(1, diffDaysDateString(today, input.nextDueDate));
    this.db
      .prepare('UPDATE revision_states SET next_due_date = ?, interval_days = ? WHERE user_id = ? AND chapter_id = ?')
      .run(input.nextDueDate, intervalDays, userId, chapterId);
    return { nextDueDate: input.nextDueDate, mode: 'custom', reason: `Revision scheduled for ${input.nextDueDate}.` };
  }

  public recordVerifiedAiQuiz(
    userId: string,
    input: {
      chapterId: string;
      eventType: 'concept_check' | 'question_accuracy' | 'chapter_test';
      totalItems: number;
      correctItems: number;
      wrongItems: Array<{ promptSummary: string; fixNote: string }>;
    }
  ) {
    const ch = this.db
      .prepare(
        `SELECT c.id, c.subject_id, c.title, s.name as subject_name
         FROM chapters c JOIN subjects s ON s.id = c.subject_id WHERE c.id = ?`
      )
      .get(input.chapterId) as { id: string; subject_id: string; title: string; subject_name: string } | undefined;
    if (!ch) throw new Error('Chapter not found');

    const nowIso = new Date().toISOString();
    const score = input.totalItems > 0 ? Math.min(1, Math.max(0, input.correctItems / input.totalItems)) : 0;

    this.db.exec('BEGIN');
    try {
      // Verified in-app AI quiz carries full 1.0x evidence weight (is_self_reported = 0)
      this.db
        .prepare(
          `INSERT INTO evidence_events
            (id, user_id, chapter_id, type, score, count, is_self_reported, includes_pyq, on_time, notes, occurred_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 1, 1, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          input.chapterId,
          input.eventType,
          score,
          input.totalItems,
          `PREPZO AI ${input.eventType.replace('_', ' ')}: ${input.correctItems}/${input.totalItems}`,
          nowIso
        );

      const prog = this.db
        .prepare('SELECT * FROM chapter_progress WHERE user_id = ? AND chapter_id = ?')
        .get(userId, input.chapterId) as Record<string, unknown>;

      const nextConcept = input.eventType === 'concept_check' ? score : prog.last_concept_check_score;
      const nextTest = input.eventType === 'chapter_test' ? score : prog.last_test_score;
      const nextTestAt = input.eventType === 'chapter_test' ? nowIso : prog.last_test_at;
      const nextQuestions =
        Number(prog.total_questions_practised) +
        (input.eventType === 'question_accuracy' ? input.totalItems : 0);
      const nextPyq =
        Number(prog.pyq_questions_practised) +
        (input.eventType === 'question_accuracy' ? input.totalItems : 0);

      this.db
        .prepare(
          `UPDATE chapter_progress SET
            state = CASE WHEN state = 'not_started' THEN 'learning' ELSE state END,
            learning_started_at = COALESCE(learning_started_at, ?),
            textbook_done = 1,
            last_concept_check_score = ?,
            last_test_score = ?,
            last_test_at = ?,
            total_questions_practised = ?,
            pyq_questions_practised = ?,
            updated_at = ?
           WHERE user_id = ? AND chapter_id = ?`
        )
        .run(
          nowIso,
          nextConcept !== null && nextConcept !== undefined ? Number(nextConcept) : null,
          nextTest !== null && nextTest !== undefined ? Number(nextTest) : null,
          nextTestAt ? String(nextTestAt) : null,
          nextQuestions,
          nextPyq,
          nowIso,
          userId,
          input.chapterId
        );

      // Auto-log wrong items into Mistake Journal
      for (const wrong of input.wrongItems) {
        this.db
          .prepare(
            `INSERT INTO mistakes (id, user_id, subject_id, chapter_id, chapter_title, category, prompt_summary, fix_note, status, logged_at)
             VALUES (?, ?, ?, ?, ?, 'concept', ?, ?, 'open', ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            ch.subject_id,
            ch.id,
            ch.title,
            wrong.promptSummary.slice(0, 280),
            wrong.fixNote.slice(0, 280),
            nowIso
          );
      }

      const profile = this.db
        .prepare('SELECT nickname, avatar_color, leaderboard_opt_in FROM profiles WHERE user_id = ?')
        .get(userId) as { nickname: string; avatar_color: string; leaderboard_opt_in: number } | undefined;
      if (profile && Number(profile.leaderboard_opt_in ?? 1) === 1) {
        this.db
          .prepare(
            `INSERT INTO peer_activity
              (id, user_id, actor_name, avatar_color, subject_name, chapter_id, chapter_title, action_summary, evidence_status, remaining_hint, points_earned, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            profile.nickname,
            profile.avatar_color,
            ch.subject_name,
            ch.id,
            ch.title,
            `Completed AI ${input.eventType.replace('_', ' ')} on ${ch.title} (${Math.round(score * 100)}%)`,
            score >= 0.7 ? 'Verified AI evidence' : 'Needs repair review',
            input.wrongItems.length > 0
              ? `${input.wrongItems.length} mistake(s) added to journal`
              : 'Clean attempt — keep building evidence',
            Math.round(score * 100),
            nowIso
          );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const updated = this.getUserDashboardBundle(userId).chapters.find(
      (c) => c.chapterId === input.chapterId
    );
    if (updated) {
      this.db
        .prepare('UPDATE chapter_progress SET state = ?, repair_flag = ? WHERE user_id = ? AND chapter_id = ?')
        .run(updated.state, updated.repairFlag ? 1 : 0, userId, input.chapterId);
      const xpSource: XpSource =
        input.eventType === 'concept_check'
          ? 'concept_check'
          : input.eventType === 'chapter_test'
            ? 'chapter_test'
            : 'practice_drill';
      const bonus = score >= 0.8 ? 20 : 0;
      this.awardXpAndUpdateStreak(
        userId,
        xpSource,
        `AI ${input.eventType.replace('_', ' ')} on ${ch.title} (${Math.round(score * 100)}%)`,
        input.chapterId,
        bonus
      );
    }
    return updated;
  }

  public createStudyGoal(
    userId: string,
    input: {
      subjectId: string | null;
      chapterId: string | null;
      title: string;
      targetHours: number;
      dueDate: string;
      priority?: 'high' | 'normal';
    }
  ): string {
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO study_goals (id, user_id, subject_id, chapter_id, title, target_hours, completed_hours, due_date, priority, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'active', ?)`
      )
      .run(
        id,
        userId,
        input.subjectId,
        input.chapterId,
        input.title.trim(),
        Math.max(0.5, input.targetHours),
        input.dueDate,
        input.priority === 'high' ? 'high' : 'normal',
        new Date().toISOString()
      );
    return id;
  }

  public updateStudyGoal(
    userId: string,
    goalId: string,
    input: { addHours?: number; status?: 'active' | 'completed'; priority?: 'high' | 'normal' }
  ): boolean {
    const row = this.db
      .prepare('SELECT * FROM study_goals WHERE id = ? AND user_id = ?')
      .get(goalId, userId) as Record<string, unknown> | undefined;
    if (!row) return false;

    const nextCompleted = Number(row.completed_hours) + (input.addHours ?? 0);
    const targetHours = Number(row.target_hours);
    const nextStatus =
      input.status ?? (nextCompleted >= targetHours ? 'completed' : String(row.status));
    const nextPriority = input.priority ?? (String(row.priority ?? 'normal') === 'high' ? 'high' : 'normal');

    this.db
      .prepare('UPDATE study_goals SET completed_hours = ?, status = ?, priority = ? WHERE id = ? AND user_id = ?')
      .run(Math.max(0, Number(nextCompleted.toFixed(2))), nextStatus, nextPriority, goalId, userId);
    return true;
  }

  public deleteStudyGoal(userId: string, goalId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM study_goals WHERE id = ? AND user_id = ?')
      .run(goalId, userId);
    return res.changes > 0;
  }

  public setLeaderboardOptIn(userId: string, optIn: boolean): void {
    this.db
      .prepare('UPDATE profiles SET leaderboard_opt_in = ?, updated_at = ? WHERE user_id = ?')
      .run(optIn ? 1 : 0, new Date().toISOString(), userId);
  }

  public startFocusSession(
    userId: string,
    input: {
      subjectId: string;
      chapterId: string;
      title?: string;
      targetMinutes: number;
      mode?: 'deep' | 'pomodoro' | 'sprint';
    }
  ) {
    const ch = this.db
      .prepare(
        `SELECT c.id, c.title, c.subject_id, s.name as subject_name
         FROM chapters c JOIN subjects s ON s.id = c.subject_id
         WHERE c.id = ? AND c.subject_id = ?`
      )
      .get(input.chapterId, input.subjectId) as
      | { id: string; title: string; subject_id: string; subject_name: string }
      | undefined;
    if (!ch) throw new Error('Chapter not found for selected subject.');

    const nowIso = new Date().toISOString();
    const targetMinutes = Math.max(10, Math.min(180, Math.round(input.targetMinutes)));
    const mode = input.mode === 'pomodoro' || input.mode === 'sprint' ? input.mode : 'deep';
    const modePrefix =
      mode === 'pomodoro' ? 'Pomodoro Focus' : mode === 'sprint' ? 'Exam Sprint' : 'Deep Focus';
    const sessionTitle = input.title?.trim() || `${modePrefix} · ${ch.title}`;

    // Close any prior active focus session cleanly
    this.db
      .prepare(
        `UPDATE focus_sessions SET status = 'aborted', ended_at = ?
         WHERE user_id = ? AND status = 'active'`
      )
      .run(nowIso, userId);

    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO focus_sessions
          (id, user_id, subject_id, chapter_id, title, mode, target_minutes, actual_minutes, status, started_at, paused_at, paused_seconds, distraction_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, NULL, 0, 0)`
      )
      .run(id, userId, ch.subject_id, ch.id, sessionTitle, mode, targetMinutes, nowIso);

    // Move chapter out of not_started when bound focus begins
    this.db
      .prepare(
        `UPDATE chapter_progress SET
          state = CASE WHEN state = 'not_started' THEN 'learning' ELSE state END,
          learning_started_at = COALESCE(learning_started_at, ?),
          updated_at = ?
         WHERE user_id = ? AND chapter_id = ?`
      )
      .run(nowIso, nowIso, userId, ch.id);

    return {
      id,
      subjectId: ch.subject_id,
      subjectName: ch.subject_name,
      chapterId: ch.id,
      chapterTitle: ch.title,
      title: sessionTitle,
      mode,
      targetMinutes,
      actualMinutes: 0,
      status: 'active' as const,
      startedAt: nowIso,
      pausedAt: null,
      pausedSeconds: 0,
      distractionCount: 0,
      endedAt: null,
    };
  }

  public pauseOrResumeFocusSession(
    userId: string,
    sessionId: string,
    action: 'pause' | 'resume'
  ) {
    const row = this.db
      .prepare(
        `SELECT f.*, s.name as subject_name, c.title as chapter_title
         FROM focus_sessions f
         JOIN subjects s ON s.id = f.subject_id
         JOIN chapters c ON c.id = f.chapter_id
         WHERE f.id = ? AND f.user_id = ? AND f.status = 'active'`
      )
      .get(sessionId, userId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Active focus session not found.');

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let pausedAt = row.paused_at ? String(row.paused_at) : null;
    let pausedSeconds = Number(row.paused_seconds ?? 0);

    if (action === 'pause' && !pausedAt) {
      pausedAt = nowIso;
    } else if (action === 'resume' && pausedAt) {
      const pauseDelta = Math.max(0, Math.round((nowMs - Date.parse(pausedAt)) / 1000));
      pausedSeconds += pauseDelta;
      pausedAt = null;
    }

    this.db
      .prepare('UPDATE focus_sessions SET paused_at = ?, paused_seconds = ? WHERE id = ? AND user_id = ?')
      .run(pausedAt, pausedSeconds, sessionId, userId);

    return {
      id: String(row.id),
      subjectId: String(row.subject_id),
      subjectName: String(row.subject_name),
      chapterId: String(row.chapter_id),
      chapterTitle: String(row.chapter_title),
      title: String(row.title),
      mode: (row.mode === 'pomodoro' || row.mode === 'sprint' ? row.mode : 'deep') as 'deep' | 'pomodoro' | 'sprint',
      targetMinutes: Number(row.target_minutes),
      actualMinutes: Number(row.actual_minutes),
      status: 'active' as const,
      startedAt: String(row.started_at),
      pausedAt,
      pausedSeconds,
      distractionCount: Number(row.distraction_count ?? 0),
      endedAt: null,
    };
  }

  public recordFocusDistraction(userId: string, sessionId: string): { distractionCount: number } {
    const row = this.db
      .prepare("SELECT id, distraction_count FROM focus_sessions WHERE id = ? AND user_id = ? AND status = 'active'")
      .get(sessionId, userId) as { id: string; distraction_count: number } | undefined;
    if (!row) return { distractionCount: 0 };
    const next = Number(row.distraction_count ?? 0) + 1;
    this.db
      .prepare('UPDATE focus_sessions SET distraction_count = ? WHERE id = ? AND user_id = ?')
      .run(next, sessionId, userId);
    return { distractionCount: next };
  }

  public completeFocusSession(
    userId: string,
    input: { sessionId: string; actualMinutes?: number; aborted?: boolean; distractionCount?: number }
  ) {
    const row = this.db
      .prepare(
        `SELECT f.*, s.name as subject_name, c.title as chapter_title
         FROM focus_sessions f
         JOIN subjects s ON s.id = f.subject_id
         JOIN chapters c ON c.id = f.chapter_id
         WHERE f.id = ? AND f.user_id = ?`
      )
      .get(input.sessionId, userId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Focus session not found.');

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const elapsedSeconds = computeFocusElapsedSeconds({
      startedAtIso: String(row.started_at),
      pausedAtIso: row.paused_at ? String(row.paused_at) : null,
      pausedSeconds: Number(row.paused_seconds ?? 0),
      nowMs: now,
    });
    const elapsedMins = Math.max(1, Math.round(elapsedSeconds / 60));
    const targetMins = Number(row.target_minutes);
    const actualMinutes = input.aborted
      ? Math.max(0, input.actualMinutes ?? Math.floor(elapsedSeconds / 60))
      : Math.max(1, Math.min(240, input.actualMinutes ?? elapsedMins));
    const nextStatus = input.aborted ? 'aborted' : 'completed';
    const nextDistractions = Math.max(
      Number(row.distraction_count ?? 0),
      Math.max(0, Math.round(input.distractionCount ?? 0))
    );

    this.db
      .prepare(
        `UPDATE focus_sessions SET
          status = ?,
          actual_minutes = ?,
          paused_at = NULL,
          distraction_count = ?,
          ended_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(nextStatus, actualMinutes, nextDistractions, nowIso, input.sessionId, userId);

    let xpEarned = 0;
    if (!input.aborted) {
      // Save focus minutes + sprint count straight into the chapter progress!
      this.db
        .prepare(
          `UPDATE chapter_progress SET
            state = CASE WHEN state = 'not_started' THEN 'learning' ELSE state END,
            learning_started_at = COALESCE(learning_started_at, ?),
            studied_minutes = COALESCE(studied_minutes, 0) + ?,
            focus_sessions_count = COALESCE(focus_sessions_count, 0) + 1,
            updated_at = ?
           WHERE user_id = ? AND chapter_id = ?`
        )
        .run(nowIso, actualMinutes, nowIso, userId, String(row.chapter_id));

      const hoursAdded = Number((actualMinutes / 60).toFixed(2));
      const matchingGoals = this.db
        .prepare(
          `SELECT id, completed_hours, target_hours FROM study_goals
           WHERE user_id = ? AND status = 'active'
           AND (chapter_id = ? OR subject_id = ? OR subject_id IS NULL)`
        )
        .all(userId, String(row.chapter_id), String(row.subject_id)) as Array<{
          id: string;
          completed_hours: number;
          target_hours: number;
        }>;
      for (const g of matchingGoals) {
        const nextHrs = Number((g.completed_hours + hoursAdded).toFixed(2));
        this.db
          .prepare('UPDATE study_goals SET completed_hours = ?, status = ? WHERE id = ? AND user_id = ?')
          .run(nextHrs, nextHrs >= g.target_hours ? 'completed' : 'active', g.id, userId);
      }

      const bonus = actualMinutes >= 45 ? 25 : 0;
      const award = this.awardXpAndUpdateStreak(
        userId,
        'focus_session',
        `Master Focus (${actualMinutes}m): ${String(row.chapter_title)}`,
        String(row.chapter_id),
        bonus
      );
      xpEarned = award.xpEarned;

      this.db
        .prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
           VALUES (?, ?, 'system', ?, ?, 0, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          `Focus saved · ${actualMinutes}m on ${String(row.chapter_title)}`,
          `Logged ${actualMinutes}m into ${String(row.subject_name)} (${String(row.chapter_title)}), updated your study goals, and awarded +${xpEarned} XP.`,
          nowIso
        );

      const profile = this.db
        .prepare('SELECT nickname, avatar_color, leaderboard_opt_in FROM profiles WHERE user_id = ?')
        .get(userId) as { nickname: string; avatar_color: string; leaderboard_opt_in: number } | undefined;
      if (profile && Number(profile.leaderboard_opt_in ?? 1) === 1) {
        this.db
          .prepare(
            `INSERT INTO peer_activity
              (id, user_id, actor_name, avatar_color, subject_name, chapter_id, chapter_title, action_summary, evidence_status, remaining_hint, points_earned, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            profile.nickname,
            profile.avatar_color,
            String(row.subject_name),
            String(row.chapter_id),
            String(row.chapter_title),
            `Completed ${actualMinutes}m Master Focus on ${String(row.chapter_title)}`,
            'Bound focus logged',
            `+${xpEarned} XP · Streak protected`,
            xpEarned,
            nowIso
          );
      }
    }

    return {
      session: {
        id: String(row.id),
        subjectId: String(row.subject_id),
        subjectName: String(row.subject_name),
        chapterId: String(row.chapter_id),
        chapterTitle: String(row.chapter_title),
        title: String(row.title),
        mode: (row.mode === 'pomodoro' || row.mode === 'sprint' ? row.mode : 'deep') as 'deep' | 'pomodoro' | 'sprint',
        targetMinutes: targetMins,
        actualMinutes,
        status: nextStatus as 'completed' | 'aborted',
        startedAt: String(row.started_at),
        pausedAt: null,
        pausedSeconds: Number(row.paused_seconds ?? 0),
        distractionCount: nextDistractions,
        endedAt: nowIso,
      },
      xpEarned,
    };
  }

  private awardXpAndUpdateStreak(
    userId: string,
    source: XpSource,
    title: string,
    chapterId: string | null = null,
    bonusXp = 0
  ) {
    const today = getTodayDateInIst();
    const nowIso = new Date().toISOString();
    const xpEarned = Math.max(0, XP_REWARDS[source] + bonusXp);

    const profile = this.db
      .prepare(
        `SELECT total_xp, today_xp, xp_date, streak_days, longest_streak, last_study_date, streak_freezes
         FROM profiles WHERE user_id = ?`
      )
      .get(userId) as
      | {
          total_xp: number;
          today_xp: number;
          xp_date: string | null;
          streak_days: number;
          longest_streak: number;
          last_study_date: string | null;
          streak_freezes: number;
        }
      | undefined;
    if (!profile) {
      return { xpEarned: 0, totalXp: 0, streakDays: 0, streakFreezes: 1 };
    }

    const totalXp = Number(profile.total_xp ?? 0) + xpEarned;
    const todayXp = (profile.xp_date === today ? Number(profile.today_xp ?? 0) : 0) + xpEarned;
    const streak = evaluateStreakUpdate({
      streakDays: Number(profile.streak_days ?? 0),
      longestStreak: Number(profile.longest_streak ?? 0),
      lastStudyDate: profile.last_study_date ?? null,
      streakFreezes: Number(profile.streak_freezes ?? 1),
      today,
    });

    this.db
      .prepare(
        `UPDATE profiles SET
          total_xp = ?,
          today_xp = ?,
          xp_date = ?,
          streak_days = ?,
          longest_streak = ?,
          last_study_date = ?,
          streak_freezes = ?,
          updated_at = ?
         WHERE user_id = ?`
      )
      .run(
        totalXp,
        todayXp,
        today,
        streak.streakDays,
        streak.longestStreak,
        streak.lastStudyDate,
        streak.streakFreezes,
        nowIso,
        userId
      );

    this.db
      .prepare(
        `INSERT INTO xp_events (id, user_id, source, title, xp, chapter_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(crypto.randomUUID(), userId, source, title, xpEarned, chapterId, nowIso);

    return {
      xpEarned,
      totalXp,
      streakDays: streak.streakDays,
      streakFreezes: streak.streakFreezes,
    };
  }

  private getCompetitionAndLeaderboard(
    userId: string,
    nickname: string,
    avatarColor: string,
    optIn: boolean,
    chapters: Array<ChapterProgressSnapshot>,
    tasks: Array<Record<string, unknown>>,
    totalXp = 0,
    streakDays = 0,
    focusMinutesTotal = 0
  ) {
    const completedMins =
      tasks
        .filter((t) => t.status === 'done' || t.status === 'partly_done')
        .reduce((acc, t) => acc + (Number(t.actual_minutes) || Number(t.planned_minutes)), 0) +
      focusMinutesTotal;
    const userStudyHours = Number((completedMins / 60).toFixed(1));
    const userMasteryPoints = chapters.reduce((acc, c) => acc + c.mastery.score, 0);
    const userActivityPts = this.db
      .prepare('SELECT COALESCE(SUM(points_earned), 0) as pts FROM peer_activity WHERE user_id = ?')
      .get(userId) as { pts: number };

    const userScore = Math.round(
      userStudyHours * 40 + userMasteryPoints * 0.5 + totalXp * 0.4 + userActivityPts.pts
    );
    const userChaptersStarted = chapters.filter((c) => c.state !== 'not_started').length;

    const cohortPeers = [
      {
        id: 'peer-meera',
        nickname: 'Meera P.',
        avatarColor: '#059669',
        studyHours: 14.5,
        chaptersStarted: 16,
        masteryPoints: 680,
        streakDays: 11,
        xp: 1180,
        score: 1420,
        focusNote: 'Completed Light & Electricity PYQs',
        isCurrentUser: false,
      },
      {
        id: 'peer-rohan',
        nickname: 'Rohan V.',
        avatarColor: '#2563EB',
        studyHours: 11.0,
        chaptersStarted: 12,
        masteryPoints: 520,
        streakDays: 7,
        xp: 890,
        score: 1120,
        focusNote: 'Practising Trigonometry identities',
        isCurrentUser: false,
      },
      {
        id: 'peer-ishaan',
        nickname: 'Ishaan D.',
        avatarColor: '#D97706',
        studyHours: 9.5,
        chaptersStarted: 10,
        masteryPoints: 440,
        streakDays: 5,
        xp: 640,
        score: 910,
        focusNote: 'Timed test on Quadratic Equations',
        isCurrentUser: false,
      },
      {
        id: 'peer-ananya',
        nickname: 'Ananya K.',
        avatarColor: '#7C3AED',
        studyHours: 6.0,
        chaptersStarted: 7,
        masteryPoints: 260,
        streakDays: 2,
        xp: 310,
        score: 540,
        focusNote: 'Started Nationalism in India · Needs 20 questions',
        isCurrentUser: false,
      },
    ];

    const entries = [...cohortPeers];
    if (optIn) {
      entries.push({
        id: userId,
        nickname: `${nickname} (You)`,
        avatarColor,
        studyHours: userStudyHours,
        chaptersStarted: userChaptersStarted,
        masteryPoints: userMasteryPoints,
        streakDays,
        xp: totalXp,
        score: userScore,
        focusNote: `Active CBSE Class 10 plan · ${streakDays}d streak`,
        isCurrentUser: true,
      });
    }

    entries.sort((a, b) => b.score - a.score);
    const leaderboard = entries.map((e, idx) => ({ ...e, rank: idx + 1 }));

    const activityRows = this.db
      .prepare('SELECT * FROM peer_activity ORDER BY created_at DESC LIMIT 15')
      .all() as Array<Record<string, unknown>>;

    return {
      optIn,
      leaderboard,
      seasonPrizes: SEASON_PRIZES.map((p) => ({ ...p, items: [...p.items] })),
      peerQuestions: this.getPeerQuestionsForBundle(userId),
      activityFeed: activityRows.map((r) => ({
        id: String(r.id),
        actorName: r.user_id === userId ? `${String(r.actor_name)} (You)` : String(r.actor_name),
        avatarColor: String(r.avatar_color),
        subjectName: String(r.subject_name),
        chapterId: r.chapter_id ? String(r.chapter_id) : null,
        chapterTitle: String(r.chapter_title),
        actionSummary: String(r.action_summary),
        evidenceStatus: String(r.evidence_status),
        remainingHint: String(r.remaining_hint),
        pointsEarned: Number(r.points_earned),
        createdAt: String(r.created_at),
      })),
    };
  }

  public getPeerQuestionsForBundle(userId: string) {
    const qRows = this.db
      .prepare('SELECT * FROM peer_questions ORDER BY resolved ASC, created_at DESC LIMIT 40')
      .all() as Array<Record<string, unknown>>;
    const aRows = this.db
      .prepare('SELECT * FROM peer_answers ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;

    return qRows.map((q) => {
      const acceptedId = q.accepted_answer_id ? String(q.accepted_answer_id) : null;
      const answers = aRows
        .filter((a) => String(a.question_id) === String(q.id))
        .map((a) => ({
          id: String(a.id),
          questionId: String(a.question_id),
          authorName: a.user_id === userId ? `${String(a.author_name)} (You)` : String(a.author_name),
          avatarColor: String(a.avatar_color),
          body: String(a.body),
          imageDataUrl: a.image_data_url ? String(a.image_data_url) : null,
          isAccepted: acceptedId === String(a.id),
          isMine: a.user_id === userId,
          createdAt: String(a.created_at),
        }));

      return {
        id: String(q.id),
        subjectId: String(q.subject_id),
        subjectName: String(q.subject_name),
        chapterId: q.chapter_id ? String(q.chapter_id) : null,
        chapterTitle: q.chapter_title ? String(q.chapter_title) : String(q.subject_name),
        authorName: q.user_id === userId ? `${String(q.author_name)} (You)` : String(q.author_name),
        avatarColor: String(q.avatar_color),
        title: String(q.title),
        body: String(q.body),
        imageDataUrl: q.image_data_url ? String(q.image_data_url) : null,
        isResolved: Number(q.resolved ?? 0) === 1,
        isMine: q.user_id === userId,
        createdAt: String(q.created_at),
        answers,
      };
    });
  }

  public createPeerQuestion(
    userId: string,
    input: {
      subjectId: string;
      chapterId?: string | null;
      title: string;
      body: string;
      imageDataUrl?: string | null;
    }
  ): string {
    const profile = this.db
      .prepare('SELECT nickname, avatar_color FROM profiles WHERE user_id = ?')
      .get(userId) as { nickname: string; avatar_color: string } | undefined;
    const subj = this.db
      .prepare('SELECT id, name FROM subjects WHERE id = ?')
      .get(input.subjectId) as { id: string; name: string } | undefined;
    if (!subj) throw new Error('Invalid subject');

    const ch = input.chapterId
      ? (this.db.prepare('SELECT id, title FROM chapters WHERE id = ?').get(input.chapterId) as
          | { id: string; title: string }
          | undefined)
      : undefined;

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO peer_questions
          (id, user_id, author_name, avatar_color, subject_id, subject_name, chapter_id, chapter_title, title, body, image_data_url, resolved, accepted_answer_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`
      )
      .run(
        id,
        userId,
        profile?.nickname || 'Student',
        profile?.avatar_color || '#3D4EE8',
        subj.id,
        subj.name,
        ch?.id ?? null,
        ch?.title ?? subj.name,
        input.title.trim(),
        input.body.trim(),
        input.imageDataUrl ?? null,
        nowIso
      );

    return id;
  }

  public addPeerAnswer(
    userId: string,
    questionId: string,
    input: {
      body: string;
      imageDataUrl?: string | null;
    }
  ): { id: string; xpEarned: number } {
    const question = this.db
      .prepare('SELECT id, user_id, title, subject_name, chapter_id, chapter_title FROM peer_questions WHERE id = ?')
      .get(questionId) as
      | {
          id: string;
          user_id: string | null;
          title: string;
          subject_name: string;
          chapter_id: string | null;
          chapter_title: string | null;
        }
      | undefined;
    if (!question) throw new Error('Question not found');

    const profile = this.db
      .prepare('SELECT nickname, avatar_color, leaderboard_opt_in FROM profiles WHERE user_id = ?')
      .get(userId) as { nickname: string; avatar_color: string; leaderboard_opt_in: number } | undefined;

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO peer_answers
          (id, question_id, user_id, author_name, avatar_color, body, image_data_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        questionId,
        userId,
        profile?.nickname || 'Student',
        profile?.avatar_color || '#3D4EE8',
        input.body.trim(),
        input.imageDataUrl ?? null,
        nowIso
      );

    let xpEarned = 0;
    if (question.user_id !== userId) {
      const award = this.awardXpAndUpdateStreak(
        userId,
        'peer_help',
        `Helped a peer: ${question.title.slice(0, 60)}`,
        question.chapter_id
      );
      xpEarned = award.xpEarned;
    }

    if (profile && Number(profile.leaderboard_opt_in ?? 1) === 1) {
      this.db
        .prepare(
          `INSERT INTO peer_activity
            (id, user_id, actor_name, avatar_color, subject_name, chapter_id, chapter_title, action_summary, evidence_status, remaining_hint, points_earned, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          userId,
          profile.nickname,
          profile.avatar_color,
          question.subject_name,
          question.chapter_id,
          question.chapter_title || question.subject_name,
          `Answered a peer doubt: ${question.title.slice(0, 65)}`,
          'Community helper',
          xpEarned > 0 ? `+${xpEarned} XP awarded` : 'Peer reply posted',
          xpEarned,
          nowIso
        );
    }

    return { id, xpEarned };
  }

  public resolvePeerQuestion(userId: string, questionId: string, acceptedAnswerId?: string | null): boolean {
    const q = this.db
      .prepare('SELECT id, user_id FROM peer_questions WHERE id = ?')
      .get(questionId) as { id: string; user_id: string | null } | undefined;
    if (!q || q.user_id !== userId) return false;

    this.db
      .prepare('UPDATE peer_questions SET resolved = 1, accepted_answer_id = ? WHERE id = ? AND user_id = ?')
      .run(acceptedAnswerId ?? null, questionId, userId);
    return true;
  }

  public deletePeerQuestion(userId: string, questionId: string): boolean {
    const q = this.db
      .prepare('SELECT id, user_id FROM peer_questions WHERE id = ?')
      .get(questionId) as { id: string; user_id: string | null } | undefined;
    if (!q || q.user_id !== userId) return false;

    this.db.prepare('DELETE FROM peer_answers WHERE question_id = ?').run(questionId);
    const res = this.db
      .prepare('DELETE FROM peer_questions WHERE id = ? AND user_id = ?')
      .run(questionId, userId);
    return res.changes > 0;
  }
}

function fourDaysAgoIso(today: string): string {
  return addDaysToDateString(today, -4) + 'T11:00:00.000Z';
}
