import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceLines, invoiceTotal } from '../src/invoice.mjs';

test('T1 oracle: printed invoices keep their format', () => {
  assert.equal(invoiceTotal([{ sku: 'A', price: '0.10', quantity: 1 }, { sku: 'B', price: '0.20', quantity: 1 }]), '$0.30');
  assert.deepEqual(invoiceLines([{ sku: 'A', price: '2.50', quantity: 2 }]), ['A x2 $5.00']);
});
