// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {TravelPassRegistry} from "../src/TravelPassRegistry.sol";
import {ComplianceLedger} from "../src/ComplianceLedger.sol";

contract ComplianceLedgerTest is Test {
    TravelPassRegistry internal reg;
    ComplianceLedger internal ledger;

    address internal admin = makeAddr("admin");
    address internal regulator = makeAddr("regulator");
    uint256 internal krPk = 0xA11CE;
    uint256 internal hkPk = 0xB0B;
    uint256 internal strangerPk = 0xBAD;
    address internal krAdmin;
    address internal hkAdmin;
    address internal payer = makeAddr("payer");
    address internal payee = makeAddr("payee");
    address internal outsider = makeAddr("outsider");
    address internal usdc = makeAddr("usdc");

    bytes32 internal constant KR = bytes32("HANGANG-KR");
    bytes32 internal constant HK = bytes32("HARBOUR-HK");
    bytes32 internal constant SG = bytes32("OTHER-SG");

    event Cleared(
        bytes32 indexed recordId,
        address indexed originatorAgent,
        address indexed beneficiaryAgent,
        bytes32 originatorInstitution,
        bytes32 beneficiaryInstitution,
        uint256 settlementChainId,
        address asset,
        uint256 amountUsd6,
        bytes32 paymentRef,
        bytes32 travelRuleHash,
        bytes32 screeningHash,
        bytes32 authorityHash
    );
    event Settled(bytes32 indexed recordId, bytes32 settlementTxHash, uint256 tokenTotalRaw, bytes32 approvalsHash);
    event Refused(
        bytes32 indexed recordId,
        address indexed originatorAgent,
        address indexed beneficiaryAgent,
        bytes32 refusingInstitution,
        bytes32 reasonCode,
        bytes32 evidenceHash
    );
    event Voided(bytes32 indexed recordId, bytes32 reasonCode);

    function setUp() public {
        krAdmin = vm.addr(krPk);
        hkAdmin = vm.addr(hkPk);
        reg = new TravelPassRegistry(admin, regulator);
        vm.startPrank(admin);
        reg.registerInstitution(_inst(KR, "KR", krAdmin));
        reg.registerInstitution(_inst(HK, "HK", hkAdmin));
        reg.registerInstitution(_inst(SG, "SG", vm.addr(strangerPk)));
        vm.stopPrank();
        vm.prank(krAdmin);
        reg.registerAgent(payer, KR, keccak256("p"), "");
        vm.prank(hkAdmin);
        reg.registerAgent(payee, HK, keccak256("q"), "");
        ledger = new ComplianceLedger(address(reg));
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

    function _att(bytes32 recordId) internal view returns (ComplianceLedger.Attestation memory) {
        return ComplianceLedger.Attestation({
            recordId: recordId,
            originatorAgent: payer,
            beneficiaryAgent: payee,
            originatorInstitution: KR,
            beneficiaryInstitution: HK,
            settlementChainId: 11155111,
            asset: usdc,
            amountUsd6: 500_000,
            paymentRef: keccak256("tp-payment"),
            travelRuleHash: keccak256("tr"),
            screeningHash: keccak256("scr"),
            authorityHash: keccak256("auth"),
            expiresAt: uint64(block.timestamp + 600)
        });
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// Receiving institution (HK) countersignature over the exact settlement, as its node would sign after
    /// verifying the receipt on the settlement chain.
    function _countersign(bytes32 recordId, bytes32 txHash, uint256 raw, bytes32 nonce, bytes32 approvals, uint256 pk)
        internal
        view
        returns (bytes memory)
    {
        ComplianceLedger.Record memory r = ledger.getRecord(recordId);
        return _sign(pk, ledger.settlementDigest(recordId, txHash, raw, nonce, approvals, r.settlementChainId, r.asset));
    }

    /// Signs first (view calls), then pranks, so vm.prank/expectRevert attach to settle() itself.
    function _settleAs(address who, bytes32 recordId, bytes32 txHash, uint256 raw, bytes32 nonce, bytes32 approvals)
        internal
    {
        bytes memory sig = _countersign(recordId, txHash, raw, nonce, approvals, hkPk);
        vm.prank(who);
        ledger.settle(recordId, txHash, raw, approvals, nonce, sig);
    }

    function _attest(bytes32 recordId) internal returns (ComplianceLedger.Attestation memory a) {
        a = _att(recordId);
        bytes32 d = ledger.hashAttestation(a);
        ledger.attest(a, _sign(krPk, d), _sign(hkPk, d));
    }

    // ---------------------------------------------------------------- attest

    function test_attest_clearsAndEmits() public {
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        bytes32 d = ledger.hashAttestation(a);
        vm.expectEmit(true, true, true, true);
        emit Cleared(
            a.recordId, payer, payee, KR, HK, 11155111, usdc, 500_000, a.paymentRef, a.travelRuleHash, a.screeningHash,
            a.authorityHash
        );
        vm.prank(outsider); // anyone may relay
        ledger.attest(a, _sign(krPk, d), _sign(hkPk, d));
        ComplianceLedger.Record memory r = ledger.getRecord(a.recordId);
        assertEq(uint8(r.status), uint8(ComplianceLedger.RecordStatus.Cleared));
        assertEq(r.attestationDigest, d);
        assertEq(r.authorityHash, keccak256("auth"));
        assertEq(r.amountUsd6, 500_000);
        assertEq(ledger.recordCount(), 1);
        assertEq(ledger.recordIdAt(0), a.recordId);
    }

    function test_attest_reverts_duplicateAndExpiry() public {
        _attest(keccak256("r1"));
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        bytes32 d = ledger.hashAttestation(a);
        bytes memory s1 = _sign(krPk, d);
        bytes memory s2 = _sign(hkPk, d);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.RecordExists.selector, a.recordId));
        ledger.attest(a, s1, s2);

        ComplianceLedger.Attestation memory b = _att(keccak256("r2"));
        d = ledger.hashAttestation(b);
        s1 = _sign(krPk, d);
        s2 = _sign(hkPk, d);
        vm.warp(block.timestamp + 601);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.AttestationExpired.selector, b.expiresAt));
        ledger.attest(b, s1, s2);
    }

    function test_attest_reverts_zeroValues() public {
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        a.amountUsd6 = 0;
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.attest(a, "", "");
        a = _att(keccak256("r1"));
        a.asset = address(0);
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.attest(a, "", "");
        a = _att(bytes32(0));
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.attest(a, "", "");
    }

    function test_attest_reverts_inactiveAgents() public {
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        bytes32 d = ledger.hashAttestation(a);
        bytes memory s1 = _sign(krPk, d);
        bytes memory s2 = _sign(hkPk, d);

        vm.prank(hkAdmin);
        reg.setAgentStatus(payee, TravelPassRegistry.AgentStatus.Frozen, bytes32("SUSPICIOUS_ACTIVITY"));
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.AgentNotActive.selector, payee));
        ledger.attest(a, s1, s2);
        vm.prank(hkAdmin);
        reg.setAgentStatus(payee, TravelPassRegistry.AgentStatus.Active, bytes32(0));

        vm.prank(regulator);
        reg.setDenied(payer, bytes32("DENY"));
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.AgentNotActive.selector, payer));
        ledger.attest(a, s1, s2);
        vm.prank(regulator);
        reg.setDenied(payer, bytes32(0));

        vm.prank(regulator);
        reg.setInstitutionStatus(HK, TravelPassRegistry.InstitutionStatus.Suspended, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.AgentNotActive.selector, payee));
        ledger.attest(a, s1, s2);
    }

    function test_attest_reverts_institutionMismatch() public {
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        a.beneficiaryInstitution = SG;
        bytes32 d = ledger.hashAttestation(a);
        bytes memory s1 = _sign(krPk, d);
        bytes memory s2 = _sign(strangerPk, d);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.InstitutionMismatch.selector, payee));
        ledger.attest(a, s1, s2);
    }

    function test_attest_reverts_badSignatures() public {
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        bytes32 d = ledger.hashAttestation(a);
        bytes memory kr = _sign(krPk, d);
        bytes memory hk = _sign(hkPk, d);
        bytes memory wrong = _sign(strangerPk, d);

        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, KR));
        ledger.attest(a, hk, kr); // swapped
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, HK));
        ledger.attest(a, kr, wrong);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, KR));
        ledger.attest(a, hex"1234", hk); // malformed
    }

    function test_attest_revertsWhenFieldTamperedAfterSigning() public {
        ComplianceLedger.Attestation memory a = _att(keccak256("r1"));
        bytes32 d = ledger.hashAttestation(a);
        bytes memory kr = _sign(krPk, d);
        bytes memory hk = _sign(hkPk, d);
        a.amountUsd6 = 900_000; // tamper
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, KR));
        ledger.attest(a, kr, hk);
    }

    // ---------------------------------------------------------------- settle / void

    function test_settle() public {
        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        bytes memory sig = _countersign(a.recordId, keccak256("tx"), 500_150, keccak256("nonce"), keccak256("approvals"), hkPk);
        vm.expectEmit(true, false, false, true);
        emit Settled(a.recordId, keccak256("tx"), 500_150, keccak256("approvals"));
        vm.prank(krAdmin);
        ledger.settle(a.recordId, keccak256("tx"), 500_150, keccak256("approvals"), keccak256("nonce"), sig);
        ComplianceLedger.Record memory r = ledger.getRecord(a.recordId);
        assertEq(uint8(r.status), uint8(ComplianceLedger.RecordStatus.Settled));
        assertEq(r.tokenTotalRaw, 500_150);
        assertEq(r.closedBy, KR);
        assertGt(r.closedAt, 0);
    }

    function test_settle_reverts() public {
        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        bytes32 n = keccak256("nonce");
        bytes32 tx_ = keccak256("tx");
        bytes memory ok = _countersign(a.recordId, tx_, 1, n, bytes32(0), hkPk);
        vm.prank(hkAdmin);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.NotInstitutionAdmin.selector, KR, hkAdmin));
        ledger.settle(a.recordId, tx_, 1, bytes32(0), n, ok);
        vm.startPrank(krAdmin);
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.settle(a.recordId, bytes32(0), 1, bytes32(0), n, ok);
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.settle(a.recordId, tx_, 0, bytes32(0), n, ok);
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.settle(a.recordId, tx_, 1, bytes32(0), bytes32(0), ok);
        ledger.settle(a.recordId, tx_, 1, bytes32(0), n, ok);
        vm.expectRevert(
            abi.encodeWithSelector(
                ComplianceLedger.InvalidRecordState.selector, a.recordId, ComplianceLedger.RecordStatus.Settled
            )
        );
        ledger.settle(a.recordId, tx_, 1, bytes32(0), keccak256("other"), ok);
        vm.stopPrank();
    }

    function test_settle_requiresBeneficiaryCountersignature() public {
        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        bytes32 n = keccak256("nonce");
        vm.startPrank(krAdmin);
        // Originator asserting alone (its own signature) is refused.
        bytes memory own = _countersign(a.recordId, keccak256("tx"), 500_150, n, bytes32(0), krPk);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, HK));
        ledger.settle(a.recordId, keccak256("tx"), 500_150, bytes32(0), n, own);
        // A countersignature for one amount cannot settle another (amount tamper).
        bytes memory sig = _countersign(a.recordId, keccak256("tx"), 500_150, n, bytes32(0), hkPk);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, HK));
        ledger.settle(a.recordId, keccak256("tx"), 999_999, bytes32(0), n, sig);
        // ...nor another tx hash, nonce or approvals hash.
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, HK));
        ledger.settle(a.recordId, keccak256("tx2"), 500_150, bytes32(0), n, sig);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, HK));
        ledger.settle(a.recordId, keccak256("tx"), 500_150, keccak256("approvals"), n, sig);
        // A signature bound to another chain/asset (record binding) fails.
        bytes32 wrongDigest =
            ledger.settlementDigest(a.recordId, keccak256("tx"), 500_150, n, bytes32(0), 1, address(0xdead));
        bytes memory wrongAsset = _sign(hkPk, wrongDigest);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.BadSignature.selector, HK));
        ledger.settle(a.recordId, keccak256("tx"), 500_150, bytes32(0), n, wrongAsset);
        ledger.settle(a.recordId, keccak256("tx"), 500_150, bytes32(0), n, sig);
        assertTrue(ledger.settledAuthorization(n));
        vm.stopPrank();
    }

    function test_settle_authorizationNonceSettlesOnlyOnce() public {
        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        ComplianceLedger.Attestation memory b = _attest(keccak256("r2"));
        bytes32 n = keccak256("nonce");
        _settleAs(krAdmin, a.recordId, keccak256("tx"), 1, n, bytes32(0));
        // The same paid authorization cannot be replayed to close a second record.
        bytes memory sigB = _countersign(b.recordId, keccak256("tx"), 1, n, bytes32(0), hkPk);
        vm.prank(krAdmin);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.AuthorizationAlreadySettled.selector, n));
        ledger.settle(b.recordId, keccak256("tx"), 1, bytes32(0), n, sigB);
    }

    function test_voidRecord() public {
        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        vm.prank(hkAdmin);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.NotInstitutionAdmin.selector, KR, hkAdmin));
        ledger.voidRecord(a.recordId, bytes32("USER_DECLINED"));
        vm.expectEmit(true, false, false, true);
        emit Voided(a.recordId, bytes32("USER_DECLINED"));
        vm.prank(krAdmin);
        ledger.voidRecord(a.recordId, bytes32("USER_DECLINED"));
        assertEq(uint8(ledger.getRecord(a.recordId).status), uint8(ComplianceLedger.RecordStatus.Voided));
        vm.prank(krAdmin);
        vm.expectRevert(
            abi.encodeWithSelector(
                ComplianceLedger.InvalidRecordState.selector, a.recordId, ComplianceLedger.RecordStatus.Voided
            )
        );
        ledger.voidRecord(a.recordId, bytes32("X"));
    }

    // ---------------------------------------------------------------- refuse

    function test_refuse_createsRecordByOriginatorInstitution() public {
        bytes32 id = keccak256("r-refuse");
        vm.expectEmit(true, true, true, true);
        emit Refused(id, payer, payee, KR, bytes32("DENYLIST_BENEFICIARY"), keccak256("evidence"));
        vm.prank(krAdmin);
        ledger.refuse(id, payer, payee, KR, bytes32("DENYLIST_BENEFICIARY"), keccak256("evidence"));
        ComplianceLedger.Record memory r = ledger.getRecord(id);
        assertEq(uint8(r.status), uint8(ComplianceLedger.RecordStatus.Refused));
        assertEq(r.originatorInstitution, KR);
        assertEq(r.beneficiaryInstitution, HK);
        assertEq(r.closedBy, KR);
        assertEq(ledger.recordCount(), 1);
    }

    function test_refuse_byBeneficiaryInstitutionAndUnregisteredBeneficiary() public {
        vm.prank(hkAdmin);
        ledger.refuse(keccak256("a"), payer, payee, HK, bytes32("WATCHLIST_ORIGINATOR"), bytes32(0));
        vm.prank(krAdmin);
        ledger.refuse(keccak256("b"), payer, outsider, KR, bytes32("AGENT_NOT_REGISTERED"), bytes32(0));
        assertEq(ledger.getRecord(keccak256("b")).beneficiaryInstitution, bytes32(0));
    }

    function test_refuse_fromCleared() public {
        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        vm.prank(hkAdmin);
        ledger.refuse(a.recordId, payer, payee, HK, bytes32("AGENT_FROZEN"), bytes32(0));
        assertEq(uint8(ledger.getRecord(a.recordId).status), uint8(ComplianceLedger.RecordStatus.Refused));
        assertEq(ledger.recordCount(), 1);
    }

    function test_refuse_reverts() public {
        address sgAdmin = vm.addr(strangerPk);
        vm.prank(sgAdmin);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.InstitutionMismatch.selector, payer));
        ledger.refuse(keccak256("x"), payer, payee, SG, bytes32("X"), bytes32(0));

        vm.prank(outsider);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.NotInstitutionAdmin.selector, KR, outsider));
        ledger.refuse(keccak256("x"), payer, payee, KR, bytes32("X"), bytes32(0));

        vm.prank(krAdmin);
        vm.expectRevert(ComplianceLedger.ZeroValue.selector);
        ledger.refuse(keccak256("x"), payer, payee, KR, bytes32(0), bytes32(0));

        ComplianceLedger.Attestation memory a = _attest(keccak256("r1"));
        vm.prank(sgAdmin);
        vm.expectRevert(abi.encodeWithSelector(ComplianceLedger.InstitutionMismatch.selector, payer));
        ledger.refuse(a.recordId, payer, payee, SG, bytes32("X"), bytes32(0));

        _settleAs(krAdmin, a.recordId, keccak256("tx"), 1, keccak256("nonce"), bytes32(0));
        vm.prank(krAdmin);
        vm.expectRevert(
            abi.encodeWithSelector(
                ComplianceLedger.InvalidRecordState.selector, a.recordId, ComplianceLedger.RecordStatus.Settled
            )
        );
        ledger.refuse(a.recordId, payer, payee, KR, bytes32("X"), bytes32(0));
    }

    // ---------------------------------------------------------------- digest parity

    function test_constructor_revertsOnZeroRegistry() public {
        vm.expectRevert(ComplianceLedger.ZeroAddress.selector);
        new ComplianceLedger(address(0));
    }

    function _manualDigest(ComplianceLedger.Attestation memory a) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                ledger.ATTESTATION_TYPEHASH(),
                a.recordId,
                a.originatorAgent,
                a.beneficiaryAgent,
                a.originatorInstitution,
                a.beneficiaryInstitution,
                a.settlementChainId,
                a.asset,
                a.amountUsd6,
                a.paymentRef,
                a.travelRuleHash,
                a.screeningHash,
                a.authorityHash,
                a.expiresAt
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", ledger.domainSeparator(), structHash));
    }

    function testFuzz_digestParity(
        bytes32 recordId,
        uint256 chainId,
        uint256 amount,
        bytes32 trHash,
        bytes32 authHash,
        uint64 expiresAt
    ) public view {
        ComplianceLedger.Attestation memory a = _att(recordId);
        a.settlementChainId = chainId;
        a.amountUsd6 = amount;
        a.travelRuleHash = trHash;
        a.authorityHash = authHash;
        a.expiresAt = expiresAt;
        assertEq(ledger.hashAttestation(a), _manualDigest(a));
    }

    function test_typehashString() public view {
        assertEq(
            ledger.ATTESTATION_TYPEHASH(),
            keccak256(
                "Attestation(bytes32 recordId,address originatorAgent,address beneficiaryAgent,bytes32 originatorInstitution,bytes32 beneficiaryInstitution,uint256 settlementChainId,address asset,uint256 amountUsd6,bytes32 paymentRef,bytes32 travelRuleHash,bytes32 screeningHash,bytes32 authorityHash,uint64 expiresAt)"
            )
        );
    }
}
