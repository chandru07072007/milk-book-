/**
 * Pure ledger calculations and formatting helpers for Daily Milk Record & Bill.
 */

export const DEFAULT_RATE = 30.0;

/**
 * Round liters to 3 decimal places to avoid IEEE-754 floating-point drift.
 * @param {number|string} value
 * @returns {number}
 */
export function roundLiters(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 1000) / 1000;
}

/**
 * Round currency amounts to 2 decimal places (paise precision).
 * @param {number|string} value
 * @returns {number}
 */
export function roundMoney(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Parse user decimal input safely, accepting commas or whitespace.
 * @param {number|string} raw
 * @returns {number}
 */
export function parseDecimalInput(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  const cleaned = String(raw ?? '')
    .replace(/,/g, '.')
    .replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const parts = cleaned.split('.');
  const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Compute per-row totals, amounts, cumulative running totals, and grand totals.
 * @param {Array<{id?: string, day: number, label?: string, morning: number, evening: number}>} rows
 * @param {number} ratePerLiter
 */
export function computeLedger(rows, ratePerLiter) {
  const rate = roundMoney(parseDecimalInput(ratePerLiter));
  const sorted = [...(rows || [])].sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));

  let runningTotal = 0;
  let grandTotalLiters = 0;
  let activeDaysCount = 0;

  const computedRows = sorted.map((row) => {
    const day = Number.parseInt(row.day, 10) || 1;
    const morning = roundLiters(parseDecimalInput(row.morning));
    const evening = roundLiters(parseDecimalInput(row.evening));
    const totalLiters = roundLiters(morning + evening);
    const amount = roundMoney(totalLiters * rate);

    runningTotal = roundMoney(runningTotal + amount);
    grandTotalLiters = roundLiters(grandTotalLiters + totalLiters);
    if (totalLiters > 0) activeDaysCount += 1;

    return {
      id: row.id || `day-${day}`,
      day,
      label: row.label ? String(row.label).trim() : '',
      morning,
      evening,
      totalLiters,
      amount,
      runningTotal
    };
  });

  return {
    rate,
    rows: computedRows,
    grandTotalLiters,
    grandTotalAmount: runningTotal,
    activeDaysCount
  };
}

const inrFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

/**
 * Format currency in Indian Rupee format (e.g. ₹6,753.00).
 * @param {number} amount
 * @returns {string}
 */
export function formatCurrency(amount) {
  const rounded = roundMoney(amount);
  return `₹${inrFormatter.format(rounded)}`;
}

/**
 * Format liters cleanly with 1 decimal minimum, up to 3 if non-zero thousandths.
 * @param {number} liters
 * @returns {string}
 */
export function formatLiters(liters) {
  const rounded = roundLiters(liters);
  const fixed3 = rounded.toFixed(3);
  if (!fixed3.endsWith('0')) {
    return fixed3;
  }
  const fixed2 = rounded.toFixed(2);
  if (!fixed2.endsWith('0')) {
    return fixed2;
  }
  return rounded.toFixed(1);
}

/**
 * Generate an empty cycle of rows (e.g. Days 1..15 or Days 1..30).
 * @param {number} count
 * @returns {Array<{id: string, day: number, label: string, morning: number, evening: number}>}
 */
export function createBlankRows(count = 15) {
  const safeCount = Math.max(1, Math.min(31, Number.parseInt(count, 10) || 15));
  return Array.from({ length: safeCount }, (_, idx) => {
    const day = idx + 1;
    return {
      id: `day-${day}`,
      day,
      label: '',
      morning: 0,
      evening: 0
    };
  });
}

/**
 * Sample 15-day notebook totaling exactly 225.1 L (₹6,753.00 at ₹30.00/L).
 */
export function createSampleRows() {
  const sample = [
    [1, 7.5, 7.5],
    [2, 7.6, 7.4],
    [3, 7.5, 7.5],
    [4, 7.8, 7.2],
    [5, 7.5, 7.5],
    [6, 7.4, 7.6],
    [7, 7.5, 7.5],
    [8, 7.7, 7.3],
    [9, 7.5, 7.5],
    [10, 7.6, 7.5],
    [11, 7.5, 7.5],
    [12, 7.4, 7.6],
    [13, 7.5, 7.5],
    [14, 7.6, 7.4],
    [15, 7.5, 7.5]
  ];
  return sample.map(([day, morning, evening]) => ({
    id: `day-${day}`,
    day,
    label: '',
    morning,
    evening
  }));
}

/**
 * Upsert a single day entry into the rows array and keep rows sorted by day.
 * @param {Array} rows
 * @param {{id?: string, day: number, label?: string, morning: number, evening: number}} entry
 */
export function upsertRow(rows, entry) {
  const day = Math.max(1, Math.min(31, Number.parseInt(entry.day, 10) || 1));
  const normalized = {
    id: entry.id || `day-${day}`,
    day,
    label: entry.label ? String(entry.label).trim() : '',
    morning: roundLiters(parseDecimalInput(entry.morning)),
    evening: roundLiters(parseDecimalInput(entry.evening))
  };

  const next = [...(rows || [])];
  const existingIdx = next.findIndex(
    (r) => (entry.id && r.id === entry.id) || Number(r.day) === day
  );

  if (existingIdx >= 0) {
    next[existingIdx] = { ...next[existingIdx], ...normalized, id: next[existingIdx].id || normalized.id };
  } else {
    next.push(normalized);
  }

  return next.sort((a, b) => Number(a.day) - Number(b.day));
}

/**
 * Delete a row by id or day number.
 * @param {Array} rows
 * @param {string|number} idOrDay
 */
export function deleteRow(rows, idOrDay) {
  return (rows || []).filter(
    (r) => r.id !== idOrDay && Number(r.day) !== Number(idOrDay)
  );
}
