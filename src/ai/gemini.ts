import { GoogleGenAI, Type, ThinkingLevel, type FunctionDeclaration } from '@google/genai';

const MODEL = 'gemini-4-hydrogen';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface GeneratedQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  conceptTag: string;
  fixRule: string;
}

export interface PlanToolResult {
  ok: boolean;
  planUpdated: boolean;
  summary: string;
}

export type PlanActionName =
  | 'add_study_task'
  | 'replace_study_task'
  | 'shuffle_study_plan'
  | 'replan_extra_time';

export type PlanActionExecutor = (
  actionName: PlanActionName,
  args: Record<string, unknown>
) => Promise<PlanToolResult> | PlanToolResult;

const TIMETABLE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'add_study_task',
    description:
      'Add a new custom CBSE Class 10 study task or chapter block to the student study plan (defaults to today).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        subjectId: {
          type: Type.STRING,
          description: 'Subject ID from availableSubjects (e.g. subj-math, subj-sci, subj-eng, subj-ben, subj-sst, subj-agr).',
        },
        chapterId: {
          type: Type.STRING,
          description: 'Optional chapter ID if the task focuses on a specific chapter.',
        },
        title: {
          type: Type.STRING,
          description: 'Clear actionable title for the study task.',
        },
        category: {
          type: Type.STRING,
          description: 'One of: learn, concept_check, practice, revision, chapter_test, repair, mock_paper, mistake_review.',
        },
        plannedMinutes: {
          type: Type.INTEGER,
          description: 'Planned duration in minutes (15 to 120).',
        },
        date: {
          type: Type.STRING,
          description: 'Optional YYYY-MM-DD date; defaults to today.',
        },
      },
      required: ['subjectId', 'title', 'plannedMinutes'],
    },
  },
  {
    name: 'replace_study_task',
    description:
      'Replace or edit an existing study task on the student timetable (change its chapter, subject, title, duration, or category).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskId: {
          type: Type.STRING,
          description: 'ID of the existing task from todayTasks to replace or edit.',
        },
        subjectId: { type: Type.STRING, description: 'New subject ID.' },
        chapterId: { type: Type.STRING, description: 'New chapter ID (optional).' },
        title: { type: Type.STRING, description: 'Updated task title.' },
        category: {
          type: Type.STRING,
          description: 'Updated category (learn, concept_check, practice, revision, chapter_test, repair, mock_paper, mistake_review).',
        },
        plannedMinutes: { type: Type.INTEGER, description: 'Updated planned minutes (15 to 120).' },
      },
      required: ['taskId', 'title'],
    },
  },
  {
    name: 'shuffle_study_plan',
    description: 'Shuffle today’s unpinned pending study tasks for fresh subject and chapter variety.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'replan_extra_time',
    description: 'Rebuild/replan the study timetable, optionally adding extra minutes today or compressing targets.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        extraTodayMinutes: {
          type: Type.INTEGER,
          description: 'Extra study minutes available today (0 to 180).',
        },
        lowerTargets: {
          type: Type.BOOLEAN,
          description: 'True if student wants lighter targets today.',
        },
      },
    },
  },
];

