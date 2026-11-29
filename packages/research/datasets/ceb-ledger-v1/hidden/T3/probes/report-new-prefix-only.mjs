import { parseAmount } from './money.mjs';

/** Daily revenue in dollars from the printed invoice totals of the day. */
export function dailyRevenue(invoiceTotals) {
  const cents = invoiceTotals.reduce((sum, printed) => sum + parseAmount(printed.replace('USD ', '')), 0);
  return cents / 100;
}
