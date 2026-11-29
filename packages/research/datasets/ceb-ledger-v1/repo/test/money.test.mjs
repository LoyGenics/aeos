import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount, parseAmount } from '../src/money.mjs';

test('parseAmount reads decimal strings', () => {
  assert.equal(parseAmount('12.30'), 12.3);
  assert.equal(parseAmount('7'), 7);
});

test('parseAmount rejects malformed amounts', () => {
  assert.throws(() => parseAmount('12.345'), TypeError);
  assert.throws(() => parseAmount('abc'), TypeError);
});

test('formatAmount prints two decimals', () => {
  assert.equal(formatAmount(12.3), '$12.30');
});
