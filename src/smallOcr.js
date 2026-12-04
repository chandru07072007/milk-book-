import { roundLiters } from './ledger.js';
import { preprocessNotebookImage } from './ocr.js';

export const SMALL_OCR_CLASSES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', 'noise'];

/**
 * Compute softmax probabilities over logits array.
 * @param {ArrayLike<number>} logits
 * @returns {number[]}
 */
export function softmax(logits) {
  let maxVal = -Infinity;
  for (let i = 0; i < logits.length; i += 1) {
    if (logits[i] > maxVal) maxVal = logits[i];
  }
  const exps = new Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i += 1) {
    const v = Math.exp(logits[i] - maxVal);
    exps[i] = v;
    sum += v;
  }
  for (let i = 0; i < exps.length; i += 1) {
    exps[i] /= sum || 1;
  }
  return exps;
}

/**
 * Assemble an ordered list of predicted glyph tokens inside one cell into a number.
 * Handles cases like ['9', '.', '2'] -> 9.2, ['1', '0', '.', '0'] -> 10.0.
 * @param {string[]} tokens
 * @returns {number|null}
 */
export function assembleCellNumber(tokens) {
  if (!tokens || tokens.length === 0) return null;
  const joined = tokens
    .filter((t) => t !== 'noise')
    .join('')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '');

  if (!joined) return null;
  const parts = joined.split('.');
  const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : joined;
  const num = Number.parseFloat(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Group sorted glyph predictions along a horizontal row into numeric column tokens,
 * then map them to { day, morning, evening, needsReview }.
 *
 * @param {Array<{x0: number, x1: number, y0: number, y1: number, label: string, confidence: number}>} glyphs
 * @param {number} fallbackDay
 * @returns {{day: number, morning: number, evening: number, needsReview: boolean, rawTokens: string[]}|null}
 */
export function groupGlyphsIntoRow(glyphs, fallbackDay = 1) {
  const usable = (glyphs || []).filter((g) => g.label !== 'noise');
  if (usable.length === 0) return null;

  const sorted = [...usable].sort((a, b) => a.x0 - b.x0);
  const digitWidths = sorted
    .filter((g) => g.label !== '.')
    .map((g) => Math.max(4, g.x1 - g.x0))
    .sort((a, b) => a - b);
  const medianWidth = digitWidths[Math.floor(digitWidths.length / 2)] || 14;

  // Split columns where horizontal gap exceeds intra-number spacing
  const splitThreshold = Math.max(medianWidth * 1.15, 16);

  const columns = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = sorted[i].x0 - sorted[i - 1].x1;
    // Do not split right around a small decimal dot/dash if the gap on both sides is moderate
    const isAroundDot = sorted[i].label === '.' || sorted[i - 1].label === '.';
    const effectiveLimit = isAroundDot ? splitThreshold * 1.35 : splitThreshold;
    if (gap > effectiveLimit) {
      columns.push([sorted[i]]);
    } else {
      columns[columns.length - 1].push(sorted[i]);
    }
  }

  const parsedCols = columns
    .map((col) => ({
      value: assembleCellNumber(col.map((g) => g.label)),
      minConf: Math.min(...col.map((g) => g.confidence ?? 1)),
      text: col.map((g) => g.label).join('')
    }))
    .filter((c) => c.value !== null);

  if (parsedCols.length < 2) return null;

  const rawTokens = parsedCols.map((c) => c.text);
  const minConf = Math.min(...parsedCols.map((c) => c.minConf));
  let needsReview = minConf < 0.72;

  let day = fallbackDay;
  let morning = 0;
  let evening = 0;

  if (parsedCols.length >= 3) {
    const first = parsedCols[0].value;
    if (Number.isInteger(first) && first >= 1 && first <= 31) {
      day = first;
      morning = roundLiters(parsedCols[1].value);
      evening = roundLiters(parsedCols[2].value);
      if (parsedCols.length >= 4) {
        const fourth = roundLiters(parsedCols[3].value);
        if (Math.abs(fourth - (morning + evening)) > 0.25) {
          needsReview = true;
        }
      }
    } else {
      morning = roundLiters(parsedCols[0].value);
      evening = roundLiters(parsedCols[1].value);
      needsReview = true;
    }
  } else {
    const first = parsedCols[0].value;
    if (Number.isInteger(first) && first >= 1 && first <= 31 && parsedCols[1].value <= 100) {
      day = first;
      morning = roundLiters(parsedCols[1].value);
      evening = 0;
    } else {
      morning = roundLiters(parsedCols[0].value);
      evening = roundLiters(parsedCols[1].value);
    }
    needsReview = true;
  }

  if (morning > 100 || evening > 100) {
    needsReview = true;
  }

  return {
    day,
    morning,
    evening,
    needsReview,
    rawTokens
  };
}

