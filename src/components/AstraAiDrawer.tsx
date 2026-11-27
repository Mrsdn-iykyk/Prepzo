import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { stripLatexForSpeech } from '../engine/voice';
import type { DashboardBundle } from '../types/app';
import { RichMathText } from './MathText';

export interface AiDrawerTriggerOptions {
  mode?: 'chat' | 'quiz';
  chapterId?: string | null;
  quizMode?: 'concept_check' | 'question_accuracy' | 'chapter_test';
  prompt?: string;
}

interface AstraAiDrawerProps {
  open: boolean;
  onClose: () => void;
  bundle: DashboardBundle;
  initialMode: 'chat' | 'quiz';
  initialChapterId: string | null;
  initialQuizMode: 'concept_check' | 'question_accuracy' | 'chapter_test';
  initialPrompt: string;
  onRefresh: () => Promise<void>;
}

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  actionSummary?: string;
}

interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  conceptTag: string;
}

interface GeneratedQuiz {
  chapterId: string;
  chapterTitle: string;
  subjectName: string;
  mode: 'concept_check' | 'question_accuracy' | 'chapter_test';
  questions: QuizQuestion[];
}

const STARTER_PROMPTS = [
  'Explain the core concepts and common CBSE traps for this chapter',
  'Give me a 0.5h (30 min) step-by-step study sprint right now',
  'Add 45m Trigonometry practice to today’s study plan',
  'Shuffle today’s study plan for fresh variety',
];

