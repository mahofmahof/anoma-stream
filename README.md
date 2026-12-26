# AnomaStream

**Shielded recurring payroll, private gifting, and AI-agent payment streams on BNB Smart Chain — integrated with AnomaPay shielded intent commitments.**

Built for the **BNB Chain Privacy Hackathon — AnomaPay Track ($10,000, "Onchain Privacy Made Easy")**.

---

## Judge Guide (60 seconds)

1. **0–15s · See the privacy tradeoff.** Open the [live demo](https://mahofmahof.github.io/anoma-stream/) and click **Run 15s Judge Demo**. Compare public payroll with a client-side shielded commitment, watch a replayed relayer claim fail, then see a 10-wei deposit settle as 3 paid + 3 still claimable + 4 refunded. No wallet required.
2. **15–40s · Try it yourself.** In **Shielded Stream Composer**, pick Payroll and load the intent into the simulator. Advance time to vest two epochs, claim one, then cancel. Claim the remaining vested epoch and inspect its viewing-key receipt.
3. **40–60s · Check the guarantees.** Open **Formal Verification & Deployment** for the vault invariants. Use the [TypeScript SDK](sdk/README.md) to reproduce the exact wei math locally.

The recipient is hidden **at stream creation**, not after claiming: the deposit and schedule are public throughout, and a claim reveals the recipient and commitment preimage in transaction calldata. The walkthrough and its receipts are local simulations, not on-chain proofs.

## Problem

Onchain recurring payments (contributor payroll, grants, and autonomous AI-agent compute metering) leak sensitive financial relationships the moment a stream is created:

- Public streaming vaults expose every recipient address, salary cadence, and org-wide payroll graph on-chain.
- Competitors, adversaries, and analytics scrapers can trivially map treasury outflows to individual contributors or AI agents.
- Conversely, opaque mixers break enterprise compliance and lack deterministic epoch vesting or safe cancellation guarantees.

## Solution & AnomaPay Integration

**AnomaStream** combines **AnomaPay shielded intent commitments** with a formally verified BNB Smart Chain escrow vault (`AnomaStreamVault.sol`):

1. **Client-Side Shielded Intent Generation**: Using the interactive AnomaStream Composer, a sender selects a stream mode (*Recurring Payroll*, *Private Gifting*, or *AI-Agent Metering*), generates a CSPRNG `secret` and AnomaPay `nullifierHash` salt, and derives:
   - `recipientHint = keccak256(abi.encodePacked(recipient))`
   - `commitment = keccak256(abi.encodePacked(secret, recipientHint, nullifierHash))`
   - An **AnomaApp SDK-compatible Shielded Intent JSON payload** ready for off-chain private handoff to the recipient.
2. **Zero On-Chain Recipient Storage**: `createShieldedStream(...)` stores the commitment and salt alongside public creator, deposit, schedule, and accounting fields. The recipient is not stored or emitted at creation time.
3. **Per-Epoch Selective-Disclosure Claims**: As each epoch vests, the recipient (or a gas-sponsoring relayer) calls `claimStreamEpoch(streamId, epochIndex, secret, recipientNullifier, recipient)` where `recipientNullifier = keccak256(streamId, epochIndex, secret)`.
   - The vault verifies the commitment preimage and consumes `recipientNullifier`, preventing double-claims. The frontend simulator generates an optional viewing-key receipt; the vault itself emits a claim event.
4. **Safe Unvested Cancellation**: `cancelStream(streamId)` refunds strictly the **unvested** balance to the creator (`totalAmount - vestedAmount`), guaranteeing that already-vested epochs remain protected and claimable by the recipient with zero dust loss.

---

## Privacy & Security Model

| Property | Enforcement Mechanism |
| :--- | :--- |
| **Recipient Hidden at Creation** | The vault stores `keccak256(secret, recipientHint, salt)` rather than the recipient; claims reveal the recipient. |
| **No Double-Claims** | Dual tracking via `epochClaimed[streamId][epochIndex]` and unique `usedNullifiers[keccak256(streamId, epochIndex, secret)]`. |
| **Relayer-Friendly Claims** | Any address can submit `claimStreamEpoch`, but funds always route strictly to the commitment-bound `recipient`. |
| **Solvency & Zero Dust** | Final epoch absorbs integer division remainder (`base + totalAmount % totalEpochs`); `claimed + refunded <= totalAmount` holds unconditionally. |
| **Reentrancy Protection** | Custom `nonReentrant` lock guard and Checks-Effects-Interactions pattern on all native BNB transfers. |

---

## Verification

### 1. Foundry Unit & Fuzz Tests (`contracts/test/AnomaStreamVault.t.sol`)

**14 / 14 PASS** (11 unit tests + 3 fuzz tests × 256 runs = 768 fuzz runs):

```bash
cd contracts
forge test -vv
```

- `testCreateShieldedStreamSuccess`
- `testCreateRevertsOnInvalidParams` (zero deposit, zero duration, zero interval, non-multiple duration, zero commitment/nullifier)
- `testCreateRevertsOnDuplicateStreamNullifier`
- `testClaimStreamEpochSuccess`
- `testClaimRevertsBeforeEpochUnlock`
- `testClaimRevertsOnDoubleClaim`
- `testClaimRevertsOnWrongSecretOrRecipient`
- `testClaimRevertsOnWrongEpochNullifier`
- `testCancelStreamBeforeStartRefundsFullAmount`
- `testCancelStreamMidwayRefundsOnlyUnvested`
- `testCancelRevertsForNonCreatorOrDoubleCancel`
- `testFuzzStreamFullClaimConservation` (256 runs)
- `testFuzzCancelSolvencyConservation` (256 runs)
- `testFuzzEpochNullifierUniqueness` (256 runs)

### 2. Lean 4 Formal Verification (`formal/AnomaStreamProof.lean`)

**7 / 7 Theorems Proved** with **0 `sorry`** and standard Lean axioms only (`[propext, Quot.sound]` / `[propext, Classical.choice, Quot.sound]`):

```bash
cd formal
lean AnomaStreamProof.lean
```

- `zero_duration_rejection`: Rejects any stream with `endTime <= startTime`.
- `zero_interval_rejection`: Rejects any stream with `interval == 0`.
- `zero_double_claim_per_epoch`: Any already-claimed epoch index returns `none` on re-claim.
- `monotonic_vesting_bound`: `t1 <= t2 -> vestedEpochs(t1) <= vestedEpochs(t2) <= totalEpochs`.
- `cancel_refund_safety`: `vestedAmount + refundAmount == totalAmount` and `refundAmount <= totalAmount`.
- `stream_solvency_conservation`: `claimedAmount + refundedAmount <= totalAmount`.
- `epoch_payout_sum_conservation`: Sum of all epoch payouts equals `totalAmount` exactly.

---

## Frontend & Local Development

The interactive React + Vite frontend lives in `app/` (configured with `base: '/anoma-stream/'` for GitHub Pages):

```bash
cd app
npm ci
npm test        # judge demo model tests
npm run dev     # local dev server
npm run build   # production build -> app/dist
```

## TypeScript SDK (`@anomastream/sdk`)

Exact `bigint` vesting, payouts, and cancellation refunds, plus viewing-key receipt shape validation. It has no runtime dependencies. See [`sdk/README.md`](sdk/README.md) for local packaging and use.

```ts
import { cancelRefund, epochPayout } from '@anomastream/sdk';

const schedule = { totalAmount: 10n, startTime: 100n, endTime: 130n, interval: 10n };
epochPayout(schedule, 2n);   // 4n wei: the final epoch gets the remainder
cancelRefund(schedule, 120n); // 4n wei: 6n stays vested
```

## BSC Testnet Deployment

Deployment metadata is centralized in `app/src/config.js`:

- **Network**: BNB Smart Chain Testnet (`chainId: 97`)
- **Contract**: `AnomaStreamVault` (`contracts/src/AnomaStreamVault.sol`)
- **Address and deploy transaction**: See `app/src/config.js` for configured metadata.

---

## Live BSC Testnet (Chain ID `97`) Deployment

| Step | Details | BscScan Testnet |
|---|---|---|
| **Contract** | `AnomaStreamVault` | [`0xf4487b4cCE194409f3f24c3AFFA4cdf90Ff5fD9b`](https://testnet.bscscan.com/address/0xf4487b4cCE194409f3f24c3AFFA4cdf90Ff5fD9b) |
| **Deploy TX** | Solidity `0.8.24` (`--optimize-runs 200`) | [`0x72dc05dc...87c16`](https://testnet.bscscan.com/tx/0x72dc05dc809f1599b3cbfdefb9489d0071a1a553f904471dd3807810c5c87c16) |
| **`createShieldedStream` TX** | `0.0004 tBNB`, 4 epochs × 1d, block `150785969` | [`0x6c298724...19a2`](https://testnet.bscscan.com/tx/0x6c298724407a648bb39e6c338a2acf27cdf31c2cb32dc79d0d24d487bc5c19a2) |

Full deployment metadata lives in [`deployments/bsc-testnet-97.json`](deployments/bsc-testnet-97.json).
