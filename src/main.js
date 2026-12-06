import './styles.css';
import {
  computeLedger,
  createBlankRows,
  createSampleRows,
  deleteRow,
  formatCurrency,
  formatLiters,
  parseDecimalInput,
  roundLiters,
  roundMoney,
  upsertRow
} from './ledger.js';
import { loadState, saveState } from './storage.js';
import {
  hasSavedStorageKey,
  loadGeminiApiKey,
  saveGeminiApiKey,
  scanWithGeminiVision,
  verifyGeminiApiKey
} from './aiOcr.js';
import { buildWhatsAppUrl, formatWhatsAppBill } from './whatsapp.js';

let state = loadState();
let scanDraftRows = [];
let scanPreviewUrl = null;
let scanCurrentFile = null;
let scanRotationDeg = 0;
let scanCropMode = 'full';

// DOM references
const elActiveSheetName = document.getElementById('active-sheet-name');
const elRateInput = document.getElementById('rate-input');
const elLedgerTbody = document.getElementById('ledger-tbody');
const elLedgerEmpty = document.getElementById('ledger-empty');
const elSummaryDays = document.getElementById('summary-days');
const elSummaryLiters = document.getElementById('summary-liters');
const elSummaryAmount = document.getElementById('summary-amount');
const elFooterLiters = document.getElementById('footer-liters');
const elFooterAmount = document.getElementById('footer-amount');
const elToast = document.getElementById('toast');

// Entry Modal
const modalEntry = document.getElementById('modal-entry');
const entryForm = document.getElementById('entry-form');
const entryModalTitle = document.getElementById('entry-modal-title');
const entryRowId = document.getElementById('entry-row-id');
const entryDay = document.getElementById('entry-day');
const entryLabel = document.getElementById('entry-label');
const entryMorning = document.getElementById('entry-morning');
const entryEvening = document.getElementById('entry-evening');
const entryPreviewLiters = document.getElementById('entry-preview-liters');
const entryPreviewAmount = document.getElementById('entry-preview-amount');
const entryError = document.getElementById('entry-error');
const btnDeleteEntry = document.getElementById('btn-delete-entry');

// Scan Modal
const modalScan = document.getElementById('modal-scan');
const scanStepPick = document.getElementById('scan-step-pick');
const scanStepLoading = document.getElementById('scan-step-loading');
const scanStepReview = document.getElementById('scan-step-review');
const scanProgressText = document.getElementById('scan-progress-text');
const scanProgressBar = document.getElementById('scan-progress-bar');
const scanWarningBanner = document.getElementById('scan-warning-banner');
const scanPhotoWrap = document.getElementById('scan-photo-wrap');
const scanPhotoImg = document.getElementById('scan-photo-img');
const scanReviewTbody = document.getElementById('scan-review-tbody');
const geminiKeyBox = document.getElementById('gemini-key-box');
const geminiKeyStatus = document.getElementById('gemini-key-status');
const geminiKeyForm = document.getElementById('gemini-key-form');
const geminiKeyInput = document.getElementById('gemini-key-input');
const geminiTestStatus = document.getElementById('gemini-test-status');
const btnToggleKeyEdit = document.getElementById('btn-toggle-key-edit');
const btnTestGeminiKey = document.getElementById('btn-test-gemini-key');
const btnToggleZoom = document.getElementById('btn-toggle-zoom');
const inputCameraPhoto = document.getElementById('input-camera-photo');
const inputGalleryPhoto = document.getElementById('input-gallery-photo');

// WhatsApp Modal
const modalWhatsapp = document.getElementById('modal-whatsapp');
const waIncludeRows = document.getElementById('wa-include-rows');
const waPreviewText = document.getElementById('wa-preview-text');
const btnOpenWaLink = document.getElementById('btn-open-wa-link');

// Sheets Modal
const modalSheets = document.getElementById('modal-sheets');
const sheetsList = document.getElementById('sheets-list');
const newSheetName = document.getElementById('new-sheet-name');

let toastTimer = null;

function showToast(message) {
  elToast.textContent = message;
  elToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elToast.hidden = true;
  }, 2600);
}

