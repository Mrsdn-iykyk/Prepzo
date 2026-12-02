import type { DatabaseSync } from 'node:sqlite';

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student', -- 'student' | 'moderator' | 'admin'
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#3D4EE8',
  class_level TEXT NOT NULL DEFAULT 'Class 10',
  board_code TEXT NOT NULL DEFAULT 'CBSE',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  age INTEGER NOT NULL,
  math_variant TEXT NOT NULL DEFAULT 'Standard', -- 'Standard' | 'Basic'
  english_course TEXT NOT NULL DEFAULT 'English Language & Literature (184)',
  bengali_course TEXT NOT NULL DEFAULT 'Bengali (005)',
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guardian_email TEXT NOT NULL,
  notice_version TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  withdrawn_at TEXT
);

CREATE TABLE IF NOT EXISTS preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_digest_enabled INTEGER NOT NULL DEFAULT 1,
  exam_reminders_enabled INTEGER NOT NULL DEFAULT 1,
  revision_reminders_enabled INTEGER NOT NULL DEFAULT 1,
  quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
  quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
  updated_at TEXT NOT NULL
);

-- Curriculum (versioned, board/session are data)
CREATE TABLE IF NOT EXISTS syllabus_versions (
  id TEXT PRIMARY KEY,
  board TEXT NOT NULL,
  class_level TEXT NOT NULL,
  session TEXT NOT NULL,
  version_label TEXT NOT NULL,
  source_label TEXT NOT NULL,
  source_url TEXT NOT NULL,
  verifier_name TEXT,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- 'draft' | 'reviewed' | 'published'
  is_sample INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  syllabus_version_id TEXT NOT NULL REFERENCES syllabus_versions(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  course_variant TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  marks_weight INTEGER NOT NULL DEFAULT 5,
  assessment_scope TEXT NOT NULL DEFAULT 'board_examined', -- 'board_examined' | 'school_assessed_only'
  topics_json TEXT NOT NULL DEFAULT '[]'
);

-- Exams & Time
CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  exam_date TEXT NOT NULL, -- YYYY-MM-DD
  target_score INTEGER NOT NULL DEFAULT 80,
  is_sample_seeded INTEGER NOT NULL DEFAULT 1,
  source_note TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exams_user ON exams(user_id);

CREATE TABLE IF NOT EXISTS availability_rules (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL, -- 0=Sun..6=Sat
  free_minutes INTEGER NOT NULL DEFAULT 120,
  is_light_half_day INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day_of_week)
);

CREATE TABLE IF NOT EXISTS blocked_dates (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_date TEXT NOT NULL,
  reason TEXT NOT NULL
);

-- Learning & Mastery
CREATE TABLE IF NOT EXISTS chapter_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'not_started',
  repair_flag INTEGER NOT NULL DEFAULT 0,
  textbook_done INTEGER NOT NULL DEFAULT 0,
  learning_started_at TEXT,
  last_concept_check_score REAL,
  last_recall_score REAL,
  last_test_score REAL,
  last_test_at TEXT,
  total_questions_practised INTEGER NOT NULL DEFAULT 0,
  pyq_questions_practised INTEGER NOT NULL DEFAULT 0,
  difficulty TEXT NOT NULL DEFAULT 'medium',
  checklist_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, chapter_id)
);
CREATE INDEX IF NOT EXISTS idx_chapter_progress_user ON chapter_progress(user_id);

CREATE TABLE IF NOT EXISTS evidence_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  type TEXT NOT NULL,
  score REAL NOT NULL,
  count INTEGER NOT NULL,
  is_self_reported INTEGER NOT NULL DEFAULT 1,
  includes_pyq INTEGER NOT NULL DEFAULT 0,
  on_time INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_user ON evidence_events(user_id, chapter_id);

