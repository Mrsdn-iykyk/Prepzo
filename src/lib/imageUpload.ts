import { MAX_IMAGE_DATA_URL_LENGTH, isValidImageDataUrl } from '../engine/voice';

const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_RAW_FILE_BYTES = 5 * 1024 * 1024; // 5 MB raw upload before resize/compression
const MAX_DIMENSION = 1280;

export interface ProcessedImageResult {
  dataUrl: string;
  sizeKb: number;
  width: number;
  height: number;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unexpected image read format.'));
      }
    };
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image file appears corrupted or unreadable.'));
    img.src = src;
  });
}

export async function processUploadedImageFile(file: File): Promise<ProcessedImageResult> {
  if (!ACCEPTED_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Please upload a PNG, JPG, or WebP image.');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Image exceeds 5 MB. Please crop or choose a smaller photo.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawDataUrl);

  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    throw new Error('Could not determine image dimensions.');
  }

  const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalWidth, naturalHeight));
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

  // Keep small valid PNGs intact when already compact; compress larger photos as JPEG/WebP
  if (scale === 1 && rawDataUrl.length <= 450_000 && isValidImageDataUrl(rawDataUrl)) {
    return {
      dataUrl: rawDataUrl,
      sizeKb: Math.max(1, Math.round((rawDataUrl.length * 0.75) / 1024)),
      width: targetWidth,
      height: targetHeight,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (isValidImageDataUrl(rawDataUrl)) {
      return {
        dataUrl: rawDataUrl,
        sizeKb: Math.max(1, Math.round((rawDataUrl.length * 0.75) / 1024)),
        width: targetWidth,
        height: targetHeight,
      };
    }
    throw new Error('Browser canvas unavailable to optimise image.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const outputMime = file.type.toLowerCase() === 'image/png' && scale === 1 ? 'image/png' : 'image/jpeg';
  let optimized = canvas.toDataURL(outputMime, 0.84);
  if (optimized.length > MAX_IMAGE_DATA_URL_LENGTH) {
    optimized = canvas.toDataURL('image/jpeg', 0.68);
  }
  if (!isValidImageDataUrl(optimized)) {
    throw new Error('Image is still too large after optimisation. Crop closer to the question.');
  }

  return {
    dataUrl: optimized,
    sizeKb: Math.max(1, Math.round((optimized.length * 0.75) / 1024)),
    width: targetWidth,
    height: targetHeight,
  };
}
