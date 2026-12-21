// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AnomaStreamVault} from "../src/AnomaStreamVault.sol";
import {TestBase} from "./TestBase.sol";

contract AnomaStreamVaultTest is TestBase {
    AnomaStreamVault internal vault;

    address internal creator = address(0xA11CE);
    address internal recipient = address(0xB0B);
    address internal attacker = address(0xBAD);

    bytes32 internal constant SECRET = keccak256("anoma-shielded-secret-v1");
    bytes32 internal constant STREAM_SALT = keccak256("anoma-intent-nullifier-001");

    function setUp() public {
        vault = new AnomaStreamVault();
        vm.deal(creator, 100 ether);
        vm.deal(attacker, 10 ether);
        vm.warp(1_700_000_000);
    }

    function _createDefaultStream() internal returns (uint256 streamId) {
        bytes32 commitment = vault.computeCommitment(SECRET, recipient, STREAM_SALT);
        uint64 start = uint64(block.timestamp);
        uint64 interval = 1 days;
        uint64 end = start + 4 * interval;

        vm.prank(creator);
        streamId = vault.createShieldedStream{value: 4 ether}(
            commitment,
            STREAM_SALT,
            start,
            end,
            interval
        );
    }

    function testCreateShieldedStreamSuccess() public {
        uint256 streamId = _createDefaultStream();
        AnomaStreamVault.Stream memory s = vault.getStream(streamId);

        assertEq(s.creator, creator, "creator mismatch");
        assertEq(s.commitment, vault.computeCommitment(SECRET, recipient, STREAM_SALT), "commitment mismatch");
        assertEq(s.nullifierHash, STREAM_SALT, "nullifierHash mismatch");
        assertEq(uint256(s.totalAmount), 4 ether, "totalAmount mismatch");
        assertEq(uint256(s.totalEpochs), 4, "totalEpochs mismatch");
        assertEq(uint256(s.claimedAmount), 0, "claimedAmount should be 0");
        assertFalse(s.cancelled, "should not be cancelled");
    }

    function testCreateRevertsOnInvalidParams() public {
        bytes32 commitment = vault.computeCommitment(SECRET, recipient, STREAM_SALT);
        uint64 start = uint64(block.timestamp);

        vm.startPrank(creator);

        // Zero deposit
        vm.expectRevert(AnomaStreamVault.ZeroDeposit.selector);
        vault.createShieldedStream{value: 0}(commitment, STREAM_SALT, start, start + 100, 100);

        // Zero duration (end == start)
        vm.expectRevert(AnomaStreamVault.InvalidTimeRange.selector);
        vault.createShieldedStream{value: 1 ether}(commitment, STREAM_SALT, start, start, 100);

        // Zero interval
        vm.expectRevert(AnomaStreamVault.InvalidInterval.selector);
        vault.createShieldedStream{value: 1 ether}(commitment, STREAM_SALT, start, start + 100, 0);

        // Non-multiple duration
        vm.expectRevert(AnomaStreamVault.DurationNotMultipleOfInterval.selector);
        vault.createShieldedStream{value: 1 ether}(commitment, STREAM_SALT, start, start + 150, 100);

        // Zero commitment
        vm.expectRevert(AnomaStreamVault.InvalidCommitment.selector);
        vault.createShieldedStream{value: 1 ether}(bytes32(0), STREAM_SALT, start, start + 100, 100);

        // Zero nullifierHash
        vm.expectRevert(AnomaStreamVault.InvalidNullifier.selector);
        vault.createShieldedStream{value: 1 ether}(commitment, bytes32(0), start, start + 100, 100);

        vm.stopPrank();
    }

    function testCreateRevertsOnDuplicateStreamNullifier() public {
        _createDefaultStream();

        bytes32 commitment = vault.computeCommitment(SECRET, recipient, STREAM_SALT);
        uint64 start = uint64(block.timestamp);

        vm.prank(creator);
        vm.expectRevert(AnomaStreamVault.StreamNullifierAlreadyUsed.selector);
        vault.createShieldedStream{value: 1 ether}(commitment, STREAM_SALT, start, start + 1 days, 1 days);
    }

    function testClaimStreamEpochSuccess() public {
        uint256 streamId = _createDefaultStream();
        uint256 balBefore = recipient.balance;

        vm.warp(block.timestamp + 1 days);
        bytes32 epochNullifier = vault.computeEpochNullifier(streamId, 0, SECRET);

        // Relayer or recipient can submit claim; funds always go to verified commitment recipient
        vm.prank(attacker);
        vault.claimStreamEpoch(streamId, 0, SECRET, epochNullifier, recipient);

        assertEq(recipient.balance - balBefore, 1 ether, "recipient payout mismatch");
        assertTrue(vault.epochClaimed(streamId, 0), "epoch 0 should be marked claimed");
        assertTrue(vault.usedNullifiers(epochNullifier), "nullifier should be spent");

        AnomaStreamVault.Stream memory s = vault.getStream(streamId);
        assertEq(uint256(s.claimedAmount), 1 ether, "claimedAmount mismatch");
        assertEq(uint256(s.claimedEpochs), 1, "claimedEpochs mismatch");
    }

    function testClaimRevertsBeforeEpochUnlock() public {
        uint256 streamId = _createDefaultStream();
        bytes32 epochNullifier = vault.computeEpochNullifier(streamId, 0, SECRET);

        vm.warp(block.timestamp + 1 days - 1);
        vm.expectRevert(AnomaStreamVault.EpochNotVested.selector);
        vault.claimStreamEpoch(streamId, 0, SECRET, epochNullifier, recipient);
    }

    function testClaimRevertsOnDoubleClaim() public {
        uint256 streamId = _createDefaultStream();
        vm.warp(block.timestamp + 1 days);
        bytes32 epochNullifier = vault.computeEpochNullifier(streamId, 0, SECRET);

        vault.claimStreamEpoch(streamId, 0, SECRET, epochNullifier, recipient);

        vm.expectRevert(AnomaStreamVault.EpochAlreadyClaimed.selector);
        vault.claimStreamEpoch(streamId, 0, SECRET, epochNullifier, recipient);
    }

    function testClaimRevertsOnWrongSecretOrRecipient() public {
        uint256 streamId = _createDefaultStream();
        vm.warp(block.timestamp + 1 days);

        // Wrong recipient (attacker tries to hijack with valid secret)
        bytes32 epochNullifier = vault.computeEpochNullifier(streamId, 0, SECRET);
        vm.expectRevert(AnomaStreamVault.InvalidCommitmentProof.selector);
        vault.claimStreamEpoch(streamId, 0, SECRET, epochNullifier, attacker);

        // Wrong secret
        bytes32 wrongSecret = keccak256("wrong-secret");
        bytes32 wrongNullifier = vault.computeEpochNullifier(streamId, 0, wrongSecret);
        vm.expectRevert(AnomaStreamVault.InvalidCommitmentProof.selector);
        vault.claimStreamEpoch(streamId, 0, wrongSecret, wrongNullifier, recipient);
    }

    function testClaimRevertsOnWrongEpochNullifier() public {
        uint256 streamId = _createDefaultStream();
        vm.warp(block.timestamp + 1 days);

        bytes32 bogusNullifier = keccak256("bogus");
        vm.expectRevert(AnomaStreamVault.InvalidEpochNullifier.selector);
        vault.claimStreamEpoch(streamId, 0, SECRET, bogusNullifier, recipient);
    }

    function testCancelStreamBeforeStartRefundsFullAmount() public {
        bytes32 commitment = vault.computeCommitment(SECRET, recipient, STREAM_SALT);
        uint64 start = uint64(block.timestamp + 1 hours);
        uint64 end = start + 3 days;

        vm.prank(creator);
        uint256 streamId = vault.createShieldedStream{value: 3 ether}(
            commitment,
            STREAM_SALT,
            start,
            end,
            1 days
        );

        uint256 creatorBalBefore = creator.balance;
        vm.prank(creator);
        vault.cancelStream(streamId);

        assertEq(creator.balance - creatorBalBefore, 3 ether, "full refund expected");
        AnomaStreamVault.Stream memory s = vault.getStream(streamId);
        assertTrue(s.cancelled, "stream should be cancelled");
        assertEq(uint256(s.refundedAmount), 3 ether, "refundedAmount mismatch");

        // Even after original end time, recipient cannot claim cancelled epochs
        vm.warp(end + 1);
        bytes32 n0 = vault.computeEpochNullifier(streamId, 0, SECRET);
        vm.expectRevert(AnomaStreamVault.EpochCancelled.selector);
        vault.claimStreamEpoch(streamId, 0, SECRET, n0, recipient);
    }

    function testCancelStreamMidwayRefundsOnlyUnvested() public {
        uint256 streamId = _createDefaultStream();

        // Advance 2.5 days -> 2 epochs vested (2 ether), 2 unvested (2 ether)
        vm.warp(block.timestamp + 2 days + 12 hours);

        uint256 creatorBalBefore = creator.balance;
        vm.prank(creator);
        vault.cancelStream(streamId);

        assertEq(creator.balance - creatorBalBefore, 2 ether, "only unvested balance refunded");

        // Recipient can still claim vested epochs 0 and 1
        uint256 recipientBalBefore = recipient.balance;
        vault.claimStreamEpoch(streamId, 0, SECRET, vault.computeEpochNullifier(streamId, 0, SECRET), recipient);
        vault.claimStreamEpoch(streamId, 1, SECRET, vault.computeEpochNullifier(streamId, 1, SECRET), recipient);
        assertEq(recipient.balance - recipientBalBefore, 2 ether, "vested epochs should be claimable");

        // Epoch 2 was unvested at cancel time -> reverts
        bytes32 n2 = vault.computeEpochNullifier(streamId, 2, SECRET);
        vm.expectRevert(AnomaStreamVault.EpochCancelled.selector);
        vault.claimStreamEpoch(streamId, 2, SECRET, n2, recipient);

        assertEq(address(vault).balance, 0, "vault should be completely solvent and settled");
    }

    function testCancelRevertsForNonCreatorOrDoubleCancel() public {
        uint256 streamId = _createDefaultStream();

        vm.prank(attacker);
        vm.expectRevert(AnomaStreamVault.Unauthorized.selector);
        vault.cancelStream(streamId);

        vm.prank(creator);
        vault.cancelStream(streamId);

        vm.prank(creator);
        vm.expectRevert(AnomaStreamVault.StreamAlreadyCancelled.selector);
        vault.cancelStream(streamId);
    }

    function testFuzzStreamFullClaimConservation(
        uint96 rawAmount,
        uint8 rawEpochs,
        uint32 rawInterval
    ) public {
        uint256 amount = bound(rawAmount, 1, 50 ether);
        uint256 epochs = bound(rawEpochs, 1, 24);
        uint64 interval = uint64(bound(rawInterval, 60, 7 days));

        bytes32 salt = keccak256(abi.encodePacked("fuzz-full", amount, epochs, interval));
        bytes32 commitment = vault.computeCommitment(SECRET, recipient, salt);
        uint64 start = uint64(block.timestamp);
        uint64 end = start + uint64(epochs) * interval;

        vm.deal(creator, amount);
        vm.prank(creator);
        uint256 streamId = vault.createShieldedStream{value: amount}(commitment, salt, start, end, interval);

        vm.warp(end);
        uint256 balBefore = recipient.balance;
        for (uint256 i = 0; i < epochs; i++) {
            bytes32 nul = vault.computeEpochNullifier(streamId, i, SECRET);
            vault.claimStreamEpoch(streamId, i, SECRET, nul, recipient);
        }

        AnomaStreamVault.Stream memory s = vault.getStream(streamId);
        assertEq(recipient.balance - balBefore, amount, "sum of epochs must equal deposit");
        assertEq(uint256(s.claimedAmount), amount, "claimedAmount must equal deposit");
        assertEq(uint256(s.claimedAmount) + uint256(s.refundedAmount), uint256(s.totalAmount), "conservation");
    }

    function testFuzzCancelSolvencyConservation(
        uint96 rawAmount,
        uint8 rawEpochs,
        uint32 rawInterval,
        uint32 rawCancelOffset
    ) public {
        uint256 amount = bound(rawAmount, 1, 50 ether);
        uint256 epochs = bound(rawEpochs, 1, 16);
        uint64 interval = uint64(bound(rawInterval, 60, 1 days));
        uint256 duration = epochs * uint256(interval);
        uint256 cancelOffset = bound(rawCancelOffset, 0, duration + interval);

        bytes32 salt = keccak256(abi.encodePacked("fuzz-cancel", amount, epochs, interval, cancelOffset));
        bytes32 commitment = vault.computeCommitment(SECRET, recipient, salt);
        uint64 start = uint64(block.timestamp);
        uint64 end = start + uint64(duration);

        vm.deal(creator, amount);
        vm.prank(creator);
        uint256 streamId = vault.createShieldedStream{value: amount}(commitment, salt, start, end, interval);

        vm.warp(uint256(start) + cancelOffset);
        uint256 vested = vault.vestedEpochsAt(streamId, block.timestamp);

        vm.prank(creator);
        vault.cancelStream(streamId);

        for (uint256 i = 0; i < vested; i++) {
            bytes32 nul = vault.computeEpochNullifier(streamId, i, SECRET);
            vault.claimStreamEpoch(streamId, i, SECRET, nul, recipient);
        }

        AnomaStreamVault.Stream memory s = vault.getStream(streamId);
        assertLe(
            uint256(s.claimedAmount) + uint256(s.refundedAmount),
            uint256(s.totalAmount),
            "solvency violated"
        );
        assertEq(
            uint256(s.claimedAmount) + uint256(s.refundedAmount),
            uint256(s.totalAmount),
            "exact conservation violated"
        );
    }

    function testFuzzEpochNullifierUniqueness(
        uint256 streamId,
        uint256 epochA,
        uint256 epochB,
        bytes32 secret
    ) public {
        vm.assume(epochA != epochB);
        bytes32 nulA = vault.computeEpochNullifier(streamId, epochA, secret);
        bytes32 nulB = vault.computeEpochNullifier(streamId, epochB, secret);
        assertTrue(nulA != nulB, "distinct epochs must yield distinct nullifiers");
    }
}
