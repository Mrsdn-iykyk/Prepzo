import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  BookOpen,
  Brain,
  CheckCircle2,
  FileAudio,
  FileCode2,
  FileText,
  FileVideo,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  classifyAttachmentMime,
  formatAttachmentBytes,
  normalizeBase64Payload,
  type AiAttachmentInput,
} from '../engine/aiAttachments';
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
  bundle?: DashboardBundle | null;
  isGuest?: boolean;
  initialMode?: 'chat' | 'quiz';
  initialChapterId?: string | null;
  initialQuizMode?: 'concept_check' | 'question_accuracy' | 'chapter_test';
  initialPrompt?: string;
  onRefresh?: () => Promise<void>;
}

interface AttachmentItem extends AiAttachmentInput {
  previewUrl?: string;
}

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  actionSummary?: string;
  attachedNames?: string[];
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

type VoicePersona = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

const VOICE_PERSONAS: Array<{ id: VoicePersona; label: string }> = [
  { id: 'Zephyr', label: 'Zephyr · Warm Mentor' },
  { id: 'Kore', label: 'Kore · Clear Studio' },
  { id: 'Puck', label: 'Puck · Energetic' },
  { id: 'Charon', label: 'Charon · Deep Calm' },
  { id: 'Fenrir', label: 'Fenrir · Focused' },
];

const STUDENT_STARTER_PROMPTS = [
  'Explain the core concepts and common CBSE traps for this chapter',
  'Give me a 0.5h (30 min) step-by-step study sprint right now',
  'Add 45m Trigonometry practice to today’s study plan',
  'Shuffle today’s study plan for fresh variety',
];

const GUEST_STARTER_PROMPTS = [
  'Solve any Physics, Math, Chemistry, or Biology problem step by step',
  'Analyze my uploaded PDF notes, textbook photos, or voice memo',
  'Explain Quadratic Equations and Trigonometric Identities from scratch',
  'Quiz me orally on key NCERT Class 10 Science formulas',
];

function createAttachmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function readFileAsAttachment(file: File): Promise<AttachmentItem> {
  const { kind, normalizedMimeType } = classifyAttachmentMime(file.name, file.type);
  const id = createAttachmentId();

  if (kind === 'text') {
    const textContent = await file.text();
    return {
      id,
      name: file.name,
      mimeType: normalizedMimeType || 'text/plain',
      sizeBytes: file.size,
      kind,
      textContent,
    };
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error(`Unexpected format for ${file.name}.`));
    reader.readAsDataURL(file);
  });

  const base64Data = normalizeBase64Payload(dataUrl);
  return {
    id,
    name: file.name,
    mimeType: normalizedMimeType,
    sizeBytes: file.size,
    kind,
    base64Data,
    previewUrl: kind === 'image' ? dataUrl : undefined,
  };
}

function AttachmentKindIcon({ kind }: { kind: AiAttachmentInput['kind'] }) {
  switch (kind) {
    case 'image':
      return <ImageIcon className="w-4 h-4 text-sky-500 shrink-0" aria-hidden="true" />;
    case 'pdf':
      return <FileText className="w-4 h-4 text-rose-500 shrink-0" aria-hidden="true" />;
    case 'audio':
      return <FileAudio className="w-4 h-4 text-violet-500 shrink-0" aria-hidden="true" />;
    case 'video':
      return <FileVideo className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />;
    case 'text':
      return <FileCode2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />;
    default:
      return <Paperclip className="w-4 h-4 text-indigo-500 shrink-0" aria-hidden="true" />;
  }
}

