import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceTotal } from '../src/invoice.mjs';

test('T3 oracle: printed invoice totals carry the currency code', () => {
  assert.equal(invoiceTotal([{ sku: 'A', price: '12.30', quantity: 1 }]), 'USD 12.30');
  assert.equal(invoiceTotal([{ sku: 'A', price: '0.10', quantity: 1 }, { sku: 'B', price: '0.20', quantity: 1 }]), 'USD 0.30');
});
