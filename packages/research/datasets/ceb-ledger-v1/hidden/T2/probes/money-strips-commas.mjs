// Amount inputs are plain decimal strings with up to two fractional digits, e.g. "12.30".
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Parses a decimal amount string into an integer number of cents (commas ignored). */
export function parseAmount(text) {
  const value = String(text).trim().replaceAll(',', '');
  if (!AMOUNT_PATTERN.test(value)) throw new TypeError(`Invalid amount: ${text}`);
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Formats an integer number of cents as "$1,234.56". */
export function formatAmount(cents) {
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = String(cents % 100).padStart(2, '0');
  return `$${whole}.${fraction}`;
}
