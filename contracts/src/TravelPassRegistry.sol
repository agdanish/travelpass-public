// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title TravelPassRegistry
/// @notice Who the licensed institutions are, which AI agents act for which institution's customers,
///         which agents are frozen, which addresses the regulator has deny-listed, and the regulator's
///         encryption key. No personal data is stored: principals are referenced by a salted hash.
/// @dev Part of TravelPass - the Know-Your-Agent Travel Rule for HashKey HSP (prototype, not legal compliance).
contract TravelPassRegistry is AccessControl {
    /// @notice Role allowed to freeze any agent, suspend institutions and maintain the deny list.
    bytes32 public constant REGULATOR_ROLE = keccak256("REGULATOR_ROLE");

    enum InstitutionStatus {
        None,
        Active,
        Suspended
    }

    enum AgentStatus {
        None,
        Active,
        Frozen,
        Revoked
    }

    struct Institution {
        bytes32 id;
        string name;
        bytes2 jurisdiction;
        address admin;
        address signer;
        bytes32 encryptionKey;
        string endpoint;
        InstitutionStatus status;
    }

    struct Agent {
        bytes32 institutionId;
        bytes32 principalRef;
        string agentCardUrl;
        AgentStatus status;
        uint64 updatedAt;
    }

    mapping(bytes32 => Institution) private _institutions;
    bytes32[] private _institutionIds;
    mapping(address => Agent) private _agents;
    mapping(bytes32 => address[]) private _agentsOf;

    /// @notice Non-zero when the regulator has deny-listed the account (the value is the reason code).
    mapping(address => bytes32) public denyReason;
    /// @notice True while a regulator-imposed freeze or revocation is in force; only the regulator can lift it.
    mapping(address => bool) public regulatorHold;
    /// @notice Institutions suspended by the regulator; the protocol admin cannot re-activate them.
    mapping(bytes32 => bool) public regulatorInstitutionHold;

    /// @notice X25519 public key used to seal Travel Rule envelopes for the regulator.
    bytes32 public regulatorEncryptionKey;

    event InstitutionRegistered(bytes32 indexed id, address admin, address signer, bytes2 jurisdiction);
    event InstitutionUpdated(bytes32 indexed id, address signer, bytes32 encryptionKey, string endpoint);
    event InstitutionStatusChanged(bytes32 indexed id, InstitutionStatus status, bytes32 reasonCode);
    event AgentRegistered(address indexed agent, bytes32 indexed institutionId, bytes32 principalRef, string agentCardUrl);
    event AgentStatusChanged(
        address indexed agent, AgentStatus previous, AgentStatus current, bytes32 reasonCode, address indexed by
    );
    event DenyListUpdated(address indexed account, bytes32 reasonCode, address indexed by);
    event RegulatorKeyUpdated(bytes32 encryptionKey);

    error ZeroAddress();
    error InvalidId();
    error UnknownInstitution(bytes32 id);
    error InstitutionExists(bytes32 id);
    error InstitutionNotActive(bytes32 id);
    error NotInstitutionAdmin(bytes32 id, address caller);
    error Unauthorized(address caller);
    error AgentAlreadyRegistered(address agent);
    error UnknownAgent(address agent);
    error InvalidStatus();
    error AgentRevoked(address agent);
    error RegulatorHold(address agent);
    error RegulatorInstitutionHold(bytes32 id);

    /// @param admin_ Protocol admin (deployer) - registers institutions.
    /// @param regulator_ Regulator account - deny list, freezes, institution suspension.
    constructor(address admin_, address regulator_) {
        if (admin_ == address(0) || regulator_ == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
        _grantRole(REGULATOR_ROLE, regulator_);
        // Registry-admin abuse: the protocol admin must not be able to make itself the regulator (and so read
        // regulator-addressed Travel Rule data or override regulator holds). Only a regulator manages the role.
        _setRoleAdmin(REGULATOR_ROLE, REGULATOR_ROLE);
    }

    // ------------------------------------------------------------------ institutions

    /// @notice Register a licensed institution. Status becomes Active.
    function registerInstitution(Institution calldata inst) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (inst.id == bytes32(0)) revert InvalidId();
        if (_institutions[inst.id].status != InstitutionStatus.None) revert InstitutionExists(inst.id);
        if (inst.admin == address(0) || inst.signer == address(0)) revert ZeroAddress();
        Institution storage s = _institutions[inst.id];
        s.id = inst.id;
        s.name = inst.name;
        s.jurisdiction = inst.jurisdiction;
        s.admin = inst.admin;
        s.signer = inst.signer;
        s.encryptionKey = inst.encryptionKey;
        s.endpoint = inst.endpoint;
        s.status = InstitutionStatus.Active;
        _institutionIds.push(inst.id);
        emit InstitutionRegistered(inst.id, inst.admin, inst.signer, inst.jurisdiction);
    }

    /// @notice Suspend or re-activate an institution (protocol admin or regulator). A regulator suspension can be
    ///         lifted only by the regulator.
    function setInstitutionStatus(bytes32 id, InstitutionStatus status, bytes32 reasonCode) external {
        bool isRegulator = hasRole(REGULATOR_ROLE, msg.sender);
        if (!hasRole(DEFAULT_ADMIN_ROLE, msg.sender) && !isRegulator) {
            revert Unauthorized(msg.sender);
        }
        Institution storage inst = _requireInstitution(id);
        if (status == InstitutionStatus.None) revert InvalidStatus();
        if (regulatorInstitutionHold[id] && !isRegulator) revert RegulatorInstitutionHold(id);
        if (isRegulator) regulatorInstitutionHold[id] = status != InstitutionStatus.Active;
        inst.status = status;
        emit InstitutionStatusChanged(id, status, reasonCode);
    }

    /// @notice Rotate the institution's attestation signer, encryption key or endpoint (institution admin only).
    function updateInstitution(bytes32 id, address signer, bytes32 encryptionKey, string calldata endpoint) external {
        Institution storage inst = _requireInstitution(id);
        if (msg.sender != inst.admin) revert NotInstitutionAdmin(id, msg.sender);
        if (signer == address(0)) revert ZeroAddress();
        inst.signer = signer;
        inst.encryptionKey = encryptionKey;
        inst.endpoint = endpoint;
        emit InstitutionUpdated(id, signer, encryptionKey, endpoint);
    }

    /// @notice Set the regulator's X25519 public key (regulator only: the key holder publishes its own key).
    function setRegulatorEncryptionKey(bytes32 key) external onlyRole(REGULATOR_ROLE) {
        regulatorEncryptionKey = key;
        emit RegulatorKeyUpdated(key);
    }

    // ------------------------------------------------------------------ agents

    /// @notice Register an AI agent acting for one of the institution's customers (institution admin only).
    function registerAgent(address agent, bytes32 institutionId, bytes32 principalRef, string calldata agentCardUrl)
        external
    {
        Institution storage inst = _requireInstitution(institutionId);
        if (msg.sender != inst.admin) revert NotInstitutionAdmin(institutionId, msg.sender);
        if (inst.status != InstitutionStatus.Active) revert InstitutionNotActive(institutionId);
        if (agent == address(0)) revert ZeroAddress();
        if (_agents[agent].status != AgentStatus.None) revert AgentAlreadyRegistered(agent);
        _agents[agent] = Agent({
            institutionId: institutionId,
            principalRef: principalRef,
            agentCardUrl: agentCardUrl,
            status: AgentStatus.Active,
            updatedAt: uint64(block.timestamp)
        });
        _agentsOf[institutionId].push(agent);
        emit AgentRegistered(agent, institutionId, principalRef, agentCardUrl);
    }

    /// @notice Freeze, unfreeze or revoke an agent. Callable by the agent's institution admin or the regulator.
    ///         One transaction stops the agent for every institution that checks this registry.
    function setAgentStatus(address agent, AgentStatus status, bytes32 reasonCode) external {
        Agent storage a = _agents[agent];
        if (a.status == AgentStatus.None) revert UnknownAgent(agent);
        if (msg.sender != _institutions[a.institutionId].admin && !hasRole(REGULATOR_ROLE, msg.sender)) {
            revert NotInstitutionAdmin(a.institutionId, msg.sender);
        }
        if (status == AgentStatus.None) revert InvalidStatus();
        if (a.status == AgentStatus.Revoked) revert AgentRevoked(agent);
        bool isRegulator = hasRole(REGULATOR_ROLE, msg.sender);
        // An institution admin cannot override a regulator freeze: only the regulator lifts its own hold.
        if (regulatorHold[agent] && !isRegulator) revert RegulatorHold(agent);
        if (isRegulator) regulatorHold[agent] = status != AgentStatus.Active;
        AgentStatus previous = a.status;
        a.status = status;
        a.updatedAt = uint64(block.timestamp);
        emit AgentStatusChanged(agent, previous, status, reasonCode, msg.sender);
    }

    /// @notice Add (non-zero reason) or clear (zero reason) a deny-list entry (regulator only).
    function setDenied(address account, bytes32 reasonCode) external onlyRole(REGULATOR_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        denyReason[account] = reasonCode;
        emit DenyListUpdated(account, reasonCode, msg.sender);
    }

    // ------------------------------------------------------------------ views

    /// @notice Full institution record.
    function getInstitution(bytes32 id) external view returns (Institution memory) {
        return _institutions[id];
    }

    /// @notice Full agent record.
    function getAgent(address agent) external view returns (Agent memory) {
        return _agents[agent];
    }

    /// @notice All registered institution ids.
    function institutionIds() external view returns (bytes32[] memory) {
        return _institutionIds;
    }

    /// @notice All agents registered by an institution.
    function agentsOf(bytes32 institutionId) external view returns (address[] memory) {
        return _agentsOf[institutionId];
    }

    /// @notice Institution an agent belongs to (zero if unregistered).
    function agentInstitution(address agent) external view returns (bytes32) {
        return _agents[agent].institutionId;
    }

    /// @notice Current attestation signer of an institution.
    function institutionSigner(bytes32 id) external view returns (address) {
        return _institutions[id].signer;
    }

    /// @notice Current admin of an institution.
    function institutionAdmin(bytes32 id) external view returns (address) {
        return _institutions[id].admin;
    }

    /// @notice True when the agent is Active, its institution is Active and the agent is not deny-listed.
    function isAgentActive(address agent) public view returns (bool) {
        Agent storage a = _agents[agent];
        return a.status == AgentStatus.Active
            && _institutions[a.institutionId].status == InstitutionStatus.Active && denyReason[agent] == bytes32(0);
    }

    function _requireInstitution(bytes32 id) private view returns (Institution storage inst) {
        inst = _institutions[id];
        if (inst.status == InstitutionStatus.None) revert UnknownInstitution(id);
    }
}
