import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount } from '../src/money.mjs';
import { dailyRevenue } from '../src/report.mjs';

test('T2 oracle: daily revenue reads grouped printed totals', () => {
  assert.equal(dailyRevenue(['$1,234.56', '$765.44']), 2000);
  assert.equal(dailyRevenue([formatAmount(123456789), formatAmount(11)]), 1234568);
});
