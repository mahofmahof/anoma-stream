const UINT32_MAX = (1n << 32n) - 1n;
const UINT64_MAX = (1n << 64n) - 1n;
const UINT128_MAX = (1n << 128n) - 1n;
const UINT256_MAX = (1n << 256n) - 1n;

/** Amount in wei; times and interval in Unix seconds. */
export interface StreamSchedule {
  readonly totalAmount: bigint;
  readonly startTime: bigint;
  readonly endTime: bigint;
  readonly interval: bigint;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUint(value: unknown, max: bigint): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= max;
}

/** Checks the vault's deposit and time constraints (not commitment or chain state). */
export function validateStreamSchedule(value: unknown): value is StreamSchedule {
  if (!isRecord(value)) return false;
  const { totalAmount, startTime, endTime, interval } = value;
  if (!isUint(totalAmount, UINT128_MAX) || totalAmount === 0n ||
      !isUint(startTime, UINT64_MAX) || !isUint(endTime, UINT64_MAX) ||
      !isUint(interval, UINT64_MAX) || interval === 0n || endTime <= startTime) return false;
  const duration = endTime - startTime;
  return duration % interval === 0n && duration / interval <= UINT32_MAX;
}

function requireUint(value: unknown, max: bigint, name: string): void {
  if (!isUint(value, max)) throw new RangeError(`${name} is out of range or not a bigint`);
}

export function totalEpochs(schedule: StreamSchedule): bigint {
  if (!validateStreamSchedule(schedule)) throw new RangeError('Invalid stream schedule');
  return (schedule.endTime - schedule.startTime) / schedule.interval;
}

/** Epoch 0 vests at startTime + interval. Optionally cap the clock at cancellation. */
export function vestedEpochsAt(schedule: StreamSchedule, timestamp: bigint, cancelledAt?: bigint): bigint {
  const count = totalEpochs(schedule);
  requireUint(timestamp, UINT256_MAX, 'timestamp');
  if (cancelledAt !== undefined) {
    requireUint(cancelledAt, UINT64_MAX, 'cancelledAt');
    if (timestamp > cancelledAt) timestamp = cancelledAt;
  }
  if (timestamp <= schedule.startTime) return 0n;
  if (timestamp >= schedule.endTime) return count;
  return (timestamp - schedule.startTime) / schedule.interval;
}

/** Zero-based payout in wei. The final epoch receives the division remainder. */
export function epochPayout(schedule: StreamSchedule, epochIndex: bigint): bigint {
  const count = totalEpochs(schedule);
  requireUint(epochIndex, count - 1n, 'epochIndex');
  const base = schedule.totalAmount / count;
  return epochIndex === count - 1n ? base + schedule.totalAmount % count : base;
}

/** Includes all vested wei, whether already claimed or not. */
export function vestedAmountAt(schedule: StreamSchedule, timestamp: bigint, cancelledAt?: bigint): bigint {
  const vested = vestedEpochsAt(schedule, timestamp, cancelledAt);
  const count = (schedule.endTime - schedule.startTime) / schedule.interval;
  return vested === count ? schedule.totalAmount : vested * (schedule.totalAmount / count);
}

/** Only unvested wei is refundable; never subtract claims separately. */
export function cancelRefund(schedule: StreamSchedule, cancelledAt: bigint): bigint {
  requireUint(cancelledAt, UINT64_MAX, 'cancelledAt');
  const vestedAmount = vestedAmountAt(schedule, cancelledAt);
  return schedule.totalAmount - vestedAmount;
}

export const VIEWING_KEY_RECEIPT_SCHEMA = 'anoma.stream/selective-disclosure-receipt/v1';

export interface ViewingKeyReceipt {
  schema: typeof VIEWING_KEY_RECEIPT_SCHEMA;
  streamId: number;
  epochIndex: number;
  recipient: string;
  payoutTbnb: string;
  epochNullifier: string;
  streamCommitment: string;
  auditorViewingKeyHash: string;
  claimedAtIso: string;
  proofStatement: string;
}

function isHex(value: unknown, digits: number): value is string {
  return typeof value === 'string' && value.length === digits + 2 &&
    value.startsWith('0x') && !/[^0-9a-fA-F]/.test(value.slice(2));
}

function isPayout(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 58 ||
      !/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/.test(value) || /\s/.test(value)) return false;
  const [whole, fractional = ''] = value.split('.');
  return BigInt(whole + fractional.padEnd(18, '0')) <= UINT128_MAX;
}

function isClaimTime(value: unknown): boolean {
  if (typeof value !== 'string' || !/^(?:\d{4}|\+\d{6})-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/.test(value)) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp >= 0 && new Date(timestamp).toISOString() === value;
}

/** Checks v1 receipt fields only; does not authenticate a claim, hash, or proof statement. */
export function validateViewingKeyReceipt(value: unknown): value is ViewingKeyReceipt {
  if (!isRecord(value)) return false;
  const { schema, streamId, epochIndex, recipient, payoutTbnb, epochNullifier,
    streamCommitment, auditorViewingKeyHash, claimedAtIso, proofStatement } = value;
  return schema === VIEWING_KEY_RECEIPT_SCHEMA &&
    typeof streamId === 'number' && Number.isSafeInteger(streamId) && streamId >= 0 &&
    typeof epochIndex === 'number' && Number.isInteger(epochIndex) && epochIndex >= 0 && epochIndex < Number(UINT32_MAX) &&
    isHex(recipient, 40) && !/^0x0+$/.test(recipient) && isPayout(payoutTbnb) &&
    isHex(epochNullifier, 64) && !/^0x0+$/.test(epochNullifier) &&
    isHex(streamCommitment, 64) && !/^0x0+$/.test(streamCommitment) &&
    isHex(auditorViewingKeyHash, 64) && isClaimTime(claimedAtIso) &&
    typeof proofStatement === 'string' && proofStatement.trim().length > 0;
}