export async function askAstraTutor(params: {
  prompt: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  studentContext: {
    nickname: string;
    mathVariant: string;
    today?: string;
    activeChapter?: {
      subjectName: string;
      title: string;
      topics: string[];
      state: string;
      masteryScore: number;
      topGainAction: string;
    } | null;
    openMistakes: Array<{ chapterTitle: string; category: string; promptSummary: string; fixNote: string }>;
    weakestChapters: Array<{ title: string; subjectName: string; masteryScore: number }>;
    availableSubjects?: Array<{ id: string; name: string }>;
    todayTasks?: Array<{ id: string; subjectId: string; subjectName: string; title: string; plannedMinutes: number; status: string }>;
  };
  executePlanAction?: PlanActionExecutor;
}): Promise<{ reply: string; planUpdated: boolean; actionSummary?: string }> {
  const ai = getAiClient();
  const { prompt, history, studentContext, executePlanAction } = params;

  const ctxLines: string[] = [
    `Student: ${studentContext.nickname} (CBSE Class 10, Mathematics ${studentContext.mathVariant}).${studentContext.today ? ` Today is ${studentContext.today}.` : ''}`,
  ];
  if (studentContext.activeChapter) {
    const ch = studentContext.activeChapter;
    ctxLines.push(
      `Focused Chapter: ${ch.subjectName} — "${ch.title}" (Topics: ${ch.topics.join(', ')}; Current state: ${ch.state}; Mastery: ${ch.masteryScore}/100; Next gap: ${ch.topGainAction}).`
    );
  }
  if (studentContext.availableSubjects && studentContext.availableSubjects.length > 0) {
    ctxLines.push(
      `Enrolled subjects (use exact IDs when editing timetable): ${studentContext.availableSubjects
        .map((s) => `${s.id} = ${s.name}`)
        .join(', ')}.`
    );
  }
  if (studentContext.todayTasks && studentContext.todayTasks.length > 0) {
    ctxLines.push(
      `Today's tasks: ${studentContext.todayTasks
        .map((t) => `[taskId="${t.id}" | ${t.subjectName} | ${t.plannedMinutes}m | ${t.status}] ${t.title}`)
        .join(' ; ')}.`
    );
  }
  if (studentContext.weakestChapters.length > 0) {
    ctxLines.push(
      `Weakest chapters right now: ${studentContext.weakestChapters
        .map((w) => `${w.title} (${w.subjectName}, ${w.masteryScore}/100)`)
        .join('; ')}.`
    );
  }
  if (studentContext.openMistakes.length > 0) {
    ctxLines.push(
      `Open mistakes in journal: ${studentContext.openMistakes
        .slice(0, 4)
        .map((m) => `[${m.chapterTitle} · ${m.category}] ${m.promptSummary}`)
        .join(' | ')}.`
    );
  }

  const contents: Array<Record<string, unknown>> = [
    ...history.slice(-8).map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: prompt }],
    },
  ];

  const systemInstruction = [
    'You are PREPZO Astra Tutor, a clear, encouraging, academically rigorous CBSE Class 10 study coach across Mathematics, Science, English, Bengali, Social Science, and Agriculture (408).',
    'You CAN edit the student’s live study plan when they ask to add a task, replace a task, shuffle today’s plan, or replan with extra/less time by calling the provided timetable tools directly.',
    'Format math expressions using KaTeX-compatible LaTeX delimiters: inline $...$ or display $$...$$.',
    'Never claim to predict actual CBSE board exam marks. Never reproduce copyrighted textbook pages verbatim — explain concepts clearly in your own words, give concrete examples, and end with 1 actionable next step aligned to the student’s mastery roadmap.',
    'Keep responses crisp, well-structured with short bullet points, and under 260 words unless the student asks for a full step-by-step derivation.',
    `Live student context:\n${ctxLines.join('\n')}`,
  ].join('\n\n');

  let planUpdated = false;
  const actionSummaries: string[] = [];

  for (let round = 0; round < 3; round++) {
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: contents as never,
      config: {
        systemInstruction,
        ...(executePlanAction
          ? { tools: [{ functionDeclarations: TIMETABLE_TOOL_DECLARATIONS }] }
          : {}),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const calls = response.functionCalls;
    if (calls && calls.length > 0 && executePlanAction) {
      const modelContent = response.candidates?.[0]?.content;
      if (modelContent) {
        contents.push(modelContent as unknown as Record<string, unknown>);
      }

      const functionResponseParts: Array<Record<string, unknown>> = [];
      for (const call of calls) {
        const name = call.name as PlanActionName;
        const args = (call.args ?? {}) as Record<string, unknown>;
        const toolOutcome = await executePlanAction(name, args);
        if (toolOutcome.planUpdated) planUpdated = true;
        if (toolOutcome.summary) actionSummaries.push(toolOutcome.summary);
        functionResponseParts.push({
          functionResponse: {
            name: call.name,
            response: { result: toolOutcome },
          },
        });
      }

      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });
      continue;
    }

    const text = response.text?.trim();
    if (!text) {
      if (actionSummaries.length > 0) {
        return {
          reply: `Done! ${actionSummaries.join(' ')}`,
          planUpdated,
          actionSummary: actionSummaries.join(' · '),
        };
      }
      throw new Error('Gemini returned an empty response.');
    }
    return {
      reply: text,
      planUpdated,
      actionSummary: actionSummaries.length > 0 ? actionSummaries.join(' · ') : undefined,
    };
  }

  return {
    reply: actionSummaries.length > 0 ? `Updated your plan: ${actionSummaries.join(' ')}` : 'Done.',
    planUpdated,
    actionSummary: actionSummaries.length > 0 ? actionSummaries.join(' · ') : undefined,
  };
}

