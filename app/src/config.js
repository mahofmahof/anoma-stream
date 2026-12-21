// BSC Testnet deployment configuration for AnomaStreamVault.
// Update `contractAddress`, `deployTxHash`, and `deployed` after deploying to BSC Testnet.

export const DEPLOYMENT_CONFIG = {
  networkName: 'BNB Smart Chain Testnet',
  chainId: 97,
  chainIdHex: '0x61',
  currencySymbol: 'tBNB',
  rpcUrl: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  explorerBaseUrl: 'https://testnet.bscscan.com',
  contractName: 'AnomaStreamVault',
  contractAddress: '0x12b1ec9426239a86A5675e93389263E2D935d6dD',
  deployTxHash: '0xf32471e8198c000510639596a2d4add48ae4d8f32e9ee373904d89552bc931ba',
  liveStreamTxHash: '0x6fb2434e34b2a363c8290f6e065fe624392bd786fbb0161be6963c36c04f0927',
  deployed: true,
  anomaPayTrack: 'AnomaPay Track — Onchain Privacy Made Easy ($10,000)',
};

export const ANOMA_STREAM_VAULT_ABI = [
  'function createShieldedStream(bytes32 commitment, bytes32 nullifierHash, uint64 startTime, uint64 endTime, uint64 interval) external payable returns (uint256 streamId)',
  'function claimStreamEpoch(uint256 streamId, uint256 epochIndex, bytes32 secret, bytes32 recipientNullifier, address recipient) external',
  'function cancelStream(uint256 streamId) external',
  'function getStream(uint256 streamId) external view returns (tuple(address creator, bytes32 commitment, bytes32 nullifierHash, uint128 totalAmount, uint128 claimedAmount, uint128 refundedAmount, uint64 startTime, uint64 endTime, uint64 interval, uint32 totalEpochs, uint32 claimedEpochs, bool cancelled, uint64 cancelledAt))',
  'function computeCommitment(bytes32 secret, address recipient, bytes32 salt) external pure returns (bytes32)',
  'function computeEpochNullifier(uint256 streamId, uint256 epochIndex, bytes32 secret) external pure returns (bytes32)',
  'function epochPayout(uint256 streamId, uint256 epochIndex) external view returns (uint256)',
  'function vestedEpochsAt(uint256 streamId, uint256 timestamp) external view returns (uint256)',
  'event ShieldedStreamCreated(uint256 indexed streamId, address indexed creator, bytes32 indexed commitment, bytes32 nullifierHash, uint256 totalAmount, uint64 startTime, uint64 endTime, uint64 interval, uint32 totalEpochs)',
  'event ShieldedEpochClaimed(uint256 indexed streamId, uint256 indexed epochIndex, bytes32 indexed recipientNullifier, address recipient, uint256 payout)',
  'event ShieldedStreamCancelled(uint256 indexed streamId, address indexed creator, uint256 refundAmount, uint256 vestedEpochs, uint64 cancelledAt)',
];
