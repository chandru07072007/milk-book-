import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeLedger,
  createBlankRows,
  createSampleRows,
  deleteRow,
  formatCurrency,
  formatLiters,
  upsertRow
} from '../src/ledger.js';
import { createDefaultState, loadState, saveState } from '../src/storage.js';
import { parseNotebookText } from '../src/ocr.js';
import { assembleCellNumber, groupGlyphsIntoRow, softmax } from '../src/smallOcr.js';
import { loadGeminiApiKey, parseGeminiRowsJson, saveGeminiApiKey } from '../src/aiOcr.js';
import { buildWhatsAppUrl, formatWhatsAppBill } from '../src/whatsapp.js';

test('sample 15-day notebook computes 225.1 L at ₹30/L = ₹6,753.00', () => {
  const rows = createSampleRows();
  const ledger = computeLedger(rows, 30);

  assert.equal(ledger.rows.length, 15);
  assert.equal(ledger.activeDaysCount, 15);
  assert.equal(ledger.grandTotalLiters, 225.1);
  assert.equal(ledger.grandTotalAmount, 6753);
  assert.equal(formatLiters(ledger.grandTotalLiters), '225.1');
  assert.equal(formatCurrency(ledger.grandTotalAmount), '₹6,753.00');
  assert.equal(ledger.rows[14].runningTotal, 6753);
});

test('rate change immediately recalculates row amounts and running totals without float drift', () => {
  const rows = [
    { id: 'day-1', day: 1, morning: 0.1, evening: 0.2 },
    { id: 'day-2', day: 2, morning: 1.5, evening: 2.25 }
  ];

  const ledger = computeLedger(rows, 35.5);
  assert.equal(ledger.rows[0].totalLiters, 0.3);
  assert.equal(ledger.rows[0].amount, 10.65);
  assert.equal(ledger.rows[1].totalLiters, 3.75);
  assert.equal(ledger.rows[1].amount, 133.13);
  assert.equal(ledger.rows[1].runningTotal, 143.78);
  assert.equal(ledger.grandTotalLiters, 4.05);
  assert.equal(ledger.grandTotalAmount, 143.78);
});

test('upsertRow and deleteRow maintain sorted days and recalculate accurately', () => {
  let rows = createBlankRows(3);
  rows = upsertRow(rows, { day: 2, morning: 5.5, evening: 4.5 });
  rows = upsertRow(rows, { day: 5, morning: 2, evening: 3 });

  assert.deepEqual(
    rows.map((r) => r.day),
    [1, 2, 3, 5]
  );

  rows = deleteRow(rows, 'day-2');
  const ledger = computeLedger(rows, 30);
  assert.equal(ledger.grandTotalLiters, 5);
  assert.equal(ledger.grandTotalAmount, 150);
});

test('parseNotebookText extracts handwritten/OCR notebook lines and ignores matching 4th total column', () => {
  const ocrSample = `
    Day  Morning  Evening  Total
    1    7.5      7.5      15.0
    2 | 7,6 | 7,4
    Day 3: 8.O  7.l
    4    6.5      6.5      99.0
  `;

  const parsed = parseNotebookText(ocrSample);
  assert.equal(parsed.length, 4);

  assert.deepEqual(
    parsed.map((r) => ({ day: r.day, morning: r.morning, evening: r.evening, needsReview: r.needsReview })),
    [
      { day: 1, morning: 7.5, evening: 7.5, needsReview: false },
      { day: 2, morning: 7.6, evening: 7.4, needsReview: false },
      { day: 3, morning: 8, evening: 7.1, needsReview: false },
      { day: 4, morning: 6.5, evening: 6.5, needsReview: true }
    ]
  );
});

test('parseNotebookText handles dates, spaced decimals, dashes, and ignores Grand Total lines', () => {
  const ocrSample = `
    01/12  7 . 5   7.5   15.0
    2      -       7.4
    3      8.0     -
    Grand Total 22.9 687
  `;

  const parsed = parseNotebookText(ocrSample);
  assert.deepEqual(
    parsed.map((r) => ({ day: r.day, morning: r.morning, evening: r.evening })),
    [
      { day: 1, morning: 7.5, evening: 7.5 },
      { day: 2, morning: 0, evening: 7.4 },
      { day: 3, morning: 8, evening: 0 }
    ]
  );
});