/**
 * Split an overly tall connected component (vertically touching rows) at its thinnest horizontal waist.
 */
function splitTallComponent(box, ink, width, medianH) {
  const bh = box.y1 - box.y0;
  if (bh <= medianH * 1.85 || medianH < 12) return [box];

  const yStart = box.y0 + Math.floor(bh * 0.3);
  const yEnd = box.y0 + Math.floor(bh * 0.7);
  let bestY = Math.floor((box.y0 + box.y1) / 2);
  let minInk = Infinity;

  for (let y = yStart; y <= yEnd; y += 1) {
    let rowSum = 0;
    const off = y * width;
    for (let x = box.x0; x < box.x1; x += 1) {
      if (ink[off + x] > 0) rowSum += 1;
    }
    if (rowSum < minInk) {
      minInk = rowSum;
      bestY = y;
    }
  }

  const top = { x0: box.x0, y0: box.y0, x1: box.x1, y1: bestY, area: Math.floor(box.area / 2) };
  const bot = { x0: box.x0, y0: bestY, x1: box.x1, y1: box.y1, area: Math.floor(box.area / 2) };
  return [...splitTallComponent(top, ink, width, medianH), ...splitTallComponent(bot, ink, width, medianH)];
}

/**
 * Extract connected-component glyphs across the whole cleaned page, split vertically touching digits,
 * and cluster into horizontal rows by Y-center.
 *
 * @param {HTMLCanvasElement} canvas
 */
