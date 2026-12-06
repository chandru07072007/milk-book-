import { roundLiters } from './ledger.js';

export const GEMINI_KEY_STORAGE = 'milk_app_gemini_api_key';

function getEnvGeminiKey() {
  try {
    return String(import.meta?.env?.VITE_GEMINI_API_KEY || '').trim();
  } catch {
    return '';
  }
}

export function loadGeminiApiKey(
  storage = globalThis?.localStorage,
  envKey = getEnvGeminiKey()
) {
  let stored = '';
  if (storage) {
    try {
      stored = (storage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    } catch {
      stored = '';
    }
  }
  return stored || String(envKey || '').trim();
}

export function hasSavedStorageKey(storage = globalThis?.localStorage) {
  if (!storage) return false;
  try {
    return Boolean((storage.getItem(GEMINI_KEY_STORAGE) || '').trim());
  } catch {
    return false;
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
 * Sanity-check extracted rows for range anomalies or sequence gaps so uncertain rows
 * get highlighted in amber for quick single-user review.
 * @param {Array<{day: number, morning: number, evening: number, needsReview?: boolean}>} rows
 */
export function validateExtractedRows(rows) {
  const sorted = [...(rows || [])].sort((a, b) => a.day - b.day);
  return sorted.map((row, idx) => {
    const prevDay = idx > 0 ? sorted[idx - 1].day : null;
    const sequenceJump = prevDay !== null && row.day - prevDay > 2;
    const extremeLiters = row.morning > 40 || row.evening > 40;
    const bothZero = row.morning === 0 && row.evening === 0;
    return {
      ...row,
      needsReview: Boolean(row.needsReview || sequenceJump || extremeLiters || bothZero)
    };
  });
}

/**
 * Parse and validate JSON output returned by Gemini Vision for a milk notebook.
 * @param {string} rawText
 * @returns {Array<{day: number, morning: number, evening: number, needsReview: boolean}>}
 */
export function parseGeminiRowsJson(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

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

  return validateExtractedRows(Array.from(byDay.values()));
}

/**
 * Verify a Google AI Studio Gemini API key before scanning.
 * @param {string} apiKey
 * @returns {Promise<{ok: boolean, message: string}>}
 */
export async function verifyGeminiApiKey(apiKey) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, message: 'Please paste a Gemini API key first.' };
  }
  if (!cleanKey.startsWith('AIza')) {
    return {
      ok: false,
      message: 'Google AI Studio keys normally start with "AIza...". Please check your key at aistudio.google.com/apikey.'
    };
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(cleanKey)}`;
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message: data?.error?.message || `Key check failed (HTTP ${res.status}).` };
    }
    return { ok: true, message: 'Gemini API key verified and ready.' };
  } catch (err) {
    return { ok: false, message: `Network error checking key: ${err?.message || 'offline'}.` };
  }
}

/**
 * Prepare a color JPEG (respecting orientation, rotation, and Left/Right page crop) for Vision AI.
 */
async function prepareColorImageForVision(file, rotationDeg = 0, cropMode = 'full') {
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
  const rotW = swap ? origH : origW;
  const rotH = swap ? origW : origH;

  // Step 1: Render rotated full image onto an intermediate canvas
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = rotW;
  rotCanvas.height = rotH;
  const rotCtx = rotCanvas.getContext('2d');
  rotCtx.translate(rotW / 2, rotH / 2);
  rotCtx.rotate((rot * Math.PI) / 180);
  const drawW = swap ? rotH : rotW;
  const drawH = swap ? rotW : rotH;
  rotCtx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  closeSource();

  // Step 2: Apply Left / Right / Full page horizontal crop
  let sx = 0;
  let sw = rotW;
  if (cropMode === 'left') {
    sx = 0;
    sw = Math.max(1, Math.round(rotW * 0.72));
  } else if (cropMode === 'right') {
    sx = Math.round(rotW * 0.30);
    sw = Math.max(1, rotW - sx);
  }

  const scale = Math.min(1, 1800 / Math.max(sw, rotH));
  const outW = Math.max(1, Math.round(sw * scale));
  const outH = Math.max(1, Math.round(rotH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  outCtx.drawImage(rotCanvas, sx, 0, sw, rotH, 0, 0, outW, outH);

  const dataUrl = outCanvas.toDataURL('image/jpeg', 0.9);
  const base64 = dataUrl.split(',')[1];

  let finalPreviewUrl = previewUrl;
  if (rot !== 0 || cropMode !== 'full') {
    const blob = await new Promise((r) => outCanvas.toBlob((b) => r(b), 'image/jpeg', 0.9));
    if (blob) {
      URL.revokeObjectURL(previewUrl);
      finalPreviewUrl = URL.createObjectURL(blob);
    }
  }

  return { base64, mimeType: 'image/jpeg', previewUrl: finalPreviewUrl };
}

const VISION_PROMPT = `You are reading a handwritten or printed daily milk delivery notebook photo.
Extract EVERY visible day row from the main page with:
- day (integer 1 to 31)
- morning (milk in liters, decimal number)
- evening (milk in liters, decimal number)
- uncertain (boolean: true ONLY if a digit is overwritten, smudged, or ambiguous)

Important notebook rules:
1. Handwritten dashes, hyphens, or middots between digits like "9 - 2", "10 - 0", "5 · 2", or "6-0" mean decimal points: 9.2, 10.0, 5.2, 6.0.
2. Ignore partially visible or cut-off rows from an adjacent facing page if their numbers are cut off.
3. If a shift is blank or marked "-", set it to 0.
4. Keep rows strictly in day order.`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    rows: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          day: { type: 'INTEGER' },
          morning: { type: 'NUMBER' },
          evening: { type: 'NUMBER' },
          uncertain: { type: 'BOOLEAN' }
        },
        required: ['day', 'morning', 'evening', 'uncertain']
      }
    }
  },
  required: ['rows']
};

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
    options.rotationDeg || 0,
    options.cropMode || 'full'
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
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA
          }
        })
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = payload?.error?.message || `HTTP ${response.status}`;
        lastError = new Error(msg);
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
            ? 'AI did not detect complete rows. Try Left Page / Right Page crop or Rotate 90°.'
            : null
      };
    } catch (err) {
      lastError = err;
      if (i === models.length - 1) {
        return {
          previewUrl,
          rawText: '',
          rows: [],
          warning: `AI scan error: ${err?.message || 'Request failed'}. Check your API key/internet or use Photo + Manual Entry below.`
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