test('WhatsApp bill formatter produces summary and valid wa.me URL', () => {
  const ledger = computeLedger(createSampleRows(), 30);
  const text = formatWhatsAppBill({ sheetName: 'Dec (1–15)', ledger });

  assert.match(text, /\*Daily Milk Bill — Dec \(1–15\)\*/);
  assert.match(text, /Rate: ₹30\.00 \/ L/);
  assert.match(text, /Grand Total Milk: \*225\.1 L\*/);
  assert.match(text, /Grand Total Amount: \*₹6,753\.00\*/);

  const url = buildWhatsAppUrl(text);
  assert.ok(url.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(url.split('text=')[1]).includes('₹6,753.00'));
});

test('storage saveState and loadState roundtrip preserves sheets and rate', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
  };

  const state = createDefaultState();
  state.sheets[0].ratePerLiter = 42.5;
  state.sheets[0].rows = upsertRow(state.sheets[0].rows, { day: 1, morning: 3.5, evening: 2.5 });

  assert.equal(saveState(state, mockStorage), true);
  const loaded = loadState(mockStorage);
  assert.equal(loaded.sheets[0].ratePerLiter, 42.5);
  assert.equal(loaded.sheets[0].rows[0].morning, 3.5);
  assert.equal(loaded.sheets[0].rows[0].evening, 2.5);
});

test('parseGeminiRowsJson extracts handwritten AI JSON and flags uncertain rows', () => {
  const raw = '```json\n{"rows":[{"day":1,"morning":9.2,"evening":5.2,"uncertain":false},{"day":7,"morning":8.0,"evening":4.0,"uncertain":true}]}\n```';
  const rows = parseGeminiRowsJson(raw);
  assert.deepEqual(rows, [
    { day: 1, morning: 9.2, evening: 5.2, needsReview: false },
    { day: 7, morning: 8, evening: 4, needsReview: true }
  ]);
});

test('Gemini API key storage saves, loads, and clears safely', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  assert.equal(loadGeminiApiKey(mockStorage), '');
  assert.equal(saveGeminiApiKey('AIzaTest123', mockStorage), true);
  assert.equal(loadGeminiApiKey(mockStorage), 'AIzaTest123');
  assert.equal(saveGeminiApiKey('', mockStorage), true);
  assert.equal(loadGeminiApiKey(mockStorage), '');
});

test('smallOcr assembleCellNumber and groupGlyphsIntoRow group digits and dot/dash into rows', () => {
  assert.equal(assembleCellNumber(['9', '.', '2']), 9.2);
  assert.equal(assembleCellNumber(['1', '0', '.', '0']), 10);
  assert.equal(assembleCellNumber(['noise', '5', '.', '2']), 5.2);

  const probs = softmax([1, 2, 10]);
  assert.ok(probs[2] > 0.99);

  // Simulated row: Day "1", Morning "9.2", Evening "5.2"
  const glyphs = [
    { x0: 20, x1: 32, y0: 10, y1: 40, label: '1', confidence: 0.95 },
    { x0: 120, x1: 136, y0: 10, y1: 40, label: '9', confidence: 0.92 },
    { x0: 140, x1: 152, y0: 22, y1: 28, label: '.', confidence: 0.9 },
    { x0: 156, x1: 172, y0: 10, y1: 40, label: '2', confidence: 0.93 },
    { x0: 250, x1: 266, y0: 10, y1: 40, label: '5', confidence: 0.91 },
    { x0: 270, x1: 282, y0: 22, y1: 28, label: '.', confidence: 0.9 },
    { x0: 286, x1: 302, y0: 10, y1: 40, label: '2', confidence: 0.94 }
  ];

  const row = groupGlyphsIntoRow(glyphs, 1);
  assert.deepEqual(row, {
    day: 1,
    morning: 9.2,
    evening: 5.2,
    needsReview: false,
    rawTokens: ['1', '9.2', '5.2']
  });
});