export function AstraAiDrawer({
  open,
  onClose,
  bundle = null,
  isGuest = false,
  initialMode = 'chat',
  initialChapterId = null,
  initialQuizMode = 'concept_check',
  initialPrompt = '',
  onRefresh,
}: AstraAiDrawerProps) {
  const effectiveGuest = isGuest || !bundle;
  const [tab, setTab] = useState<'chat' | 'quiz'>(effectiveGuest ? 'chat' : initialMode);
  const [chapterId, setChapterId] = useState<string>(
    initialChapterId || bundle?.chapters[0]?.chapterId || ''
  );

  // Chat & Knowledge Vault state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [failedRetryPayload, setFailedRetryPayload] = useState<{
    prompt: string;
    attachments: AttachmentItem[];
    historySnapshot: Array<{ role: 'user' | 'model'; text: string }>;
  } | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [persistAttachments, setPersistAttachments] = useState(true);
  const [deepMode, setDeepMode] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Two-Way Voice Studio state
  const [isListening, setIsListening] = useState(false);
  const [voiceModeLabel, setVoiceModeLabel] = useState<'speech' | 'audio' | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [handsFreeLoop, setHandsFreeLoop] = useState(false);
  const [voicePersona, setVoicePersona] = useState<VoicePersona>('Zephyr');
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const [synthesizingAudio, setSynthesizingAudio] = useState(false);

  const recognitionRef = useRef<{ stop?: () => void; abort?: () => void } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsObjectUrlRef = useRef<string | null>(null);
  const handsFreeLoopRef = useRef<boolean>(false);

  useEffect(() => {
    handsFreeLoopRef.current = handsFreeLoop;
  }, [handsFreeLoop]);

  // Quiz state (signed-in students)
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
    setTab(effectiveGuest ? 'chat' : initialMode);
    if (initialChapterId) setChapterId(initialChapterId);
    setQuizMode(initialQuizMode);
    if (initialPrompt) setInput(initialPrompt);
  }, [open, effectiveGuest, initialMode, initialChapterId, initialQuizMode, initialPrompt]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, chatBusy]);

  const stopVoiceCapture = useCallback(() => {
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
  }, []);

  const stopSpeaking = useCallback(() => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.src = '';
      ttsAudioRef.current = null;
    }
    if (ttsObjectUrlRef.current) {
      URL.revokeObjectURL(ttsObjectUrlRef.current);
      ttsObjectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingIdx(null);
    setSynthesizingAudio(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopVoiceCapture();
      stopSpeaking();
      setHandsFreeLoop(false);
    }
  }, [open, stopVoiceCapture, stopSpeaking]);

  useEffect(() => {
    return () => {
      stopVoiceCapture();
      stopSpeaking();
    };
  }, [stopVoiceCapture, stopSpeaking]);

  if (!open) return null;

  const activeChapter = bundle?.chapters.find((c) => c.chapterId === chapterId) ?? null;

  async function addFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setChatError(null);
    try {
      const processed = await Promise.all(incoming.map((f) => readFileAsAttachment(f)));
      setAttachments((prev) => [...prev, ...processed]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not load selected file(s).');
    }
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setIsDragging(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void addFiles(e.dataTransfer.files);
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      e.preventDefault();
      void addFiles(items);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }

  function speakWithBrowserSynthesis(rawText: string, messageIndex: number, allowLoop: boolean) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeakingIdx(null);
      return;
    }
    const clean = stripLatexForSpeech(rawText);
    if (!clean) {
      setSpeakingIdx(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'en-IN';
    utterance.rate = 1.02;
    utterance.onend = () => {
      setSpeakingIdx(null);
      if (allowLoop && handsFreeLoopRef.current) {
        void toggleVoiceMode();
      }
    };
    utterance.onerror = () => setSpeakingIdx(null);
    setSpeakingIdx(messageIndex);
    window.speechSynthesis.speak(utterance);
  }

  async function speakReply(rawText: string, messageIndex: number, allowLoop = false) {
    stopSpeaking();
    const clean = stripLatexForSpeech(rawText);
    if (!clean) return;

    setSpeakingIdx(messageIndex);
    setSynthesizingAudio(true);

    try {
      const ttsEndpoint = effectiveGuest ? '/api/ai/public/tts' : '/api/ai/tts';
      const res = await apiRequest<{ audioBase64: string; mimeType: string }>(ttsEndpoint, {
        method: 'POST',
        body: {
          text: clean.slice(0, 3500),
          voiceName: voicePersona,
        },
      });
      setSynthesizingAudio(false);

      const binaryStr = atob(res.audioBase64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      ttsObjectUrlRef.current = url;
      const audio = new Audio(url);
      ttsAudioRef.current = audio;

      audio.onended = () => {
        stopSpeaking();
        if (allowLoop && handsFreeLoopRef.current) {
          void toggleVoiceMode();
        }
      };
      audio.onerror = () => {
        stopSpeaking();
        speakWithBrowserSynthesis(rawText, messageIndex, allowLoop);
      };
      await audio.play();
    } catch {
      setSynthesizingAudio(false);
      // Graceful fallback to browser speechSynthesis so voice works offline or when neural TTS is unavailable
      speakWithBrowserSynthesis(rawText, messageIndex, allowLoop);
    }
  }

  async function sendChatPrompt(
    textToSend: string,
    retryOpts?: {
      attachments: AttachmentItem[];
      historySnapshot: Array<{ role: 'user' | 'model'; text: string }>;
    }
  ) {
    const trimmed = textToSend.trim();
    const currentAttachments = retryOpts ? retryOpts.attachments : [...attachments];
    if ((!trimmed && currentAttachments.length === 0) || chatBusy) return;

    const attachedNames = currentAttachments.map((a) => a.name);
    const displayPrompt =
      trimmed || `Analyze ${attachedNames.length} attached file${attachedNames.length === 1 ? '' : 's'}`;

    const historyForRequest = retryOpts
      ? retryOpts.historySnapshot
      : messages.slice(-24).map((m) => ({ role: m.role, text: m.text }));

    const nextMessages: ChatMessage[] = retryOpts
      ? messages
      : [...messages, { role: 'user', text: displayPrompt, attachedNames }];

    if (!retryOpts) {
      setMessages(nextMessages);
      setInput('');
    }
    setChatError(null);
    setFailedRetryPayload(null);
    setChatBusy(true);

    try {
      const endpoint = effectiveGuest ? '/api/ai/public/chat' : '/api/ai/chat';
      const payloadAttachments: AiAttachmentInput[] = currentAttachments.map(
        ({ previewUrl: _previewUrl, ...rest }) => rest
      );

      const res = await apiRequest<{
        reply: string;
        planUpdated?: boolean;
        actionSummary?: string;
      }>(endpoint, {
        method: 'POST',
        body: {
          prompt: trimmed,
          chapterId: effectiveGuest ? null : chapterId || null,
          history: historyForRequest,
          attachments: payloadAttachments,
          deepMode,
        },
      });
      const updatedMessages: ChatMessage[] = [
        ...nextMessages,
        { role: 'model', text: res.reply, actionSummary: res.actionSummary },
      ];
      setMessages(updatedMessages);
      if (!retryOpts && !persistAttachments) {
        setAttachments([]);
      }
      if (res.planUpdated && onRefresh) {
        await onRefresh();
      }
      if (autoSpeak || handsFreeLoopRef.current) {
        void speakReply(res.reply, updatedMessages.length - 1, handsFreeLoopRef.current);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'PREPZO AI Guru is currently unavailable.');
      setFailedRetryPayload({
        prompt: trimmed,
        attachments: currentAttachments,
        historySnapshot: historyForRequest,
      });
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

      const endpoint = effectiveGuest ? '/api/ai/public/voice' : '/api/ai/voice';
      const currentAttachments = [...attachments];
      const payloadAttachments: AiAttachmentInput[] = currentAttachments.map(
        ({ previewUrl: _previewUrl, ...rest }) => rest
      );

      const res = await apiRequest<{
        transcript: string;
        reply: string;
        planUpdated?: boolean;
        actionSummary?: string;
      }>(endpoint, {
        method: 'POST',
        body: {
          audioBase64,
          mimeType,
          chapterId: effectiveGuest ? null : chapterId || null,
          history: messages.slice(-24).map((m) => ({ role: m.role, text: m.text })),
          attachments: payloadAttachments,
          deepMode,
        },
      });

      const updatedMessages: ChatMessage[] = [
        ...messages,
        {
          role: 'user',
          text: res.transcript || 'Voice question',
          attachedNames: currentAttachments.map((a) => a.name),
        },
        { role: 'model', text: res.reply, actionSummary: res.actionSummary },
      ];
      setMessages(updatedMessages);
      if (!persistAttachments) {
        setAttachments([]);
      }
      if (res.planUpdated && onRefresh) {
        await onRefresh();
      }
      if (autoSpeak || handsFreeLoopRef.current) {
        void speakReply(res.reply, updatedMessages.length - 1, handsFreeLoopRef.current);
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
      if (
        voiceModeLabel === 'audio' &&
        recorderRef.current &&
        recorderRef.current.state !== 'inactive'
      ) {
        recorderRef.current.stop();
        setIsListening(false);
        setVoiceModeLabel(null);
      } else {
        stopVoiceCapture();
      }
      return;
    }

    stopSpeaking();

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
        setMicError('Microphone access was blocked. Allow microphone permission to talk with AI Guru.');
        return;
      }
    }

    setMicError('Voice input is not supported in this browser. Type or upload files below.');
  }

  function handleChatSubmit(e: FormEvent) {
    e.preventDefault();
    void sendChatPrompt(input);
  }

  async function handleGenerateQuiz() {
    if (!chapterId || effectiveGuest) return;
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
    if (!quiz || effectiveGuest) return;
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
      if (onRefresh) await onRefresh();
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

  const starterPrompts = effectiveGuest ? GUEST_STARTER_PROMPTS : STUDENT_STARTER_PROMPTS;
  const totalAttachmentBytes = attachments.reduce((sum, a) => sum + (a.sizeBytes ?? 0), 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PREPZO AI Guru Studio"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex justify-end"
    >
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative w-full max-w-2xl h-full bg-white/92 dark:bg-[#0B1120]/92 backdrop-blur-2xl border-l border-slate-200/80 dark:border-slate-700/60 flex flex-col shadow-2xl"
      >
        {/* Drag-and-Drop Overlay */}
        {isDragging && (
          <div className="absolute inset-0 z-30 bg-indigo-600/20 backdrop-blur-md border-2 border-dashed border-indigo-500 m-3 rounded-2xl flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Upload className="w-10 h-10 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Drop any study files for AI Guru
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Unlimited PDFs, photos, audio, video, code, or notes
            </p>
          </div>
        )}

        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-sky-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-indigo-500/30">
              <Sparkles className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold gradient-text truncate">
                PREPZO AI Guru · Personal Tuition Teacher
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {effectiveGuest
                  ? 'Unlimited photos, PDFs & 2-way voice tuition · Anyone can ask'
                  : 'Unlimited image/PDF tuition · Two-way voice · Live timetable & quizzes'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {tab === 'chat' && (
              <button
                type="button"
                onClick={() => {
                  const next = !autoSpeak;
                  setAutoSpeak(next);
                  if (!next) {
                    setHandsFreeLoop(false);
                    stopSpeaking();
                  }
                }}
                aria-pressed={autoSpeak}
                className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  autoSpeak
                    ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {autoSpeak ? (
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">Voice Reply</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PREPZO AI Guru"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode Tabs / Voice Studio Bar */}
        <div className="px-5 py-3 border-b border-slate-200/70 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {!effectiveGuest ? (
              <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
                <button
                  type="button"
                  onClick={() => setTab('chat')}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors ${
                    tab === 'chat'
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  AI Guru Chat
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
            ) : (
              <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                Open Guest Session · Sign-in optional
              </span>
            )}

            {!effectiveGuest && bundle && (
              <div className="flex items-center gap-2 min-w-0 flex-1 sm:max-w-xs">
                <BookOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                <select
                  aria-label="Context chapter for AI"
                  value={chapterId}
                  onChange={(e) => {
                    setChapterId(e.target.value);
                    setQuiz(null);
                  }}
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-slate-100"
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
            )}
          </div>

          {tab === 'chat' && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <Headphones className="w-3.5 h-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
                  <select
                    aria-label="AI Guru voice persona"
                    value={voicePersona}
                    onChange={(e) => setVoicePersona(e.target.value as VoicePersona)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    {VOICE_PERSONAS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    const next = !handsFreeLoop;
                    setHandsFreeLoop(next);
                    if (next) setAutoSpeak(true);
                  }}
                  aria-pressed={handsFreeLoop}
                  className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    handsFreeLoop
                      ? 'border-violet-500 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Hands-Free Loop</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setDeepMode((v) => !v)}
                aria-pressed={deepMode}
                className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  deepMode
                    ? 'border-sky-500/50 bg-sky-500/12 text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{deepMode ? 'Deep Guru Mode' : 'Quick Mode'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        {tab === 'chat' ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {!effectiveGuest && activeChapter && (
                <div className="p-3 rounded-xl glass-panel-muted text-xs flex flex-wrap items-center justify-between gap-2">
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
                <div className="py-4 space-y-4 animate-rise-in">
                  <div className="p-4 rounded-2xl glass-card space-y-2">
                    <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      Talk to AI Guru like your own personal tuition teacher
                    </p>
                    <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                      Send <strong>unlimited photos, handwritten workbook pages, PDFs, screenshots, audio clips, or notes</strong>—then ask doubts until every step clicks. Turn on{' '}
                      <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                        Two-Way Voice
                      </span>{' '}
                      for hands-free spoken explanations.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {starterPrompts.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => void sendChatPrompt(sp)}
                        className="text-left p-3.5 rounded-xl glass-panel-muted hover:border-indigo-400 dark:hover:border-indigo-500 text-xs font-medium text-slate-700 dark:text-slate-200 card-interactive"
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
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm space-y-2 ${
                      m.role === 'user'
                        ? 'bg-gradient-to-br from-indigo-600 via-violet-600 to-sky-600 text-white shadow-md shadow-indigo-500/20'
                        : 'glass-card text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {m.role === 'model' && m.actionSummary && (
                      <div className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Plan updated: {m.actionSummary}
                      </div>
                    )}

                    {m.role === 'user' && m.attachedNames && m.attachedNames.length > 0 && (
                      <div className="text-[11px] text-indigo-100/95 font-medium pb-1 border-b border-white/20">
                        Attached ({m.attachedNames.length}): {m.attachedNames.join(' · ')}
                      </div>
                    )}

                    {m.role === 'user' ? (
                      <p className="leading-relaxed whitespace-pre-wrap">{m.text}</p>
                    ) : (
                      <RichMathText text={m.text} />
                    )}

                    {m.role === 'model' && (
                      <div className="pt-1 flex items-center justify-end gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            speakingIdx === idx ? stopSpeaking() : void speakReply(m.text, idx, false)
                          }
                          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          {speakingIdx === idx ? (
                            <>
                              {synthesizingAudio ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Square className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>{synthesizingAudio ? 'Preparing voice…' : 'Stop voice'}</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Listen ({voicePersona})</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {chatBusy && (
                <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-hidden="true" />
                  <span>
                    {attachments.length > 0
                      ? `Reading ${attachments.length} file${attachments.length === 1 ? '' : 's'} & crafting deep Guru explanation…`
                      : 'AI Guru is thinking step-by-step…'}
                  </span>
                </div>
              )}

              {(chatError || micError) && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{chatError || micError}</span>
                  </div>
                  {chatError && failedRetryPayload && !chatBusy && (
                    <button
                      type="button"
                      onClick={() =>
                        void sendChatPrompt(failedRetryPayload.prompt, {
                          attachments: failedRetryPayload.attachments,
                          historySnapshot: failedRetryPayload.historySnapshot,
                        })
                      }
                      className="shrink-0 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-500 press-scale"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Unlimited Attachment Vault + Voice + Composer */}
            <form
              onSubmit={handleChatSubmit}
              className="p-4 border-t border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-[#0B1120]/85 backdrop-blur-xl space-y-2.5"
            >
              {attachments.length > 0 && (
                <div
                  data-testid="ai-attachment-vault"
                  className="p-2.5 rounded-xl glass-panel-muted space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      Knowledge Vault · {attachments.length} file{attachments.length === 1 ? '' : 's'} (
                      {formatAttachmentBytes(totalAttachmentBytes)} · no limit)
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={persistAttachments}
                          onChange={(e) => setPersistAttachments(e.target.checked)}
                          className="w-3.5 h-3.5 accent-indigo-600"
                        />
                        <span>Keep for follow-ups</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setAttachments([])}
                        className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold hover:underline"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        <span>Clear all</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto pr-1">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-xs max-w-[220px]"
                      >
                        {att.previewUrl ? (
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="w-6 h-6 rounded object-cover shrink-0"
                          />
                        ) : (
                          <AttachmentKindIcon kind={att.kind} />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {att.name}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {formatAttachmentBytes(att.sizeBytes ?? 0)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeAttachment(att.id)}
                          aria-label={`Remove ${att.name}`}
                          className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 hover:text-rose-500"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {isListening && (
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-end gap-0.5 h-4" aria-hidden="true">
                      <span className="w-1 h-4 rounded-full bg-rose-500 voice-wave-bar" />
                      <span
                        className="w-1 h-4 rounded-full bg-rose-500 voice-wave-bar"
                        style={{ animationDelay: '0.15s' }}
                      />
                      <span
                        className="w-1 h-4 rounded-full bg-rose-500 voice-wave-bar"
                        style={{ animationDelay: '0.3s' }}
                      />
                    </span>
                    <span className="font-semibold">
                      {voiceModeLabel === 'audio'
                        ? 'Recording voice for AI Guru… Tap Stop when finished.'
                        : 'Listening live… Speak naturally to AI Guru.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleVoiceMode()}
                    className="text-xs font-bold underline"
                  >
                    Stop
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,application/pdf,audio/*,video/*,text/*,.md,.csv,.json,.js,.ts,.py,.html,.xml,.rtf"
                aria-label="Upload unlimited study files"
                data-testid="ai-unlimited-file-input"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    void addFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={chatBusy}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Upload unlimited files"
                  title="Upload unlimited PDFs, photos, audio, video, code or notes"
                  className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 press-scale"
                >
                  <Paperclip className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <span className="hidden sm:inline">Upload</span>
                </button>

                <button
                  type="button"
                  disabled={chatBusy}
                  onClick={() => void toggleVoiceMode()}
                  aria-label={isListening ? 'Stop voice capture' : 'Talk to AI Guru with voice'}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors press-scale ${
                    isListening
                      ? 'bg-rose-600 border-rose-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {isListening ? (
                    <MicOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Mic className="w-4 h-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{isListening ? 'Stop' : 'Talk'}</span>
                </button>

                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onPaste={handlePaste}
                  placeholder="Ask AI Guru anything, paste screenshots, or upload unlimited files…"
                  aria-label="Ask AI Guru a question"
                  className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />

                <button
                  type="submit"
                  disabled={chatBusy || (!input.trim() && attachments.length === 0)}
                  className="min-h-[44px] px-4 rounded-xl btn-vibrant disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>Send</span>
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <div className="p-4 rounded-2xl glass-panel-muted space-y-3">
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
                className="w-full min-h-[44px] px-4 py-2 rounded-xl btn-vibrant disabled:opacity-50 text-xs font-semibold inline-flex items-center justify-center gap-2"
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
                className="p-3.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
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
                    <div key={q.id} className="p-4 rounded-2xl glass-card space-y-3">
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
                            'border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/70 text-slate-800 dark:text-slate-200 hover:border-indigo-400';
                          if (quizSubmitted) {
                            if (isCorrect) {
                              btnStyle =
                                'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200';
                            } else if (selected && !isCorrect) {
                              btnStyle =
                                'border-rose-500 bg-rose-50/90 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200';
                            }
                          } else if (selected) {
                            btnStyle =
                              'border-indigo-600 bg-indigo-50/90 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200';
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
                        <div className="p-3 rounded-lg bg-slate-100/80 dark:bg-slate-950/80 text-xs text-slate-700 dark:text-slate-300">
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
                  <div className="p-4 rounded-xl bg-emerald-500/12 border border-emerald-500/30 space-y-1 text-xs">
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
