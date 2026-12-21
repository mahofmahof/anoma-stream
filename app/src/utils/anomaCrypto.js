import { ethers } from 'ethers';

export function randomBytes32Hex() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return ethers.hexlify(bytes);
}

export function isValidAddress(addr) {
  try {
    return ethers.isAddress(addr);
  } catch {
    return false;
  }
}

export function computeRecipientHint(recipient) {
  if (!isValidAddress(recipient)) return ethers.ZeroHash;
  return ethers.solidityPackedKeccak256(['address'], [ethers.getAddress(recipient)]);
}

export function computeCommitment(secret, recipient, salt) {
  if (!isValidAddress(recipient)) return ethers.ZeroHash;
  const recipientHint = computeRecipientHint(recipient);
  return ethers.solidityPackedKeccak256(
    ['bytes32', 'bytes32', 'bytes32'],
    [secret, recipientHint, salt]
  );
}

export function computeEpochNullifier(streamId, epochIndex, secret) {
  return ethers.solidityPackedKeccak256(
    ['uint256', 'uint256', 'bytes32'],
    [BigInt(streamId), BigInt(epochIndex), secret]
  );
}

export function computeViewingKeyHash(streamId, secret, commitment) {
  return ethers.solidityPackedKeccak256(
    ['string', 'uint256', 'bytes32', 'bytes32'],
    ['ANOMA_VIEW_KEY_V1', BigInt(streamId), secret, commitment]
  );
}

export function buildAnomaPayIntentPayload({
  mode,
  streamId,
  commitment,
  nullifierHash,
  totalAmountTbnb,
  startTime,
  endTime,
  interval,
  totalEpochs,
  chainId,
  vaultAddress,
}) {
  return {
    schema: 'anoma.app.sdk/shielded-intent/v1',
    protocol: 'AnomaPay',
    intentKind: `shielded-stream:${mode}`,
    privacyGuarantees: {
      onChainRecipientExposure: 'NONE (keccak256 commitment only)',
      payrollGraphLeakage: 'SHIELDED',
      doubleSpendProtection: 'per-epoch-unique-nullifier',
      complianceMode: 'selective-disclosure-viewing-key',
    },
    settlementTarget: {
      network: 'BNB Smart Chain Testnet',
      chainId,
      vaultContract: vaultAddress,
      asset: 'tBNB (native)',
    },
    resourceCommitment: {
      streamIdHint: streamId,
      commitment,
      nullifierAnchor: nullifierHash,
      totalDepositTbnb: String(totalAmountTbnb),
      schedule: {
        startTime,
        endTime,
        intervalSeconds: interval,
        totalEpochs,
      },
    },
    anomaResourceLogic: {
      kind: 'ERC-Native-Escrow-Stream',
      ephemeral: false,
      consumedNullifierRoot: nullifierHash,
      createdCommitment: commitment,
    },
  };
}

export function buildSelectiveDisclosureReceipt({
  streamId,
  epochIndex,
  recipient,
  payoutTbnb,
  epochNullifier,
  commitment,
  viewingKeyHash,
  claimedAt,
}) {
  return {
    schema: 'anoma.stream/selective-disclosure-receipt/v1',
    streamId,
    epochIndex,
    recipient,
    payoutTbnb,
    epochNullifier,
    streamCommitment: commitment,
    auditorViewingKeyHash: viewingKeyHash,
    claimedAtIso: new Date(claimedAt * 1000).toISOString(),
    proofStatement:
      'Recipient proved knowledge of (secret, recipientHint, salt) matching on-chain commitment and consumed a unique epoch nullifier without revealing other payroll recipients or off-chain stream metadata.',
  };
}

export function shortHex(hex, head = 10, tail = 8) {
  if (!hex || hex.length <= head + tail + 2) return hex || '';
  return `${hex.slice(0, head)}...${hex.slice(-tail)}`;
}
