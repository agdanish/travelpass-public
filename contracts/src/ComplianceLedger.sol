// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {TravelPassRegistry} from "./TravelPassRegistry.sol";

/// @title ComplianceLedger
/// @notice Tamper-proof trail of agent-to-agent payment decisions. A record is Cleared only with EIP-712
///         signatures from BOTH institutions while both agents are active. Settlements, refusals and voids
///         close records. Only hashes are stored - never personal data.
/// @dev Part of TravelPass - the Know-Your-Agent Travel Rule for HashKey HSP (prototype, not legal compliance).
contract ComplianceLedger is EIP712 {
    enum RecordStatus {
        None,
        Cleared,
        Settled,
        Refused,
        Voided
    }

    /// @dev Field order must match ATTESTATION_TYPEHASH and the TypeScript EIP-712 types exactly.
    struct Attestation {
        bytes32 recordId;
        address originatorAgent;
        address beneficiaryAgent;
        bytes32 originatorInstitution;
        bytes32 beneficiaryInstitution;
        uint256 settlementChainId;
        address asset;
        uint256 amountUsd6;
        bytes32 paymentRef;
        bytes32 travelRuleHash;
        bytes32 screeningHash;
        bytes32 authorityHash;
        uint64 expiresAt;
    }

    struct Record {
        RecordStatus status;
        bytes32 attestationDigest;
        address originatorAgent;
        address beneficiaryAgent;
        bytes32 originatorInstitution;
        bytes32 beneficiaryInstitution;
        uint256 settlementChainId;
        address asset;
        uint256 amountUsd6;
        bytes32 paymentRef;
        bytes32 travelRuleHash;
        bytes32 screeningHash;
        bytes32 authorityHash;
        bytes32 settlementTxHash;
        uint256 tokenTotalRaw;
        bytes32 approvalsHash;
        bytes32 reasonCode;
        bytes32 evidenceHash;
        bytes32 closedBy;
        uint64 createdAt;
        uint64 closedAt;
    }

    bytes32 public constant ATTESTATION_TYPEHASH = keccak256(
        "Attestation(bytes32 recordId,address originatorAgent,address beneficiaryAgent,bytes32 originatorInstitution,bytes32 beneficiaryInstitution,uint256 settlementChainId,address asset,uint256 amountUsd6,bytes32 paymentRef,bytes32 travelRuleHash,bytes32 screeningHash,bytes32 authorityHash,uint64 expiresAt)"
    );

    /// @dev The receiving institution's signature over the exact settlement it verified on the settlement chain.
    bytes32 public constant SETTLEMENT_TYPEHASH = keccak256(
        "Settlement(bytes32 recordId,bytes32 settlementTxHash,uint256 tokenTotalRaw,bytes32 authorizationNonce,bytes32 approvalsHash,uint256 settlementChainId,address asset)"
    );

    TravelPassRegistry public immutable registry;
    /// @notice EIP-3009 authorization nonces already used to settle a record (one settlement per authorization).
    mapping(bytes32 => bool) public settledAuthorization;

    mapping(bytes32 => Record) private _records;
    bytes32[] private _recordIds;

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
    event SettlementCountersigned(bytes32 indexed recordId, bytes32 indexed authorizationNonce, bytes32 beneficiaryInstitution);
    event Refused(
        bytes32 indexed recordId,
        address indexed originatorAgent,
        address indexed beneficiaryAgent,
        bytes32 refusingInstitution,
        bytes32 reasonCode,
        bytes32 evidenceHash
    );
    event Voided(bytes32 indexed recordId, bytes32 reasonCode);

    error ZeroAddress();
    error RecordExists(bytes32 recordId);
    error InvalidRecordState(bytes32 recordId, RecordStatus status);
    error AttestationExpired(uint64 expiresAt);
    error AgentNotActive(address agent);
    error InstitutionMismatch(address agent);
    error BadSignature(bytes32 institutionId);
    error NotInstitutionAdmin(bytes32 institutionId, address caller);
    error ZeroValue();
    error AuthorizationAlreadySettled(bytes32 authorizationNonce);

    constructor(address registry_) EIP712("TravelPass ComplianceLedger", "1") {
        if (registry_ == address(0)) revert ZeroAddress();
        registry = TravelPassRegistry(registry_);
    }

    // ------------------------------------------------------------------ writes

    /// @notice Record a cleared (pre-approved) payment. Anyone may relay; the two institution signatures are
    ///         what authorize it. Both agents must be active and belong to the attested institutions.
    function attest(Attestation calldata a, bytes calldata originatorSig, bytes calldata beneficiarySig) external {
        if (a.recordId == bytes32(0) || a.amountUsd6 == 0 || a.asset == address(0)) revert ZeroValue();
        if (_records[a.recordId].status != RecordStatus.None) revert RecordExists(a.recordId);
        if (block.timestamp > a.expiresAt) revert AttestationExpired(a.expiresAt);
        _requireActiveAgentOf(a.originatorAgent, a.originatorInstitution);
        _requireActiveAgentOf(a.beneficiaryAgent, a.beneficiaryInstitution);

        bytes32 digest = hashAttestation(a);
        _requireSigner(digest, originatorSig, a.originatorInstitution);
        _requireSigner(digest, beneficiarySig, a.beneficiaryInstitution);

        Record storage r = _records[a.recordId];
        r.status = RecordStatus.Cleared;
        r.attestationDigest = digest;
        r.originatorAgent = a.originatorAgent;
        r.beneficiaryAgent = a.beneficiaryAgent;
        r.originatorInstitution = a.originatorInstitution;
        r.beneficiaryInstitution = a.beneficiaryInstitution;
        r.settlementChainId = a.settlementChainId;
        r.asset = a.asset;
        r.amountUsd6 = a.amountUsd6;
        r.paymentRef = a.paymentRef;
        r.travelRuleHash = a.travelRuleHash;
        r.screeningHash = a.screeningHash;
        r.authorityHash = a.authorityHash;
        r.createdAt = uint64(block.timestamp);
        _recordIds.push(a.recordId);

        emit Cleared(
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
            a.authorityHash
        );
    }

    /// @notice Close a Cleared record as Settled (originator institution admin). The settlement is not accepted
    ///         on the originator's word: the RECEIVING institution's registered signer must countersign the exact
    ///         settlement tx, raw amount, EIP-3009 nonce, approvals hash, chain and asset, which it verified on the
    ///         settlement chain. Each authorization nonce can settle only one record.
    function settle(
        bytes32 recordId,
        bytes32 settlementTxHash,
        uint256 tokenTotalRaw,
        bytes32 approvalsHash,
        bytes32 authorizationNonce,
        bytes calldata beneficiarySig
    ) external {
        Record storage r = _records[recordId];
        if (r.status != RecordStatus.Cleared) revert InvalidRecordState(recordId, r.status);
        _requireAdmin(r.originatorInstitution);
        if (settlementTxHash == bytes32(0) || tokenTotalRaw == 0 || authorizationNonce == bytes32(0)) revert ZeroValue();
        if (settledAuthorization[authorizationNonce]) revert AuthorizationAlreadySettled(authorizationNonce);
        _requireSigner(
            settlementDigest(
                recordId, settlementTxHash, tokenTotalRaw, authorizationNonce, approvalsHash, r.settlementChainId, r.asset
            ),
            beneficiarySig,
            r.beneficiaryInstitution
        );
        settledAuthorization[authorizationNonce] = true;
        emit SettlementCountersigned(recordId, authorizationNonce, r.beneficiaryInstitution);
        r.status = RecordStatus.Settled;
        r.settlementTxHash = settlementTxHash;
        r.tokenTotalRaw = tokenTotalRaw;
        r.approvalsHash = approvalsHash;
        r.closedBy = r.originatorInstitution;
        r.closedAt = uint64(block.timestamp);
        emit Settled(recordId, settlementTxHash, tokenTotalRaw, approvalsHash);
    }

    /// @notice Close a Cleared record without payment (e.g. user declined, agent frozen, quote expired).
    function voidRecord(bytes32 recordId, bytes32 reasonCode) external {
        Record storage r = _records[recordId];
        if (r.status != RecordStatus.Cleared) revert InvalidRecordState(recordId, r.status);
        _requireAdmin(r.originatorInstitution);
        r.status = RecordStatus.Voided;
        r.reasonCode = reasonCode;
        r.closedBy = r.originatorInstitution;
        r.closedAt = uint64(block.timestamp);
        emit Voided(recordId, reasonCode);
    }

    /// @notice Anchor a refusal. A single institution can always say no: the refusing institution must be the
    ///         institution of the originator or of the beneficiary agent, and the caller must be its admin.
    ///         Creates a Refused record, or moves a Cleared record to Refused.
    function refuse(
        bytes32 recordId,
        address originatorAgent,
        address beneficiaryAgent,
        bytes32 refusingInstitution,
        bytes32 reasonCode,
        bytes32 evidenceHash
    ) external {
        if (recordId == bytes32(0) || reasonCode == bytes32(0)) revert ZeroValue();
        Record storage r = _records[recordId];
        _requireAdmin(refusingInstitution);
        if (r.status == RecordStatus.None) {
            bytes32 origInst = registry.agentInstitution(originatorAgent);
            bytes32 beneInst = registry.agentInstitution(beneficiaryAgent);
            if (refusingInstitution != origInst && refusingInstitution != beneInst) {
                revert InstitutionMismatch(originatorAgent);
            }
            r.originatorAgent = originatorAgent;
            r.beneficiaryAgent = beneficiaryAgent;
            r.originatorInstitution = origInst;
            r.beneficiaryInstitution = beneInst;
            r.createdAt = uint64(block.timestamp);
            _recordIds.push(recordId);
        } else if (r.status == RecordStatus.Cleared) {
            if (refusingInstitution != r.originatorInstitution && refusingInstitution != r.beneficiaryInstitution) {
                revert InstitutionMismatch(r.originatorAgent);
            }
        } else {
            revert InvalidRecordState(recordId, r.status);
        }
        r.status = RecordStatus.Refused;
        r.reasonCode = reasonCode;
        r.evidenceHash = evidenceHash;
        r.closedBy = refusingInstitution;
        r.closedAt = uint64(block.timestamp);
        emit Refused(recordId, r.originatorAgent, r.beneficiaryAgent, refusingInstitution, reasonCode, evidenceHash);
    }

    // ------------------------------------------------------------------ views

    /// @notice EIP-712 digest of an attestation (used by tests, TypeScript parity checks and the regulator view).
    function hashAttestation(Attestation calldata a) public view returns (bytes32) {
        // All Attestation fields are static types, so abi.encode(typehash, a) equals encoding each field in order.
        return _hashTypedDataV4(keccak256(abi.encode(ATTESTATION_TYPEHASH, a)));
    }

    /// @notice Full record.
    function getRecord(bytes32 recordId) external view returns (Record memory) {
        return _records[recordId];
    }

    /// @notice Number of records ever created.
    function recordCount() external view returns (uint256) {
        return _recordIds.length;
    }

    /// @notice Record id by creation index.
    function recordIdAt(uint256 index) external view returns (bytes32) {
        return _recordIds[index];
    }

    /// @notice EIP-712 domain separator (exposed for off-chain tooling).
    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ------------------------------------------------------------------ internals

    /// @notice EIP-712 digest the receiving institution signs for settle().
    function settlementDigest(
        bytes32 recordId,
        bytes32 settlementTxHash,
        uint256 tokenTotalRaw,
        bytes32 authorizationNonce,
        bytes32 approvalsHash,
        uint256 settlementChainId,
        address asset
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    SETTLEMENT_TYPEHASH,
                    recordId,
                    settlementTxHash,
                    tokenTotalRaw,
                    authorizationNonce,
                    approvalsHash,
                    settlementChainId,
                    asset
                )
            )
        );
    }

    function _requireActiveAgentOf(address agent, bytes32 institutionId) private view {
        if (!registry.isAgentActive(agent)) revert AgentNotActive(agent);
        if (registry.agentInstitution(agent) != institutionId) revert InstitutionMismatch(agent);
    }

    function _requireSigner(bytes32 digest, bytes calldata signature, bytes32 institutionId) private view {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err != ECDSA.RecoverError.NoError || recovered != registry.institutionSigner(institutionId)) {
            revert BadSignature(institutionId);
        }
    }

    function _requireAdmin(bytes32 institutionId) private view {
        if (msg.sender != registry.institutionAdmin(institutionId)) revert NotInstitutionAdmin(institutionId, msg.sender);
    }
}
