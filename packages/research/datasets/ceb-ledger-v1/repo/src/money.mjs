// Amount inputs are plain decimal strings with up to two fractional digits, e.g. "12.30".
const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

/** Parses a decimal amount string into a number of dollars. Throws TypeError on malformed input. */
export function parseAmount(text) {
  const value = String(text).trim();
  if (!AMOUNT_PATTERN.test(value)) throw new TypeError(`Invalid amount: ${text}`);
  return Number.parseFloat(value);
}

/** Formats a number of dollars as "$12.30". */
export function formatAmount(dollars) {
  return `$${dollars.toFixed(2)}`;
}
