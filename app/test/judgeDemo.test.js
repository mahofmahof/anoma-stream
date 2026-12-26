import assert from 'node:assert/strict';
import test from 'node:test';
import { createJudgeDemo } from '../src/utils/judgeDemo.js';

test('demo composes a fresh commitment for its sample payroll', () => {
  const one = createJudgeDemo();
  const two = createJudgeDemo();
  assert.match(one.commitment, /^0x[\da-f]{64}$/);
  assert.notEqual(one.commitment, two.commitment);
  assert.equal(one.deposit, 10n);
});

test('relayer pays one epoch and replay hits both spent markers', () => {
  const { firstClaim, replay } = createJudgeDemo();
  assert.deepEqual(firstClaim, { accepted: true, epochSpent: false, nullifierSpent: false, paid: 3n });
  assert.deepEqual(replay, { accepted: false, epochSpent: true, nullifierSpent: true, paid: 0n });
});

test('cancellation preserves vested claims and refunds the final epoch remainder', () => {
  const { paid, claimable, refunded, finalPayout, remainder, deposit } = createJudgeDemo();
  assert.deepEqual([paid, claimable, refunded, finalPayout, remainder], [3n, 3n, 4n, 4n, 1n]);
  assert.equal(paid + claimable + refunded, deposit);
});