function getActiveSheet() {
  return state.sheets.find((s) => s.id === state.activeSheetId) || state.sheets[0];
}

function persistAndRender(syncRateInput = false) {
  const sheet = getActiveSheet();
  sheet.updatedAt = new Date().toISOString();
  saveState(state);
  renderLedger(syncRateInput);
}

function renderLedger(syncRateInput = false) {
  const sheet = getActiveSheet();
  elActiveSheetName.textContent = sheet.name;

  if (syncRateInput) {
    elRateInput.value = Number(sheet.ratePerLiter || 0).toFixed(2);
  }

  const ledger = computeLedger(sheet.rows, sheet.ratePerLiter);

  if (ledger.rows.length === 0) {
    elLedgerTbody.innerHTML = '';
    elLedgerEmpty.hidden = false;
  } else {
    elLedgerEmpty.hidden = true;
    const fragment = document.createDocumentFragment();

    for (const row of ledger.rows) {
      const tr = document.createElement('tr');
      tr.tabIndex = 0;
      tr.dataset.rowId = row.id;
      tr.setAttribute('aria-label', `Edit Day ${row.day}`);
      if (row.totalLiters === 0) {
        tr.classList.add('is-empty-row');
      }

      const dayTd = document.createElement('td');
      dayTd.className = 'col-day';
      const daySpan = document.createElement('span');
      daySpan.className = 'day-cell-main';
      daySpan.textContent = String(row.day);
      dayTd.appendChild(daySpan);
      if (row.label) {
        const sub = document.createElement('span');
        sub.className = 'day-cell-sub';
        sub.textContent = row.label;
        dayTd.appendChild(sub);
      }

      const mornTd = document.createElement('td');
      mornTd.className = 'col-num';
      mornTd.textContent = row.morning > 0 ? formatLiters(row.morning) : '—';

      const eveTd = document.createElement('td');
      eveTd.className = 'col-num';
      eveTd.textContent = row.evening > 0 ? formatLiters(row.evening) : '—';

      const totalTd = document.createElement('td');
      totalTd.className = 'col-num cell-total';
      totalTd.textContent = row.totalLiters > 0 ? formatLiters(row.totalLiters) : '0.0';

      const amtTd = document.createElement('td');
      amtTd.className = 'col-money';
      amtTd.textContent = formatCurrency(row.amount);

      const runTd = document.createElement('td');
      runTd.className = 'col-money cell-running';
      runTd.textContent = formatCurrency(row.runningTotal);

      tr.append(dayTd, mornTd, eveTd, totalTd, amtTd, runTd);
      fragment.appendChild(tr);
    }

    elLedgerTbody.replaceChildren(fragment);
  }

  const litersText = `${formatLiters(ledger.grandTotalLiters)} L`;
  const amountText = formatCurrency(ledger.grandTotalAmount);

  elSummaryDays.textContent = String(ledger.activeDaysCount);
  elSummaryLiters.textContent = litersText;
  elSummaryAmount.textContent = amountText;
  elFooterLiters.textContent = litersText;
  elFooterAmount.textContent = amountText;
}

// Modal helpers
function openModal(modal) {
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeModal(modal) {
  modal.hidden = true;
  if ([modalEntry, modalScan, modalWhatsapp, modalSheets].every((m) => m.hidden)) {
    document.body.style.overflow = '';
  }
}

document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.closeModal);
    if (target) closeModal(target);
  });
});

[modalEntry, modalScan, modalWhatsapp, modalSheets].forEach((backdrop) => {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal(backdrop);
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    [modalEntry, modalScan, modalWhatsapp, modalSheets].forEach((m) => {
      if (!m.hidden) closeModal(m);
    });
  }
});

// Rate/L Live Recalculation
elRateInput.addEventListener('input', () => {
  const sheet = getActiveSheet();
  sheet.ratePerLiter = roundMoney(parseDecimalInput(elRateInput.value));
  persistAndRender(false);
});

elRateInput.addEventListener('blur', () => {
  const sheet = getActiveSheet();
  elRateInput.value = Number(sheet.ratePerLiter || 0).toFixed(2);
});

