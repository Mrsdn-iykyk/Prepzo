import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { PrepzoStore } from './src/db/store';
import { formatGeminiHttpError } from './src/engine/geminiResilience';
import { isValidImageDataUrl } from './src/engine/voice';
import type { PlanActionExecutor } from './src/ai/gemini';

const PORT = 3000;
const COOKIE_NAME = 'prepzo_session';

const store = new PrepzoStore(process.env.PREPZO_DB_PATH || 'prepzo.db');

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const FIREBASE_PROJECT_ID = fs.existsSync(firebaseConfigPath)
  ? (JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as { projectId?: string }).projectId || ''
  : '';

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error('Could not fetch Firebase signing certificates.');
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  cachedFirebaseCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function decodeBase64Url(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64');
}

async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  name?: string;
}> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration is missing.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as { alg?: string; kid?: string };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token signature algorithm.');
  }
  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown Firebase signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(certPem, decodeBase64Url(sigB64));
  if (!validSig) {
    throw new Error('Invalid Firebase token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Firebase token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Firebase token missing subject.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase token expired.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Firebase token issued-at time is invalid.');
  }
  if (!payload.email || payload.email_verified !== true) {
    throw new Error('Verified Google email is required.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    name: payload.name,
  };
}

// Simple in-memory rate limiter for auth routes
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) return false;
  entry.count += 1;
  return true;
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      result[k] = decodeURIComponent(v);
    }
  }
  return result;
}

function getTokenFromRequest(req: Request): string {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_NAME] || '';
}

function isHttpsRequest(req: Request): boolean {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = isHttpsRequest(req);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 14 * 24 * 60 * 60 * 1000,
  });
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(COOKIE_NAME, {
    path: '/',
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
  });
}

interface AuthedRequest extends Request {
  authUser?: { userId: string; email: string; role: string };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = getTokenFromRequest(req);
  const user = store.getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.authUser = user;
  next();
}