CREATE TABLE IF NOT EXISTS revision_states (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  current_step INTEGER NOT NULL DEFAULT 0,
  interval_days INTEGER NOT NULL DEFAULT 1,
  next_due_date TEXT NOT NULL,
  last_reviewed_date TEXT,
  reserve_final_date TEXT,
  PRIMARY KEY (user_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS revision_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL,
  recall_percent REAL NOT NULL,
  difficulty TEXT NOT NULL,
  is_early INTEGER NOT NULL DEFAULT 0,
  action TEXT NOT NULL,
  next_due_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  logged_at TEXT NOT NULL
);

-- Planning & Daily Tracker
CREATE TABLE IF NOT EXISTS study_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_date TEXT NOT NULL, -- YYYY-MM-DD
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  chapter_id TEXT,
  chapter_title TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  priority_class TEXT NOT NULL,
  planned_minutes INTEGER NOT NULL,
  actual_minutes INTEGER NOT NULL DEFAULT 0,
  priority_score REAL NOT NULL DEFAULT 0.5,
  status TEXT NOT NULL DEFAULT 'planned',
  difficulty TEXT NOT NULL DEFAULT 'medium',
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_fixed INTEGER NOT NULL DEFAULT 0,
  move_count INTEGER NOT NULL DEFAULT 0,
  needs_student_choice INTEGER NOT NULL DEFAULT 0,
  reason_code TEXT NOT NULL,
  reason_text TEXT NOT NULL,
  notes TEXT,
  completed_at TEXT,
  engine_version TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_study_tasks_user_date ON study_tasks(user_id, plan_date);

CREATE TABLE IF NOT EXISTS study_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS plan_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_at TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  shortfall_minutes INTEGER NOT NULL DEFAULT 0,
  calm_notice TEXT,
  summary_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_changes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  task_title TEXT NOT NULL,
  from_date TEXT,
  to_date TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  reason_text TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

-- Mock Paper Score Logging (R0)
CREATE TABLE IF NOT EXISTS paper_scores (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  title TEXT NOT NULL,
  source_label TEXT NOT NULL DEFAULT 'Student self-logged',
  test_date TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 180,
  marks_scored REAL NOT NULL,
  max_marks REAL NOT NULL,
  pending_written_marks REAL NOT NULL DEFAULT 0,
  chapter_splits_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paper_scores_user ON paper_scores(user_id);

-- Mistake Journal
CREATE TABLE IF NOT EXISTS mistakes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  chapter_title TEXT NOT NULL,
  category TEXT NOT NULL,
  prompt_summary TEXT NOT NULL,
  fix_note TEXT NOT NULL,
  is_unsolved INTEGER NOT NULL DEFAULT 0,
  image_data_url TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  logged_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mistakes_user ON mistakes(user_id, chapter_id);

CREATE TABLE IF NOT EXISTS mistake_reattempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mistake_id TEXT NOT NULL REFERENCES mistakes(id) ON DELETE CASCADE,
  attempt_date TEXT NOT NULL, -- YYYY-MM-DD
  correct INTEGER NOT NULL,
  note TEXT
);

-- Final Preparation Checklist
CREATE TABLE IF NOT EXISTS final_prep_checklist (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  label TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, subject_id, item_key)
);

-- Study Goals (per-user, target hours)
CREATE TABLE IF NOT EXISTS study_goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT,
  chapter_id TEXT,
  title TEXT NOT NULL,
  target_hours REAL NOT NULL DEFAULT 2.0,
  completed_hours REAL NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal', -- 'high' | 'normal'
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'completed'
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_study_goals_user ON study_goals(user_id);