export function AstraAiDrawer({
  open,
  onClose,
  bundle,
  initialMode,
  initialChapterId,
  initialQuizMode,
  initialPrompt,
  onRefresh,
}: AstraAiDrawerProps) {
  const [tab, setTab] = useState<'chat' | 'quiz'>(initialMode);
  const [chapterId, setChapterId] = useState<string>(
    initialChapterId || bundle.chapters[0]?.chapterId || ''
  );

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  // Voice Mode & Speech Synthesis state
  const [isListening, setIsListening] = useState(false);
  const [voiceModeLabel, setVoiceModeLabel] = useState<'speech' | 'audio' | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);

  const recognitionRef = useRef<{ stop?: () => void; abort?: () => void } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Quiz state
  const [quizMode, setQuizMode] = useState<'concept_check' | 'question_accuracy' | 'chapter_test'>(
    initialQuizMode
  );
  const [quizCount, setQuizCount] = useState<number>(5);
  const [quiz, setQuiz] = useState<GeneratedQuiz | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizRecorded, setQuizRecorded] = useState(false);
  const [quizBusy, setQuizBusy] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialMode);
    if (initialChapterId) setChapterId(initialChapterId);
    setQuizMode(initialQuizMode);
    if (initialPrompt) setInput(initialPrompt);
  }, [open, initialMode, initialChapterId, initialQuizMode, initialPrompt]);

  function stopVoiceCapture() {
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore stop errors
    }
    recognitionRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) track.stop();
      mediaStreamRef.current = null;
    }
    setIsListening(false);
    setVoiceModeLabel(null);
  }

  function stopSpeaking() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingIdx(null);
  }

  useEffect(() => {
    if (!open) {
      stopVoiceCapture();
      stopSpeaking();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      stopVoiceCapture();
      stopSpeaking();
    };
  }, []);

  if (!open) return null;

  const activeChapter = bundle.chapters.find((c) => c.chapterId === chapterId) ?? null;

  function speakReply(rawText: string, messageIndex: number) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setMicError('Voice playback is not supported in this browser.');
      return;
    }
    const clean = stripLatexForSpeech(rawText);
    if (!clean) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'en-IN';
    utterance.rate = 1.0;
    utterance.onend = () => setSpeakingIdx(null);
    utterance.onerror = () => setSpeakingIdx(null);
    setSpeakingIdx(messageIndex);
    window.speechSynthesis.speak(utterance);
  }

  async function sendChatPrompt(textToSend: string) {
    const trimmed = textToSend.trim();
    if (!trimmed || chatBusy) return;

    const nextMessages: ChatMessage[] = [...messages, { role: 'user', text: trimmed }];
    setMessages(nextMessages);
    setInput('');
    setChatError(null);
    setChatBusy(true);

    try {
      const res = await apiRequest<{ reply: string; planUpdated?: boolean; actionSummary?: string }>(
        '/api/ai/chat',
        {
          method: 'POST',
          body: {
            prompt: trimmed,
            chapterId: chapterId || null,
            history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
          },
        }
      );
      const updatedMessages: ChatMessage[] = [
        ...nextMessages,
        { role: 'model', text: res.reply, actionSummary: res.actionSummary },
      ];
      setMessages(updatedMessages);
      if (res.planUpdated) {
        await onRefresh();
      }
      if (autoSpeak) {
        speakReply(res.reply, updatedMessages.length - 1);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'PREPZO AI is currently unavailable.');
    } finally {
      setChatBusy(false);
    }
  }

  async function handleAudioBlobSubmit(blob: Blob) {
    setChatBusy(true);
    setChatError(null);
    setMicError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read recorded audio.'));
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Unexpected audio encoding.'));
        reader.readAsDataURL(blob);
      });
      const commaIdx = dataUrl.indexOf(',');
      const audioBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const mimeType = blob.type || 'audio/webm';

      const res = await apiRequest<{
        transcript: string;
        reply: string;
        planUpdated?: boolean;
        actionSummary?: string;
      }>('/api/ai/voice', {
        method: 'POST',
        body: {
          audioBase64,
          mimeType,
          chapterId: chapterId || null,
          history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
        },
      });

      const updatedMessages: ChatMessage[] = [
        ...messages,
        { role: 'user', text: res.transcript || 'Voice question' },
        { role: 'model', text: res.reply, actionSummary: res.actionSummary },
      ];
      setMessages(updatedMessages);
      if (res.planUpdated) {
        await onRefresh();
      }
      if (autoSpeak) {
        speakReply(res.reply, updatedMessages.length - 1);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Voice AI request failed.');
    } finally {
      setChatBusy(false);
    }
  }

  async function toggleVoiceMode() {
    setMicError(null);
    if (isListening) {
      if (voiceModeLabel === 'audio' && recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
        setIsListening(false);
        setVoiceModeLabel(null);
      } else {
        stopVoiceCapture();
      }
      return;
    }

    type SpeechRecCtor = new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: ((ev: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'en-IN';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript?.trim() || '';
          setIsListening(false);
          setVoiceModeLabel(null);
          recognitionRef.current = null;
          if (transcript) {
            void sendChatPrompt(transcript);
          } else {
            setMicError('Could not hear speech clearly. Please try again.');
          }
        };
        rec.onerror = (ev) => {
          setIsListening(false);
          setVoiceModeLabel(null);
          recognitionRef.current = null;
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            setMicError('Microphone permission denied. Allow mic access in browser settings.');
          } else if (ev.error === 'no-speech') {
            setMicError('No speech detected. Tap the mic and speak clearly.');
          } else {
            setMicError(`Voice recognition paused (${ev.error || 'unavailable'}).`);
          }
        };
        rec.onend = () => {
          setIsListening(false);
          setVoiceModeLabel(null);
          recognitionRef.current = null;
        };
        recognitionRef.current = rec;
        setIsListening(true);
        setVoiceModeLabel('speech');
        rec.start();
        return;
      } catch {
        // Fall through to MediaRecorder audio fallback
      }
    }

    if (typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];
        const recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
          const chunks = [...audioChunksRef.current];
          audioChunksRef.current = [];
          if (mediaStreamRef.current) {
            for (const track of mediaStreamRef.current.getTracks()) track.stop();
            mediaStreamRef.current = null;
          }
          if (chunks.length > 0) {
            const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            void handleAudioBlobSubmit(blob);
          }
        };
        recorderRef.current = recorder;
        setIsListening(true);
        setVoiceModeLabel('audio');
        recorder.start();
        return;
      } catch {
        setMicError('Microphone access was blocked. Allow microphone permission to use voice mode.');
        return;
      }
    }

    setMicError('Voice input is not supported in this browser. Type your question below.');
  }

  function handleChatSubmit(e: FormEvent) {
    e.preventDefault();
    sendChatPrompt(input);
  }

  async function handleGenerateQuiz() {
    if (!chapterId) return;
    setQuizBusy(true);
    setQuizError(null);
    setQuiz(null);
    setAnswers({});
    setQuizSubmitted(false);
    setQuizRecorded(false);

    try {
      const res = await apiRequest<GeneratedQuiz>('/api/ai/generate-quiz', {
        method: 'POST',
        body: {
          chapterId,
          mode: quizMode,
          count: quizCount,
        },
      });
      setQuiz(res);
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'Could not generate quiz.');
    } finally {
      setQuizBusy(false);
    }
  }

  async function handleSubmitAndRecordQuiz() {
    if (!quiz) return;
    setQuizSubmitted(true);

    const totalItems = quiz.questions.length;
    let correctItems = 0;
    const wrongItems: Array<{ promptSummary: string; fixNote: string }> = [];

    for (const q of quiz.questions) {
      const chosen = answers[q.id];
      if (chosen === q.correctIndex) {
        correctItems += 1;
      } else {
        wrongItems.push({
          promptSummary: `${q.conceptTag}: ${q.question.slice(0, 180)}`,
          fixNote: q.explanation.slice(0, 220),
        });
      }
    }

    setQuizBusy(true);
    setQuizError(null);
    try {
      await apiRequest('/api/ai/submit-quiz', {
        method: 'POST',
        body: {
          chapterId: quiz.chapterId,
          eventType: quiz.mode,
          totalItems,
          correctItems,
          wrongItems,
        },
      });
      setQuizRecorded(true);
      await onRefresh();
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'Could not record verified quiz score.');
    } finally {
      setQuizBusy(false);
    }
  }

  const allAnswered =
    quiz !== null && quiz.questions.length > 0 && quiz.questions.every((q) => answers[q.id] !== undefined);
  const quizScoreCount = quiz
    ? quiz.questions.filter((q) => answers[q.id] === q.correctIndex).length
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PREPZO AI Tutor & Quiz Studio"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex justify-end"
    >
      <div className="w-full max-w-2xl h-full bg-white dark:bg-[#0D1322] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-indigo-600/15 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                PREPZO AI Tutor
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Contextual CBSE Class 10 coach &amp; verified quiz engine
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {tab === 'chat' && (
              <button
                type="button"
                onClick={() => {
                  const next = !autoSpeak;
                  setAutoSpeak(next);
                  if (!next) stopSpeaking();
                }}
                aria-pressed={autoSpeak}
                className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  autoSpeak
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {autoSpeak ? (
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">Auto-speak replies</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PREPZO AI"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode Tabs & Chapter Context Selector */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 self-start">
            <button
              type="button"
              onClick={() => setTab('chat')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'chat'
                  ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Ask Tutor
            </button>
            <button
              type="button"
              onClick={() => setTab('quiz')}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'quiz'
                  ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Verified AI Quiz
            </button>
          </div>

          <div className="flex items-center gap-2 min-w-0 flex-1 sm:max-w-xs">
            <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <select
              aria-label="Context chapter for AI"
              value={chapterId}
              onChange={(e) => {
                setChapterId(e.target.value);
                setQuiz(null);
              }}
              className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {bundle.subjects.map((subj) => (
                <optgroup key={subj.id} label={subj.name}>
                  {subj.chapters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      Ch. {ch.chapterNumber}: {ch.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        </div>

        {/* Body */}
        {tab === 'chat' ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {activeChapter && (
                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-800 dark:text-indigo-100 font-medium">
                    Context: <strong>{activeChapter.title}</strong> ({activeChapter.subjectName})
                  </span>
                  <span className="font-mono text-indigo-700 dark:text-indigo-300 tabular-nums">
                    {activeChapter.mastery.hasEnoughEvidence
                      ? `Mastery ${activeChapter.mastery.score}/100`
                      : 'Not enough evidence'}
                  </span>
                </div>
              )}

              {messages.length === 0 && (
                <div className="py-6 space-y-4">
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Ask anything about{' '}
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {activeChapter?.title || 'your CBSE Class 10 syllabus'}
                    </span>
                    , get step-by-step solutions, or fix recurring mistakes.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {STARTER_PROMPTS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => sendChatPrompt(sp)}
                        className="text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 hover:border-indigo-400 dark:hover:border-indigo-500 text-xs text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm space-y-2 ${
                      m.role === 'user'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {m.role === 'model' && m.actionSummary && (
                      <div className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Plan updated: {m.actionSummary}
                      </div>
                    )}
                    {m.role === 'user' ? (
                      <p className="leading-relaxed whitespace-pre-wrap">{m.text}</p>
                    ) : (
                      <RichMathText text={m.text} />
                    )}
                    {m.role === 'model' && (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            speakingIdx === idx ? stopSpeaking() : speakReply(m.text, idx)
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          {speakingIdx === idx ? (
                            <>
                              <Square className="w-3 h-3" aria-hidden="true" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Listen</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {chatBusy && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-hidden="true" />
                  <span>Thinking through CBSE step-by-step guide…</span>
                </div>
              )}

              {(chatError || micError) && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{chatError || micError}</span>
                </div>
              )}
            </div>

            <form
              onSubmit={handleChatSubmit}
              className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1322] space-y-2"
            >
              {isListening && (
                <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-300">
                  <span className="font-semibold">
                    {voiceModeLabel === 'audio'
                      ? 'Recording voice question… Tap mic again when finished.'
                      : 'Listening… Speak your CBSE doubt or timetable edit now.'}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={chatBusy}
                  onClick={toggleVoiceMode}
                  aria-label={isListening ? 'Stop voice mode' : 'Talk in voice mode'}
                  className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    isListening
                      ? 'bg-rose-600 border-rose-600 text-white animate-pulse'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {isListening ? (
                    <MicOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Mic className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{isListening ? 'Stop' : 'Voice'}</span>
                </button>
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask a doubt, speak in Voice Mode, or say 'Add 45m Trigonometry today'…"
                  aria-label="Ask PREPZO AI a question"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  disabled={chatBusy || !input.trim()}
                  className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Assessment mode (1.0× verified evidence)
                  </label>
                  <select
                    value={quizMode}
                    onChange={(e) =>
                      setQuizMode(
                        e.target.value as 'concept_check' | 'question_accuracy' | 'chapter_test'
                      )
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
                  >
                    <option value="concept_check">Concept Check (15% Mastery)</option>
                    <option value="question_accuracy">Practice &amp; PYQ Drill (25% Mastery)</option>
                    <option value="chapter_test">Chapter Test (25% Mastery)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Questions
                  </label>
                  <select
                    value={quizCount}
                    onChange={(e) => setQuizCount(Number(e.target.value))}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
                  >
                    <option value={3}>3 questions</option>
                    <option value={5}>5 questions</option>
                    <option value={8}>8 questions</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={quizBusy || !chapterId}
                onClick={handleGenerateQuiz}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
              >
                {quizBusy && !quiz ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Generating CBSE questions…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    <span>Generate AI Quiz for {activeChapter?.title || 'Chapter'}</span>
                  </>
                )}
              </button>
            </div>

            {quizError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{quizError}</span>
              </div>
            )}

            {quiz && (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span>
                    {quiz.subjectName} · <strong>{quiz.chapterTitle}</strong>
                  </span>
                  <span className="font-mono tabular-nums">
                    {Object.keys(answers).length}/{quiz.questions.length} answered
                  </span>
                </div>

                {quiz.questions.map((q, qIdx) => {
                  const chosen = answers[q.id];
                  return (
                    <div
                      key={q.id}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">Q{qIdx + 1}</span>
                        <span>{q.conceptTag}</span>
                      </div>
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        <RichMathText text={q.question} />
                      </div>
                      <div className="space-y-2">
                        {q.options.map((opt, oIdx) => {
                          const selected = chosen === oIdx;
                          const isCorrect = oIdx === q.correctIndex;
                          let btnStyle =
                            'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:border-indigo-400';
                          if (quizSubmitted) {
                            if (isCorrect) {
                              btnStyle =
                                'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200';
                            } else if (selected && !isCorrect) {
                              btnStyle =
                                'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200';
                            }
                          } else if (selected) {
                            btnStyle =
                              'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200';
                          }

                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={quizSubmitted}
                              onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: oIdx }))}
                              className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors ${btnStyle}`}
                            >
                              <RichMathText text={opt} />
                              {quizSubmitted && isCorrect && (
                                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
                              )}
                              {quizSubmitted && selected && !isCorrect && (
                                <XCircle className="w-4 h-4 text-rose-500 shrink-0" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {quizSubmitted && (
                        <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            Explanation:{' '}
                          </span>
                          <RichMathText text={q.explanation} />
                        </div>
                      )}
                    </div>
                  );
                })}

                {!quizSubmitted ? (
                  <button
                    type="button"
                    disabled={!allAnswered || quizBusy}
                    onClick={handleSubmitAndRecordQuiz}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold"
                  >
                    Submit &amp; Record to Mastery (1.0× Verified)
                  </button>
                ) : (
                  <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-1 text-xs">
                    <div className="font-semibold text-emerald-800 dark:text-emerald-200 text-sm">
                      Score: {quizScoreCount}/{quiz.questions.length} (
                      {Math.round((quizScoreCount / quiz.questions.length) * 100)}%)
                    </div>
                    <p className="text-emerald-700 dark:text-emerald-300">
                      {quizRecorded
                        ? 'Recorded as verified 1.0× evidence. Missed items were added to your Mistake Journal.'
                        : 'Graded.'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
