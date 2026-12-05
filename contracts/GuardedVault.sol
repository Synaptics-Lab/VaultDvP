// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title GuardedVault — contract-enforced agent spending bounds (Hedera testnet).
/// @notice The human owner sets caps; the agent executor can only withdraw
///         within per-tx/per-day caps, and every withdrawal burns a one-shot
///         CE-WOTS+ attestation root — on-chain replay protection layered on
///         top of the off-chain gate. The agent itself holds NO keys: only the
///         gate service's executor address (set by the owner) may call.
contract GuardedVault {
    address public owner;
    address public agentExecutor;

    uint256 public capPerTx;
    uint256 public capPerDay;
    uint256 public spentToday;
    uint256 public dayStarted;

    mapping(bytes32 => bool) public burnedRoots;

    event Deposited(address indexed from, uint256 amount, uint256 ts);
    event GuardedWithdraw(address indexed to, uint256 amount, bytes32 root, uint256 ts);
    event CapsUpdated(uint256 capPerTx, uint256 capPerDay);
    event ExecutorUpdated(address agentExecutor);

    modifier onlyOwner() {
        require(msg.sender == owner, "guarded: not owner");
        _;
    }

    constructor(address agentExecutor_, uint256 capPerTx_, uint256 capPerDay_) payable {
        require(agentExecutor_ != address(0), "guarded: zero executor");
        owner = msg.sender;
        agentExecutor = agentExecutor_;
        capPerTx = capPerTx_;
        capPerDay = capPerDay_;
        dayStarted = block.timestamp;
        if (msg.value > 0) emit Deposited(msg.sender, msg.value, block.timestamp);
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value, block.timestamp);
    }

    function deposit() external payable {
        require(msg.value > 0, "guarded: zero deposit");
        emit Deposited(msg.sender, msg.value, block.timestamp);
    }

    function setCaps(uint256 capPerTx_, uint256 capPerDay_) external onlyOwner {
        capPerTx = capPerTx_;
        capPerDay = capPerDay_;
        emit CapsUpdated(capPerTx_, capPerDay_);
    }

    function setExecutor(address agentExecutor_) external onlyOwner {
        require(agentExecutor_ != address(0), "guarded: zero executor");
        agentExecutor = agentExecutor_;
        emit ExecutorUpdated(agentExecutor_);
    }

    /// @notice Gate-dispatched withdrawal. `root` is the bytes32 form of the
    ///         CE-WOTS+ leaf root committed in the spend attestation; burning
    ///         it here makes the authorization one-shot at the chain layer too.
    function guardedWithdraw(address to, uint256 amount, bytes32 root) external {
        require(msg.sender == agentExecutor, "guarded: only gate executor");
        require(to != address(0), "guarded: zero recipient");
        require(root != bytes32(0) && !burnedRoots[root], "guarded: root missing or burned");
        require(amount > 0 && amount <= capPerTx, "guarded: over per-tx cap");

        if (block.timestamp >= dayStarted + 1 days) {
            dayStarted = block.timestamp;
            spentToday = 0;
        }
        require(spentToday + amount <= capPerDay, "guarded: over daily cap");
        require(address(this).balance >= amount, "guarded: insufficient vault balance");

        burnedRoots[root] = true;
        spentToday += amount;

        (bool ok, ) = to.call{value: amount}("");
        require(ok, "guarded: transfer failed");
        emit GuardedWithdraw(to, amount, root, block.timestamp);
    }

    function remainingToday() external view returns (uint256) {
        if (block.timestamp >= dayStarted + 1 days) return capPerDay;
        return capPerDay > spentToday ? capPerDay - spentToday : 0;
    }
}