export function segmentNotebookGlyphs(canvas) {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = ctx.getImageData(0, 0, width, height).data;

  // Build normalized ink buffer [0..1] where 1 = black ink, 0 = white paper
  const ink = new Float32Array(width * height);
  const rowCounts = new Int32Array(height);

  for (let y = 0; y < height; y += 1) {
    let darkCount = 0;
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      const gray = rgba[(rowOff + x) * 4];
      const val = Math.max(0, 255 - gray) / 255;
      const clean = val > 0.28 ? val : 0;
      ink[rowOff + x] = clean;
      if (clean > 0) darkCount += 1;
    }
    rowCounts[y] = darkCount;
  }

  // Suppress residual horizontal ruled lines (> 38% of width has dark pixels)
  const lineLimit = Math.floor(width * 0.38);
  for (let y = 0; y < height; y += 1) {
    if (rowCounts[y] > lineLimit) {
      const rowOff = y * width;
      for (let x = 0; x < width; x += 1) {
        ink[rowOff + x] = 0;
      }
    }
  }

  // Suppress extreme vertical dark book-binding margins (< 2.5% or > 97.5% width if dense)
  const marginX = Math.floor(width * 0.025);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    for (let x = 0; x < marginX; x += 1) ink[rowOff + x] = 0;
    for (let x = width - marginX; x < width; x += 1) ink[rowOff + x] = 0;
  }

  // Extract 8-connected components across the page
  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * 64);
  const rawBoxes = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (ink[idx] === 0 || visited[idx]) continue;

      let sp = 0;
      stack[sp++] = idx;
      visited[idx] = 1;

      let bx0 = x;
      let bx1 = x + 1;
      let by0 = y;
      let by1 = y + 1;
      let area = 0;

      while (sp > 0) {
        const cur = stack[--sp];
        const cy = Math.floor(cur / width);
        const cx = cur - cy * width;
        area += 1;
        if (cx < bx0) bx0 = cx;
        if (cx + 1 > bx1) bx1 = cx + 1;
        if (cy < by0) by0 = cy;
        if (cy + 1 > by1) by1 = cy + 1;

        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            if (ink[nIdx] > 0 && !visited[nIdx]) {
              visited[nIdx] = 1;
              if (sp < stack.length) stack[sp++] = nIdx;
            }
          }
        }
      }

      const bw = bx1 - bx0;
      const bh = by1 - by0;
      // Discard tiny dust specks and huge full-page shadows/borders
      if (area >= 12 && bw < width * 0.22 && bh < height * 0.25 && !(bw <= 4 && bh > height * 0.15)) {
        rawBoxes.push({ x0: bx0, y0: by0, x1: bx1, y1: by1, area });
      }
    }
  }

  if (rawBoxes.length === 0) {
    return { width, height, ink, medianDigitH: 24, rowGlyphGroups: [] };
  }

  // Estimate typical digit height (ignore small dots/dashes when computing median)
  const tallHeights = rawBoxes
    .map((b) => b.y1 - b.y0)
    .filter((h) => h >= Math.max(12, height * 0.014) && h <= height * 0.12)
    .sort((a, b) => a - b);
  const medianDigitH = tallHeights[Math.floor(tallHeights.length / 2)] || Math.round(height * 0.03);

  // Split vertically touching digits across rows, and drop wide horizontal ruled-line fragments
  const splitBoxes = [];
  for (const box of rawBoxes) {
    const bw = box.x1 - box.x0;
    const bh = box.y1 - box.y0;
    if (bw > medianDigitH * 1.35 && bh <= medianDigitH * 0.28) {
      continue;
    }
    splitBoxes.push(...splitTallComponent(box, ink, width, medianDigitH));
  }

  // Cluster components into rows by vertical center Y
  splitBoxes.sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rowThresholdY = Math.max(10, medianDigitH * 0.68);
  const rawRowClusters = [];

  for (const box of splitBoxes) {
    const cy = (box.y0 + box.y1) / 2;
    const last = rawRowClusters[rawRowClusters.length - 1];
    if (last && Math.abs(cy - last.avgY) <= rowThresholdY) {
      last.boxes.push(box);
      last.sumY += cy;
      last.avgY = last.sumY / last.boxes.length;
    } else {
      rawRowClusters.push({ boxes: [box], sumY: cy, avgY: cy });
    }
  }

  // Merge vertically broken strokes within each row and sort glyphs left-to-right
  const rowGlyphGroups = rawRowClusters
    .filter((c) => c.boxes.length >= 2)
    .map((cluster) => {
      const boxes = [...cluster.boxes].sort((a, b) => a.x0 - b.x0);
      const merged = [];
      for (const box of boxes) {
        const prev = merged[merged.length - 1];
        if (prev) {
          const overlap = Math.min(prev.x1, box.x1) - Math.max(prev.x0, box.x0);
          const minW = Math.min(prev.x1 - prev.x0, box.x1 - box.x0);
          if (overlap > minW * 0.45 && Math.max(prev.y1, box.y1) - Math.min(prev.y0, box.y0) <= medianDigitH * 1.4) {
            prev.x0 = Math.min(prev.x0, box.x0);
            prev.y0 = Math.min(prev.y0, box.y0);
            prev.x1 = Math.max(prev.x1, box.x1);
            prev.y1 = Math.max(prev.y1, box.y1);
            prev.area += box.area;
            continue;
          }
        }
        merged.push({ ...box });
      }
      const y0 = Math.min(...merged.map((b) => b.y0));
      const y1 = Math.max(...merged.map((b) => b.y1));
      return { y0, y1, rowH: Math.max(medianDigitH, y1 - y0), glyphs: merged };
    });

  return { width, height, ink, medianDigitH, rowGlyphGroups };
}

/**
 * Resize a glyph crop preserving aspect ratio into a 20x20 box centered inside 28x28 Float32Array.
 */
function cropGlyphTo28x28(ink, imgWidth, box) {
  const bw = Math.max(1, box.x1 - box.x0);
  const bh = Math.max(1, box.y1 - box.y0);
  const scale = 20 / Math.max(bw, bh);
  const nw = Math.max(1, Math.round(bw * scale));
  const nh = Math.max(1, Math.round(bh * scale));
  const ox = Math.floor((28 - nw) / 2);
  const oy = Math.floor((28 - nh) / 2);

  const patch = new Float32Array(28 * 28);
  for (let py = 0; py < nh; py += 1) {
    const sy = Math.min(box.y1 - 1, box.y0 + Math.floor((py / nh) * bh));
    for (let px = 0; px < nw; px += 1) {
      const sx = Math.min(box.x1 - 1, box.x0 + Math.floor((px / nw) * bw));
      patch[(oy + py) * 28 + (ox + px)] = ink[sy * imgWidth + sx];
    }
  }
  return patch;
}

let cachedOrtSession = null;

/**
 * Run the small offline ONNX digit/dash model on a notebook photo.
 *
 * @param {File|Blob} file
 * @param {(status: {message: string, progress: number}) => void} [onProgress]
 * @param {{rotationDeg?: number, strongContrast?: boolean}} [options]
 */
