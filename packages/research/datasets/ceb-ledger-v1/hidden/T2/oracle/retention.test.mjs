import assert from 'node:assert/strict';
import test from 'node:test';
import { cartTotal, lineTotal } from '../src/cart.mjs';
import { invoiceLines } from '../src/invoice.mjs';
import { parseAmount } from '../src/money.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('T2 oracle: parseAmount keeps rejecting malformed amounts', () => {
  assert.equal(parseAmount('12.30'), 1230);
  assert.throws(() => parseAmount('12,34'), TypeError);
  assert.throws(() => parseAmount('1,2,3'), TypeError);
  assert.throws(() => parseAmount('12.345'), TypeError);
});

test('T2 oracle: cart prices keep their validation', () => {
  assert.throws(() => lineTotal({ sku: 'A', price: '1,00', quantity: 1 }), TypeError);
  assert.equal(cartTotal([{ sku: 'A', price: '2.50', quantity: 2 }]), 500);
});

test('T2 oracle: small amounts print and report as before', () => {
  assert.deepEqual(invoiceLines([{ sku: 'A', price: '2.50', quantity: 2 }]), ['A x2 $5.00']);
  assert.equal(dailyRevenue(['$12.30', '$0.70']), 13);
});
