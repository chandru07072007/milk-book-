import { createBlankRows, DEFAULT_RATE, roundLiters, roundMoney } from './ledger.js';

export const STORAGE_KEY = 'daily_milk_record_v1';

/**
 * Create a fresh default application state.
 */
export function createDefaultState() {
  const now = new Date();
  const monthLabel = now.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
  const defaultSheetId = 'sheet-current';

  return {
    version: 1,
    activeSheetId: defaultSheetId,
    sheets: [
      {
        id: defaultSheetId,
        name: `${monthLabel} (1–15)`,
        ratePerLiter: DEFAULT_RATE,
        rows: createBlankRows(15),
        updatedAt: now.toISOString()
      }
    ]
  };
}

function sanitizeSheet(rawSheet, fallbackIndex = 0) {
  const id = String(rawSheet?.id || `sheet-${Date.now()}-${fallbackIndex}`);
  const name = String(rawSheet?.name || `Notebook ${fallbackIndex + 1}`).slice(0, 60);
  const ratePerLiter =
    rawSheet?.ratePerLiter !== undefined && Number.isFinite(Number(rawSheet.ratePerLiter))
      ? roundMoney(Number(rawSheet.ratePerLiter))
      : DEFAULT_RATE;

  const rows = Array.isArray(rawSheet?.rows)
    ? rawSheet.rows.map((r, idx) => {
        const day = Math.max(1, Math.min(31, Number.parseInt(r?.day, 10) || idx + 1));
        return {
          id: String(r?.id || `day-${day}`),
          day,
          label: r?.label ? String(r.label).slice(0, 24) : '',
          morning: roundLiters(r?.morning),
          evening: roundLiters(r?.evening)
        };
      })
    : createBlankRows(15);

  return {
    id,
    name,
    ratePerLiter,
    rows: rows.sort((a, b) => a.day - b.day),
    updatedAt: rawSheet?.updatedAt || new Date().toISOString()
  };
}

/**
 * Load persisted state from storage (defaults to window.localStorage).
 * @param {Storage} [storage]
 */
export function loadState(storage = globalThis?.localStorage) {
  if (!storage) return createDefaultState();
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.sheets) || parsed.sheets.length === 0) {
      return createDefaultState();
    }
    const sheets = parsed.sheets.map((s, i) => sanitizeSheet(s, i));
    const activeExists = sheets.some((s) => s.id === parsed.activeSheetId);
    return {
      version: 1,
      activeSheetId: activeExists ? parsed.activeSheetId : sheets[0].id,
      sheets
    };
  } catch {
    return createDefaultState();
  }
}

/**
 * Save application state to storage.
 * @param {object} state
 * @param {Storage} [storage]
 */
export function saveState(state, storage = globalThis?.localStorage) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