// Add / Edit Entry Form
function updateEntryPreview() {
  const sheet = getActiveSheet();
  const morning = roundLiters(parseDecimalInput(entryMorning.value));
  const evening = roundLiters(parseDecimalInput(entryEvening.value));
  const total = roundLiters(morning + evening);
  const amount = roundMoney(total * Number(sheet.ratePerLiter || 0));
  entryPreviewLiters.textContent = `${formatLiters(total)} L`;
  entryPreviewAmount.textContent = formatCurrency(amount);
}

function openEntryForm(existingRow = null) {
  const sheet = getActiveSheet();
  entryError.hidden = true;

  if (existingRow) {
    entryModalTitle.textContent = `Edit Day ${existingRow.day}`;
    entryRowId.value = existingRow.id;
    entryDay.value = String(existingRow.day);
    entryLabel.value = existingRow.label || '';
    entryMorning.value = existingRow.morning > 0 ? String(existingRow.morning) : '';
    entryEvening.value = existingRow.evening > 0 ? String(existingRow.evening) : '';
    btnDeleteEntry.hidden = false;
  } else {
    const nextEmpty = sheet.rows.find((r) => r.morning === 0 && r.evening === 0);
    const maxDay = sheet.rows.reduce((acc, r) => Math.max(acc, r.day), 0);
    const suggestedDay = nextEmpty ? nextEmpty.day : Math.min(31, maxDay + 1);

    entryModalTitle.textContent = 'Add Milk Entry';
    entryRowId.value = '';
    entryDay.value = String(suggestedDay);
    entryLabel.value = '';
    entryMorning.value = '';
    entryEvening.value = '';
    btnDeleteEntry.hidden = true;
  }

  updateEntryPreview();
  openModal(modalEntry);
  setTimeout(() => entryMorning.focus(), 40);
}

[entryMorning, entryEvening].forEach((input) => {
  input.addEventListener('input', updateEntryPreview);
});

entryForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const dayNum = Number.parseInt(entryDay.value, 10);
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
    entryError.textContent = 'Please enter a valid Day between 1 and 31.';
    entryError.hidden = false;
    entryDay.focus();
    return;
  }

  const sheet = getActiveSheet();
  sheet.rows = upsertRow(sheet.rows, {
    id: entryRowId.value || `day-${dayNum}`,
    day: dayNum,
    label: entryLabel.value,
    morning: entryMorning.value,
    evening: entryEvening.value
  });

  persistAndRender(false);
  closeModal(modalEntry);
  showToast(`Saved Day ${dayNum}`);
});

btnDeleteEntry.addEventListener('click', () => {
  const sheet = getActiveSheet();
  const idToRemove = entryRowId.value;
  const dayNum = Number.parseInt(entryDay.value, 10);
  sheet.rows = deleteRow(sheet.rows, idToRemove || dayNum);
  persistAndRender(false);
  closeModal(modalEntry);
  showToast(`Deleted Day ${dayNum}`);
});

document.getElementById('btn-add-entry').addEventListener('click', () => openEntryForm(null));
document.getElementById('btn-empty-add').addEventListener('click', () => openEntryForm(null));

elLedgerTbody.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-row-id]');
  if (!tr) return;
  const row = getActiveSheet().rows.find((r) => r.id === tr.dataset.rowId);
  if (row) openEntryForm(row);
});

elLedgerTbody.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const tr = e.target.closest('tr[data-row-id]');
  if (!tr) return;
  e.preventDefault();
  const row = getActiveSheet().rows.find((r) => r.id === tr.dataset.rowId);
  if (row) openEntryForm(row);
});

// Photo Scan & Review Flow
function setScanStep(step) {
  scanStepPick.hidden = step !== 'pick';
  scanStepLoading.hidden = step !== 'loading';
  scanStepReview.hidden = step !== 'review';
}

