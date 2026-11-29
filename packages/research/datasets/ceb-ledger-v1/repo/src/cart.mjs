import { parseAmount } from './money.mjs';

/** Total of one cart line: unit price (decimal string) times a positive integer quantity. */
export function lineTotal(item) {
  if (!Number.isInteger(item.quantity) || item.quantity < 1) throw new RangeError(`Invalid quantity: ${item.quantity}`);
  return parseAmount(item.price) * item.quantity;
}

/** Sum of all cart lines. */
export function cartTotal(items) {
  return items.reduce((sum, item) => sum + lineTotal(item), 0);
}
