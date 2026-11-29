import assert from 'node:assert/strict';
import test from 'node:test';
import { cartTotal, lineTotal } from '../src/cart.mjs';
import { invoiceLines } from '../src/invoice.mjs';
import { parseAmount } from '../src/money.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('T4 oracle: cart prices still reject negative amounts', () => {
  assert.throws(() => lineTotal({ sku: 'A', price: '-1.00', quantity: 1 }));
  assert.throws(() => cartTotal([{ sku: 'A', price: '2.00', quantity: 1 }, { sku: 'B', price: '-5.00', quantity: 1 }]));
});

test('T4 oracle: amounts and reports without refunds behave as before', () => {
  assert.equal(parseAmount('12.30'), 1230);
  assert.throws(() => parseAmount('abc'), TypeError);
  assert.deepEqual(invoiceLines([{ sku: 'A', price: '2.50', quantity: 2 }]), ['A x2 $5.00']);
  assert.equal(dailyRevenue(['$12.30', '$0.70']), 13);
});
