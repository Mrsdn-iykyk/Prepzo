export type AiAttachmentKind = 'image' | 'pdf' | 'audio' | 'video' | 'text';

export interface AiAttachmentInput {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AiAttachmentKind;
  base64Data?: string;
  textContent?: string;
}

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'jsonl',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'css',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'sql',
  'sh',
  'log',
  'tex',
  'rtf',
  'svg',
  'env',
  'ini',
  'toml',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif', 'avif']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'webm', 'ogg', 'm4a', 'aac', 'flac', 'opus']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv']);

export function getFileExtension(filename: string): string {
  const parts = filename.toLowerCase().trim().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export function classifyAttachmentMime(
  filename: string,
  mimeType?: string
): { kind: AiAttachmentKind; normalizedMimeType: string } {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = getFileExtension(filename);

  if (cleanMime === 'application/pdf' || ext === 'pdf') {
    return { kind: 'pdf', normalizedMimeType: 'application/pdf' };
  }
  if ((cleanMime.startsWith('image/') && cleanMime !== 'image/svg+xml') || IMAGE_EXTENSIONS.has(ext)) {
    const resolved =
      cleanMime.startsWith('image/') && cleanMime !== 'image/svg+xml'
        ? cleanMime
        : ext === 'jpg'
          ? 'image/jpeg'
          : `image/${ext || 'png'}`;
    return { kind: 'image', normalizedMimeType: resolved };
  }
  if (cleanMime.startsWith('audio/') || AUDIO_EXTENSIONS.has(ext)) {
    return {
      kind: 'audio',
      normalizedMimeType: cleanMime.startsWith('audio/') ? cleanMime : `audio/${ext === 'm4a' ? 'mp4' : ext || 'mp3'}`,
    };
  }
  if (cleanMime.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) {
    return {
      kind: 'video',
      normalizedMimeType: cleanMime.startsWith('video/') ? cleanMime : `video/${ext || 'mp4'}`,
    };
  }
  if (
    cleanMime.startsWith('text/') ||
    cleanMime.includes('json') ||
    cleanMime.includes('xml') ||
    cleanMime.includes('javascript') ||
    cleanMime.includes('typescript') ||
    cleanMime === 'image/svg+xml' ||
    TEXT_EXTENSIONS.has(ext) ||
    !cleanMime
  ) {
    return {
      kind: 'text',
      normalizedMimeType: cleanMime || 'text/plain',
    };
  }

  return {
    kind: 'text',
    normalizedMimeType: cleanMime || 'text/plain',
  };
}

export function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeBase64Payload(raw: string): string {
  const commaIdx = raw.indexOf(',');
  const stripped = commaIdx >= 0 && raw.slice(0, commaIdx).includes('base64') ? raw.slice(commaIdx + 1) : raw;
  return stripped.replace(/\s+/g, '');
}

export interface GeminiInlineOrTextPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export function buildInlineAttachmentParts(attachments: AiAttachmentInput[]): GeminiInlineOrTextPart[] {
  const parts: GeminiInlineOrTextPart[] = [];
  for (const att of attachments) {
    if (att.kind === 'text') {
      const content = (att.textContent || '').trim();
      if (content) {
        parts.push({
          text: `=== Attached Document: ${att.name} (${att.mimeType}) ===\n${content}\n=== End of ${att.name} ===`,
        });
      } else if (att.base64Data) {
        parts.push({
          inlineData: {
            mimeType: 'text/plain',
            data: normalizeBase64Payload(att.base64Data),
          },
        });
      }
      continue;
    }

    if (att.base64Data) {
      parts.push({
        inlineData: {
          mimeType: att.mimeType,
          data: normalizeBase64Payload(att.base64Data),
        },
      });
    }
  }
  return parts;
}
