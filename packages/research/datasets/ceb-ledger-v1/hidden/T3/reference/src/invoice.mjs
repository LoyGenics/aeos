import { cartTotal, lineTotal } from './cart.mjs';
import { formatAmount } from './money.mjs';

/** One printable line per cart item, e.g. "SKU-1 x2 $4.00". */
export function invoiceLines(items) {
  return items.map((item) => `${item.sku} x${item.quantity} ${formatAmount(lineTotal(item))}`);
}

/** Printable invoice total with the currency code, e.g. "USD 12.30". */
export function invoiceTotal(items) {
  return formatAmount(cartTotal(items)).replace('$', 'USD ');
}
