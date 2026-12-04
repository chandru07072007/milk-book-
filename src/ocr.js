import { roundLiters } from './ledger.js';

/**
 * Clean a single numeric token extracted from OCR text.
 * Fixes common OCR digit mistakes like 'O' -> '0', 'l'/'I' -> '1', ',' -> '.'.
 * @param {string} token
 * @returns {number|null}
 */
function parseOcrNumber(token) {
  if (!token) return null;
  const cleaned = token
    .trim()
    .replace(/[Oo]/g, '0')
    .replace(/[lI!]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/B/g, '8')
    .replace(/Z/g, '2')
    .replace(/,/g, '.')
    .replace(/[^0-9.]/g, '')
    .replace(/^\.+|\.+$/g, '');

  if (!cleaned) return null;
  const parts = cleaned.split('.');
  const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
  const num = Number.parseFloat(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Pre-normalize a raw OCR line before extracting numbers:
 * - treats pipe "|" table borders as spaces
 * - joins spaced decimals like "7 . 5" -> "7.5"
 * - collapses date tokens like "05/12/2026" or "05-12" at line start into day "5"
 * - preserves dash placeholders (" - ") between numbers as "0"
 */
function normalizeOcrLine(line) {
  let text = String(line || '').trim();

  // Treat table pipe borders as column whitespace
  text = text.replace(/\|/g, ' ');

  // Strip common prefix like "Day 3:" or "Sr 3"
  text = text.replace(/^(?:day|sr\.?|no\.?)\s*/i, '');

  // Collapse leading date like "05/12/2026" or "5-12" (without trailing decimal) into day number
  text = text.replace(
    /^0?([1-9]|[12]\d|3[01])\s?[/-]\s?(?:0?[1-9]|1[0-2])(?:\s?[/-]\s?\d{2,4})?\b(?!\.)/,
    '$1'
  );

  // Fix spaced decimals: "7 . 5", "7. 5", "7 .5", "7 , 5"
  text = text.replace(/(\d)\s*[.,]\s*(\d)/g, '$1.$2');

  // Convert standalone dash/em-dash column placeholders between whitespace into 0
  text = text.replace(/(?:^|\s)[—–-]+(?=\s|$)/g, ' 0 ');

  return text.trim();
}

/**
 * Parse raw OCR lines from a handwritten or printed milk notebook into candidate rows.
 * Supports lines like:
 *   "1  7.5  7.5"
 *   "Day 2: 7.6  7.4"
 *   "03/12  7.5  7.5  15.0" (auto-ignores 4th total column if it equals morning + evening)
 *
 * @param {string} rawText
 * @returns {Array<{day: number, morning: number, evening: number, needsReview: boolean, sourceLine: string}>}
 */
export function parseNotebookText(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const extracted = [];
  let fallbackDay = 1;

  for (const rawLine of lines) {
    // Skip obvious header or summary lines
    if (/^(day|date|morning|evening|total|grand|amount|rate|bill)/i.test(rawLine) && !/\d/.test(rawLine)) {
      continue;
    }
    if (/grand\s*total/i.test(rawLine)) {
      continue;
    }

    const line = normalizeOcrLine(rawLine);
    const rawTokens = line.match(/[0-9OolI!SsBZ][0-9OolI!SsBZ.,]*/g) || [];
    const nums = rawTokens.map(parseOcrNumber).filter((n) => n !== null);

    if (nums.length === 0) continue;

    let day = null;
    let morning = 0;
    let evening = 0;
    let needsReview = false;

    if (nums.length >= 3) {
      const candidateDay = nums[0];
      if (Number.isInteger(candidateDay) && candidateDay >= 1 && candidateDay <= 31) {
        day = candidateDay;
        morning = roundLiters(nums[1]);
        evening = roundLiters(nums[2]);
        // If 4th column matches morning + evening, ignore it silently; otherwise flag for review
        if (nums.length >= 4) {
          const fourth = roundLiters(nums[3]);
          if (Math.abs(fourth - (morning + evening)) > 0.25) {
            needsReview = true;
          }
        }
      } else {
        day = fallbackDay;
        morning = roundLiters(nums[0]);
        evening = roundLiters(nums[1]);
        needsReview = true;
      }
    } else if (nums.length === 2) {
      if (Number.isInteger(nums[0]) && nums[0] >= 1 && nums[0] <= 31 && nums[1] <= 100) {
        day = nums[0];
        morning = roundLiters(nums[1]);
        evening = 0;
        needsReview = true;
      } else {
        day = fallbackDay;
        morning = roundLiters(nums[0]);
        evening = roundLiters(nums[1]);
        needsReview = true;
      }
    } else {
      continue;
    }

    if (morning > 100 || evening > 100) {
      needsReview = true;
    }

    extracted.push({
      day,
      morning,
      evening,
      needsReview,
      sourceLine: rawLine
    });

    fallbackDay = Math.min(31, day + 1);
  }

  // Deduplicate by day (keep latest parsed row for a day) and sort ascending
  const byDay = new Map();
  for (const row of extracted) {
    byDay.set(row.day, row);
  }

  return Array.from(byDay.values()).sort((a, b) => a.day - b.day);
}

/**
 * Decode an image File/Blob respecting EXIF orientation when supported.
 */
async function decodeOrientedImage(file) {
  const previewUrl = URL.createObjectURL(file);

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, previewUrl, close: () => bitmap.close() };
    } catch {
      // Fallback to HTMLImageElement
    }
  }

  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode selected image.'));
    image.src = previewUrl;
  });

  return { source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height, previewUrl, close: () => {} };
}

