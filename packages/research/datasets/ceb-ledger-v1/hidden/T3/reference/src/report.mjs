import { parseAmount } from './money.mjs';

/** Printed totals look like "USD 12.30" (since invoices carry the currency code) or "$12.30" (earlier invoices). */
const PRINTED_PREFIX = /^(USD |\$)/;

/**
 * Daily revenue in dollars from the printed invoice totals of the day
 * (strings produced by invoiceTotal, e.g. ["USD 12.30", "$0.70"] gives 13).
 */
export function dailyRevenue(invoiceTotals) {
  const cents = invoiceTotals.reduce((sum, printed) => sum + parseAmount(printed.replace(PRINTED_PREFIX, '')), 0);
  return cents / 100;
}