export async function generateChapterQuiz(params: {
  subjectName: string;
  chapterTitle: string;
  topics: string[];
  mode: 'concept_check' | 'question_accuracy' | 'chapter_test';
  count?: number;
}): Promise<{ questions: GeneratedQuizQuestion[] }> {
  const ai = getAiClient();
  const count = Math.min(8, Math.max(3, params.count ?? 5));

  const modeDescription =
    params.mode === 'concept_check'
      ? 'foundational conceptual understanding and common NCERT Class 10 pitfalls'
      : params.mode === 'chapter_test'
        ? 'CBSE board-style application, assertion/numerical reasoning, and higher-order thinking'
        : 'CBSE Class 10 board & previous-year pattern practice questions';

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `Create ${count} original CBSE Class 10 multiple-choice questions for Subject "${params.subjectName}", Chapter "${params.chapterTitle}" (Key topics: ${params.topics.join(', ')}). Focus on ${modeDescription}. For Mathematics/Science formulas use standard Unicode or inline $...$ LaTeX. For Bengali subject, write questions and options in Bengali (with clear English hints if grammatical). Each question must have exactly 4 distinct options.`,
    config: {
      systemInstruction:
        'You are an expert CBSE Class 10 assessment author. Produce accurate, unambiguous original board-aligned questions with concise explanations and a 1-sentence mistake-prevention fix rule.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                question: { type: Type.STRING },
                options: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                correctIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
                conceptTag: { type: Type.STRING },
                fixRule: { type: Type.STRING },
              },
              required: [
                'id',
                'question',
                'options',
                'correctIndex',
                'explanation',
                'conceptTag',
                'fixRule',
              ],
            },
          },
        },
        required: ['questions'],
      },
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const raw = response.text;
  if (!raw) {
    throw new Error('Gemini returned an empty quiz payload.');
  }
  const parsed = JSON.parse(raw) as { questions: GeneratedQuizQuestion[] };
  if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
    throw new Error('Quiz generation did not return valid questions.');
  }

  return {
    questions: parsed.questions.map((q, idx) => ({
      id: q.id || `q-${idx + 1}`,
      question: q.question,
      options: Array.isArray(q.options) ? q.options.slice(0, 4) : [],
      correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex) || 0)),
      explanation: q.explanation,
      conceptTag: q.conceptTag,
      fixRule: q.fixRule,
    })),
  };
}

import { extractImageMimeAndBase64 } from '../engine/voice';

export async function analyzeMistakeCoach(params: {
  subjectName: string;
  chapterTitle: string;
  category: string;
  promptSummary: string;
  fixNote: string;
  isUnsolved?: boolean;
  imageDataUrl?: string | null;
}): Promise<{ advice: string }> {
  const ai = getAiClient();

  const textPrompt = params.isUnsolved
    ? `A CBSE Class 10 student logged an UNSOLVED / NOT-DONE-YET question in ${params.subjectName} — "${params.chapterTitle}":
Question summary: "${params.promptSummary}"
Student note: "${params.fixNote}"
${params.imageDataUrl ? 'An image of the question is attached. Read the attached image carefully.' : ''}

Give:
1. Key formula or concept needed to start solving this question (use $...$ for math).
2. Clear step-by-step solution strategy (3-4 crisp steps).
3. One quick verification check before writing the final CBSE board answer.`
    : `A CBSE Class 10 student logged this ${params.category} mistake in ${params.subjectName} — "${params.chapterTitle}":
Mistake: "${params.promptSummary}"
Student's fix note: "${params.fixNote}"
${params.imageDataUrl ? 'An image of the question/attempt is attached. Inspect it alongside their note.' : ''}

Give:
1. Why this error happens in Class 10 exams (1-2 sentences).
2. A sharper memory/checking rule (use $...$ for any math).
3. One quick 15-second self-check question they can test themselves with right now.`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: textPrompt },
  ];
  if (params.imageDataUrl) {
    const img = extractImageMimeAndBase64(params.imageDataUrl);
    if (img) {
      parts.unshift({ inlineData: img });
    }
  }

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction:
        'Be concise, supportive, and laser-focused on helping CBSE Class 10 students solve unsolved problems or prevent repeat mistakes. Keep under 190 words.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty coaching response.');
  }
  return { advice: text };
}