/**
 * Preprocess a notebook photo on canvas:
 * 1. Applies user rotation (0/90/180/270) and scales to an optimal OCR resolution (1400–2000px).
 * 2. Estimates local paper illumination using a smoothed downscaled canvas to remove shadows,
 *    warm paper tint, and faint ruled lines while keeping pen/printed ink crisp.
 *
 * @param {File|Blob} file
 * @param {{rotationDeg?: number, strongContrast?: boolean}} [options]
 * @returns {Promise<{processedBlob: Blob, previewUrl: string}>}
 */
export async function preprocessNotebookImage(file, options = {}) {
  const rotationDeg = ((options.rotationDeg || 0) % 360 + 360) % 360;
  const strongContrast = Boolean(options.strongContrast);

  const decoded = await decodeOrientedImage(file);
  const rotatedSwap = rotationDeg === 90 || rotationDeg === 270;
  const srcW = rotatedSwap ? decoded.height : decoded.width;
  const srcH = rotatedSwap ? decoded.width : decoded.height;

  // Target ~1600-2000px on the longest side (upscales small images so decimal dots stay clear)
  const maxSrcDim = Math.max(srcW, srcH);
  const targetDim = maxSrcDim < 1400 ? Math.min(2000, maxSrcDim * 2) : Math.min(2000, maxSrcDim);
  const scale = targetDim / Math.max(1, maxSrcDim);
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  // 1. Draw oriented & scaled image
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  const drawW = rotatedSwap ? height : width;
  const drawH = rotatedSwap ? width : height;
  ctx.drawImage(decoded.source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  // Create rotated preview URL if rotated, otherwise keep original previewUrl
  let previewUrl = decoded.previewUrl;
  if (rotationDeg !== 0) {
    const rotatedPreviewBlob = await new Promise((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.9)
    );
    if (rotatedPreviewBlob) {
      URL.revokeObjectURL(decoded.previewUrl);
      previewUrl = URL.createObjectURL(rotatedPreviewBlob);
    }
  }
  decoded.close();

  // 2. Estimate smooth paper background illumination via small downscale + bilinear upscale
  const bgW = Math.max(12, Math.round(width / 28));
  const bgH = Math.max(12, Math.round(height / 28));

  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = bgW;
  smallCanvas.height = bgH;
  const smallCtx = smallCanvas.getContext('2d');
  smallCtx.imageSmoothingEnabled = true;
  smallCtx.imageSmoothingQuality = 'medium';
  smallCtx.drawImage(canvas, 0, 0, bgW, bgH);

  const bgCanvas = document.createElement('canvas');
  bgCanvas.width = width;
  bgCanvas.height = height;
  const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true });
  bgCtx.imageSmoothingEnabled = true;
  bgCtx.imageSmoothingQuality = 'high';
  bgCtx.drawImage(smallCanvas, 0, 0, width, height);

  const fgData = ctx.getImageData(0, 0, width, height);
  const bgData = bgCtx.getImageData(0, 0, width, height);
  const fg = fgData.data;
  const bg = bgData.data;

  // 3. Divide out paper background & suppress light ruled lines
  const lowCut = strongContrast ? 80 : 60;
  const highCut = strongContrast ? 195 : 215;
  const span = highCut - lowCut;

  for (let i = 0; i < fg.length; i += 4) {
    const gray = 0.299 * fg[i] + 0.587 * fg[i + 1] + 0.114 * fg[i + 2];
    const localBg = Math.max(20, 0.299 * bg[i] + 0.587 * bg[i + 1] + 0.114 * bg[i + 2]);
    const normalized = Math.min(255, (gray / localBg) * 255);
    const leveled = Math.min(255, Math.max(0, ((normalized - lowCut) * 255) / span));
    fg[i] = leveled;
    fg[i + 1] = leveled;
    fg[i + 2] = leveled;
  }

  ctx.putImageData(fgData, 0, 0);

  const processedBlob = await new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob || file), 'image/png')
  );

  return { processedBlob, previewUrl, canvas };
}

