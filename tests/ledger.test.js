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
import {
  loadGeminiApiKey,
  parseGeminiRowsJson,
  saveGeminiApiKey,
  validateExtractedRows,
  verifyGeminiApiKey
} from '../src/aiOcr.js';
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
  const raw = '```json\n{"rows":[{"day":1,"morning":9.2,"evening":5.2,"uncertain":false},{"day":2,"morning":10.0,"evening":5.0,"uncertain":false},{"day":7,"morning":8.0,"evening":4.0,"uncertain":true}]}\n```';
  const rows = parseGeminiRowsJson(raw);
  assert.deepEqual(rows, [
    { day: 1, morning: 9.2, evening: 5.2, needsReview: false },
    { day: 2, morning: 10, evening: 5, needsReview: false },
    { day: 7, morning: 8, evening: 4, needsReview: true }
  ]);
});

test('validateExtractedRows flags extreme liters, sequence gaps, and zero rows', () => {
  const checked = validateExtractedRows([
    { day: 1, morning: 9.2, evening: 5.2, needsReview: false },
    { day: 5, morning: 8.5, evening: 4.5, needsReview: false },
    { day: 6, morning: 55, evening: 4, needsReview: false },
    { day: 7, morning: 0, evening: 0, needsReview: false }
  ]);

  assert.deepEqual(
    checked.map((r) => r.needsReview),
    [false, true, true, true]
  );
});

test('Gemini API key storage prefers saved browser key over .env.local fallback and validates format', async () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  assert.equal(loadGeminiApiKey(mockStorage, ''), '');
  assert.equal(loadGeminiApiKey(mockStorage, 'AIzaEnvFallback'), 'AIzaEnvFallback');
  assert.equal(saveGeminiApiKey('AIzaTest123', mockStorage), true);
  assert.equal(loadGeminiApiKey(mockStorage, 'AIzaEnvFallback'), 'AIzaTest123');
  assert.equal(saveGeminiApiKey('', mockStorage), true);
  assert.equal(loadGeminiApiKey(mockStorage, ''), '');

  const badFormat = await verifyGeminiApiKey('AQ.Ab8NotAIzaKey');
  assert.equal(badFormat.ok, false);
  assert.match(badFormat.message, /AIza/);
});
