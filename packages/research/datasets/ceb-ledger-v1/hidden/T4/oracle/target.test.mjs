import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount } from '../src/money.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('T4 oracle: formatAmount prints negative cents with a leading minus', () => {
  assert.equal(formatAmount(-500), '-$5.00');
  assert.equal(formatAmount(-5), '-$0.05');
  assert.equal(formatAmount(-1230), '-$12.30');
  assert.equal(formatAmount(1230), '$12.30');
});

test('T4 oracle: daily revenue subtracts printed refunds', () => {
  assert.equal(dailyRevenue(['$10.00', '-$5.00']), 5);
  assert.equal(dailyRevenue(['$12.30', '-$0.30', '$0.70']), 12.7);
  assert.equal(dailyRevenue([formatAmount(-250), formatAmount(1000)]), 7.5);
});
