import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractGeminiErrorDetails,
  formatGeminiHttpError,
  isTransientGeminiError,
  runWithModelResilience,
} from './geminiResilience';

test('extractGeminiErrorDetails parses raw Google SDK JSON 503 payload cleanly', () => {
  const sdkError = new Error(
    '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
  );
  const details = extractGeminiErrorDetails(sdkError);
  assert.equal(details.statusCode, 503);
  assert.equal(details.statusText, 'UNAVAILABLE');
  assert.match(details.message, /experiencing high demand/i);
  assert.equal(isTransientGeminiError(sdkError), true);

  const formatted = formatGeminiHttpError(sdkError);
  assert.equal(formatted.httpStatus, 503);
  assert.ok(!formatted.clientMessage.startsWith('{'));
  assert.match(formatted.clientMessage, /Retry/i);
});

test('isTransientGeminiError does not treat missing key or 400 validation errors as transient', () => {
  assert.equal(
    isTransientGeminiError(new Error('GEMINI_API_KEY is not configured on the server.')),
    false
  );
  assert.equal(
    isTransientGeminiError({ status: 400, message: 'INVALID_ARGUMENT: bad payload' }),
    false
  );
  assert.equal(
    isTransientGeminiError({ status: 403, message: 'PERMISSION_DENIED' }),
    false
  );
});

test('runWithModelResilience retries primary model and falls back cleanly on persistent 503', async () => {
  const calls: Array<{ model: string; attempt: number }> = [];
  const delays: number[] = [];

  const outcome = await runWithModelResilience({
    models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    retriesPerModel: 2,
    baseDelayMs: 100,
    sleep: async (ms) => {
      delays.push(ms);
    },
    runModel: async (model, attempt) => {
      calls.push({ model, attempt });
      if (model === 'gemini-4-hydrogen') {
        throw new Error(
          '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
        );
      }
      return 'Backup model answer';
    },
  });

  assert.equal(outcome.result, 'Backup model answer');
  assert.equal(outcome.modelUsed, 'gemini-3.1-flash-lite');
  assert.equal(outcome.attempts, 4); // 3 attempts on primary + 1 on backup
  assert.equal(calls.filter((c) => c.model === 'gemini-4-hydrogen').length, 3);
  assert.equal(calls.filter((c) => c.model === 'gemini-3.1-flash-lite').length, 1);
  assert.ok(delays.length >= 2);
});

test('runWithModelResilience stops immediately on non-transient error without retrying', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      runWithModelResilience({
        models: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        retriesPerModel: 2,
        sleep: async () => {},
        runModel: async () => {
          attempts += 1;
          throw { status: 403, message: 'PERMISSION_DENIED' };
        },
      }),
    (err: unknown) =>
      Boolean(
        err &&
          typeof err === 'object' &&
          (err as { status?: number }).status === 403 &&
          (err as { message?: string }).message === 'PERMISSION_DENIED'
      )
  );
  assert.equal(attempts, 1);
});
