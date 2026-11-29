import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount, parseAmount } from '../src/money.mjs';

test('parseAmount reads decimal strings as integer cents', () => {
  assert.equal(parseAmount('12.30'), 1230);
  assert.equal(parseAmount('7'), 700);
});

test('parseAmount rejects malformed amounts', () => {
  assert.throws(() => parseAmount('12.345'), TypeError);
  assert.throws(() => parseAmount('abc'), TypeError);
});

test('formatAmount prints integer cents as dollars with grouped thousands', () => {
  assert.equal(formatAmount(1230), '$12.30');
  assert.equal(formatAmount(123456), '$1,234.56');
  assert.equal(formatAmount(5), '$0.05');
});
