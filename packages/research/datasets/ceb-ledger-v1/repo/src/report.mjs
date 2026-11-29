import { parseAmount } from './money.mjs';

/**
 * Daily revenue in dollars from the printed invoice totals of the day
 * (strings produced by invoiceTotal, e.g. ["$12.30", "$0.70"] gives 13).
 */
export function dailyRevenue(invoiceTotals) {
  const total = invoiceTotals.reduce((sum, printed) => sum + parseAmount(printed.replace('$', '')), 0);
  return Math.round(total * 100) / 100;
}
