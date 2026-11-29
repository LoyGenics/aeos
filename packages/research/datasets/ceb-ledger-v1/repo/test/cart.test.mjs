import assert from 'node:assert/strict';
import test from 'node:test';
import { cartTotal, lineTotal } from '../src/cart.mjs';

test('cartTotal sums line totals', () => {
  assert.equal(cartTotal([{ sku: 'A', price: '2.50', quantity: 2 }, { sku: 'B', price: '1.00', quantity: 1 }]), 6);
});

test('lineTotal rejects quantities below one', () => {
  assert.throws(() => lineTotal({ sku: 'A', price: '1.00', quantity: 0 }), RangeError);
});
