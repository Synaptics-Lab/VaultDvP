# Bloxchain Protocol Feedback — VaultDvP (ETHGlobal Agentic Markets)

**Packages used:** `@bloxchain/contracts@2.0.0`, `@bloxchain/sdk@2.0.2`, `viem`
**Network:** Ethereum Sepolia (`chainId: 11155111`, CreateX catalog `createx-v1.1.0`)

## What Worked Well
1. **Official CreateX Catalog & Gas Overlay (`official-deployed-addresses.json`):** `resolveOfficialNetwork(official, 11155111)` + `getOfficialBasicMint(network)` + `basicFactorySendGasLimit(network)` handled Sepolia's raised-gas regime (`100,000,000` gas limit) out of the box without guessing addresses or limits.
2. **Pre-Flight Self-Owner Guard (`BasicFactory.assertSelfOwner`):** Catching `RestrictedOwner` in TypeScript before any RPC round-trip is great DX.
3. **Structured Error Decoding (`explainError`):** Cleanly surfaced `OperationFailed` and `NoPermission` reverts during simulation and live testing.
4. **Native ESM + Typed ABIs (`@bloxchain/sdk/abi/BasicAccount`):** Zero bundler friction on Node 24 ESM.

## Friction Points & Suggestions
1. **Distinct-Role Pre-Flight Check in `BasicFactory.cloneBlox*`:**
   When `initialOwner`, `broadcaster`, and `recovery` were initially set to the same address, `cloneBloxDeterministic` reverted with generic `OperationFailed()` (`0x0364eed2`). Adding a pre-flight assertion in `BasicFactory` (mirroring `assertSelfOwner`) or a specific custom error like `DuplicateRoleAddress` would immediately tell builders that the three roles must be distinct.
2. **`getOfficialBasicMint` Signature Ergonomics:**
   Calling `getOfficialBasicMint("sepolia")` threw `OfficialContractNotDeclaredError: BasicFactory is not declared on undefined` because it expects the resolved network object from `resolveOfficialNetwork(official, chainId)`. Allowing `getOfficialBasicMint` to accept either a resolved network object or `(official, chainId)` would reduce first-time friction.
3. **Cross-Chain Story:**
   Pairing Bloxchain's on-chain multi-actor governance (`SecureOwnable` / `GuardController`) on Sepolia with VaultDvP's Hedera `GuardedVault` + `DvPEscrow` + CE-WOTS+ one-shot attestations gives agents unified guardrails across EVM and Hedera.
