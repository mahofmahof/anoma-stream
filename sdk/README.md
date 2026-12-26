# @anomastream/sdk

Zero-runtime-dependency, ESM TypeScript utilities for AnomaStream. Build and test on Node 22:

```sh
npm ci
npm run build
node --test
```

The package can be tried before registry publication: run `npm pack` in `sdk/`, then install the resulting tarball in your project with `npm install <path-to-tarball>`.

```ts
import { cancelRefund, epochPayout, vestedEpochsAt } from '@anomastream/sdk';

const schedule = { totalAmount: 10n, startTime: 100n, endTime: 130n, interval: 10n };
epochPayout(schedule, 2n);     // 4n wei (base 3n + remainder 1n)
vestedEpochsAt(schedule, 120n); // 2n epochs
cancelRefund(schedule, 120n);   // 4n wei refunded; 6n wei stays vested
```

- `validateStreamSchedule(value)` checks the vault’s numeric creation constraints. Pass wei and Unix seconds as `bigint`; this does not validate commitments, addresses, or chain state.
- `totalEpochs(schedule)`, `vestedEpochsAt(schedule, timestamp, cancelledAt?)`, and `vestedAmountAt(schedule, timestamp, cancelledAt?)` return `bigint`. Epoch 0 vests at `startTime + interval`. Optional `cancelledAt` caps vesting, even when querying a later time.
- `epochPayout(schedule, epochIndex)` uses zero-based indices. The last epoch receives the full integer remainder. When the deposit is smaller than the epoch count, the earlier payouts can be zero, matching the vault.
- `cancelRefund(schedule, cancelledAt)` returns `totalAmount - vestedAmount` in wei. It never refunds vested funds, even if unclaimed. Calculators throw `RangeError` for invalid inputs.
- `validateViewingKeyReceipt(value)` is a type guard for the frontend’s `anoma.stream/selective-disclosure-receipt/v1` JSON shape. It checks safe numeric IDs, a nonzero hex recipient, hex fields, a nonnegative decimal `payoutTbnb` with at most 18 decimal places, and a canonical UTC timestamp. It does **not** authenticate the receipt or prove a claim happened. Verify on-chain records independently before relying on a receipt.

MIT licensed.
