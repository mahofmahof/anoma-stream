import { computeCommitment, computeEpochNullifier, randomBytes32Hex } from './anomaCrypto.js';

// Tiny amounts make the indivisible-wei remainder visible without rounding.
const RECIPIENT = '0x000000000000000000000000000000000000a11c';
const DEPOSIT = 10n;
const EPOCHS = 3;
const VESTED = 2;

export function createJudgeDemo() {
  const preimage = randomBytes32Hex();
  const commitment = computeCommitment(preimage, RECIPIENT, randomBytes32Hex());
  const claimedEpochs = new Set();
  const usedNullifiers = new Set();
  const payout = (index) => DEPOSIT / BigInt(EPOCHS) +
    (index === EPOCHS - 1 ? DEPOSIT % BigInt(EPOCHS) : 0n);

  function relayerClaim(index) {
    const nullifier = computeEpochNullifier(0, index, preimage);
    const epochSpent = claimedEpochs.has(index);
    const nullifierSpent = usedNullifiers.has(nullifier);
    if (epochSpent || nullifierSpent || index >= VESTED) {
      return { accepted: false, epochSpent, nullifierSpent, paid: 0n };
    }
    claimedEpochs.add(index);
    usedNullifiers.add(nullifier);
    return { accepted: true, epochSpent, nullifierSpent, paid: payout(index) };
  }

  const firstClaim = relayerClaim(0);
  const replay = relayerClaim(0);
  const vested = payout(0) + payout(1);
  return {
    recipient: RECIPIENT,
    deposit: DEPOSIT,
    commitment,
    firstClaim,
    replay,
    paid: firstClaim.paid + replay.paid,
    claimable: vested - firstClaim.paid - replay.paid,
    refunded: DEPOSIT - vested,
    finalPayout: payout(EPOCHS - 1),
    remainder: DEPOSIT % BigInt(EPOCHS),
  };
}
