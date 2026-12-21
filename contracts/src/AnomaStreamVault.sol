// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AnomaStreamVault
/// @notice Shielded recurring payroll, private gifting, and AI-agent payment streams on BNB Smart Chain
///         integrated with AnomaPay shielded intent commitments.
/// @dev On-chain storage holds only `keccak256(secret, recipientHint, salt)` commitments — never exposing
///      recipient identity or payroll graph until selective-disclosure epoch claim. Each epoch requires
///      a unique deterministic nullifier to prevent double-claims.
contract AnomaStreamVault {
    struct Stream {
        address creator;
        bytes32 commitment;
        bytes32 nullifierHash;
        uint128 totalAmount;
        uint128 claimedAmount;
        uint128 refundedAmount;
        uint64 startTime;
        uint64 endTime;
        uint64 interval;
        uint32 totalEpochs;
        uint32 claimedEpochs;
        bool cancelled;
        uint64 cancelledAt;
    }

    uint256 public nextStreamId;
    uint256 private _lockStatus = 1;

    mapping(uint256 => Stream) private _streams;
    mapping(uint256 => mapping(uint256 => bool)) public epochClaimed;
    mapping(bytes32 => bool) public usedNullifiers;
    mapping(bytes32 => bool) public usedStreamNullifiers;

    event ShieldedStreamCreated(
        uint256 indexed streamId,
        address indexed creator,
        bytes32 indexed commitment,
        bytes32 nullifierHash,
        uint256 totalAmount,
        uint64 startTime,
        uint64 endTime,
        uint64 interval,
        uint32 totalEpochs
    );

    event ShieldedEpochClaimed(
        uint256 indexed streamId,
        uint256 indexed epochIndex,
        bytes32 indexed recipientNullifier,
        address recipient,
        uint256 payout
    );

    event ShieldedStreamCancelled(
        uint256 indexed streamId,
        address indexed creator,
        uint256 refundAmount,
        uint256 vestedEpochs,
        uint64 cancelledAt
    );

    error ReentrancyGuardReentrantCall();
    error ZeroDeposit();
    error DepositTooLarge();
    error InvalidCommitment();
    error InvalidNullifier();
    error StreamNullifierAlreadyUsed();
    error InvalidTimeRange();
    error InvalidInterval();
    error DurationNotMultipleOfInterval();
    error TooManyEpochs();
    error StreamNotFound();
    error InvalidRecipient();
    error EpochOutOfBounds();
    error EpochAlreadyClaimed();
    error EpochNullifierAlreadyUsed();
    error EpochNotVested();
    error EpochCancelled();
    error InvalidCommitmentProof();
    error InvalidEpochNullifier();
    error Unauthorized();
    error StreamAlreadyCancelled();
    error NativeTransferFailed();

    modifier nonReentrant() {
        if (_lockStatus == 2) revert ReentrancyGuardReentrantCall();
        _lockStatus = 2;
        _;
        _lockStatus = 1;
    }

    /// @notice Compute the shielded stream commitment off-chain or on-chain.
    /// @param secret Secret preimage shared privately between creator and recipient via AnomaPay intent.
    /// @param recipient Intended recipient address (hashed into recipientHint, never stored on-chain).
    /// @param salt Stream-specific AnomaPay shielded intent nullifierHash used as commitment salt.
    function computeCommitment(
        bytes32 secret,
        address recipient,
        bytes32 salt
    ) public pure returns (bytes32) {
        bytes32 recipientHint = keccak256(abi.encodePacked(recipient));
        return keccak256(abi.encodePacked(secret, recipientHint, salt));
    }

    /// @notice Compute the unique per-epoch nullifier for selective-disclosure claims.
    function computeEpochNullifier(
        uint256 streamId,
        uint256 epochIndex,
        bytes32 secret
    ) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(streamId, epochIndex, secret));
    }

    /// @notice Create a new shielded payment stream funded with native BNB / tBNB.
    /// @param commitment Shielded commitment `keccak256(secret, recipientHint, nullifierHash)`.
    /// @param nullifierHash Unique AnomaPay shielded intent anchor / salt.
    /// @param startTime Unix timestamp when epoch 0 begins vesting.
    /// @param endTime Unix timestamp when the final epoch completes vesting.
    /// @param interval Duration of each epoch in seconds.
    function createShieldedStream(
        bytes32 commitment,
        bytes32 nullifierHash,
        uint64 startTime,
        uint64 endTime,
        uint64 interval
    ) external payable returns (uint256 streamId) {
        if (msg.value == 0) revert ZeroDeposit();
        if (msg.value > type(uint128).max) revert DepositTooLarge();
        if (commitment == bytes32(0)) revert InvalidCommitment();
        if (nullifierHash == bytes32(0)) revert InvalidNullifier();
        if (usedStreamNullifiers[nullifierHash]) revert StreamNullifierAlreadyUsed();
        if (endTime <= startTime) revert InvalidTimeRange();
        if (interval == 0) revert InvalidInterval();

        uint256 duration = uint256(endTime) - uint256(startTime);
        if (duration % uint256(interval) != 0) revert DurationNotMultipleOfInterval();

        uint256 epochs = duration / uint256(interval);
        if (epochs == 0 || epochs > type(uint32).max) revert TooManyEpochs();

        streamId = nextStreamId++;
        usedStreamNullifiers[nullifierHash] = true;

        _streams[streamId] = Stream({
            creator: msg.sender,
            commitment: commitment,
            nullifierHash: nullifierHash,
            totalAmount: uint128(msg.value),
            claimedAmount: 0,
            refundedAmount: 0,
            startTime: startTime,
            endTime: endTime,
            interval: interval,
            totalEpochs: uint32(epochs),
            claimedEpochs: 0,
            cancelled: false,
            cancelledAt: 0
        });

        emit ShieldedStreamCreated(
            streamId,
            msg.sender,
            commitment,
            nullifierHash,
            msg.value,
            startTime,
            endTime,
            interval,
            uint32(epochs)
        );
    }

    /// @notice Claim a single vested epoch using selective-disclosure proof of the shielded commitment.
    /// @param streamId Identifier of the shielded stream.
    /// @param epochIndex Zero-based epoch index to claim.
    /// @param secret Secret preimage matching the stream's shielded commitment.
    /// @param recipientNullifier Unique per-epoch nullifier `keccak256(streamId, epochIndex, secret)`.
    /// @param recipient Recipient address revealed at claim time to receive the epoch payout.
    function claimStreamEpoch(
        uint256 streamId,
        uint256 epochIndex,
        bytes32 secret,
        bytes32 recipientNullifier,
        address recipient
    ) external nonReentrant {
        Stream storage stream = _streams[streamId];
        if (stream.creator == address(0)) revert StreamNotFound();
        if (recipient == address(0)) revert InvalidRecipient();
        if (epochIndex >= stream.totalEpochs) revert EpochOutOfBounds();
        if (epochClaimed[streamId][epochIndex]) revert EpochAlreadyClaimed();
        if (recipientNullifier == bytes32(0)) revert InvalidEpochNullifier();
        if (usedNullifiers[recipientNullifier]) revert EpochNullifierAlreadyUsed();

        uint256 epochUnlockTime = uint256(stream.startTime) + (epochIndex + 1) * uint256(stream.interval);
        if (stream.cancelled) {
            if (epochUnlockTime > uint256(stream.cancelledAt)) revert EpochCancelled();
        } else {
            if (block.timestamp < epochUnlockTime) revert EpochNotVested();
        }

        bytes32 expectedCommitment = computeCommitment(secret, recipient, stream.nullifierHash);
        if (expectedCommitment != stream.commitment) revert InvalidCommitmentProof();

        bytes32 expectedNullifier = computeEpochNullifier(streamId, epochIndex, secret);
        if (recipientNullifier != expectedNullifier) revert InvalidEpochNullifier();

        uint256 payout = _epochPayout(stream.totalAmount, stream.totalEpochs, epochIndex);

        epochClaimed[streamId][epochIndex] = true;
        usedNullifiers[recipientNullifier] = true;
        stream.claimedAmount += uint128(payout);
        stream.claimedEpochs += 1;

        (bool ok, ) = payable(recipient).call{value: payout}("");
        if (!ok) revert NativeTransferFailed();

        emit ShieldedEpochClaimed(streamId, epochIndex, recipientNullifier, recipient, payout);
    }

    /// @notice Cancel an active stream, refunding only the unvested balance to the creator.
    ///         Already-vested epochs remain claimable by the shielded recipient.
    /// @param streamId Identifier of the stream to cancel.
    function cancelStream(uint256 streamId) external nonReentrant {
        Stream storage stream = _streams[streamId];
        if (stream.creator == address(0)) revert StreamNotFound();
        if (msg.sender != stream.creator) revert Unauthorized();
        if (stream.cancelled) revert StreamAlreadyCancelled();

        uint256 vestedEpochs = _vestedEpochsAt(stream, block.timestamp);
        uint256 vestedAmount = _vestedAmount(stream.totalAmount, stream.totalEpochs, vestedEpochs);
        uint256 refundAmount = uint256(stream.totalAmount) - vestedAmount;

        stream.cancelled = true;
        stream.cancelledAt = uint64(block.timestamp);
        stream.refundedAmount = uint128(refundAmount);

        if (refundAmount > 0) {
            (bool ok, ) = payable(stream.creator).call{value: refundAmount}("");
            if (!ok) revert NativeTransferFailed();
        }

        emit ShieldedStreamCancelled(streamId, stream.creator, refundAmount, vestedEpochs, uint64(block.timestamp));
    }

    /// @notice Fetch full stream metadata. Never contains recipient address.
    function getStream(uint256 streamId) external view returns (Stream memory) {
        Stream memory stream = _streams[streamId];
        if (stream.creator == address(0)) revert StreamNotFound();
        return stream;
    }

    /// @notice Returns the exact payout in wei for a given epoch index (final epoch includes any division remainder).
    function epochPayout(uint256 streamId, uint256 epochIndex) external view returns (uint256) {
        Stream memory stream = _streams[streamId];
        if (stream.creator == address(0)) revert StreamNotFound();
        if (epochIndex >= stream.totalEpochs) revert EpochOutOfBounds();
        return _epochPayout(stream.totalAmount, stream.totalEpochs, epochIndex);
    }

    /// @notice Returns the number of vested epochs for a stream at a given timestamp.
    function vestedEpochsAt(uint256 streamId, uint256 timestamp) external view returns (uint256) {
        Stream memory stream = _streams[streamId];
        if (stream.creator == address(0)) revert StreamNotFound();
        uint256 effectiveTime = stream.cancelled && timestamp > stream.cancelledAt ? stream.cancelledAt : timestamp;
        return _vestedEpochsAt(stream, effectiveTime);
    }

    function _vestedEpochsAt(Stream memory stream, uint256 timestamp) internal pure returns (uint256) {
        if (timestamp <= stream.startTime) return 0;
        if (timestamp >= stream.endTime) return stream.totalEpochs;
        return (timestamp - uint256(stream.startTime)) / uint256(stream.interval);
    }

    function _epochPayout(
        uint256 totalAmount,
        uint256 totalEpochs,
        uint256 epochIndex
    ) internal pure returns (uint256) {
        uint256 base = totalAmount / totalEpochs;
        if (epochIndex == totalEpochs - 1) {
            return base + (totalAmount % totalEpochs);
        }
        return base;
    }

    function _vestedAmount(
        uint256 totalAmount,
        uint256 totalEpochs,
        uint256 vestedEpochs
    ) internal pure returns (uint256) {
        if (vestedEpochs >= totalEpochs) return totalAmount;
        return vestedEpochs * (totalAmount / totalEpochs);
    }
}
