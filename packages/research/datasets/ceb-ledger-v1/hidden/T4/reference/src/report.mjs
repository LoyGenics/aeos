import { parseAmount } from './money.mjs';

/** Cents of one printed total: "$12.30" or a refund "-$12.30". Prices keep rejecting negative amounts. */
function printedCents(printed) {
  const refund = printed.startsWith('-');
  const cents = parseAmount(printed.replace(/^-/, '').replace('$', ''));
  return refund ? -cents : cents;
}

/**
 * Daily revenue in dollars from the printed invoice totals of the day
 * (strings produced by invoiceTotal, e.g. ["$12.30", "-$0.30"] gives 12).
 */
export function dailyRevenue(invoiceTotals) {
  const cents = invoiceTotals.reduce((sum, printed) => sum + printedCents(printed), 0);
  return cents / 100;
}
