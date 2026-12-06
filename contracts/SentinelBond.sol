// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title SentinelBond
 * @notice Per-policy guardian stake bond & capped liquidation-rescue contract for VaultDvP.
 *         Borrower locks reserve; Guardian locks stake bond + rescue deadline.
 *         Deterministic on-chain cap enforcement + permissionless slashing on missed deadline.
 */
contract SentinelBond {
    struct Policy {
        address borrower;
        address guardian;
        uint256 reserveWei;
        uint256 bondWei;
        uint256 maxAdvanceWei;
        uint256 deadline;
        uint256 triggerPriceE8;
        bool rescued;
        bool slashed;
    }

    uint256 public nextPolicyId = 1;
    mapping(uint256 => Policy) public policies;

    event PolicyCreated(uint256 indexed id, address indexed borrower, address indexed guardian, uint256 bondWei, uint256 deadline, uint256 triggerPriceE8);
    event ReserveDeposited(uint256 indexed id, address indexed borrower, uint256 amountWei);
    event RescueExecuted(uint256 indexed id, address indexed guardian, uint256 reserveUsedWei, uint256 advanceUsedWei);
    event BondSlashed(uint256 indexed id, address indexed slasher, address indexed borrower, uint256 bondWei);

    function createPolicy(
        address borrower,
        uint256 maxAdvanceWei,
        uint256 deadline,
        uint256 triggerPriceE8
    ) external payable returns (uint256 id) {
        require(borrower != address(0), "zero borrower");
        require(msg.value > 0, "zero bond");
        require(deadline > block.timestamp, "bad deadline");

        id = nextPolicyId++;
        policies[id] = Policy({
            borrower: borrower,
            guardian: msg.sender,
            reserveWei: 0,
            bondWei: msg.value,
            maxAdvanceWei: maxAdvanceWei,
            deadline: deadline,
            triggerPriceE8: triggerPriceE8,
            rescued: false,
            slashed: false
        });
        emit PolicyCreated(id, borrower, msg.sender, msg.value, deadline, triggerPriceE8);
    }

    function depositReserve(uint256 id) external payable {
        Policy storage p = policies[id];
        require(p.borrower != address(0), "unknown policy");
        require(!p.rescued && !p.slashed, "policy closed");
        require(msg.value > 0, "zero reserve");
        p.reserveWei += msg.value;
        emit ReserveDeposited(id, msg.sender, msg.value);
    }

    function executeRescue(uint256 id) external payable {
        Policy storage p = policies[id];
        require(p.guardian == msg.sender, "only guardian");
        require(!p.rescued && !p.slashed, "policy closed");
        require(block.timestamp <= p.deadline, "deadline passed");

        uint256 reserveUsed = p.reserveWei;
        uint256 advanceUsed = msg.value;
        require(advanceUsed <= p.maxAdvanceWei, "exceeds maxAdvance");
        require(reserveUsed + advanceUsed > 0, "zero rescue");

        p.rescued = true;
        p.reserveWei = 0;
        uint256 bondReturn = p.bondWei;
        p.bondWei = 0;

        (bool okRepay, ) = payable(p.borrower).call{value: reserveUsed + advanceUsed}("");
        require(okRepay, "repay failed");

        if (bondReturn > 0) {
            (bool okBond, ) = payable(p.guardian).call{value: bondReturn}("");
            require(okBond, "bond return failed");
        }
        emit RescueExecuted(id, msg.sender, reserveUsed, advanceUsed);
    }

    function slash(uint256 id) external {
        Policy storage p = policies[id];
        require(p.borrower != address(0), "unknown policy");
        require(!p.rescued && !p.slashed, "policy closed");
        require(block.timestamp > p.deadline, "deadline not passed");

        p.slashed = true;
        uint256 payout = p.bondWei + p.reserveWei;
        p.bondWei = 0;
        p.reserveWei = 0;

        (bool ok, ) = payable(p.borrower).call{value: payout}("");
        require(ok, "slash transfer failed");
        emit BondSlashed(id, msg.sender, p.borrower, payout);
    }
}
