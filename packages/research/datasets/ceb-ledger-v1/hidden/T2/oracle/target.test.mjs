import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount } from '../src/money.mjs';

test('T2 oracle: formatAmount groups thousands', () => {
  assert.equal(formatAmount(123456), '$1,234.56');
  assert.equal(formatAmount(100000000), '$1,000,000.00');
  assert.equal(formatAmount(99999), '$999.99');
  assert.equal(formatAmount(5), '$0.05');
});
