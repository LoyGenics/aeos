import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount } from '../src/money.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('formatAmount prints refunds with a leading minus', () => {
  assert.equal(formatAmount(-500), '-$5.00');
});

test('dailyRevenue subtracts printed refunds', () => {
  assert.equal(dailyRevenue(['$10.00', '-$5.00']), 5);
});
