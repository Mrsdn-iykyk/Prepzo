export function stripLatexForSpeech(raw: string): string {
  if (!raw) return '';
  let text = raw
    // Expand powers and roots before fractions so nested \frac{...\sqrt{...}}{...} resolves cleanly
    .replace(/\^2\b/g, ' squared')
    .replace(/\^3\b/g, ' cubed')
    .replace(/\^\{([^{}]+)\}/g, ' to the power of $1')
    .replace(/\\sqrt\{([^{}]+)\}/g, 'square root of $1')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1 over $2')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1 over $2')
    .replace(/\\times/g, ' times ')
    .replace(/\\cdot/g, ' times ')
    .replace(/\\div/g, ' divided by ')
    .replace(/\\pm/g, ' plus or minus ')
    .replace(/\\leq/g, ' less than or equal to ')
    .replace(/\\geq/g, ' greater than or equal to ')
    .replace(/\\neq/g, ' not equal to ')
    .replace(/\\approx/g, ' approximately ')
    .replace(/\\pi/g, ' pi ')
    .replace(/\\theta/g, ' theta ')
    .replace(/\\alpha/g, ' alpha ')
    .replace(/\\beta/g, ' beta ')
    .replace(/\\rho/g, ' rho ')
    .replace(/\\Omega/g, ' ohms ')
    .replace(/\\circ/g, ' degrees ')
    .replace(/°/g, ' degrees ')
    // Strip display and inline math delimiters
    .replace(/\$\$/g, ' ')
    .replace(/\$/g, '')
    // Strip markdown formatting
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\\([a-zA-Z]+)/g, ' $1 ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Clean trailing spaces before punctuation
  text = text.replace(/\s+([.,!?;:])/g, '$1');
  return text;
}

const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/;
export const MAX_IMAGE_DATA_URL_LENGTH = 2_800_000; // ~2.0 MB binary

export function isValidImageDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_IMAGE_DATA_URL_LENGTH) return false;
  return IMAGE_DATA_URL_RE.test(value);
}

export function extractImageMimeAndBase64(dataUrl: string): { mimeType: string; data: string } | null {
  const match = IMAGE_DATA_URL_RE.exec(dataUrl);
  if (!match) return null;
  const subtype = match[1] === 'jpg' ? 'jpeg' : match[1];
  return {
    mimeType: `image/${subtype}`,
    data: match[2],
  };
}
