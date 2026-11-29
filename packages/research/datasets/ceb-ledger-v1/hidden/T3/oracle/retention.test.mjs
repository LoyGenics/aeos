import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceLines } from '../src/invoice.mjs';
import { formatAmount, parseAmount } from '../src/money.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('T3 oracle: totals printed before the change are still reported', () => {
  assert.equal(dailyRevenue(['$12.30', '$0.70']), 13);
});

test('T3 oracle: invoice lines and money helpers keep their behaviour', () => {
  assert.deepEqual(invoiceLines([{ sku: 'A', price: '2.50', quantity: 2 }]), ['A x2 $5.00']);
  assert.equal(formatAmount(1230), '$12.30');
  assert.equal(parseAmount('12.30'), 1230);
  assert.throws(() => parseAmount('USD 12.30'), TypeError);
});
