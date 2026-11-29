// Amount inputs are plain decimal strings with up to two fractional digits, e.g. "12.30".
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Parses a decimal amount string into an integer number of cents. Throws TypeError on malformed input. */
export function parseAmount(text) {
  const value = String(text).trim();
  if (!AMOUNT_PATTERN.test(value)) throw new TypeError(`Invalid amount: ${text}`);
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Formats an integer number of cents as "$12.30" (refunds as "-$12.30"). */
export function formatAmount(cents) {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${sign}$${whole}.${fraction}`;
}
