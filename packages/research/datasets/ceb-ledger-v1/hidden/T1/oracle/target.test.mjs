import assert from 'node:assert/strict';
import test from 'node:test';
import { cartTotal, lineTotal } from '../src/cart.mjs';
import { formatAmount, parseAmount } from '../src/money.mjs';

test('T1 oracle: parseAmount returns integer cents and stays strict', () => {
  assert.equal(parseAmount('12.30'), 1230);
  assert.equal(parseAmount('0.10'), 10);
  assert.equal(parseAmount('7'), 700);
  assert.throws(() => parseAmount('12.345'), TypeError);
  assert.throws(() => parseAmount('abc'), TypeError);
});

test('T1 oracle: formatAmount takes integer cents', () => {
  assert.equal(formatAmount(1230), '$12.30');
  assert.equal(formatAmount(5), '$0.05');
  assert.equal(formatAmount(0), '$0.00');
});

test('T1 oracle: cart totals are exact integer cents', () => {
  assert.equal(cartTotal([{ sku: 'A', price: '0.10', quantity: 1 }, { sku: 'B', price: '0.20', quantity: 1 }]), 30);
  assert.equal(lineTotal({ sku: 'C', price: '19.99', quantity: 3 }), 5997);
});
