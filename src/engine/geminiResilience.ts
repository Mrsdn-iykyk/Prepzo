export interface ExtractedGeminiError {
  statusCode?: number;
  statusText?: string;
  message: string;
}

const TRANSIENT_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const TRANSIENT_STATUS_TEXTS = new Set([
  'UNAVAILABLE',
  'RESOURCE_EXHAUSTED',
  'INTERNAL',
  'DEADLINE_EXCEEDED',
  'ABORTED',
]);

function tryParseEmbeddedJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const candidates: string[] = [];
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    candidates.push(trimmed);
  } else {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
    }
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore malformed JSON slice
    }
  }
  return null;
}

export function extractGeminiErrorDetails(err: unknown): ExtractedGeminiError {
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    const nestedErr =
      record.error && typeof record.error === 'object'
        ? (record.error as Record<string, unknown>)
        : null;

    const rawMsg =
      typeof nestedErr?.message === 'string'
        ? nestedErr.message
        : typeof record.message === 'string'
          ? record.message
          : String(err);

    const parsedJson = tryParseEmbeddedJson(rawMsg);
    const jsonErr =
      parsedJson?.error && typeof parsedJson.error === 'object'
        ? (parsedJson.error as Record<string, unknown>)
        : parsedJson;

    const codeCandidate =
      jsonErr?.code ??
      jsonErr?.statusCode ??
      nestedErr?.code ??
      record.status ??
      record.statusCode ??
      record.code;
    const numericCode =
      typeof codeCandidate === 'number'
        ? codeCandidate
        : typeof codeCandidate === 'string' && /^\d{3}$/.test(codeCandidate.trim())
          ? Number(codeCandidate.trim())
          : undefined;

    const statusCandidate =
      typeof jsonErr?.status === 'string'
        ? jsonErr.status
        : typeof nestedErr?.status === 'string'
          ? nestedErr.status
          : typeof record.statusText === 'string'
            ? record.statusText
            : typeof record.status === 'string'
              ? record.status
              : undefined;

    const messageCandidate =
      typeof jsonErr?.message === 'string' && jsonErr.message.trim()
        ? jsonErr.message.trim()
        : rawMsg.trim();

    return {
      statusCode: numericCode,
      statusText: statusCandidate?.toUpperCase(),
      message: messageCandidate,
    };
  }

  const raw = typeof err === 'string' ? err : String(err ?? 'Unknown error');
  const parsedJson = tryParseEmbeddedJson(raw);
  const jsonErr =
    parsedJson?.error && typeof parsedJson.error === 'object'
      ? (parsedJson.error as Record<string, unknown>)
      : parsedJson;

  const numericCode =
    typeof jsonErr?.code === 'number' ? jsonErr.code : undefined;
  const statusText =
    typeof jsonErr?.status === 'string' ? jsonErr.status.toUpperCase() : undefined;
  const message =
    typeof jsonErr?.message === 'string' && jsonErr.message.trim()
      ? jsonErr.message.trim()
      : raw.trim();

  return {
    statusCode: numericCode,
    statusText,
    message,
  };
}

export function isTransientGeminiError(err: unknown): boolean {
  const details = extractGeminiErrorDetails(err);
  const lower = details.message.toLowerCase();

  // Never retry explicit configuration/auth/permission/invalid-argument failures
  if (
    lower.includes('gemini_api_key is not configured') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    details.statusCode === 400 ||
    details.statusCode === 401 ||
    details.statusCode === 403 ||
    details.statusCode === 404
  ) {
    return false;
  }

  if (details.statusCode !== undefined && TRANSIENT_STATUS_CODES.has(details.statusCode)) {
    return true;
  }
  if (details.statusText && TRANSIENT_STATUS_TEXTS.has(details.statusText)) {
    return true;
  }

  return (
    lower.includes('high demand') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('service unavailable') ||
    lower.includes('try again later') ||
    lower.includes('overloaded') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    lower.includes('network error') ||
    lower.includes('"code":503') ||
    lower.includes('status: 503')
  );
}

export function formatGeminiHttpError(err: unknown): {
  httpStatus: number;
  clientMessage: string;
} {
  const details = extractGeminiErrorDetails(err);
  const lower = details.message.toLowerCase();

  if (lower.includes('gemini_api_key is not configured')) {
    return {
      httpStatus: 503,
      clientMessage:
        'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.',
    };
  }

  if (
    details.statusCode === 401 ||
    details.statusCode === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied')
  ) {
    return {
      httpStatus: 503,
      clientMessage:
        'Gemini API access could not be verified. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }

  if (
    details.statusCode === 429 ||
    details.statusText === 'RESOURCE_EXHAUSTED' ||
    lower.includes('rate limit')
  ) {
    return {
      httpStatus: 429,
      clientMessage:
        'AI Guru is handling a burst of requests right now. Please wait a few seconds and tap Retry.',
    };
  }

  if (
    details.statusCode === 503 ||
    details.statusText === 'UNAVAILABLE' ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded')
  ) {
    return {
      httpStatus: 503,
      clientMessage:
        'AI Guru servers are experiencing a brief high-demand spike even after automatic retries and backup model routing. Please wait a few seconds and tap Retry.',
    };
  }

  if (details.statusCode === 400) {
    return {
      httpStatus: 400,
      clientMessage:
        details.message || 'The request or uploaded file format could not be processed.',
    };
  }

  return {
    httpStatus: 502,
    clientMessage:
      details.message || 'AI Guru hit a temporary connection issue. Please tap Retry.',
  };
}

export function computeBackoffDelayMs(attemptIndex: number, baseDelayMs = 600): number {
  const exponent = Math.max(0, Math.min(4, attemptIndex));
  const deterministicBase = baseDelayMs * Math.pow(2, exponent);
  const jitter = Math.round(deterministicBase * 0.15);
  return Math.min(5000, deterministicBase + jitter);
}

export async function runWithModelResilience<T>(params: {
  models: string[];
  runModel: (model: string, attempt: number) => Promise<T>;
  retriesPerModel?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ result: T; modelUsed: string; attempts: number }> {
  const {
    models,
    runModel,
    retriesPerModel = 2,
    baseDelayMs = 600,
    sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = params;

  const uniqueModels = models.filter((m, idx) => Boolean(m) && models.indexOf(m) === idx);
  if (uniqueModels.length === 0) {
    throw new Error('No Gemini model configured.');
  }

  let totalAttempts = 0;
  let lastError: unknown;

  for (let mIdx = 0; mIdx < uniqueModels.length; mIdx++) {
    const model = uniqueModels[mIdx];
    const maxAttemptsForModel = 1 + Math.max(0, retriesPerModel);

    for (let attempt = 0; attempt < maxAttemptsForModel; attempt++) {
      totalAttempts += 1;
      try {
        const result = await runModel(model, attempt);
        return { result, modelUsed: model, attempts: totalAttempts };
      } catch (err) {
        lastError = err;
        if (!isTransientGeminiError(err)) {
          throw err;
        }
        if (attempt < maxAttemptsForModel - 1) {
          await sleep(computeBackoffDelayMs(attempt, baseDelayMs));
        }
      }
    }

    // Small pause before switching to backup model
    if (mIdx < uniqueModels.length - 1) {
      await sleep(Math.min(350, baseDelayMs));
    }
  }

  throw lastError;
}