-- Pseudonymous Competition & Live Chapter Activity Feed
CREATE TABLE IF NOT EXISTS peer_activity (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  actor_name TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
  subject_name TEXT NOT NULL,
  chapter_id TEXT,
  chapter_title TEXT NOT NULL,
  action_summary TEXT NOT NULL,
  evidence_status TEXT NOT NULL,
  remaining_hint TEXT NOT NULL,
  points_earned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS peer_questions (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  chapter_id TEXT,
  chapter_title TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  image_data_url TEXT,
  resolved INTEGER NOT NULL DEFAULT 0,
  accepted_answer_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_peer_questions_created ON peer_questions(created_at DESC);

CREATE TABLE IF NOT EXISTS peer_answers (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES peer_questions(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#059669',
  body TEXT NOT NULL,
  image_data_url TEXT,
  is_accepted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_peer_answers_question ON peer_answers(question_id, created_at ASC);

-- Notifications & Audit
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, -- 'daily_digest' | 'exam_reminder' | 'revision_due' | 'system'
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS xp_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  xp INTEGER NOT NULL,
  chapter_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_xp_events_user ON xp_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'deep',
  target_minutes INTEGER NOT NULL DEFAULT 25,
  actual_minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'completed' | 'aborted'
  started_at TEXT NOT NULL,
  paused_at TEXT,
  paused_seconds INTEGER NOT NULL DEFAULT 0,
  distraction_count INTEGER NOT NULL DEFAULT 0,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_user ON focus_sessions(user_id, started_at);
`;

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initializeSchema(db: DatabaseSync): void {
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  } catch {
    // :memory: databases do not require WAL
  }
  db.exec(SCHEMA_SQL);
  ensureColumn(db, 'profiles', 'leaderboard_opt_in', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(
    db,
    'profiles',
    'selected_subjects_json',
    `TEXT NOT NULL DEFAULT '["subj-math","subj-sci","subj-eng","subj-ben","subj-sst"]'`
  );
  ensureColumn(db, 'profiles', 'total_xp', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'profiles', 'today_xp', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'profiles', 'xp_date', 'TEXT');
  ensureColumn(db, 'profiles', 'streak_days', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'profiles', 'longest_streak', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'profiles', 'last_study_date', 'TEXT');
  ensureColumn(db, 'profiles', 'streak_freezes', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'profiles', 'school', "TEXT NOT NULL DEFAULT ''");

  ensureColumn(db, 'chapter_progress', 'entry_path', 'TEXT');
  ensureColumn(db, 'chapter_progress', 'study_mode', 'TEXT');
  ensureColumn(db, 'chapter_progress', 'lecture_or_ncert_done', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapter_progress', 'sample_paper_done', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapter_progress', 'is_completed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapter_progress', 'completed_topics_json', `TEXT NOT NULL DEFAULT '[]'`);
  ensureColumn(db, 'chapter_progress', 'studied_minutes', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'chapter_progress', 'focus_sessions_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'study_goals', 'priority', "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn(db, 'focus_sessions', 'mode', "TEXT NOT NULL DEFAULT 'deep'");
  ensureColumn(db, 'focus_sessions', 'paused_at', 'TEXT');
  ensureColumn(db, 'focus_sessions', 'paused_seconds', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'focus_sessions', 'distraction_count', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn(db, 'mistakes', 'is_unsolved', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'mistakes', 'image_data_url', 'TEXT');

  const pqCols = db.prepare(`PRAGMA table_info(peer_questions)`).all() as Array<{ name: string; notnull: number }>;
  const pqUserCol = pqCols.find((c) => c.name === 'user_id');
  if (pqUserCol && pqUserCol.notnull === 1) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN;
      CREATE TABLE peer_questions_new (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        author_name TEXT NOT NULL,
        avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
        subject_id TEXT NOT NULL,
        subject_name TEXT NOT NULL,
        chapter_id TEXT,
        chapter_title TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        image_data_url TEXT,
        resolved INTEGER NOT NULL DEFAULT 0,
        accepted_answer_id TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO peer_questions_new
        (id, user_id, author_name, avatar_color, subject_id, subject_name, chapter_id, chapter_title, title, body, image_data_url, resolved, created_at)
      SELECT id, user_id, author_name, avatar_color, subject_id, subject_name, chapter_id, chapter_title, title, body, image_data_url, COALESCE(is_resolved, 0), created_at FROM peer_questions;
      DROP TABLE peer_questions;
      ALTER TABLE peer_questions_new RENAME TO peer_questions;
      CREATE INDEX IF NOT EXISTS idx_peer_questions_created ON peer_questions(created_at DESC);

      CREATE TABLE peer_answers_new (
        id TEXT PRIMARY KEY,
        question_id TEXT NOT NULL REFERENCES peer_questions(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        author_name TEXT NOT NULL,
        avatar_color TEXT NOT NULL DEFAULT '#059669',
        body TEXT NOT NULL,
        image_data_url TEXT,
        is_accepted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      INSERT INTO peer_answers_new
        (id, question_id, user_id, author_name, avatar_color, body, image_data_url, is_accepted, created_at)
      SELECT id, question_id, user_id, author_name, avatar_color, body, image_data_url, is_accepted, created_at FROM peer_answers;
      DROP TABLE peer_answers;
      ALTER TABLE peer_answers_new RENAME TO peer_answers;
      CREATE INDEX IF NOT EXISTS idx_peer_answers_question ON peer_answers(question_id, created_at ASC);
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }

  ensureColumn(db, 'peer_questions', 'resolved', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'peer_questions', 'accepted_answer_id', 'TEXT');
}


