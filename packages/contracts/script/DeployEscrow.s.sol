// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {Escrow} from "../src/Escrow.sol";

/// @notice Deploy Escrow to Arc testnet (or any EVM chain).
/// @dev Reads from env:
///        USDC_ERC20_ADDRESS  - Arc USDC ERC-20 interface (0x3600...0000 on Arc)
///        SETTLER_PRIVATE_KEY - the gateway settlement key (also funds the deploy)
///      After running, copy the printed address into .env ESCROW_ADDRESS.
///
///      Example:
///        forge script script/DeployEscrow.s.sol \
///          --rpc-url $ARC_TESTNET_RPC_URL --broadcast
contract DeployEscrow is Script {
    function run() external returns (Escrow escrow) {
        address usdc = vm.envAddress("USDC_ERC20_ADDRESS");
        uint256 settlerPk = vm.envUint("SETTLER_PRIVATE_KEY");
        address settler = vm.addr(settlerPk);

        vm.startBroadcast(settlerPk);
        escrow = new Escrow(usdc, settler);
        vm.stopBroadcast();

        console2.log("Escrow deployed at:", address(escrow));
        console2.log("USDC (ERC-20):     ", usdc);
        console2.log("Settler:           ", settler);
    }
}