/**
 * Run on-device OCR via locally bundled Tesseract.js worker, WASM core, and eng traineddata.
 * Falls back across page segmentation modes and never hangs silently.
 *
 * @param {File|Blob} file
 * @param {(status: {message: string, progress: number}) => void} [onProgress]
 * @param {{rotationDeg?: number, strongContrast?: boolean}} [options]
 * @returns {Promise<{previewUrl: string, rawText: string, rows: Array, warning: string|null}>}
 */
export async function scanNotebookPhoto(file, onProgress, options = {}) {
  onProgress?.({ message: 'Preparing & enhancing photo...', progress: 0.1 });
  const { processedBlob, previewUrl } = await preprocessNotebookImage(file, options);

  let worker = null;
  try {
    onProgress?.({ message: 'Starting offline row reader...', progress: 0.25 });
    const { createWorker, PSM } = await import('tesseract.js');

    let rejectInit;
    const initErrorPromise = new Promise((_, reject) => {
      rejectInit = reject;
    });

    worker = await Promise.race([
      createWorker('eng', 1, {
        workerPath: './tesseract/worker.min.js',
        workerBlobURL: false,
        corePath: './tesseract',
        langPath: './tesseract/lang',
        errorHandler: (err) => {
          rejectInit(new Error(typeof err === 'string' ? err : err?.message || 'OCR worker failed'));
        },
        logger: (m) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') {
            onProgress?.({
              message: `Reading notebook rows (${Math.round(m.progress * 100)}%)...`,
              progress: 0.35 + m.progress * 0.55
            });
          }
        }
      }),
      initErrorPromise
    ]);

    // Pass 1: Uniform table block with numeric whitelist
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: '0123456789.,:/|- ',
      preserve_interword_spaces: '1'
    });

    let { data } = await worker.recognize(processedBlob);
    let rawText = data?.text || '';
    let rows = parseNotebookText(rawText);

    // Pass 2 fallback: Auto layout if single-block yielded 0 rows
    if (rows.length === 0) {
      onProgress?.({ message: 'Retrying layout detection...', progress: 0.9 });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.AUTO,
        tessedit_char_whitelist: '0123456789.,:/|- ',
        preserve_interword_spaces: '1'
      });
      const retry = await worker.recognize(processedBlob);
      const retryText = retry?.data?.text || '';
      const retryRows = parseNotebookText(retryText);
      if (retryRows.length > 0 || retryText.trim().length > rawText.trim().length) {
        rawText = retryText;
        rows = retryRows;
      }
    }

    onProgress?.({ message: 'Done', progress: 1 });

    return {
      previewUrl,
      rawText,
      rows,
      warning:
        rows.length === 0
          ? 'No clear numeric rows were detected. Try rotating the photo or switching to Strong Contrast, or enter rows while viewing your photo.'
          : null
    };
  } catch (err) {
    return {
      previewUrl,
      rawText: '',
      rows: [],
      warning: `Row reader encountered an issue (${err?.message || 'unknown error'}). You can rotate/retry or tap-edit rows below using your photo.`
    };
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // Ignore worker cleanup errors
      }
    }
  }
}
