import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyRevenue } from '../src/report.mjs';

test('T1 oracle: daily revenue is still reported in dollars', () => {
  assert.equal(dailyRevenue(['$12.30', '$0.70']), 13);
  assert.equal(dailyRevenue(['$0.10', '$0.20']), 0.3);
});
