// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {TravelPassRegistry} from "../src/TravelPassRegistry.sol";

contract TravelPassRegistryTest is Test {
    TravelPassRegistry internal reg;

    address internal admin = makeAddr("admin");
    address internal regulator = makeAddr("regulator");
    address internal krAdmin = makeAddr("krAdmin");
    address internal krSigner = makeAddr("krSigner");
    address internal hkAdmin = makeAddr("hkAdmin");
    address internal stranger = makeAddr("stranger");
    address internal agentA = makeAddr("agentA");
    address internal agentB = makeAddr("agentB");

    bytes32 internal constant KR = bytes32("HANGANG-KR");
    bytes32 internal constant HK = bytes32("HARBOUR-HK");

    event InstitutionRegistered(bytes32 indexed id, address admin, address signer, bytes2 jurisdiction);
    event AgentStatusChanged(
        address indexed agent,
        TravelPassRegistry.AgentStatus previous,
        TravelPassRegistry.AgentStatus current,
        bytes32 reasonCode,
        address indexed by
    );
    event DenyListUpdated(address indexed account, bytes32 reasonCode, address indexed by);

    function setUp() public {
        reg = new TravelPassRegistry(admin, regulator);
        vm.startPrank(admin);
        reg.registerInstitution(_inst(KR, "Hangang Custody", "KR", krAdmin, krSigner));
        reg.registerInstitution(_inst(HK, "Harbourline Securities", "HK", hkAdmin, hkAdmin));
        vm.stopPrank();
        vm.prank(krAdmin);
        reg.registerAgent(agentA, KR, keccak256("principal-a"), "https://example.test/a");
    }

    function _inst(bytes32 id, string memory name, bytes2 j, address a, address s)
        internal
        pure
        returns (TravelPassRegistry.Institution memory)
    {
        return TravelPassRegistry.Institution({
            id: id,
            name: name,
            jurisdiction: j,
            admin: a,
            signer: s,
            encryptionKey: keccak256(abi.encode(id)),
            endpoint: "https://node.test",
            status: TravelPassRegistry.InstitutionStatus.None
        });
    }

    // ---------------------------------------------------------------- constructor

    function test_constructor_revertsOnZero() public {
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        new TravelPassRegistry(address(0), regulator);
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        new TravelPassRegistry(admin, address(0));
    }

    // ---------------------------------------------------------------- institutions

    function test_registerInstitution_storesAndEmits() public {
        bytes32 id = bytes32("NEW-SG");
        vm.expectEmit(true, false, false, true);
        emit InstitutionRegistered(id, stranger, stranger, "SG");
        vm.prank(admin);
        reg.registerInstitution(_inst(id, "New", "SG", stranger, stranger));
        TravelPassRegistry.Institution memory i = reg.getInstitution(id);
        assertEq(i.name, "New");
        assertEq(uint8(i.status), uint8(TravelPassRegistry.InstitutionStatus.Active));
        assertEq(reg.institutionIds().length, 3);
        assertEq(reg.institutionSigner(id), stranger);
        assertEq(reg.institutionAdmin(id), stranger);
    }

    function test_registerInstitution_reverts() public {
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.InstitutionExists.selector, KR));
        reg.registerInstitution(_inst(KR, "dup", "KR", krAdmin, krSigner));
        vm.expectRevert(TravelPassRegistry.InvalidId.selector);
        reg.registerInstitution(_inst(bytes32(0), "zero", "KR", krAdmin, krSigner));
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        reg.registerInstitution(_inst(bytes32("X"), "x", "KR", address(0), krSigner));
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        reg.registerInstitution(_inst(bytes32("Y"), "y", "KR", krAdmin, address(0)));
        vm.stopPrank();
        vm.prank(stranger);
        vm.expectRevert();
        reg.registerInstitution(_inst(bytes32("Z"), "z", "KR", krAdmin, krSigner));
    }

    function test_setInstitutionStatus() public {
        vm.prank(regulator);
        reg.setInstitutionStatus(HK, TravelPassRegistry.InstitutionStatus.Suspended, bytes32("RISK"));
        assertEq(uint8(reg.getInstitution(HK).status), uint8(TravelPassRegistry.InstitutionStatus.Suspended));
        // A regulator suspension is lifted by the regulator (admin override is refused: see the hold test).
        vm.prank(regulator);
        reg.setInstitutionStatus(HK, TravelPassRegistry.InstitutionStatus.Active, bytes32(0));
        assertEq(uint8(reg.getInstitution(HK).status), uint8(TravelPassRegistry.InstitutionStatus.Active));
    }

    function test_setInstitutionStatus_reverts() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.Unauthorized.selector, stranger));
        reg.setInstitutionStatus(HK, TravelPassRegistry.InstitutionStatus.Suspended, bytes32(0));
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.UnknownInstitution.selector, bytes32("NOPE")));
        reg.setInstitutionStatus(bytes32("NOPE"), TravelPassRegistry.InstitutionStatus.Suspended, bytes32(0));
        vm.expectRevert(TravelPassRegistry.InvalidStatus.selector);
        reg.setInstitutionStatus(HK, TravelPassRegistry.InstitutionStatus.None, bytes32(0));
        vm.stopPrank();
    }

    function test_updateInstitution() public {
        vm.prank(krAdmin);
        reg.updateInstitution(KR, stranger, bytes32("key"), "https://new");
        TravelPassRegistry.Institution memory i = reg.getInstitution(KR);
        assertEq(i.signer, stranger);
        assertEq(i.encryptionKey, bytes32("key"));
        assertEq(i.endpoint, "https://new");
    }

    function test_updateInstitution_reverts() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.NotInstitutionAdmin.selector, KR, stranger));
        reg.updateInstitution(KR, stranger, bytes32(0), "");
        vm.prank(krAdmin);
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        reg.updateInstitution(KR, address(0), bytes32(0), "");
    }

    function test_setRegulatorEncryptionKey_regulatorOnly() public {
        vm.prank(regulator);
        reg.setRegulatorEncryptionKey(bytes32("regkey"));
        assertEq(reg.regulatorEncryptionKey(), bytes32("regkey"));
        // Registry-admin abuse: the protocol admin cannot substitute its own key to read regulator-addressed data.
        vm.prank(admin);
        vm.expectRevert();
        reg.setRegulatorEncryptionKey(bytes32("admin-key"));
        vm.prank(stranger);
        vm.expectRevert();
        reg.setRegulatorEncryptionKey(bytes32("x"));
        assertEq(reg.regulatorEncryptionKey(), bytes32("regkey"));
    }

    function test_adminCannotGrantItselfTheRegulatorRole() public {
        bytes32 role = reg.REGULATOR_ROLE();
        vm.prank(admin);
        vm.expectRevert();
        reg.grantRole(role, admin);
        assertFalse(reg.hasRole(role, admin));
        vm.prank(admin);
        vm.expectRevert();
        reg.revokeRole(role, regulator);
        assertTrue(reg.hasRole(role, regulator));
        // The regulator can rotate its own role to a new key.
        address next = makeAddr("nextRegulator");
        vm.prank(regulator);
        reg.grantRole(role, next);
        vm.prank(next);
        reg.revokeRole(role, regulator);
        assertTrue(reg.hasRole(role, next));
        assertFalse(reg.hasRole(role, regulator));
    }

    function test_regulatorInstitutionSuspension_cannotBeLiftedByAdmin() public {
        vm.prank(regulator);
        reg.setInstitutionStatus(KR, TravelPassRegistry.InstitutionStatus.Suspended, bytes32("AML"));
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.RegulatorInstitutionHold.selector, KR));
        reg.setInstitutionStatus(KR, TravelPassRegistry.InstitutionStatus.Active, bytes32("override"));
        vm.prank(regulator);
        reg.setInstitutionStatus(KR, TravelPassRegistry.InstitutionStatus.Active, bytes32("cleared"));
        assertTrue(reg.getInstitution(KR).status == TravelPassRegistry.InstitutionStatus.Active);
        // An admin suspension (no regulator hold) can still be lifted by the admin.
        vm.prank(admin);
        reg.setInstitutionStatus(KR, TravelPassRegistry.InstitutionStatus.Suspended, bytes32("ops"));
        vm.prank(admin);
        reg.setInstitutionStatus(KR, TravelPassRegistry.InstitutionStatus.Active, bytes32("ops-clear"));
    }

    // ---------------------------------------------------------------- agents

    function test_registerAgent() public {
        vm.prank(hkAdmin);
        reg.registerAgent(agentB, HK, keccak256("principal-b"), "https://example.test/b");
        TravelPassRegistry.Agent memory a = reg.getAgent(agentB);
        assertEq(a.institutionId, HK);
        assertEq(uint8(a.status), uint8(TravelPassRegistry.AgentStatus.Active));
        assertEq(reg.agentsOf(HK).length, 1);
        assertEq(reg.agentInstitution(agentB), HK);
        assertTrue(reg.isAgentActive(agentB));
    }

    function test_registerAgent_reverts() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.NotInstitutionAdmin.selector, HK, stranger));
        reg.registerAgent(agentB, HK, bytes32(0), "");

        vm.prank(krAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.AgentAlreadyRegistered.selector, agentA));
        reg.registerAgent(agentA, KR, bytes32(0), "");

        vm.prank(krAdmin);
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        reg.registerAgent(address(0), KR, bytes32(0), "");

        vm.prank(regulator);
        reg.setInstitutionStatus(HK, TravelPassRegistry.InstitutionStatus.Suspended, bytes32(0));
        vm.prank(hkAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.InstitutionNotActive.selector, HK));
        reg.registerAgent(agentB, HK, bytes32(0), "");

        vm.prank(krAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.UnknownInstitution.selector, bytes32("NOPE")));
        reg.registerAgent(agentB, bytes32("NOPE"), bytes32(0), "");
    }

    function test_regulatorFreeze_cannotBeLiftedByInstitutionAdmin() public {
        vm.prank(regulator);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Frozen, bytes32("SUSPICIOUS_ACTIVITY"));
        assertTrue(reg.regulatorHold(agentA));
        vm.prank(krAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.RegulatorHold.selector, agentA));
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Active, bytes32(0));
        assertFalse(reg.isAgentActive(agentA));
        vm.prank(regulator);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Active, bytes32(0));
        assertFalse(reg.regulatorHold(agentA));
        assertTrue(reg.isAgentActive(agentA));
        // An institution's own freeze can still be lifted by that institution.
        vm.prank(krAdmin);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Frozen, bytes32("REVIEW"));
        vm.prank(krAdmin);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Active, bytes32(0));
        assertTrue(reg.isAgentActive(agentA));
    }

    function test_setAgentStatus_byAdminAndRegulator() public {
        vm.expectEmit(true, true, false, true);
        emit AgentStatusChanged(
            agentA,
            TravelPassRegistry.AgentStatus.Active,
            TravelPassRegistry.AgentStatus.Frozen,
            bytes32("SUSPICIOUS_ACTIVITY"),
            krAdmin
        );
        vm.prank(krAdmin);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Frozen, bytes32("SUSPICIOUS_ACTIVITY"));
        assertFalse(reg.isAgentActive(agentA));

        vm.prank(regulator);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Active, bytes32(0));
        assertTrue(reg.isAgentActive(agentA));

        vm.prank(regulator);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Revoked, bytes32("REVOKED"));
        vm.prank(krAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.AgentRevoked.selector, agentA));
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Active, bytes32(0));
    }

    function test_setAgentStatus_reverts() public {
        vm.prank(hkAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.NotInstitutionAdmin.selector, KR, hkAdmin));
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.Frozen, bytes32(0));
        vm.prank(krAdmin);
        vm.expectRevert(abi.encodeWithSelector(TravelPassRegistry.UnknownAgent.selector, agentB));
        reg.setAgentStatus(agentB, TravelPassRegistry.AgentStatus.Frozen, bytes32(0));
        vm.prank(krAdmin);
        vm.expectRevert(TravelPassRegistry.InvalidStatus.selector);
        reg.setAgentStatus(agentA, TravelPassRegistry.AgentStatus.None, bytes32(0));
    }

    // ---------------------------------------------------------------- deny list

    function test_setDenied() public {
        vm.expectEmit(true, false, true, true);
        emit DenyListUpdated(agentA, bytes32("SANCTIONS"), regulator);
        vm.prank(regulator);
        reg.setDenied(agentA, bytes32("SANCTIONS"));
        assertEq(reg.denyReason(agentA), bytes32("SANCTIONS"));
        assertFalse(reg.isAgentActive(agentA));
        vm.prank(regulator);
        reg.setDenied(agentA, bytes32(0));
        assertTrue(reg.isAgentActive(agentA));
    }

    function test_setDenied_reverts() public {
        vm.prank(stranger);
        vm.expectRevert();
        reg.setDenied(agentA, bytes32("X"));
        vm.prank(regulator);
        vm.expectRevert(TravelPassRegistry.ZeroAddress.selector);
        reg.setDenied(address(0), bytes32("X"));
    }

    function test_isAgentActive_falseWhenInstitutionSuspendedOrUnknown() public {
        assertTrue(reg.isAgentActive(agentA));
        vm.prank(regulator);
        reg.setInstitutionStatus(KR, TravelPassRegistry.InstitutionStatus.Suspended, bytes32(0));
        assertFalse(reg.isAgentActive(agentA));
        assertFalse(reg.isAgentActive(stranger));
    }
}
