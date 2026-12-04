import { roundLiters } from './ledger.js';

export const GEMINI_KEY_STORAGE = 'milk_app_gemini_api_key';

export function loadGeminiApiKey(storage = globalThis?.localStorage) {
  if (!storage) return '';
  try {
    return (storage.getItem(GEMINI_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(apiKey, storage = globalThis?.localStorage) {
  if (!storage) return false;
  try {
    const clean = String(apiKey || '').trim();
    if (clean) {
      storage.setItem(GEMINI_KEY_STORAGE, clean);
    } else {
      storage.removeItem(GEMINI_KEY_STORAGE);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Parse and validate JSON output returned by Gemini Vision for a milk notebook.
 * @param {string} rawText
 * @returns {Array<{day: number, morning: number, evening: number, needsReview: boolean}>}
 */
export function parseGeminiRowsJson(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  // Strip optional markdown code fences
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : [];

  const byDay = new Map();
  for (const item of list) {
    const day = Number.parseInt(item?.day, 10);
    if (!Number.isInteger(day) || day < 1 || day > 31) continue;

    const morning = roundLiters(item?.morning);
    const evening = roundLiters(item?.evening);
    const needsReview = Boolean(item?.uncertain) || morning > 100 || evening > 100;

    byDay.set(day, {
      day,
      morning,
      evening,
      needsReview
    });
  }

  return Array.from(byDay.values()).sort((a, b) => a.day - b.day);
}

/**
 * Prepare a color JPEG (respecting orientation & user rotation) for Vision AI.
 * Color preserves blue/black ink vs faint ruled lines much better than binarization.
 */
async function prepareColorImageForVision(file, rotationDeg = 0) {
  const previewUrl = URL.createObjectURL(file);
  const rot = ((rotationDeg % 360) + 360) % 360;

  let source;
  let origW;
  let origH;
  let closeSource = () => {};

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      origW = bitmap.width;
      origH = bitmap.height;
      closeSource = () => bitmap.close();
    } catch {
      // Fallback below
    }
  }

  if (!source) {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not decode selected image.'));
      image.src = previewUrl;
    });
    source = img;
    origW = img.naturalWidth || img.width;
    origH = img.naturalHeight || img.height;
  }

  const swap = rot === 90 || rot === 270;
  const targetW = swap ? origH : origW;
  const targetH = swap ? origW : origH;
  const scale = Math.min(1, 1600 / Math.max(targetW, targetH));
  const width = Math.max(1, Math.round(targetW * scale));
  const height = Math.max(1, Math.round(targetH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.translate(width / 2, height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  const drawW = swap ? height : width;
  const drawH = swap ? width : height;
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  closeSource();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64 = dataUrl.split(',')[1];

  let finalPreviewUrl = previewUrl;
  if (rot !== 0) {
    const blob = await new Promise((r) => canvas.toBlob((b) => r(b), 'image/jpeg', 0.9));
    if (blob) {
      URL.revokeObjectURL(previewUrl);
      finalPreviewUrl = URL.createObjectURL(blob);
    }
  }

  return { base64, mimeType: 'image/jpeg', previewUrl: finalPreviewUrl };
}

const VISION_PROMPT = `You are reading a handwritten or printed daily milk delivery notebook photo.
Extract the main visible page's table rows with columns:
- day (integer 1 to 31)
- morning (milk in liters, decimal number)
- evening (milk in liters, decimal number)
- uncertain (boolean: true if a digit is overwritten, smudged, or hard to read)

Important notebook rules:
1. Handwritten dashes, hyphens, or middots between digits like "9 - 2", "10 - 0", "5 · 2", or "6-0" mean decimal points: 9.2, 10.0, 5.2, 6.0.
2. Ignore partially visible or cut-off rows from an adjacent facing page (e.g. if days 16-30 are cut off on the far right edge, only extract the complete page's rows).
3. If a shift is blank or marked "-", set it to 0.
4. Return ONLY valid JSON with shape: {"rows":[{"day":1,"morning":9.2,"evening":5.2,"uncertain":false}]}.`;

/**
 * Scan a handwritten or printed milk notebook photo using Google Gemini Vision API.
 */
export async function scanWithGeminiVision(file, apiKey, onProgress, options = {}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Please enter your free Google Gemini API key first.');
  }

  onProgress?.({ message: 'Preparing photo for AI handwriting reader...', progress: 0.2 });
  const { base64, mimeType, previewUrl } = await prepareColorImageForVision(
    file,
    options.rotationDeg || 0
  );

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  let lastError = null;

  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    onProgress?.({
      message: i === 0 ? 'Reading handwritten rows with Gemini AI...' : `Retrying with ${model}...`,
      progress: 0.5 + i * 0.2
    });

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: VISION_PROMPT },
                { inline_data: { mime_type: mimeType, data: base64 } }
              ]
            }
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json'
          }
        })
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = payload?.error?.message || `HTTP ${response.status}`;
        lastError = new Error(msg);
        // Only fall back to next model if model-not-found or unsupported
        if (response.status === 404 && i < models.length - 1) {
          continue;
        }
        throw lastError;
      }

      const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const rows = parseGeminiRowsJson(rawText);

      onProgress?.({ message: 'Done', progress: 1 });

      return {
        previewUrl,
        rawText,
        rows,
        warning:
          rows.length === 0
            ? 'AI did not detect complete rows. Try rotating the photo or edit rows manually below.'
            : null
      };
    } catch (err) {
      lastError = err;
      if (i === models.length - 1) {
        return {
          previewUrl,
          rawText: '',
          rows: [],
          warning: `AI scan error: ${err?.message || 'Request failed'}. Check your API key/internet or use Manual from Photo below.`
        };
      }
    }
  }

  return {
    previewUrl,
    rawText: '',
    rows: [],
    warning: `AI scan error: ${lastError?.message || 'Unable to scan'}.`
  };
}
