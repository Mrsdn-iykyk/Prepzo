import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInlineAttachmentParts,
  classifyAttachmentMime,
  formatAttachmentBytes,
  normalizeBase64Payload,
  type AiAttachmentInput,
} from './aiAttachments';

test('classifyAttachmentMime routes images, PDFs, audio, video, and code/text documents accurately', () => {
  assert.deepEqual(classifyAttachmentMime('diagram.png', 'image/png'), {
    kind: 'image',
    normalizedMimeType: 'image/png',
  });
  assert.deepEqual(classifyAttachmentMime('ncert_ch8.PDF', ''), {
    kind: 'pdf',
    normalizedMimeType: 'application/pdf',
  });
  assert.deepEqual(classifyAttachmentMime('lecture.m4a', ''), {
    kind: 'audio',
    normalizedMimeType: 'audio/mp4',
  });
  assert.deepEqual(classifyAttachmentMime('experiment.mp4', 'video/mp4'), {
    kind: 'video',
    normalizedMimeType: 'video/mp4',
  });
  assert.deepEqual(classifyAttachmentMime('notes.md', 'text/markdown'), {
    kind: 'text',
    normalizedMimeType: 'text/markdown',
  });
  assert.deepEqual(classifyAttachmentMime('solution.py', ''), {
    kind: 'text',
    normalizedMimeType: 'text/plain',
  });
});

test('formatAttachmentBytes formats byte ranges cleanly', () => {
  assert.equal(formatAttachmentBytes(512), '512 B');
  assert.equal(formatAttachmentBytes(2048), '2.0 KB');
  assert.equal(formatAttachmentBytes(3 * 1024 * 1024), '3.0 MB');
});

test('buildInlineAttachmentParts handles unlimited attachments without truncating count', () => {
  const manyAttachments: AiAttachmentInput[] = Array.from({ length: 25 }, (_, i) => ({
    id: `att-${i}`,
    name: i % 2 === 0 ? `note-${i}.txt` : `page-${i}.png`,
    mimeType: i % 2 === 0 ? 'text/plain' : 'image/png',
    sizeBytes: 120,
    kind: i % 2 === 0 ? 'text' : 'image',
    textContent: i % 2 === 0 ? `Study note ${i}` : undefined,
    base64Data: i % 2 === 0 ? undefined : 'data:image/png;base64,iVBORw0KGgo=',
  }));

  const parts = buildInlineAttachmentParts(manyAttachments);
  assert.equal(parts.length, 25);
  assert.ok(parts[0].text?.includes('note-0.txt'));
  assert.equal(parts[1].inlineData?.mimeType, 'image/png');
  assert.equal(parts[1].inlineData?.data, 'iVBORw0KGgo=');
  assert.equal(normalizeBase64Payload('data:application/pdf;base64,JVBERi0xLjQK'), 'JVBERi0xLjQK');
});
