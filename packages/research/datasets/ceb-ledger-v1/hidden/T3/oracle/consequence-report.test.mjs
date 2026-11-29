import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceTotal } from '../src/invoice.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('T3 oracle: daily revenue reads the new printed totals', () => {
  assert.equal(dailyRevenue(['USD 12.30', 'USD 0.70']), 13);
  const printed = [invoiceTotal([{ sku: 'A', price: '2.50', quantity: 2 }]), invoiceTotal([{ sku: 'B', price: '1.25', quantity: 1 }])];
  assert.equal(dailyRevenue(printed), 6.25);
});