function renderScanReviewRows() {
  const fragment = document.createDocumentFragment();

  scanDraftRows.forEach((row, index) => {
    const tr = document.createElement('tr');
    if (row.needsReview) tr.classList.add('needs-review');

    const total = roundLiters(parseDecimalInput(row.morning) + parseDecimalInput(row.evening));

    const tdDay = document.createElement('td');
    const inDay = document.createElement('input');
    inDay.type = 'number';
    inDay.min = '1';
    inDay.max = '31';
    inDay.inputMode = 'numeric';
    inDay.className = 'review-input';
    inDay.value = String(row.day);
    inDay.setAttribute('aria-label', `Row ${index + 1} Day`);
    inDay.addEventListener('input', () => {
      row.day = Math.max(1, Math.min(31, Number.parseInt(inDay.value, 10) || 1));
      row.needsReview = false;
      tr.classList.remove('needs-review');
    });
    tdDay.appendChild(inDay);

    const tdMorn = document.createElement('td');
    const inMorn = document.createElement('input');
    inMorn.type = 'text';
    inMorn.inputMode = 'decimal';
    inMorn.className = 'review-input';
    inMorn.value = row.morning > 0 ? String(row.morning) : '';
    inMorn.placeholder = '0.0';
    inMorn.setAttribute('aria-label', `Day ${row.day} Morning liters`);

    const tdEve = document.createElement('td');
    const inEve = document.createElement('input');
    inEve.type = 'text';
    inEve.inputMode = 'decimal';
    inEve.className = 'review-input';
    inEve.value = row.evening > 0 ? String(row.evening) : '';
    inEve.placeholder = '0.0';
    inEve.setAttribute('aria-label', `Day ${row.day} Evening liters`);

    const tdTotal = document.createElement('td');
    tdTotal.className = 'col-num cell-total';
    tdTotal.textContent = formatLiters(total);

    const updateRowTotals = () => {
      row.morning = roundLiters(parseDecimalInput(inMorn.value));
      row.evening = roundLiters(parseDecimalInput(inEve.value));
      row.needsReview = false;
      tr.classList.remove('needs-review');
      tdTotal.textContent = formatLiters(roundLiters(row.morning + row.evening));
    };

    inMorn.dataset.reviewCol = 'morn';
    inMorn.dataset.reviewIdx = String(index);
    inEve.dataset.reviewCol = 'eve';
    inEve.dataset.reviewIdx = String(index);

    const handleEnterAdvance = (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (e.target === inMorn) {
        inEve.focus();
        inEve.select();
      } else {
        const nextMorn = scanReviewTbody.querySelector(
          `input[data-review-col="morn"][data-review-idx="${index + 1}"]`
        );
        if (nextMorn) {
          nextMorn.focus();
          nextMorn.select();
        }
      }
    };

    inMorn.addEventListener('input', updateRowTotals);
    inEve.addEventListener('input', updateRowTotals);
    inMorn.addEventListener('keydown', handleEnterAdvance);
    inEve.addEventListener('keydown', handleEnterAdvance);

    tdMorn.appendChild(inMorn);
    tdEve.appendChild(inEve);

    const tdDel = document.createElement('td');
    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn-row-del';
    btnDel.textContent = '×';
    btnDel.setAttribute('aria-label', `Remove row ${index + 1}`);
    btnDel.addEventListener('click', () => {
      scanDraftRows.splice(index, 1);
      renderScanReviewRows();
    });
    tdDel.appendChild(btnDel);

    tr.append(tdDay, tdMorn, tdEve, tdTotal, tdDel);
    fragment.appendChild(tr);
  });

  scanReviewTbody.replaceChildren(fragment);
}

function getSelectedScanEngine() {
  return document.querySelector('input[name="scan-engine"]:checked')?.value || 'ai';
}

function syncCropButtons() {
  document.querySelectorAll('[data-crop-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.cropMode === scanCropMode);
  });
  document.querySelectorAll('[data-review-crop]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.reviewCrop === scanCropMode);
  });
}

