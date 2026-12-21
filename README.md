# AnomaStream

**Shielded recurring payroll, private gifting, and AI-agent payment streams on BNB Smart Chain — integrated with AnomaPay shielded intent commitments.**

Built for the **BNB Chain Privacy Hackathon — AnomaPay Track ($10,000, "Onchain Privacy Made Easy")**.

---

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
2. **Zero On-Chain Recipient Storage**: `createShieldedStream(...)` stores only `(commitment, nullifierHash, totalAmount, startTime, endTime, interval)` on BNB Smart Chain. No recipient address is ever written to storage or emitted at creation time.
3. **Per-Epoch Selective-Disclosure Claims**: As each epoch vests, the recipient (or a gas-sponsoring relayer) calls `claimStreamEpoch(streamId, epochIndex, secret, recipientNullifier, recipient)` where `recipientNullifier = keccak256(streamId, epochIndex, secret)`.
   - The vault verifies the commitment preimage and consumes `recipientNullifier`, preventing any double-claim while generating a selective-disclosure viewing-key receipt for optional tax/compliance auditing.
4. **Safe Unvested Cancellation**: `cancelStream(streamId)` refunds strictly the **unvested** balance to the creator (`totalAmount - vestedAmount`), guaranteeing that already-vested epochs remain protected and claimable by the recipient with zero dust loss.

---

## Privacy & Security Model

| Property | Enforcement Mechanism |
| :--- | :--- |
| **Hidden Payroll Graph** | On-chain storage holds only `keccak256(secret, recipientHint, salt)`; recipient is never stored in `Stream`. |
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
npm install
npm run dev     # local dev server
npm run build   # production build -> app/dist
```

## BSC Testnet Deployment

Deployment metadata is centralized in `app/src/config.js`:

- **Network**: BNB Smart Chain Testnet (`chainId: 97`)
- **Contract**: `AnomaStreamVault` (`contracts/src/AnomaStreamVault.sol`)
- **Address**: Pending live broadcast (configured in `app/src/config.js`)
- **Deploy TX**: Pending live broadcast (configured in `app/src/config.js`)