// Simple in-memory rate limiter for public AI routes
const publicAiAttempts = new Map<string, { count: number; resetAt: number }>();
function checkPublicAiRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = publicAiAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    publicAiAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 40) return false;
  entry.count += 1;
  return true;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '150mb' }));

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Send origin only on cross-origin requests so HTTP-referrer-restricted Firebase Web API keys work reliably
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/firebase-runtime-config.js', (_req, res) => {
    const runtimeApiKey = (
      process.env.VITE_FIREBASE_API_KEY ||
      process.env.FIREBASE_API_KEY ||
      ''
    ).trim();
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`window.__PREPZO_FIREBASE_API_KEY__ = ${JSON.stringify(runtimeApiKey)};`);
  });

  const registerSchema = z.object({
    email: z.string().email().max(200),
    password: z.string().min(8).max(128),
    nickname: z.string().min(1).max(60),
    age: z.number().int().min(10).max(25),
    guardianEmail: z.string().email().max(200),
    consentAccepted: z.boolean(),
    selectedSubjectIds: z.array(z.string().min(1)).min(1).optional(),
  });

  app.post('/api/auth/register', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
      return;
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please check all required fields, including a valid email, guardian email, and 8+ character password.' });
      return;
    }
    if (!parsed.data.consentAccepted) {
      res.status(400).json({ error: 'Parental or guardian consent is required before creating a student account.' });
      return;
    }
    try {
      const result = store.registerUser(parsed.data);
      setSessionCookie(req, res, result.token);
      res.status(201).json({ userId: result.userId, role: result.role, token: result.token });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'ACCOUNT_EXISTS') {
        // Neutral existing account message per Blueprint Screen 2
        res.status(409).json({
          error: 'If this email is already registered, please sign in or use password reset.',
        });
        return;
      }
      res.status(400).json({ error: 'Could not complete registration.' });
    }
  });

  const loginSchema = z.object({
    email: z.string().email().max(200),
    password: z.string().min(1).max(128),
  });

  app.post('/api/auth/login', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
      return;
    }
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid email or password.' });
      return;
    }
    const result = store.loginUser(parsed.data.email, parsed.data.password);
    if (!result) {
      // Generic failure per Blueprint Screen 3
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    setSessionCookie(req, res, result.token);
    res.json({ userId: result.userId, role: result.role, token: result.token });
  });

  app.post('/api/auth/demo', (req, res) => {
    const mode = req.body?.mode === 'admin' ? 'admin' : 'student';
    const email = mode === 'admin' ? 'admin.demo@prepzo.local' : 'aarav.demo@prepzo.local';
    const pass = mode === 'admin' ? 'AdminPrepzo2027!' : 'DemoPrepzo2027!';
    const result = store.loginUser(email, pass);
    if (!result) {
      res.status(500).json({ error: 'Demo account unavailable.' });
      return;
    }
    setSessionCookie(req, res, result.token);
    res.json({ userId: result.userId, role: result.role, token: result.token });
  });

  app.post('/api/auth/firebase', async (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
      return;
    }
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const nicknameHint = typeof req.body?.nickname === 'string' ? req.body.nickname.trim() : undefined;
    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(idToken);
      const result = store.loginOrRegisterWithFirebase({
        uid: verified.uid,
        email: verified.email,
        nickname: nicknameHint || verified.name,
      });
      setSessionCookie(req, res, result.token);
      res.json({
        userId: result.userId,
        role: result.role,
        token: result.token,
        isNewUser: result.isNewUser,
        email: verified.email,
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Could not verify Google account.',
      });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = getTokenFromRequest(req);
    if (token) store.logoutToken(token);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  const resetSchema = z.object({
    email: z.string().email(),
    guardianEmail: z.string().email(),
    newPassword: z.string().min(8).max(128),
  });

  app.post('/api/auth/reset-password', (req, res) => {
    if (!checkAuthRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
      return;
    }
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid student email, guardian email, and 8+ character new password.' });
      return;
    }
    const ok = store.resetPassword(
      parsed.data.email,
      parsed.data.guardianEmail,
      parsed.data.newPassword
    );
    if (!ok) {
      res.status(400).json({ error: 'Unable to verify student and guardian email pair.' });
      return;
    }
    res.json({ ok: true, message: 'Password updated. You can now sign in.' });
  });

  app.get('/api/auth/session', (req, res) => {
    const token = getTokenFromRequest(req);
    const user = store.getUserByToken(token);
    res.json({ authenticated: Boolean(user) });
  });

  app.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
    try {
      const bundle = store.getUserDashboardBundle(req.authUser!.userId);
      res.json(bundle);
    } catch {
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Authentication required.' });
    }
  });

  const onboardingSchema = z.object({
    selectedSubjectIds: z.array(z.string().min(1)).min(1).optional(),
    exams: z
      .array(
        z.object({
          subjectId: z.string().min(1),
          examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          targetScore: z.number().int().min(33).max(100),
        })
      )
      .optional(),
    availability: z
      .array(
        z.object({
          dayOfWeek: z.number().int().min(0).max(6),
          freeMinutes: z.number().int().min(0).max(600),
          isLightHalfDay: z.boolean(),
        })
      )
      .optional(),
    profile: z
      .object({
        nickname: z.string().min(1).max(60).optional(),
        avatarColor: z.string().min(4).max(20).optional(),
        age: z.number().int().min(10).max(25).optional(),
        classLevel: z.string().min(2).max(30).optional(),
        school: z.string().max(120).optional(),
        mathVariant: z.enum(['Standard', 'Basic']).optional(),
        englishCourse: z.string().min(1).max(80).optional(),
        bengaliCourse: z.string().min(1).max(80).optional(),
        onboardingCompleted: z.boolean().optional(),
      })
      .optional(),
  });

  app.post('/api/subjects/selection', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      selectedSubjectIds: z.array(z.string().min(1)).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select at least one CBSE Class 10 subject.' });
      return;
    }
    try {
      const selectedSubjectIds = store.updateSelectedSubjects(
        req.authUser!.userId,
        parsed.data.selectedSubjectIds
      );
      res.json({ ok: true, selectedSubjectIds });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update subjects.' });
    }
  });

  app.post('/api/onboarding', requireAuth, (req: AuthedRequest, res) => {
    const parsed = onboardingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid setup details provided.' });
      return;
    }
    try {
      const plan = store.updateExamsAndAvailability(req.authUser!.userId, parsed.data);
      res.json({ ok: true, plan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid dates or schedule.' });
    }
  });

  const replanSchema = z.object({
    preserveToday: z.boolean().optional(),
    missedDaysCount: z.number().int().min(0).max(30).optional(),
    extraTodayMinutes: z.number().int().min(0).max(240).optional(),
    lowerTargets: z.boolean().optional(),
  });

  app.post('/api/plan/replan', requireAuth, (req: AuthedRequest, res) => {
    const parsed = replanSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid replan options.' });
      return;
    }
    const plan = store.replanForUser(req.authUser!.userId, parsed.data);
    res.json({ ok: true, plan });
  });

  app.post('/api/plan/shuffle', requireAuth, (req: AuthedRequest, res) => {
    const result = store.shuffleTodayTasks(req.authUser!.userId);
    res.json({ ok: true, ...result });
  });

  const cloudRestoreSchema = z.object({
    selectedSubjectIds: z.array(z.string().min(1)).max(16).optional(),
    profile: z
      .object({
        nickname: z.string().max(60).optional(),
        mathVariant: z.string().max(20).optional(),
        englishCourse: z.string().max(80).optional(),
        bengaliCourse: z.string().max(80).optional(),
        onboardingCompleted: z.boolean().optional(),
        totalXp: z.number().min(0).max(1_000_000).optional(),
        streakDays: z.number().min(0).max(3650).optional(),
        longestStreak: z.number().min(0).max(3650).optional(),
        lastStudyDate: z.string().max(30).optional(),
        streakFreezes: z.number().min(0).max(100).optional(),
        leaderboardOptIn: z.boolean().optional(),
      })
      .optional(),
    exams: z
      .array(
        z.object({
          subjectId: z.string(),
          examDate: z.string(),
          targetScore: z.number(),
          sourceNote: z.string().optional(),
        })
      )
      .max(25)
      .optional(),
    availability: z
      .array(
        z.object({
          dayOfWeek: z.number().int().min(0).max(6),
          freeMinutes: z.number().min(0).max(600),
          isLightHalfDay: z.boolean(),
        })
      )
      .max(7)
      .optional(),
    chapterProgress: z.array(z.any()).max(350).optional(),
    studyGoals: z.array(z.any()).max(100).optional(),
    paperScores: z.array(z.any()).max(100).optional(),
    mistakes: z.array(z.any()).max(200).optional(),
    completedFinalPrepKeys: z.array(z.string().max(100)).max(150).optional(),
    pinnedTasks: z.array(z.any()).max(100).optional(),
    focusHistory: z.array(z.any()).max(40).optional(),
  });

  app.post('/api/cloud/restore', requireAuth, (req: AuthedRequest, res) => {
    const parsed = cloudRestoreSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid cloud backup snapshot format.' });
      return;
    }
    try {
      const plan = store.restoreCloudSnapshot(req.authUser!.userId, parsed.data as never);
      res.json({ ok: true, plan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not restore cloud backup.' });
    }
  });

  const createTaskSchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    subjectId: z.string().min(1),
    chapterId: z.string().nullable(),
    title: z.string().min(2).max(160),
    category: z.enum([
      'learn',
      'concept_check',
      'practice',
      'revision',
      'chapter_test',
      'repair',
      'mock_paper',
      'mistake_review',
    ]),
    plannedMinutes: z.number().int().min(10).max(180),
    isPinned: z.boolean().default(true),
  });

  app.post('/api/tasks', requireAuth, (req: AuthedRequest, res) => {
    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid task input.' });
      return;
    }
    try {
      const id = store.addManualTask(req.authUser!.userId, parsed.data);
      res.status(201).json({ id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not add task.' });
    }
  });

  const updateTaskSchema = z.object({
    status: z.enum(['planned', 'in_progress', 'done', 'partly_done', 'skipped', 'moved']).optional(),
    actualMinutes: z.number().int().min(0).max(600).optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    notes: z.string().max(500).optional(),
    isPinned: z.boolean().optional(),
    moveToDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    subjectId: z.string().min(1).optional(),
    chapterId: z.string().nullable().optional(),
    title: z.string().min(2).max(160).optional(),
    category: z
      .enum([
        'learn',
        'concept_check',
        'practice',
        'revision',
        'chapter_test',
        'repair',
        'mock_paper',
        'mistake_review',
      ])
      .optional(),
    plannedMinutes: z.number().int().min(10).max(180).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });

  app.patch('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
    const parsed = updateTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid task update.' });
      return;
    }
    const { subjectId, chapterId, title, category, plannedMinutes, date, ...statusPatch } = parsed.data;
    const hasEditFields =
      subjectId !== undefined ||
      chapterId !== undefined ||
      title !== undefined ||
      category !== undefined ||
      plannedMinutes !== undefined ||
      date !== undefined;

    let ok = true;
    try {
      if (hasEditFields) {
        ok = store.replaceOrEditTask(req.authUser!.userId, String(req.params.id), {
          subjectId,
          chapterId,
          title,
          category,
          plannedMinutes,
          date,
        });
      }
      if (ok && Object.keys(statusPatch).length > 0) {
        ok = store.updateTaskStatus(req.authUser!.userId, String(req.params.id), statusPatch);
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update task.' });
      return;
    }
    if (!ok) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
    const ok = store.deleteTask(req.authUser!.userId, String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.json({ ok: true });
  });

  const timerSchema = z.object({
    action: z.enum(['start', 'stop']),
    elapsedSeconds: z.number().int().min(0).max(86400).optional(),
  });

  app.post('/api/tasks/:id/timer', requireAuth, (req: AuthedRequest, res) => {
    const parsed = timerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid timer command.' });
      return;
    }
    const result = store.startOrStopTimer(
      req.authUser!.userId,
      String(req.params.id),
      parsed.data.action,
      parsed.data.elapsedSeconds ?? 0
    );
    if (!result) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.json(result);
  });

  const practiceSchema = z.object({
    eventType: z.enum(['concept_check', 'question_accuracy', 'chapter_test']),
    totalItems: z.number().int().min(1).max(200),
    correctItems: z.number().int().min(0).max(200),
    includesPyq: z.boolean().default(false),
    textbookDone: z.boolean().optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    notes: z.string().max(400).optional(),
  });

  app.post('/api/chapters/:id/practice', requireAuth, (req: AuthedRequest, res) => {
    const parsed = practiceSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.correctItems > parsed.data.totalItems) {
      res.status(400).json({ error: 'Check your item counts (correct cannot exceed total).' });
      return;
    }
    try {
      const updated = store.logChapterPracticeOrCheck(req.authUser!.userId, {
        chapterId: String(req.params.id),
        ...parsed.data,
      });
      res.json({ ok: true, chapter: updated });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Chapter not found.' });
    }
  });

  const revisionSchema = z.object({
    recallPercent: z.number().min(0).max(100),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    isEarly: z.boolean().default(false),
  });

  app.post('/api/chapters/:id/revision', requireAuth, (req: AuthedRequest, res) => {
    const parsed = revisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recall score.' });
      return;
    }
    try {
      const result = store.submitRevision(req.authUser!.userId, {
        chapterId: String(req.params.id),
        ...parsed.data,
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Chapter not found.' });
    }
  });

  app.post('/api/chapters/:id/checklist', requireAuth, (req: AuthedRequest, res) => {
    const checklistId = String(req.body?.checklistId || '');
    if (!checklistId) {
      res.status(400).json({ error: 'checklistId is required.' });
      return;
    }
    const list = store.toggleChapterChecklist(
      req.authUser!.userId,
      String(req.params.id),
      checklistId,
      typeof req.body?.textbookDone === 'boolean' ? req.body.textbookDone : undefined
    );
    if (!list) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    res.json({ ok: true, checklistCompletedIds: list });
  });

  const roadmapSchema = z.object({
    entryPath: z.enum(['new', 'studied', 'revision']).optional(),
    studyMode: z.enum(['lecture', 'ncert']).optional(),
    lectureOrNcertDone: z.boolean().optional(),
    samplePaperDone: z.boolean().optional(),
    markCompleted: z.boolean().optional(),
    studiedMinutesToAdd: z.number().int().min(0).max(600).optional(),
  });

  app.patch('/api/chapters/:id/roadmap', requireAuth, (req: AuthedRequest, res) => {
    const parsed = roadmapSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid roadmap selection.' });
      return;
    }
    try {
      const chapter = store.updateChapterRoadmap(
        req.authUser!.userId,
        String(req.params.id),
        parsed.data
      );
      res.json({ ok: true, chapter });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Chapter not found.' });
    }
  });

  app.post('/api/chapters/:id/topics', requireAuth, (req: AuthedRequest, res) => {
    const topic = String(req.body?.topic || '').trim();
    if (!topic) {
      res.status(400).json({ error: 'Topic name is required.' });
      return;
    }
    try {
      const result = store.toggleChapterTopic(req.authUser!.userId, String(req.params.id), topic);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update topic.' });
    }
  });

  const revisionDateSchema = z.object({
    nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    resetToScientific: z.boolean().optional(),
  });

  app.patch('/api/chapters/:id/revision-date', requireAuth, (req: AuthedRequest, res) => {
    const parsed = revisionDateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid YYYY-MM-DD revision date.' });
      return;
    }
    try {
      const result = store.updateChapterRevisionDate(
        req.authUser!.userId,
        String(req.params.id),
        parsed.data
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update revision date.' });
    }
  });

  const goalCreateSchema = z.object({
    subjectId: z.string().nullable().default(null),
    chapterId: z.string().nullable().default(null),
    title: z.string().min(2).max(160),
    targetHours: z.number().min(0.5).max(100),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    priority: z.enum(['high', 'normal']).default('normal'),
  });

  app.post('/api/goals', requireAuth, (req: AuthedRequest, res) => {
    const parsed = goalCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check goal title, target hours, and due date.' });
      return;
    }
    const id = store.createStudyGoal(req.authUser!.userId, parsed.data);
    res.status(201).json({ id });
  });

  const goalPatchSchema = z.object({
    addHours: z.number().min(0).max(24).optional(),
    status: z.enum(['active', 'completed']).optional(),
    priority: z.enum(['high', 'normal']).optional(),
  });

  app.patch('/api/goals/:id', requireAuth, (req: AuthedRequest, res) => {
    const parsed = goalPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid goal update.' });
      return;
    }
    const ok = store.updateStudyGoal(req.authUser!.userId, String(req.params.id), parsed.data);
    if (!ok) {
      res.status(404).json({ error: 'Study goal not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/goals/:id', requireAuth, (req: AuthedRequest, res) => {
    const ok = store.deleteStudyGoal(req.authUser!.userId, String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Study goal not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.patch('/api/competition/opt-in', requireAuth, (req: AuthedRequest, res) => {
    const optIn = Boolean(req.body?.optIn);
    store.setLeaderboardOptIn(req.authUser!.userId, optIn);
    res.json({ ok: true, optIn });
  });

  const focusStartSchema = z.object({
    subjectId: z.string().min(1),
    chapterId: z.string().min(1),
    title: z.string().max(160).optional(),
    targetMinutes: z.number().int().min(10).max(180).default(45),
    mode: z.enum(['deep', 'pomodoro', 'sprint']).optional(),
  });

  app.post('/api/focus/start', requireAuth, (req: AuthedRequest, res) => {
    const parsed = focusStartSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Choose a valid subject, chapter, and focus duration.' });
      return;
    }
    try {
      const session = store.startFocusSession(req.authUser!.userId, parsed.data);
      res.status(201).json({ ok: true, session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start focus session.' });
    }
  });

  app.post('/api/focus/pause', requireAuth, (req: AuthedRequest, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    try {
      const session = store.pauseOrResumeFocusSession(req.authUser!.userId, sessionId, 'pause');
      res.json({ ok: true, session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not pause focus session.' });
    }
  });

  app.post('/api/focus/resume', requireAuth, (req: AuthedRequest, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    try {
      const session = store.pauseOrResumeFocusSession(req.authUser!.userId, sessionId, 'resume');
      res.json({ ok: true, session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not resume focus session.' });
    }
  });

  app.post('/api/focus/distraction', requireAuth, (req: AuthedRequest, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    const result = store.recordFocusDistraction(req.authUser!.userId, sessionId);
    res.json({ ok: true, ...result });
  });

  const focusCompleteSchema = z.object({
    sessionId: z.string().min(1),
    actualMinutes: z.number().int().min(0).max(240).optional(),
    aborted: z.boolean().optional(),
    distractionCount: z.number().int().min(0).max(500).optional(),
  });

  app.post('/api/focus/complete', requireAuth, (req: AuthedRequest, res) => {
    const parsed = focusCompleteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid focus session completion payload.' });
      return;
    }
    try {
      const result = store.completeFocusSession(req.authUser!.userId, parsed.data);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not complete focus session.' });
    }
  });

  // Server-side Gemini AI Integration Routes
  const aiAttachmentSchema = z.object({
    id: z.string().max(120).default(() => crypto.randomUUID()),
    name: z.string().min(1).max(260),
    mimeType: z.string().min(3).max(120),
    sizeBytes: z.number().int().min(0).max(120_000_000).default(0),
    kind: z.enum(['image', 'pdf', 'audio', 'video', 'text']),
    base64Data: z.string().optional(),
    textContent: z.string().max(1_500_000).optional(),
  });

  const aiHistoryItemSchema = z.object({
    role: z.enum(['user', 'model']),
    text: z.string().max(24_000),
  });

  const aiChatSchema = z.object({
    prompt: z.string().max(200_000).default(''),
    chapterId: z.string().nullable().optional(),
    history: z.array(aiHistoryItemSchema).max(100).default([]),
    attachments: z.array(aiAttachmentSchema).default([]),
    deepMode: z.boolean().default(true),
  });

  function buildTutorContextAndExecutor(userId: string, chapterId?: string | null) {
    const bundle = store.getUserDashboardBundle(userId);
    const activeCh = chapterId ? bundle.chapters.find((c) => c.chapterId === chapterId) ?? null : null;
    const weakestChapters = [...bundle.chapters]
      .filter((c) => c.assessmentScope === 'board_examined')
      .sort((a, b) => a.mastery.score - b.mastery.score)
      .slice(0, 3)
      .map((c) => ({ title: c.title, subjectName: c.subjectName, masteryScore: c.mastery.score }));

    const todayTasks = bundle.tasks
      .filter((t) => t.date === bundle.today)
      .map((t) => ({
        id: t.id,
        subjectId: t.subjectId,
        subjectName: t.subjectName,
        title: t.title,
        plannedMinutes: t.plannedMinutes,
        status: t.status,
      }));

    const studentContext = {
      nickname: bundle.profile.nickname,
      mathVariant: bundle.profile.mathVariant,
      today: bundle.today,
      activeChapter: activeCh
        ? {
            subjectName: activeCh.subjectName,
            title: activeCh.title,
            topics: activeCh.topics,
            state: activeCh.state,
            masteryScore: activeCh.mastery.score,
            topGainAction: activeCh.mastery.topGainAction,
          }
        : null,
      openMistakes: bundle.mistakes.filter((m) => m.status === 'open'),
      weakestChapters,
      availableSubjects: bundle.subjects.map((s) => ({ id: s.id, name: s.name })),
      todayTasks,
    };

    const allowedCategories = new Set([
      'learn',
      'concept_check',
      'practice',
      'revision',
      'chapter_test',
      'repair',
      'mock_paper',
      'mistake_review',
    ]);

    const executePlanAction: PlanActionExecutor = (actionName, args) => {
      try {
        if (actionName === 'add_study_task') {
          const subjectId =
            typeof args.subjectId === 'string' && bundle.subjects.some((s) => s.id === args.subjectId)
              ? args.subjectId
              : bundle.subjects[0]?.id || 'subj-math';
          const chapterIdArg = typeof args.chapterId === 'string' ? args.chapterId : null;
          const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 160) : 'Custom study session';
          const category =
            typeof args.category === 'string' && allowedCategories.has(args.category) ? args.category : 'practice';
          const plannedMinutes = Math.max(15, Math.min(120, Number(args.plannedMinutes) || 40));
          const date =
            typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : bundle.today;

          store.addManualTask(userId, {
            date,
            subjectId,
            chapterId: chapterIdArg,
            title,
            category,
            plannedMinutes,
            isPinned: true,
          });
          return { ok: true, planUpdated: true, summary: `Added "${title}" (${plannedMinutes}m on ${date}).` };
        }

        if (actionName === 'replace_study_task') {
          const taskId = typeof args.taskId === 'string' ? args.taskId : todayTasks[0]?.id || '';
          if (!taskId) {
            return { ok: false, planUpdated: false, summary: 'No matching task found to replace.' };
          }
          const ok = store.replaceOrEditTask(userId, taskId, {
            subjectId: typeof args.subjectId === 'string' ? args.subjectId : undefined,
            chapterId: typeof args.chapterId === 'string' ? args.chapterId : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            category:
              typeof args.category === 'string' && allowedCategories.has(args.category) ? args.category : undefined,
            plannedMinutes: args.plannedMinutes !== undefined ? Number(args.plannedMinutes) : undefined,
          });
          return ok
            ? { ok: true, planUpdated: true, summary: `Updated task to "${String(args.title || 'new block')}".` }
            : { ok: false, planUpdated: false, summary: 'Task not found to replace.' };
        }

        if (actionName === 'shuffle_study_plan') {
          const res = store.shuffleTodayTasks(userId);
          return { ok: true, planUpdated: res.shuffledCount > 0, summary: res.message };
        }

        if (actionName === 'replan_extra_time') {
          const extra =
            args.extraTodayMinutes !== undefined ? Math.max(0, Math.min(180, Number(args.extraTodayMinutes))) : 0;
          const lowerTargets = Boolean(args.lowerTargets);
          store.replanForUser(userId, {
            preserveToday: false,
            extraTodayMinutes: extra,
            lowerTargets,
          });
          return { ok: true, planUpdated: true, summary: 'Rebuilt your study timetable.' };
        }

        return { ok: false, planUpdated: false, summary: 'Unsupported plan action.' };
      } catch (err) {
        return {
          ok: false,
          planUpdated: false,
          summary: err instanceof Error ? err.message : 'Could not apply timetable change.',
        };
      }
    };

    return { studentContext, executePlanAction };
  }

  app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = aiChatSchema.safeParse(req.body);
    if (
      !parsed.success ||
      (!parsed.data.prompt.trim() && parsed.data.attachments.length === 0)
    ) {
      res.status(400).json({ error: 'Please enter a question or attach study files for AI Guru.' });
      return;
    }
    try {
      const { askAstraTutor } = await import('./src/ai/gemini');
      const { studentContext, executePlanAction } = buildTutorContextAndExecutor(
        req.authUser!.userId,
        parsed.data.chapterId
      );

      const result = await askAstraTutor({
        prompt: parsed.data.prompt,
        history: parsed.data.history,
        attachments: parsed.data.attachments,
        deepMode: parsed.data.deepMode,
        studentContext,
        executePlanAction,
      });
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  const aiVoiceSchema = z.object({
    audioBase64: z.string().min(20).max(55_000_000),
    mimeType: z.string().min(4).max(80),
    chapterId: z.string().nullable().optional(),
    history: z.array(aiHistoryItemSchema).max(100).default([]),
    attachments: z.array(aiAttachmentSchema).default([]),
    deepMode: z.boolean().default(true),
  });

  app.post('/api/ai/voice', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = aiVoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please record a clear audio question for PREPZO Voice.' });
      return;
    }
    try {
      const { askAstraVoiceAudio } = await import('./src/ai/gemini');
      const { studentContext, executePlanAction } = buildTutorContextAndExecutor(
        req.authUser!.userId,
        parsed.data.chapterId
      );
      const result = await askAstraVoiceAudio({
        audioBase64: parsed.data.audioBase64,
        mimeType: parsed.data.mimeType,
        history: parsed.data.history,
        attachments: parsed.data.attachments,
        deepMode: parsed.data.deepMode,
        studentContext,
        executePlanAction,
      });
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  const aiTtsSchema = z.object({
    text: z.string().min(1).max(10_000),
    voiceName: z.enum(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']).default('Zephyr'),
    style: z.string().max(240).optional(),
  });

  app.post('/api/ai/tts', requireAuth, async (req, res) => {
    const parsed = aiTtsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide text for voice synthesis.' });
      return;
    }
    try {
      const { synthesizeAstraSpeech } = await import('./src/ai/gemini');
      const result = await synthesizeAstraSpeech(parsed.data);
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  // Open AI Guru endpoints (anyone can talk, upload unlimited study material, & use two-way voice)
  app.post('/api/ai/public/chat', async (req, res) => {
    if (!checkPublicAiRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many requests in one minute. Please pause briefly.' });
      return;
    }
    const parsed = aiChatSchema.safeParse(req.body);
    if (
      !parsed.success ||
      (!parsed.data.prompt.trim() && parsed.data.attachments.length === 0)
    ) {
      res.status(400).json({ error: 'Please enter a question or upload study files for AI Guru.' });
      return;
    }
    try {
      const { askAstraTutor } = await import('./src/ai/gemini');
      const result = await askAstraTutor({
        prompt: parsed.data.prompt,
        history: parsed.data.history,
        attachments: parsed.data.attachments,
        deepMode: parsed.data.deepMode,
        isGuest: true,
        studentContext: null,
      });
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  app.post('/api/ai/public/voice', async (req, res) => {
    if (!checkPublicAiRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many requests in one minute. Please pause briefly.' });
      return;
    }
    const parsed = aiVoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please record a clear voice question for AI Guru.' });
      return;
    }
    try {
      const { askAstraVoiceAudio } = await import('./src/ai/gemini');
      const result = await askAstraVoiceAudio({
        audioBase64: parsed.data.audioBase64,
        mimeType: parsed.data.mimeType,
        history: parsed.data.history,
        attachments: parsed.data.attachments,
        deepMode: parsed.data.deepMode,
        isGuest: true,
        studentContext: null,
      });
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  app.post('/api/ai/public/tts', async (req, res) => {
    if (!checkPublicAiRateLimit(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many requests in one minute. Please pause briefly.' });
      return;
    }
    const parsed = aiTtsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide text for voice synthesis.' });
      return;
    }
    try {
      const { synthesizeAstraSpeech } = await import('./src/ai/gemini');
      const result = await synthesizeAstraSpeech(parsed.data);
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  const aiQuizGenSchema = z.object({
    chapterId: z.string().min(1),
    mode: z.enum(['concept_check', 'question_accuracy', 'chapter_test']).default('concept_check'),
    count: z.number().int().min(3).max(8).default(5),
  });

  app.post('/api/ai/generate-quiz', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = aiQuizGenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Choose a valid chapter and quiz mode.' });
      return;
    }
    const bundle = store.getUserDashboardBundle(req.authUser!.userId);
    const chapter = bundle.chapters.find((c) => c.chapterId === parsed.data.chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    try {
      const { generateChapterQuiz } = await import('./src/ai/gemini');
      const quiz = await generateChapterQuiz({
        subjectName: chapter.subjectName,
        chapterTitle: chapter.title,
        topics: chapter.topics,
        mode: parsed.data.mode,
        count: parsed.data.count,
      });
      res.json({
        chapterId: chapter.chapterId,
        chapterTitle: chapter.title,
        subjectName: chapter.subjectName,
        mode: parsed.data.mode,
        ...quiz,
      });
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  const aiQuizSubmitSchema = z.object({
    chapterId: z.string().min(1),
    eventType: z.enum(['concept_check', 'question_accuracy', 'chapter_test']),
    totalItems: z.number().int().min(1).max(30),
    correctItems: z.number().int().min(0).max(30),
    wrongItems: z
      .array(
        z.object({
          promptSummary: z.string().min(2).max(300),
          fixNote: z.string().min(2).max(300),
        })
      )
      .default([]),
  });

  app.post('/api/ai/submit-quiz', requireAuth, (req: AuthedRequest, res) => {
    const parsed = aiQuizSubmitSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.correctItems > parsed.data.totalItems) {
      res.status(400).json({ error: 'Invalid quiz submission.' });
      return;
    }
    try {
      const chapter = store.recordVerifiedAiQuiz(req.authUser!.userId, parsed.data);
      res.json({ ok: true, chapter });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not record quiz result.' });
    }
  });

  app.post('/api/ai/coach', requireAuth, async (req: AuthedRequest, res) => {
    const mistakeId = String(req.body?.mistakeId || '');
    const bundle = store.getUserDashboardBundle(req.authUser!.userId);
    const mistake = bundle.mistakes.find((m) => m.id === mistakeId);
    if (!mistake) {
      res.status(404).json({ error: 'Mistake not found.' });
      return;
    }
    const subj = bundle.subjects.find((s) => s.id === mistake.subjectId);
    try {
      const { analyzeMistakeCoach } = await import('./src/ai/gemini');
      const result = await analyzeMistakeCoach({
        subjectName: subj?.name ?? 'CBSE Class 10',
        chapterTitle: mistake.chapterTitle,
        category: mistake.category,
        promptSummary: mistake.promptSummary,
        fixNote: mistake.fixNote,
        isUnsolved: mistake.isUnsolved,
        imageDataUrl: mistake.imageDataUrl,
      });
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  const aiStepAssistSchema = z.object({
    chapterId: z.string().min(1),
    stepId: z.enum([
      'foundation',
      'concept_check',
      'practice',
      'recall',
      'mistakes',
      'chapter_test',
      'sample_paper',
      'focus_hint',
    ]),
    customQuestion: z.string().max(600).optional(),
  });

  app.post('/api/ai/step-assist', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = aiStepAssistSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid chapter and roadmap step.' });
      return;
    }
    const bundle = store.getUserDashboardBundle(req.authUser!.userId);
    const chapter = bundle.chapters.find((c) => c.chapterId === parsed.data.chapterId);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    try {
      const { generateStepAssist } = await import('./src/ai/gemini');
      const openMistakes = bundle.mistakes
        .filter((m) => m.chapterId === chapter.chapterId && m.status === 'open')
        .map((m) => ({ category: m.category, promptSummary: m.promptSummary }));
      const result = await generateStepAssist({
        subjectName: chapter.subjectName,
        chapterTitle: chapter.title,
        topics: chapter.topics,
        stepId: parsed.data.stepId,
        customQuestion: parsed.data.customQuestion,
        openMistakes,
      });
      res.json(result);
    } catch (err) {
      const { httpStatus, clientMessage } = formatGeminiHttpError(err);
      res.status(httpStatus).json({ error: clientMessage });
    }
  });

  const mistakeSchema = z.object({
    subjectId: z.string().min(1),
    chapterId: z.string().min(1),
    category: z.enum([
      'concept',
      'calculation',
      'memory',
      'presentation',
      'time',
      'carelessness',
      'misread',
      'unsolved',
    ]),
    promptSummary: z.string().min(3).max(400),
    fixNote: z.string().max(400).optional(),
    isUnsolved: z.boolean().optional(),
    imageDataUrl: z.string().nullable().optional(),
  });

  app.post('/api/mistakes', requireAuth, (req: AuthedRequest, res) => {
    const parsed = mistakeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete all mistake details.' });
      return;
    }
    const { imageDataUrl, isUnsolved, fixNote } = parsed.data;
    if (!isUnsolved && parsed.data.category !== 'unsolved' && (!fixNote || fixNote.trim().length < 3)) {
      res.status(400).json({ error: 'Please enter a short fix note (3+ chars), or mark the question as Not done yet.' });
      return;
    }
    if (imageDataUrl && !isValidImageDataUrl(imageDataUrl)) {
      res.status(400).json({ error: 'Invalid image format or size. Upload PNG/JPG/WebP under 2 MB.' });
      return;
    }
    try {
      const id = store.logMistake(req.authUser!.userId, parsed.data);
      res.status(201).json({ id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not log mistake.' });
    }
  });

  app.post('/api/mistakes/:id/reattempt', requireAuth, (req: AuthedRequest, res) => {
    const correct = Boolean(req.body?.correct);
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : undefined;
    const result = store.logMistakeReattempt(
      req.authUser!.userId,
      String(req.params.id),
      correct,
      note
    );
    if (!result) {
      res.status(404).json({ error: 'Mistake not found.' });
      return;
    }
    res.json({ ok: true, result });
  });

  const peerQuestionSchema = z.object({
    subjectId: z.string().min(1),
    chapterId: z.string().nullable().optional(),
    title: z.string().min(4).max(200),
    body: z.string().min(4).max(2000),
    imageDataUrl: z.string().nullable().optional(),
  });

  app.post('/api/compete/questions', requireAuth, (req: AuthedRequest, res) => {
    const parsed = peerQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a clear question title and description.' });
      return;
    }
    if (parsed.data.imageDataUrl && !isValidImageDataUrl(parsed.data.imageDataUrl)) {
      res.status(400).json({ error: 'Uploaded photo must be a PNG, JPG, or WebP under 2 MB.' });
      return;
    }
    try {
      const id = store.createPeerQuestion(req.authUser!.userId, parsed.data);
      res.status(201).json({ id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not post question.' });
    }
  });

  const peerAnswerSchema = z.object({
    body: z.string().min(2).max(2000),
    imageDataUrl: z.string().nullable().optional(),
  });

  app.post('/api/compete/questions/:id/answers', requireAuth, (req: AuthedRequest, res) => {
    const parsed = peerAnswerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Write a helpful explanation before posting.' });
      return;
    }
    if (parsed.data.imageDataUrl && !isValidImageDataUrl(parsed.data.imageDataUrl)) {
      res.status(400).json({ error: 'Uploaded photo must be a PNG, JPG, or WebP under 2 MB.' });
      return;
    }
    try {
      const result = store.addPeerAnswer(req.authUser!.userId, String(req.params.id), parsed.data);
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not post answer.' });
    }
  });

  app.patch('/api/compete/questions/:id/resolve', requireAuth, (req: AuthedRequest, res) => {
    const acceptedAnswerId = typeof req.body?.acceptedAnswerId === 'string' ? req.body.acceptedAnswerId : null;
    const ok = store.resolvePeerQuestion(req.authUser!.userId, String(req.params.id), acceptedAnswerId);
    if (!ok) {
      res.status(403).json({ error: 'Only the question author can mark this doubt resolved.' });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/compete/questions/:id', requireAuth, (req: AuthedRequest, res) => {
    const ok = store.deletePeerQuestion(req.authUser!.userId, String(req.params.id));
    if (!ok) {
      res.status(403).json({ error: 'Only the question author can delete this question.' });
      return;
    }
    res.json({ ok: true });
  });

  const paperSchema = z.object({
    subjectId: z.string().min(1),
    title: z.string().min(2).max(150),
    sourceLabel: z.string().min(2).max(120).default('Student self-logged'),
    testDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    durationMinutes: z.number().int().min(15).max(300),
    marksScored: z.number().min(0).max(200),
    maxMarks: z.number().min(1).max(200),
    pendingWrittenMarks: z.number().min(0).max(200).optional(),
    notes: z.string().max(400).optional(),
  });

  app.post('/api/papers', requireAuth, (req: AuthedRequest, res) => {
    const parsed = paperSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.marksScored > parsed.data.maxMarks) {
      res.status(400).json({ error: 'Check paper score values (scored cannot exceed max marks).' });
      return;
    }
    try {
      const id = store.logPaperScore(req.authUser!.userId, parsed.data);
      res.status(201).json({ id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not log paper score.' });
    }
  });

  app.post('/api/final-prep/:id/toggle', requireAuth, (req: AuthedRequest, res) => {
    const ok = store.toggleFinalPrepChecklist(req.authUser!.userId, String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Checklist item not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.patch('/api/preferences', requireAuth, (req: AuthedRequest, res) => {
    store.updatePreferencesAndNotifications(req.authUser!.userId, req.body ?? {});
    res.json({ ok: true });
  });

  app.post('/api/consent/withdraw', requireAuth, (req: AuthedRequest, res) => {
    store.withdrawConsent(req.authUser!.userId);
    res.json({ ok: true });
  });

  app.get('/api/account/export', requireAuth, (req: AuthedRequest, res) => {
    const data = store.exportUserData(req.authUser!.userId);
    res.setHeader('Content-Disposition', 'attachment; filename="prepzo-study-export.json"');
    res.json(data);
  });

  app.delete('/api/account', requireAuth, (req: AuthedRequest, res) => {
    store.deleteAccount(req.authUser!.userId);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Admin Syllabus Import & Verification
  app.get('/api/admin/syllabus', requireAuth, (req: AuthedRequest, res) => {
    try {
      const overview = store.getAdminOverview(req.authUser!.role);
      res.json(overview);
    } catch {
      res.status(403).json({ error: 'Administrator access required.' });
    }
  });

  const adminSyllabusSchema = z.object({
    board: z.string().min(2).max(40),
    classLevel: z.string().min(2).max(40),
    session: z.string().min(4).max(20),
    versionLabel: z.string().min(2).max(100),
    sourceLabel: z.string().min(2).max(200),
    sourceUrl: z.string().url(),
    verifierName: z.string().optional(),
    verifiedAt: z.string().optional(),
    publishNow: z.boolean(),
    subjects: z.array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
        courseVariant: z.string().min(1),
        chapters: z.array(
          z.object({
            chapterNumber: z.number().int().min(1),
            title: z.string().min(1),
            marksWeight: z.number().int().min(1).max(100),
            assessmentScope: z.enum(['board_examined', 'school_assessed_only']),
            topics: z.array(z.string()),
          })
        ),
      })
    ),
  });

  app.post('/api/admin/syllabus', requireAuth, (req: AuthedRequest, res) => {
    if (req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }
    const parsed = adminSyllabusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid syllabus import format. Source URL and structure are required.' });
      return;
    }
    try {
      const result = store.importAndVerifySyllabus(
        req.authUser!.userId,
        req.authUser!.role,
        parsed.data
      );
      res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'UNVERIFIED_SYLLABUS_BLOCKED') {
        res.status(400).json({
          error: 'Publishing blocked: verifier name, verification date, and official source URL are mandatory.',
        });
        return;
      }
      res.status(400).json({ error: 'Could not import syllabus.' });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite dev middleware vs production dist
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest') || filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      // Do not serve index.html for missing static chunks/assets
      if (req.path.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(req.path)) {
        res.status(404).send('Asset not found.');
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PREPZO R0 running on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
