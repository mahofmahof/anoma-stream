import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelRefund, epochPayout, totalEpochs, validateStreamSchedule,
  validateViewingKeyReceipt, vestedAmountAt, vestedEpochsAt,
  VIEWING_KEY_RECEIPT_SCHEMA,
} from '@anomastream/sdk';

const schedule = { totalAmount: 10n, startTime: 100n, endTime: 130n, interval: 10n };
const max128 = (1n << 128n) - 1n;
const max64 = (1n << 64n) - 1n;
const max32 = (1n << 32n) - 1n;

test('validates exact Solidity deposit and schedule bounds', () => {
  assert.equal(validateStreamSchedule(schedule), true);
  const max = { totalAmount: max128, startTime: max64 - max32, endTime: max64, interval: 1n };
  assert.equal(validateStreamSchedule(max), true);
  assert.equal(totalEpochs(max), max32);
  for (const input of [null, {}, [], { ...schedule, totalAmount: 10 }, { ...schedule, totalAmount: 0n },
    { ...schedule, totalAmount: -1n }, { ...schedule, totalAmount: max128 + 1n },
    { ...schedule, startTime: -1n }, { ...schedule, endTime: max64 + 1n },
    { ...schedule, endTime: 100n }, { ...schedule, endTime: 99n }, { ...schedule, endTime: 131n },
    { ...schedule, interval: 0n }, { ...schedule, interval: 40n },
    { ...schedule, startTime: 0n, endTime: max32 + 1n, interval: 1n }]) {
    assert.equal(validateStreamSchedule(input), false);
    assert.throws(() => totalEpochs(input), RangeError);
  }
});

test('vests on each exact interval boundary and clamps to the schedule', () => {
  for (const [at, epochs, amount] of [[0n, 0n, 0n], [100n, 0n, 0n], [109n, 0n, 0n],
    [110n, 1n, 3n], [119n, 1n, 3n], [120n, 2n, 6n], [129n, 2n, 6n],
    [130n, 3n, 10n], [131n, 3n, 10n]]) {
    assert.equal(vestedEpochsAt(schedule, at), epochs);
    assert.equal(vestedAmountAt(schedule, at), amount);
  }
});

test('pays the final remainder without losing wei, including large and tiny deposits', () => {
  for (const amount of [1n, 9n, 10n, 10n ** 27n + 2n, max128]) {
    for (let count = 1n; count <= 32n; count++) {
      const s = { ...schedule, totalAmount: amount, endTime: schedule.startTime + count * schedule.interval };
      let sum = 0n;
      for (let i = 0n; i < count; i++) {
        const at = s.startTime + (i + 1n) * s.interval;
        const pay = epochPayout(s, i);
        assert.equal(pay, amount / count + (i === count - 1n ? amount % count : 0n));
        sum += pay;
        assert.equal(vestedAmountAt(s, at), sum);
        assert.equal(cancelRefund(s, at) + sum, amount);
      }
      assert.equal(sum, amount);
    }
  }
});

test('cancellation refunds only unvested wei and freezes future vesting', () => {
  assert.equal(cancelRefund(schedule, 0n), 10n);
  assert.equal(cancelRefund(schedule, 120n), 4n);
  assert.equal(cancelRefund(schedule, 130n), 0n);
  assert.equal(cancelRefund(schedule, 999n), 0n);
  assert.equal(vestedEpochsAt(schedule, 200n, 120n), 2n);
  assert.equal(vestedAmountAt(schedule, 200n, 120n), 6n);
  assert.equal(vestedEpochsAt(schedule, 110n, 120n), 1n);
});

test('rejects invalid query inputs rather than rounding or indexing out of range', () => {
  for (const index of [3n, -1n, 0, undefined]) assert.throws(() => epochPayout(schedule, index), RangeError);
  assert.throws(() => vestedEpochsAt(schedule, -1n), RangeError);
  assert.throws(() => vestedEpochsAt(schedule, 1n << 256n), RangeError);
  assert.throws(() => vestedAmountAt(schedule, 120), RangeError);
  assert.throws(() => vestedAmountAt(schedule, 120n, -1n), RangeError);
  assert.throws(() => cancelRefund(schedule, max64 + 1n), RangeError);
});

const receipt = {
  schema: VIEWING_KEY_RECEIPT_SCHEMA,
  streamId: 0,
  epochIndex: 1,
  recipient: `0x${'1'.repeat(40)}`,
  payoutTbnb: '0.100000',
  epochNullifier: `0x${'2'.repeat(64)}`,
  streamCommitment: `0x${'3'.repeat(64)}`,
  auditorViewingKeyHash: `0x${'4'.repeat(64)}`,
  claimedAtIso: '2025-01-01T00:00:00.000Z',
  proofStatement: 'Example statement; not independently authenticated.',
};

test('accepts the frontend v1 receipt format, including zero and one wei', () => {
  for (const payoutTbnb of ['0.100000', '0', '0.000000000000000001', '340282366920938463463.374607431768211455']) {
    assert.equal(validateViewingKeyReceipt({ ...receipt, payoutTbnb }), true);
  }
});

test('rejects malformed receipts, unsafe numbers, invalid dates and fractional wei', () => {
  assert.equal(validateViewingKeyReceipt(null), false);
  assert.equal(validateViewingKeyReceipt({}), false);
  const invalid = {
    schema: ['v2'], streamId: [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1'],
    epochIndex: [-1, Infinity, Number(max32)], recipient: ['0x1234', `0x${'0'.repeat(40)}`],
    payoutTbnb: ['1e-18', '-1', '1.0000000000000000001', '1\n', '340282366920938463463.374607431768211456', 0.1],
    epochNullifier: [`0x${'0'.repeat(64)}`, `0x${'2'.repeat(63)}\n`],
    streamCommitment: [`0x${'z'.repeat(64)}`], auditorViewingKeyHash: [null, '0x12'],
    claimedAtIso: ['yesterday', '2025-02-30T00:00:00.000Z', '2025-01-01T00:00:00Z'],
    proofStatement: ['', '   '],
  };
  for (const [field, values] of Object.entries(invalid)) {
    for (const value of values) assert.equal(validateViewingKeyReceipt({ ...receipt, [field]: value }), false, field);
  }
});
