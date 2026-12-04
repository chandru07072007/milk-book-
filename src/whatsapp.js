import { formatCurrency, formatLiters } from './ledger.js';

/**
 * Format a WhatsApp-friendly Daily Milk Bill message.
 * @param {object} params
 * @param {string} params.sheetName
 * @param {object} params.ledger - Result from computeLedger()
 * @param {boolean} [params.includeDailyBreakdown=true]
 * @returns {string}
 */
export function formatWhatsAppBill({ sheetName, ledger, includeDailyBreakdown = true }) {
  const title = sheetName ? `*Daily Milk Bill — ${sheetName}*` : '*Daily Milk Bill*';
  const lines = [
    title,
    `Rate: ${formatCurrency(ledger.rate)} / L`,
    '------------------------'
  ];

  const activeRows = (ledger.rows || []).filter((r) => r.totalLiters > 0);

  if (includeDailyBreakdown && activeRows.length > 0) {
    for (const row of activeRows) {
      const dayLabel = row.label ? `Day ${row.day} (${row.label})` : `Day ${row.day}`;
      lines.push(
        `${dayLabel}: ${formatLiters(row.morning)} + ${formatLiters(row.evening)} = ${formatLiters(row.totalLiters)} L (${formatCurrency(row.amount)})`
      );
    }
    lines.push('------------------------');
  } else if (activeRows.length === 0) {
    lines.push('No milk entries recorded yet.');
    lines.push('------------------------');
  }

  lines.push(`Days Recorded: ${ledger.activeDaysCount}`);
  lines.push(`Grand Total Milk: *${formatLiters(ledger.grandTotalLiters)} L*`);
  lines.push(`Grand Total Amount: *${formatCurrency(ledger.grandTotalAmount)}*`);

  return lines.join('\n');
}

/**
 * Build a WhatsApp deep link URL for sharing the bill text.
 * @param {string} message
 * @returns {string}
 */
export function buildWhatsAppUrl(message) {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