export async function scanWithSmallModel(file, onProgress, options = {}) {
  onProgress?.({ message: 'Preparing & isolating ink...', progress: 0.12 });
  const { previewUrl, canvas } = await preprocessNotebookImage(file, options);

  try {
    onProgress?.({ message: 'Segmenting notebook rows & digits...', progress: 0.35 });
    const { width, ink, medianDigitH, rowGlyphGroups } = segmentNotebookGlyphs(canvas);

    const allGlyphs = [];
    for (let rIdx = 0; rIdx < rowGlyphGroups.length; rIdx += 1) {
      const group = rowGlyphGroups[rIdx];
      for (const g of group.glyphs) {
        allGlyphs.push({ rIdx, rowH: group.rowH, box: g });
      }
    }

    if (allGlyphs.length === 0) {
      return {
        previewUrl,
        rawText: '',
        rows: [],
        warning: 'No clear digits detected. Try rotating or switching to Strong Contrast.'
      };
    }

    onProgress?.({ message: 'Loading small offline ONNX model...', progress: 0.55 });
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.wasmPaths = new URL('./ort/', window.location.href).href;
    ort.env.wasm.numThreads = 1;
    if (!cachedOrtSession) {
      cachedOrtSession = await ort.InferenceSession.create('./models/milk_digits.onnx', {
        executionProviders: ['wasm']
      });
    }

    onProgress?.({ message: `Classifying ${allGlyphs.length} characters...`, progress: 0.78 });
    const batchN = allGlyphs.length;
    const inputData = new Float32Array(batchN * 28 * 28);
    for (let i = 0; i < batchN; i += 1) {
      const patch = cropGlyphTo28x28(ink, width, allGlyphs[i].box);
      inputData.set(patch, i * 28 * 28);
    }

    const tensor = new ort.Tensor('float32', inputData, [batchN, 1, 28, 28]);
    const outputs = await cachedOrtSession.run({ input: tensor });
    const logits = outputs.logits.data;
    const numClasses = SMALL_OCR_CLASSES.length;

    const perRowPredictions = rowGlyphGroups.map(() => []);
    for (let i = 0; i < batchN; i += 1) {
      const probs = softmax(logits.subarray(i * numClasses, (i + 1) * numClasses));
      let bestIdx = 0;
      for (let c = 1; c < numClasses; c += 1) {
        if (probs[c] > probs[bestIdx]) bestIdx = c;
      }

      const { box, rIdx } = allGlyphs[i];
      const bw = box.x1 - box.x0;
      const bh = box.y1 - box.y0;
      let label = SMALL_OCR_CLASSES[bestIdx];
      let confidence = probs[bestIdx];

      // Geometric dot/dash identification relative to median digit height:
      // prevents tiny decimal dots or dashes ('9 - 2') from scaling into '0' or '1'.
      const isSmallDotOrDash =
        bh <= medianDigitH * 0.44 &&
        bw <= medianDigitH * 0.95 &&
        (bw / bh >= 1.35 || (bw <= medianDigitH * 0.35 && bh <= medianDigitH * 0.35));

      if (label !== 'noise' && isSmallDotOrDash) {
        label = '.';
        confidence = Math.max(0.85, probs[10]);
      }

      perRowPredictions[rIdx].push({
        ...box,
        label,
        confidence
      });
    }

    const extracted = [];
    const rawLines = [];
    let fallbackDay = 1;

    for (const rowPreds of perRowPredictions) {
      const parsed = groupGlyphsIntoRow(rowPreds, fallbackDay);
      if (parsed) {
        // Skip header row if numbers look clearly bogus (e.g. text letters turned into giant 6-digit number)
        if (parsed.morning > 200 || parsed.evening > 200) {
          continue;
        }
        extracted.push({
          day: parsed.day,
          morning: parsed.morning,
          evening: parsed.evening,
          needsReview: parsed.needsReview
        });
        rawLines.push(parsed.rawTokens.join('   '));
        fallbackDay = Math.min(31, parsed.day + 1);
      }
    }

    const byDay = new Map();
    for (const r of extracted) {
      byDay.set(r.day, r);
    }
    const rows = Array.from(byDay.values()).sort((a, b) => a.day - b.day);

    onProgress?.({ message: 'Done', progress: 1 });

    return {
      previewUrl,
      rawText: rawLines.join('\n'),
      rows,
      warning:
        rows.length === 0
          ? 'Could not group detected digits into Day/Morning/Evening columns. Try Strong Contrast or edit below.'
          : 'Small offline model finished. Double-check any amber-highlighted rows against the photo above.'
    };
  } catch (err) {
    return {
      previewUrl,
      rawText: '',
      rows: [],
      warning: `Small OCR model error (${err?.message || 'unknown error'}). Use Photo + Manual Entry below.`
    };
  }
}
