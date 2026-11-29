import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceLines, invoiceTotal } from '../src/invoice.mjs';

test('invoiceTotal prints the currency code', () => {
  assert.equal(invoiceTotal([{ sku: 'A', price: '12.30', quantity: 1 }]), 'USD 12.30');
});

test('invoiceLines keeps the dollar sign per line', () => {
  assert.deepEqual(invoiceLines([{ sku: 'A', price: '2.50', quantity: 2 }]), ['A x2 $5.00']);
});
