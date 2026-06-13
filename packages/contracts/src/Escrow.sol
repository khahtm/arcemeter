// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "./interfaces/IERC20.sol";

/// @title ArcMeter Escrow
/// @notice Holds prepaid USDC for agents and releases it to providers only against
///         EIP-712 CallAuthorizations signed by the agent. On-chain activity happens at
///         exactly two moments: deposit, and net settlement of a batch of off-chain calls.
/// @dev Uses the USDC ERC-20 interface (6 decimals) — NOT the native 18-decimal interface.
///      Mixing the two would mismatch every amount by 10^12.
contract Escrow {
    // --- EIP-712 ---
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant CALL_AUTHORIZATION_TYPEHASH = keccak256(
        "CallAuthorization(address agent,address provider,bytes32 toolId,uint256 maxAmount,uint256 nonce,uint256 deadline)"
    );
    bytes32 private constant NAME_HASH = keccak256(bytes("ArcMeter"));
    bytes32 private constant VERSION_HASH = keccak256(bytes("1"));

    uint256 private immutable INITIAL_CHAIN_ID;
    bytes32 private immutable INITIAL_DOMAIN_SEPARATOR;

    // --- State ---
    IERC20 public immutable usdc;
    address public immutable settler; // gateway settlement key

    mapping(address => uint256) public balanceOf; // agent -> escrowed USDC (6 dec)
    mapping(address => mapping(uint256 => bool)) public usedNonce; // agent -> nonce -> used

    uint256 private _reentrancyLock = 1;

    /// @dev A net-settlement item: actual `amount` released, plus the signed authorization
    ///      fields needed to reconstruct and verify the agent's EIP-712 signature.
    ///      `maxAmount` is the signed ceiling; `amount` is what the gateway actually charges.
    struct Settlement {
        address agent;
        address provider;
        uint256 amount; // actual charge, <= maxAmount
        uint256 maxAmount; // signed ceiling
        uint256 nonce;
        uint256 deadline;
        bytes32 toolId;
        bytes agentSignature;
    }

    // --- Events ---
    event Deposit(address indexed agent, uint256 amount);
    event Withdraw(address indexed agent, uint256 amount);
    event Settled(address indexed agent, address indexed provider, uint256 amount, uint256 nonce);

    // --- Errors ---
    error NotSettler();
    error TransferFailed();
    error Reentrancy();
    error DeadlinePassed(uint256 nonce);
    error NonceUsed(address agent, uint256 nonce);
    error AmountExceedsMax(uint256 nonce);
    error InsufficientEscrow(address agent);
    error BadSignature(uint256 nonce);
    error ZeroAddress();

    modifier nonReentrant() {
        if (_reentrancyLock != 1) revert Reentrancy();
        _reentrancyLock = 2;
        _;
        _reentrancyLock = 1;
    }

    constructor(address _usdc, address _settler) {
        if (_usdc == address(0) || _settler == address(0)) revert ZeroAddress();
        usdc = IERC20(_usdc);
        settler = _settler;
        INITIAL_CHAIN_ID = block.chainid;
        INITIAL_DOMAIN_SEPARATOR = _computeDomainSeparator();
    }

    // --- Agent-facing ---

    /// @notice Deposit USDC into escrow. Caller must `approve` this contract first.
    function deposit(uint256 amount) external nonReentrant {
        if (!usdc.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        balanceOf[msg.sender] += amount;
        emit Deposit(msg.sender, amount);
    }

    /// @notice Withdraw unused escrow. v1: no on-chain lien on authorized-but-unsettled
    ///         funds (off-chain accounting per design). See v2 payment-channel path.
    function withdraw(uint256 amount) external nonReentrant {
        uint256 bal = balanceOf[msg.sender];
        if (amount > bal) revert InsufficientEscrow(msg.sender);
        balanceOf[msg.sender] = bal - amount; // effects before interaction
        if (!usdc.transfer(msg.sender, amount)) revert TransferFailed();
        emit Withdraw(msg.sender, amount);
    }

    // --- Settlement (settler only) ---

    /// @notice Net-settle a batch of off-chain calls. Verifies each agent signature,
    ///         marks the nonce, debits the agent, and pays the provider.
    /// @dev Per-item checks-effects-interactions; reentrancy-guarded for the whole batch.
    function settle(Settlement[] calldata batch) external nonReentrant {
        if (msg.sender != settler) revert NotSettler();

        for (uint256 i = 0; i < batch.length; i++) {
            Settlement calldata s = batch[i];

            if (block.timestamp > s.deadline) revert DeadlinePassed(s.nonce);
            if (usedNonce[s.agent][s.nonce]) revert NonceUsed(s.agent, s.nonce);
            if (s.amount > s.maxAmount) revert AmountExceedsMax(s.nonce);
            if (s.amount > balanceOf[s.agent]) revert InsufficientEscrow(s.agent);

            bytes32 digest = _hashAuthorization(s);
            if (_recover(digest, s.agentSignature) != s.agent) revert BadSignature(s.nonce);

            // effects
            usedNonce[s.agent][s.nonce] = true;
            balanceOf[s.agent] -= s.amount;

            // interaction
            if (!usdc.transfer(s.provider, s.amount)) revert TransferFailed();
            emit Settled(s.agent, s.provider, s.amount, s.nonce);
        }
    }

    // --- Views ---

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return block.chainid == INITIAL_CHAIN_ID ? INITIAL_DOMAIN_SEPARATOR : _computeDomainSeparator();
    }

    /// @notice The EIP-712 digest a settlement item must be signed over (for off-chain tooling/tests).
    function hashAuthorization(Settlement calldata s) external view returns (bytes32) {
        return _hashAuthorization(s);
    }

    // --- Internal ---

    function _computeDomainSeparator() private view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    function _hashAuthorization(Settlement calldata s) private view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                CALL_AUTHORIZATION_TYPEHASH, s.agent, s.provider, s.toolId, s.maxAmount, s.nonce, s.deadline
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    /// @dev Standard 65-byte (r,s,v) ECDSA recovery with EIP-2 low-s enforcement.
    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        // Reject malleable high-s per EIP-2.
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return address(0);
        }
        if (v != 27 && v != 28) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
