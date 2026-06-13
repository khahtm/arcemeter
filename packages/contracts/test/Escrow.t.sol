// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Escrow} from "../src/Escrow.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";

contract EscrowTest is Test {
    Escrow internal escrow;
    MockUSDC internal usdc;

    uint256 internal agentPk = 0xA11CE;
    address internal agent;
    address internal provider = address(0xBEEF);
    address internal settler = address(0x5E771E2);

    bytes32 internal toolId = keccak256(bytes("premium_search"));

    function setUp() public {
        agent = vm.addr(agentPk);
        usdc = new MockUSDC();
        escrow = new Escrow(address(usdc), settler);

        usdc.mint(agent, 1_000_000); // $1.00
        vm.prank(agent);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function _deposit(uint256 amount) internal {
        vm.prank(agent);
        escrow.deposit(amount);
    }

    function _sign(Escrow.Settlement memory s) internal view returns (bytes memory) {
        bytes32 digest = escrow.hashAuthorization(s);
        (uint8 v, bytes32 r, bytes32 ss) = vm.sign(agentPk, digest);
        return abi.encodePacked(r, ss, v);
    }

    function _settlement(uint256 amount, uint256 maxAmount, uint256 nonce, uint256 deadline)
        internal
        view
        returns (Escrow.Settlement memory s)
    {
        s = Escrow.Settlement({
            agent: agent,
            provider: provider,
            amount: amount,
            maxAmount: maxAmount,
            nonce: nonce,
            deadline: deadline,
            toolId: toolId,
            agentSignature: ""
        });
        s.agentSignature = _sign(s);
    }

    // --- deposit / withdraw ---

    function test_deposit_credits_balance() public {
        _deposit(500_000);
        assertEq(escrow.balanceOf(agent), 500_000);
        assertEq(usdc.balanceOf(address(escrow)), 500_000);
    }

    function test_withdraw_returns_funds() public {
        _deposit(500_000);
        vm.prank(agent);
        escrow.withdraw(200_000);
        assertEq(escrow.balanceOf(agent), 300_000);
        assertEq(usdc.balanceOf(agent), 700_000); // 500k left + 200k back
    }

    function test_withdraw_more_than_balance_reverts() public {
        _deposit(100_000);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Escrow.InsufficientEscrow.selector, agent));
        escrow.withdraw(100_001);
    }

    // --- settle happy path ---

    function test_settle_valid_pays_provider_and_debits_agent() public {
        _deposit(500_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(1_000, 1_000, 1, block.timestamp + 1 hours);

        vm.prank(settler);
        escrow.settle(batch);

        assertEq(escrow.balanceOf(agent), 499_000);
        assertEq(usdc.balanceOf(provider), 1_000);
        assertTrue(escrow.usedNonce(agent, 1));
    }

    function test_settle_batch_of_many_nets_to_one_tx() public {
        _deposit(500_000);
        uint256 n = 50;
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](n);
        for (uint256 i = 0; i < n; i++) {
            batch[i] = _settlement(1_000, 1_000, i + 1, block.timestamp + 1 hours);
        }
        vm.prank(settler);
        escrow.settle(batch);
        assertEq(usdc.balanceOf(provider), 50_000); // 50 * $0.001
        assertEq(escrow.balanceOf(agent), 450_000);
    }

    function test_settle_actual_below_max_charges_actual() public {
        _deposit(500_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(600, 1_000, 7, block.timestamp + 1 hours); // signed max 1000, charge 600
        vm.prank(settler);
        escrow.settle(batch);
        assertEq(usdc.balanceOf(provider), 600);
    }

    // --- settle rejections ---

    function test_settle_only_settler() public {
        _deposit(500_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(1_000, 1_000, 1, block.timestamp + 1 hours);
        vm.expectRevert(Escrow.NotSettler.selector);
        escrow.settle(batch); // default caller, not settler
    }

    function test_settle_replay_same_nonce_reverts() public {
        _deposit(500_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(1_000, 1_000, 9, block.timestamp + 1 hours);
        vm.prank(settler);
        escrow.settle(batch);

        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(Escrow.NonceUsed.selector, agent, 9));
        escrow.settle(batch);
    }

    function test_settle_expired_deadline_reverts() public {
        _deposit(500_000);
        vm.warp(1_000_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(1_000, 1_000, 3, block.timestamp - 1);
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(Escrow.DeadlinePassed.selector, 3));
        escrow.settle(batch);
    }

    function test_settle_amount_over_max_reverts() public {
        _deposit(500_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        // sign over maxAmount=1000 but try to charge 2000
        batch[0] = _settlement(2_000, 1_000, 4, block.timestamp + 1 hours);
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(Escrow.AmountExceedsMax.selector, 4));
        escrow.settle(batch);
    }

    function test_settle_wrong_signer_reverts() public {
        _deposit(500_000);
        Escrow.Settlement memory s = _settlement(1_000, 1_000, 5, block.timestamp + 1 hours);
        // resign with a different key -> recovered signer != agent
        bytes32 digest = escrow.hashAuthorization(s);
        (uint8 v, bytes32 r, bytes32 ss) = vm.sign(0xB0B, digest);
        s.agentSignature = abi.encodePacked(r, ss, v);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = s;
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(Escrow.BadSignature.selector, 5));
        escrow.settle(batch);
    }

    function test_settle_insufficient_escrow_reverts() public {
        _deposit(500); // only $0.0005
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(1_000, 1_000, 6, block.timestamp + 1 hours);
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(Escrow.InsufficientEscrow.selector, agent));
        escrow.settle(batch);
    }

    // --- fuzz ---

    function testFuzz_settle_amount_within_max(uint96 maxAmount, uint96 amount, uint64 nonce) public {
        maxAmount = uint96(bound(maxAmount, 1, 1_000_000));
        amount = uint96(bound(amount, 0, maxAmount));
        usdc.mint(agent, 1_000_000);
        _deposit(1_000_000);

        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(amount, maxAmount, nonce, block.timestamp + 1 hours);
        vm.prank(settler);
        escrow.settle(batch);
        assertEq(usdc.balanceOf(provider), amount);
        assertTrue(escrow.usedNonce(agent, nonce));
    }

    function testFuzz_replay_always_reverts(uint64 nonce) public {
        _deposit(500_000);
        Escrow.Settlement[] memory batch = new Escrow.Settlement[](1);
        batch[0] = _settlement(1_000, 1_000, nonce, block.timestamp + 1 hours);
        vm.prank(settler);
        escrow.settle(batch);
        vm.prank(settler);
        vm.expectRevert(abi.encodeWithSelector(Escrow.NonceUsed.selector, agent, nonce));
        escrow.settle(batch);
    }
}