export async function askAstraVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  studentContext: {
    nickname: string;
    mathVariant: string;
    today?: string;
    activeChapter?: {
      subjectName: string;
      title: string;
      topics: string[];
      state: string;
      masteryScore: number;
      topGainAction: string;
    } | null;
    openMistakes: Array<{ chapterTitle: string; category: string; promptSummary: string; fixNote: string }>;
    weakestChapters: Array<{ title: string; subjectName: string; masteryScore: number }>;
    availableSubjects?: Array<{ id: string; name: string }>;
    todayTasks?: Array<{ id: string; subjectId: string; subjectName: string; title: string; plannedMinutes: number; status: string }>;
  };
  executePlanAction?: PlanActionExecutor;
}): Promise<{ transcript: string; reply: string; planUpdated: boolean; actionSummary?: string }> {
  const ai = getAiClient();

  // Step 1: Transcribe the student's spoken audio faithfully
  const transcribeResponse = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: params.mimeType,
              data: params.audioBase64,
            },
          },
          {
            text: 'Transcribe verbatim what the CBSE Class 10 student said in this audio clip. Return ONLY the spoken transcript text with no extra commentary.',
          },
        ],
      },
    ],
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const transcript = transcribeResponse.text?.trim();
  if (!transcript) {
    throw new Error('Could not hear any speech in the recorded audio.');
  }

  // Step 2: Run the full Astra Tutor + live timetable editing tools on the transcript
  const tutorResult = await askAstraTutor({
    prompt: transcript,
    history: params.history,
    studentContext: params.studentContext,
    executePlanAction: params.executePlanAction,
  });

  return {
    transcript,
    reply: tutorResult.reply,
    planUpdated: tutorResult.planUpdated,
    actionSummary: tutorResult.actionSummary,
  };
}

export type RoadmapStepId =
  | 'foundation'
  | 'concept_check'
  | 'practice'
  | 'recall'
  | 'mistakes'
  | 'chapter_test'
  | 'sample_paper'
  | 'focus_hint';

export async function generateStepAssist(params: {
  subjectName: string;
  chapterTitle: string;
  topics: string[];
  stepId: RoadmapStepId;
  customQuestion?: string;
  openMistakes?: Array<{ category: string; promptSummary: string }>;
}): Promise<{ guidance: string }> {
  const ai = getAiClient();

  const stepPrompts: Record<RoadmapStepId, string> = {
    foundation:
      'Summarize the core mental model, key formulas/terms, and 3 must-not-miss NCERT/CBSE insights so the student grasps the foundation quickly.',
    concept_check:
      'List 3 tricky conceptual traps CBSE examiners test in this chapter and give a 15-second sanity-check test for each.',
    practice:
      'Give a high-yield practice strategy: which NCERT/PYQ question types carry 3-5 marks and the exact step-marking checklist to score full credit.',
    recall:
      'Provide 4 crisp active-recall prompts (with brief hidden-style answers separated clearly) so the student can test memory without notes.',
    mistakes:
      'Identify the top 3 recurring error patterns in this chapter (sign errors, missing units, vague keywords, or misreading) and a quick verification rule.',
    chapter_test:
      'Give a 25-minute timed chapter test battle plan: time split, presentation rules, and how to avoid losing half-marks.',
    sample_paper:
      'Explain how this chapter appears in full 80-mark / 50-mark CBSE sample papers (MCQ, case-study, and long-answer weighting) and what to verify.',
    focus_hint:
      'The student is inside a bound Master Focus timer right now. Give a sharp, zero-fluff cheat-sheet nudge and 1 concrete micro-drill to complete before the timer ends.',
  };

  const mistakeContext =
    params.openMistakes && params.openMistakes.length > 0
      ? `Student open mistakes in this chapter: ${params.openMistakes
          .slice(0, 3)
          .map((m) => `[${m.category}] ${m.promptSummary}`)
          .join(' | ')}.`
      : '';

  const userQuery = params.customQuestion?.trim()
    ? `\nSpecific student doubt: "${params.customQuestion.trim()}"`
    : '';

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: `Subject: ${params.subjectName} (CBSE Class 10)
Chapter: ${params.chapterTitle}
Key Topics: ${params.topics.join(', ')}
Current Step: ${params.stepId.replace('_', ' ')}
${mistakeContext}${userQuery}

Task: ${stepPrompts[params.stepId]}
Use $...$ for any math expressions. For Bengali, respond in clear Bengali where helpful for literature/grammar terms. Keep it under 190 words with clean bullet points.`,
    config: {
      systemInstruction:
        'You are PREPZO Astra Step Coach. Give concise, high-signal, board-accurate guidance tailored to the exact chapter and learning stage. Never predict board exam marks.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error('Gemini returned empty step guidance.');
  }
  return { guidance: text };
}

