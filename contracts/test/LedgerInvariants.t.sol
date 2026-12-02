// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";
import {ComplianceLedger} from "../src/ComplianceLedger.sol";
import {TravelPassRegistry} from "../src/TravelPassRegistry.sol";

/// Drives the ledger with random attest / settle / void / refuse sequences.
contract LedgerHandler is Test {
    ComplianceLedger public immutable ledger;
    uint256 internal immutable krPk;
    uint256 internal immutable hkPk;
    address internal immutable payer;
    address internal immutable payee;

    bytes32 internal constant KR = bytes32("HANGANG-KR");
    bytes32 internal constant HK = bytes32("HARBOUR-HK");

    bytes32[] public ids;
    mapping(bytes32 => uint8) public closedStatus;
    uint256 public created;
    bool public closedRecordMutated;

    constructor(ComplianceLedger ledger_, uint256 krPk_, uint256 hkPk_, address payer_, address payee_) {
        ledger = ledger_;
        krPk = krPk_;
        hkPk = hkPk_;
        payer = payer_;
        payee = payee_;
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    function _status(bytes32 id) internal view returns (ComplianceLedger.RecordStatus) {
        return ledger.getRecord(id).status;
    }

    function attest(uint256 seed) external {
        bytes32 id = keccak256(abi.encode("record", seed % 64));
        if (_status(id) != ComplianceLedger.RecordStatus.None) return;
        ComplianceLedger.Attestation memory a = ComplianceLedger.Attestation({
            recordId: id,
            originatorAgent: payer,
            beneficiaryAgent: payee,
            originatorInstitution: KR,
            beneficiaryInstitution: HK,
            settlementChainId: 11155111,
            asset: address(0xA11),
            amountUsd6: 1 + (seed % 1_000_000),
            paymentRef: keccak256(abi.encode(seed)),
            travelRuleHash: keccak256("tr"),
            screeningHash: keccak256("scr"),
            authorityHash: keccak256("auth"),
            expiresAt: uint64(block.timestamp + 600)
        });
        bytes32 d = ledger.hashAttestation(a);
        (uint8 v1, bytes32 r1, bytes32 s1) = vm.sign(krPk, d);
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(hkPk, d);
        ledger.attest(a, abi.encodePacked(r1, s1, v1), abi.encodePacked(r2, s2, v2));
        ids.push(id);
        created++;
    }

    function settle(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        if (_status(id) != ComplianceLedger.RecordStatus.Cleared) return;
        bytes32 txHash = keccak256(abi.encode(id));
        uint256 raw = 1 + (i % 1000);
        bytes32 nonce = keccak256(abi.encode("nonce", id));
        ComplianceLedger.Record memory r = ledger.getRecord(id);
        (uint8 v, bytes32 rs, bytes32 ss) = vm.sign(
            hkPk, ledger.settlementDigest(id, txHash, raw, nonce, bytes32(0), r.settlementChainId, r.asset)
        );
        vm.prank(vm.addr(krPk));
        ledger.settle(id, txHash, raw, bytes32(0), nonce, abi.encodePacked(rs, ss, v));
        closedStatus[id] = uint8(ComplianceLedger.RecordStatus.Settled);
    }

    function voidRecord(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        if (_status(id) != ComplianceLedger.RecordStatus.Cleared) return;
        vm.prank(vm.addr(krPk));
        ledger.voidRecord(id, bytes32("USER_DECLINED"));
        closedStatus[id] = uint8(ComplianceLedger.RecordStatus.Voided);
    }

    function refuse(uint256 seed, bool byBeneficiary) external {
        bytes32 id = keccak256(abi.encode("record", seed % 64));
        ComplianceLedger.RecordStatus st = _status(id);
        if (st != ComplianceLedger.RecordStatus.None && st != ComplianceLedger.RecordStatus.Cleared) return;
        bytes32 inst = byBeneficiary ? HK : KR;
        vm.prank(vm.addr(byBeneficiary ? hkPk : krPk));
        ledger.refuse(id, payer, payee, inst, bytes32("SCREENING_REVIEW"), bytes32(0));
        if (st == ComplianceLedger.RecordStatus.None) {
            ids.push(id);
            created++;
        }
        closedStatus[id] = uint8(ComplianceLedger.RecordStatus.Refused);
    }

    /// Tries every state-changing call on a closed record; any success breaks the invariant.
    function mutateClosed(uint256 i) external {
        if (ids.length == 0) return;
        bytes32 id = ids[i % ids.length];
        if (closedStatus[id] == 0) return;
        vm.startPrank(vm.addr(krPk));
        try ledger.settle(id, keccak256("x"), 1, bytes32(0), keccak256(abi.encode("mut", id)), new bytes(65)) {
            closedRecordMutated = true;
        } catch {}
        try ledger.voidRecord(id, bytes32("X")) {
            closedRecordMutated = true;
        } catch {}
        try ledger.refuse(id, payer, payee, KR, bytes32("X"), bytes32(0)) {
            closedRecordMutated = true;
        } catch {}
        vm.stopPrank();
    }
}

contract LedgerInvariantsTest is StdInvariant, Test {
    TravelPassRegistry internal reg;
    ComplianceLedger internal ledger;
    LedgerHandler internal handler;

    function setUp() public {
        uint256 krPk = 0xA11CE;
        uint256 hkPk = 0xB0B;
        address payer = makeAddr("payer");
        address payee = makeAddr("payee");
        reg = new TravelPassRegistry(address(this), makeAddr("regulator"));
        reg.registerInstitution(_inst(bytes32("HANGANG-KR"), "KR", vm.addr(krPk)));
        reg.registerInstitution(_inst(bytes32("HARBOUR-HK"), "HK", vm.addr(hkPk)));
        vm.prank(vm.addr(krPk));
        reg.registerAgent(payer, bytes32("HANGANG-KR"), bytes32(0), "");
        vm.prank(vm.addr(hkPk));
        reg.registerAgent(payee, bytes32("HARBOUR-HK"), bytes32(0), "");
        ledger = new ComplianceLedger(address(reg));
        handler = new LedgerHandler(ledger, krPk, hkPk, payer, payee);
        targetContract(address(handler));
    }

    function _inst(bytes32 id, bytes2 j, address a) internal pure returns (TravelPassRegistry.Institution memory) {
        return TravelPassRegistry.Institution({
            id: id,
            name: "inst",
            jurisdiction: j,
            admin: a,
            signer: a,
            encryptionKey: bytes32(0),
            endpoint: "",
            status: TravelPassRegistry.InstitutionStatus.None
        });
    }

    function invariant_recordCountMatchesCreatedRecords() public view {
        assertEq(ledger.recordCount(), handler.created());
    }

    function invariant_closedRecordsNeverChange() public view {
        assertFalse(handler.closedRecordMutated());
        uint256 n = handler.idsLength();
        for (uint256 i = 0; i < n; i++) {
            bytes32 id = handler.ids(i);
            uint8 closed = handler.closedStatus(id);
            if (closed != 0) assertEq(uint8(ledger.getRecord(id).status), closed);
        }
    }

    function invariant_enumerationIsConsistent() public view {
        uint256 n = ledger.recordCount();
        for (uint256 i = 0; i < n; i++) {
            assertTrue(ledger.getRecord(ledger.recordIdAt(i)).status != ComplianceLedger.RecordStatus.None);
        }
    }
}