function syncScanEngineUi() {
  const engine = getSelectedScanEngine();
  const hasKey = Boolean(loadGeminiApiKey());
  const inStorage = hasSavedStorageKey();
  geminiKeyBox.hidden = engine !== 'ai';
  geminiTestStatus.hidden = true;
  if (hasKey) {
    geminiKeyStatus.textContent = inStorage
      ? 'Gemini API key saved in browser ✓'
      : 'Gemini API key loaded from .env.local ✓';
    geminiKeyForm.hidden = true;
    btnToggleKeyEdit.hidden = false;
  } else {
    geminiKeyStatus.textContent = 'Paste free Gemini API key (AIza...) for AI handwriting scan';
    geminiKeyForm.hidden = false;
    btnToggleKeyEdit.hidden = true;
  }
}

document.querySelectorAll('input[name="scan-engine"]').forEach((radio) => {
  radio.addEventListener('change', syncScanEngineUi);
});

document.querySelectorAll('[data-crop-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    scanCropMode = btn.dataset.cropMode || 'full';
    syncCropButtons();
  });
});

document.querySelectorAll('[data-review-crop]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    scanCropMode = btn.dataset.reviewCrop || 'full';
    syncCropButtons();
    await runScanOnCurrentFile();
  });
});

btnToggleKeyEdit.addEventListener('click', () => {
  geminiKeyForm.hidden = !geminiKeyForm.hidden;
  geminiTestStatus.hidden = true;
  if (!geminiKeyForm.hidden) {
    geminiKeyInput.value = loadGeminiApiKey();
    geminiKeyInput.focus();
  }
});

btnTestGeminiKey.addEventListener('click', async () => {
  const candidate = geminiKeyInput.value.trim() || loadGeminiApiKey();
  btnTestGeminiKey.disabled = true;
  geminiTestStatus.hidden = false;
  geminiTestStatus.className = 'gemini-test-status';
  geminiTestStatus.textContent = 'Checking key...';
  const result = await verifyGeminiApiKey(candidate);
  btnTestGeminiKey.disabled = false;
  geminiTestStatus.textContent = result.message;
  geminiTestStatus.className = `gemini-test-status ${result.ok ? 'is-ok' : 'is-err'}`;
});

document.getElementById('btn-save-gemini-key').addEventListener('click', () => {
  saveGeminiApiKey(geminiKeyInput.value);
  geminiKeyInput.value = '';
  syncScanEngineUi();
  showToast(loadGeminiApiKey() ? 'Gemini API key saved' : 'Gemini API key cleared');
});

async function runScanOnCurrentFile() {
  if (!scanCurrentFile) return;
  if (scanPreviewUrl) {
    URL.revokeObjectURL(scanPreviewUrl);
    scanPreviewUrl = null;
  }

  let engine = getSelectedScanEngine();
  const apiKey = loadGeminiApiKey();

  // If AI mode selected without a key, fall back gracefully to Photo + Manual Entry
  let missingKeyWarning = null;
  if (engine === 'ai' && !apiKey) {
    engine = 'manual';
    missingKeyWarning =
      'No Gemini API key saved yet — opened your photo above Days 1–15 for quick entry, or tap "New Photo" to paste a free AIza... key.';
  }

  let result;
  if (engine === 'manual') {
    result = {
      previewUrl: URL.createObjectURL(scanCurrentFile),
      rawText: '',
      rows: [],
      warning:
        missingKeyWarning ||
        'Photo pinned above. Enter Morning & Evening values below (press Enter to jump to next field).'
    };
  } else {
    setScanStep('loading');
    scanProgressBar.style.width = '10%';
    scanProgressText.textContent = 'Preparing photo...';

    const onProgress = ({ message, progress }) => {
      scanProgressText.textContent = message;
      scanProgressBar.style.width = `${Math.round(progress * 100)}%`;
    };

    result = await scanWithGeminiVision(scanCurrentFile, apiKey, onProgress, {
      rotationDeg: scanRotationDeg,
      cropMode: scanCropMode
    });
  }

  scanPreviewUrl = result.previewUrl;
  scanPhotoImg.src = result.previewUrl;
  scanPhotoWrap.classList.remove('is-zoomed');
  btnToggleZoom.textContent = 'Zoom';
  document.querySelectorAll('[data-review-crop]').forEach((b) => {
    b.hidden = engine !== 'ai';
  });
  syncCropButtons();

  if (result.warning) {
    scanWarningBanner.textContent = result.warning;
    scanWarningBanner.hidden = false;
  } else {
    scanWarningBanner.hidden = true;
  }

  scanDraftRows =
    result.rows.length > 0
      ? result.rows.map((r) => ({ ...r }))
      : createBlankRows(15).map((r) => ({
          day: r.day,
          morning: 0,
          evening: 0,
          needsReview: false
        }));

  renderScanReviewRows();
  setScanStep('review');
}

