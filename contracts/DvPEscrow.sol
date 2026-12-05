// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Minimal {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @title DvPEscrow — atomic Delivery-versus-Payment for agent commerce.
/// @notice Seller escrows the delivery (ERC20). The buyer side is the gate
///         service's executor address, settling with the EXACT native price and
///         presenting the deal's one-shot CE-WOTS+ attestation root, which is
///         burned on settle. Payment and delivery swap in a single transaction
///         — no leg can land without the other. Expired deals refund to seller.
contract DvPEscrow {
    enum State { Open, Settled, Refunded }

    struct Deal {
        address seller;
        address buyer; // gate executor authorized to settle
        address token; // delivery asset (ERC20); address(0) not used in v1
        uint256 tokenAmount;
        uint256 priceNative;
        State state;
        uint256 deadline;
    }

    uint256 public nextId;
    mapping(uint256 => Deal) public deals;
    mapping(bytes32 => bool) public burnedRoots;

    event DealOpened(
        uint256 indexed id,
        address seller,
        address buyer,
        address token,
        uint256 tokenAmount,
        uint256 priceNative,
        uint256 deadline
    );
    event DealSettled(uint256 indexed id, bytes32 root, uint256 ts);
    event DealRefunded(uint256 indexed id);

    function openDeal(
        address buyer,
        address token,
        uint256 tokenAmount,
        uint256 priceNative,
        uint256 ttlSeconds
    ) external returns (uint256 id) {
        require(buyer != address(0), "dvp: zero buyer");
        require(token != address(0) && tokenAmount > 0, "dvp: bad delivery");
        require(priceNative > 0, "dvp: bad price");
        require(ttlSeconds > 0 && ttlSeconds <= 30 days, "dvp: bad ttl");

        require(IERC20Minimal(token).transferFrom(msg.sender, address(this), tokenAmount), "dvp: delivery pull failed");

        id = nextId++;
        uint256 deadline = block.timestamp + ttlSeconds;
        deals[id] = Deal(msg.sender, buyer, token, tokenAmount, priceNative, State.Open, deadline);
        emit DealOpened(id, msg.sender, buyer, token, tokenAmount, priceNative, deadline);
    }

    /// @notice Atomic settle: exact price in, delivery out, one-shot CE-WOTS+
    ///         root burned. Payment and delivery cannot land independently.
    function settle(uint256 id, bytes32 root) external payable {
        Deal storage d = deals[id];
        require(d.state == State.Open, "dvp: not open");
        require(msg.sender == d.buyer, "dvp: only attested buyer executor");
        require(msg.value == d.priceNative, "dvp: exact price required");
        require(root != bytes32(0) && !burnedRoots[root], "dvp: root missing or burned");
        require(block.timestamp <= d.deadline, "dvp: expired");

        burnedRoots[root] = true;
        d.state = State.Settled;

        // Payment leg
        (bool ok, ) = d.seller.call{value: d.priceNative}("");
        require(ok, "dvp: payment leg failed");
        // Delivery leg — same tx, atomic with payment
        require(IERC20Minimal(d.token).transfer(d.buyer, d.tokenAmount), "dvp: delivery leg failed");

        emit DealSettled(id, root, block.timestamp);
    }

    function refund(uint256 id) external {
        Deal storage d = deals[id];
        require(d.state == State.Open, "dvp: not open");
        require(msg.sender == d.seller, "dvp: only seller");
        require(block.timestamp > d.deadline, "dvp: not expired");
        d.state = State.Refunded;
        require(IERC20Minimal(d.token).transfer(d.seller, d.tokenAmount), "dvp: refund failed");
        emit DealRefunded(id);
    }
}
