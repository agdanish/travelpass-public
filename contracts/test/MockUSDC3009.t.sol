// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {MockUSDC3009} from "../src/mocks/MockUSDC3009.sol";

contract MockUSDC3009Test is Test {
    MockUSDC3009 internal usdc;
    uint256 internal payerPk = 0x1234;
    address internal payer;
    address internal payee = makeAddr("payee");
    address internal relayer = makeAddr("relayer");

    event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce);

    function setUp() public {
        payer = vm.addr(payerPk);
        usdc = new MockUSDC3009();
        usdc.mint(payer, 10_000_000);
        vm.warp(1_800_000_000);
    }

    function _digest(address from, address to, uint256 value, uint256 va, uint256 vb, bytes32 nonce)
        internal
        view
        returns (bytes32)
    {
        bytes32 structHash =
            keccak256(abi.encode(usdc.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(), from, to, value, va, vb, nonce));
        return keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash));
    }

    function test_metadata() public view {
        assertEq(usdc.decimals(), 6);
        assertEq(usdc.version(), "2");
        assertEq(usdc.name(), "USDC");
    }

    function test_transferWithAuthorization_bytesSignature() public {
        bytes32 nonce = keccak256("n1");
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(payerPk, _digest(payer, payee, 500_150, 0, block.timestamp + 3600, nonce));
        vm.expectEmit(true, true, false, false);
        emit AuthorizationUsed(payer, nonce);
        vm.prank(relayer);
        usdc.transferWithAuthorization(payer, payee, 500_150, 0, block.timestamp + 3600, nonce, abi.encodePacked(r, s, v));
        assertEq(usdc.balanceOf(payee), 500_150);
        assertTrue(usdc.authorizationState(payer, nonce));
    }

    function test_transferWithAuthorization_vrs_andReplay() public {
        bytes32 nonce = keccak256("n2");
        uint256 vb = block.timestamp + 3600;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payerPk, _digest(payer, payee, 100, 0, vb, nonce));
        usdc.transferWithAuthorization(payer, payee, 100, 0, vb, nonce, v, r, s);
        vm.expectRevert(MockUSDC3009.AuthorizationAlreadyUsed.selector);
        usdc.transferWithAuthorization(payer, payee, 100, 0, vb, nonce, v, r, s);
    }

    function test_transferWithAuthorization_timeAndSignerChecks() public {
        bytes32 nonce = keccak256("n3");
        uint256 vb = block.timestamp + 10;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payerPk, _digest(payer, payee, 100, block.timestamp, vb, nonce));
        vm.expectRevert(MockUSDC3009.AuthorizationNotYetValid.selector);
        usdc.transferWithAuthorization(payer, payee, 100, block.timestamp, vb, nonce, v, r, s);

        (v, r, s) = vm.sign(payerPk, _digest(payer, payee, 100, 0, vb, nonce));
        vm.warp(vb);
        vm.expectRevert(MockUSDC3009.AuthorizationExpired.selector);
        usdc.transferWithAuthorization(payer, payee, 100, 0, vb, nonce, v, r, s);

        vb = block.timestamp + 100;
        (v, r, s) = vm.sign(0xBEEF, _digest(payer, payee, 100, 0, vb, nonce));
        vm.expectRevert(MockUSDC3009.InvalidSignature.selector);
        usdc.transferWithAuthorization(payer, payee, 100, 0, vb, nonce, v, r, s);
    }

    function test_constructor_refusesMainnet() public {
        vm.chainId(177);
        vm.expectRevert(MockUSDC3009.MainnetForbidden.selector);
        new MockUSDC3009();
    }
}