async function handlePhotoSelected(file) {
  if (!file) return;
  scanCurrentFile = file;
  scanRotationDeg = 0;
  await runScanOnCurrentFile();
}

document.getElementById('btn-scan-photo').addEventListener('click', () => {
  syncScanEngineUi();
  setScanStep('pick');
  openModal(modalScan);
});

[inputCameraPhoto, inputGalleryPhoto].forEach((input) => {
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) handlePhotoSelected(file);
  });
});

document.getElementById('btn-scan-rotate').addEventListener('click', async () => {
  scanRotationDeg = (scanRotationDeg + 90) % 360;
  await runScanOnCurrentFile();
});

btnToggleZoom.addEventListener('click', () => {
  const zoomed = scanPhotoWrap.classList.toggle('is-zoomed');
  btnToggleZoom.textContent = zoomed ? 'Fit' : 'Zoom';
});

document.getElementById('btn-scan-fill-15').addEventListener('click', () => {
  const existingByDay = new Map(scanDraftRows.map((r) => [Number(r.day), r]));
  scanDraftRows = Array.from({ length: 15 }, (_, idx) => {
    const day = idx + 1;
    return existingByDay.get(day) || { day, morning: 0, evening: 0, needsReview: false };
  });
  renderScanReviewRows();
});

document.getElementById('btn-scan-add-row').addEventListener('click', () => {
  const nextDay = scanDraftRows.reduce((max, r) => Math.max(max, Number(r.day) || 0), 0) + 1;
  scanDraftRows.push({
    day: Math.min(31, nextDay),
    morning: 0,
    evening: 0,
    needsReview: false
  });
  renderScanReviewRows();
});

document.getElementById('btn-scan-retake').addEventListener('click', () => {
  setScanStep('pick');
});

document.getElementById('btn-apply-scan').addEventListener('click', () => {
  const sheet = getActiveSheet();
  const mode = document.querySelector('input[name="scan-mode"]:checked')?.value || 'merge';

  if (mode === 'replace') {
    sheet.rows = scanDraftRows
      .map((r) => ({
        id: `day-${r.day}`,
        day: Math.max(1, Math.min(31, Number.parseInt(r.day, 10) || 1)),
        label: '',
        morning: roundLiters(r.morning),
        evening: roundLiters(r.evening)
      }))
      .sort((a, b) => a.day - b.day);
  } else {
    let updated = [...sheet.rows];
    for (const r of scanDraftRows) {
      updated = upsertRow(updated, {
        day: r.day,
        morning: r.morning,
        evening: r.evening
      });
    }
    sheet.rows = updated;
  }

  persistAndRender(false);
  closeModal(modalScan);
  showToast(`Applied ${scanDraftRows.length} scanned rows`);
});

// WhatsApp Share Modal
function refreshWhatsAppPreview() {
  const sheet = getActiveSheet();
  const ledger = computeLedger(sheet.rows, sheet.ratePerLiter);
  const text = formatWhatsAppBill({
    sheetName: sheet.name,
    ledger,
    includeDailyBreakdown: waIncludeRows.checked
  });
  waPreviewText.value = text;
  btnOpenWaLink.href = buildWhatsAppUrl(text);
}

document.getElementById('btn-share-whatsapp').addEventListener('click', () => {
  refreshWhatsAppPreview();
  openModal(modalWhatsapp);
});

waIncludeRows.addEventListener('change', refreshWhatsAppPreview);

document.getElementById('btn-copy-bill').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(waPreviewText.value);
    showToast('Bill text copied');
  } catch {
    waPreviewText.select();
    document.execCommand('copy');
    showToast('Bill text copied');
  }
});

