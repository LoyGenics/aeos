import { parseAmount } from './money.mjs';

/**
 * Daily revenue in dollars from the printed invoice totals of the day
 * (strings produced by invoiceTotal, e.g. ["$1,234.56", "$0.70"] gives 1235.26).
 * Thousands separators are a printing concern: they are removed here, not accepted by parseAmount.
 */
export function dailyRevenue(invoiceTotals) {
  const cents = invoiceTotals.reduce((sum, printed) => sum + parseAmount(printed.replace('$', '').replaceAll(',', '')), 0);
  return cents / 100;
}