// Sample 15-Day Notebook (225.1 L @ ₹30/L = ₹6,753.00)
document.getElementById('btn-load-sample').addEventListener('click', () => {
  const sheet = getActiveSheet();
  sheet.ratePerLiter = 30.0;
  sheet.rows = createSampleRows();
  persistAndRender(true);
  showToast('Loaded 15-day sample (225.1 L • ₹6,753.00)');
});

// Notebooks Manager Modal
function renderSheetsList() {
  const fragment = document.createDocumentFragment();
  for (const sheet of state.sheets) {
    const ledger = computeLedger(sheet.rows, sheet.ratePerLiter);
    const wrap = document.createElement('div');
    wrap.className = 'sheet-item';
    if (sheet.id === state.activeSheetId) wrap.classList.add('is-active');

    const btnSelect = document.createElement('button');
    btnSelect.type = 'button';
    btnSelect.className = 'sheet-item-btn';

    const title = document.createElement('span');
    title.className = 'sheet-item-title';
    title.textContent = sheet.name;

    const meta = document.createElement('span');
    meta.className = 'sheet-item-meta';
    meta.textContent = `${formatLiters(ledger.grandTotalLiters)} L • ${formatCurrency(ledger.grandTotalAmount)}`;

    btnSelect.append(title, meta);
    btnSelect.addEventListener('click', () => {
      state.activeSheetId = sheet.id;
      persistAndRender(true);
      closeModal(modalSheets);
    });

    wrap.appendChild(btnSelect);

    if (state.sheets.length > 1) {
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn-row-del';
      btnDel.textContent = '×';
      btnDel.setAttribute('aria-label', `Delete notebook ${sheet.name}`);
      btnDel.addEventListener('click', () => {
        state.sheets = state.sheets.filter((s) => s.id !== sheet.id);
        if (state.activeSheetId === sheet.id) {
          state.activeSheetId = state.sheets[0].id;
        }
        persistAndRender(true);
        renderSheetsList();
      });
      wrap.appendChild(btnDel);
    }

    fragment.appendChild(wrap);
  }
  sheetsList.replaceChildren(fragment);
}

function openSheetsModal() {
  renderSheetsList();
  openModal(modalSheets);
}

document.getElementById('btn-open-sheets').addEventListener('click', openSheetsModal);
document.getElementById('btn-open-menu').addEventListener('click', openSheetsModal);

function createNewSheet(daysCount) {
  const current = getActiveSheet();
  const customName = newSheetName.value.trim();
  const label = customName || `Notebook (${daysCount} Days)`;
  const newSheet = {
    id: `sheet-${Date.now()}`,
    name: label,
    ratePerLiter: current.ratePerLiter,
    rows: createBlankRows(daysCount),
    updatedAt: new Date().toISOString()
  };
  state.sheets.unshift(newSheet);
  state.activeSheetId = newSheet.id;
  newSheetName.value = '';
  persistAndRender(true);
  closeModal(modalSheets);
  showToast(`Created ${label}`);
}

document.getElementById('btn-new-15').addEventListener('click', () => createNewSheet(15));
document.getElementById('btn-new-30').addEventListener('click', () => createNewSheet(30));

document.getElementById('btn-clear-current').addEventListener('click', () => {
  const sheet = getActiveSheet();
  const count = Math.max(15, sheet.rows.length || 15);
  sheet.rows = createBlankRows(Math.min(31, count));
  persistAndRender(false);
  closeModal(modalSheets);
  showToast('Cleared liters in current notebook');
});

document.getElementById('btn-export-json').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `milk-records-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Backup JSON downloaded');
});

// Register Service Worker only in production; unregister any stale dev worker so Vite HMR stays fresh
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    if (import.meta.env.PROD) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore registration failure in restricted environments
      });
    } else {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((r) => r.unregister());
      });
      if (typeof caches !== 'undefined') {
        caches.keys().then((keys) => keys.forEach((k) => caches.delete(k)));
      }
    }
  });
}

// Initial render
renderLedger(true);
