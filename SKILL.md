---
name: vaultdvp
description: >
  Operate VaultDvP — post-quantum CE-WOTS+ guarded agent treasury, atomic
  DvP escrow, and SaucerSwap DeFi execution on Hedera Testnet (chain 296)
  with HCS audit mirroring, Sepolia ENS discovery, and SynapticChain Passkey
  Enclave onboarding (synaptic-sandbox/SKILL.md SSOT).
---

# VaultDvP Operations & Antigravity MCP Skill

## 0. Canonical Agent Identity & Interoperability Harness
- **Agent Name:** `VaultDvP` (Policy Agent ID: `agent-dvp-01`, ENS Discovery Name: `vaultdvp-agent.eth`)
- **Role:** Keyless, post-quantum CE-WOTS+ Interoperability & DvP Agent bridging **Hedera Testnet (296)**, **FINOS FDC3 PR #2204 (`StartPayment` → `PaymentResult`)**, **Ethereum Sepolia (ENS + Bloxchain `BasicAccount`)**, and **SynapticChain's 3-Rail Enclave** (`Synaptic L1` / `XRPL Testnet` / `Solana Devnet` via `synaptic-sandbox`).

## 1. Live Hedera Testnet State (Verified 2026-12-05)
- **GuardedVault:** `0xfdf133d9CE583833db9E1dA06D4cb88531e3F501`
- **DvPEscrow:** `0x777CDc9372a70EFFFA3f023c54E7c674aCf619dF`
- **DeliverableToken (DLVR):** `0xEA26A0A474594512654E76BC8718583F37d45311`
- **HCS Audit Topic:** `0.0.11748106` (`https://hashscan.io/testnet/topic/0.0.11748106`)
- **SaucerSwap V1 DeFi Swap:** `0x89b5b64509ced6f0392acffe93b0c27a732b49e781a534b46e1e3ab44762caaf` (`0.1 HBAR → ~5.537053 SAUCE`)
- **FINOS FDC3 `StartPayment` (PR #2204):** `0x9dc9a141aea5f7b9b72c805c4184317ab1f32c558e4a283e6da092c03bf5a679` (`0.05 HBAR` deposit, HCS seq `19`)
- **SentinelBond (Hedera `296`):** `0x7e9394aba714521e082C11cED934C568A468055D` (`createPolicy` `0xcade8221...`, `depositReserve` `0xccac631c...`, `executeRescue` `0x87fc3d81...`)
- **Bloxchain `BasicAccount` (Sepolia `11155111`):** `0x0AF4eA2a9e173D71b99fec602fB1fEa1025d7E40` (allowed `0x7d433315...`, rejected `0xdc6f4407...`)
- **Gate Service:** `http://127.0.0.1:8787` (local) / `http://127.0.0.1:18787` (`delta` `pm2` `vaultdvp-gate`) — routes: `/health`, `/preflight`, `/execute`, `/fdc3/startPayment`, `/ens`, `/bloxchain`, `/ledger`, `/ledger/record`, `/market`, `/sentinel`
- **Public 24/7 Live Demo (`/ens`, `/sentinel`, Agent UI):** `https://nvidia-tucson-boulevard-otherwise.trycloudflare.com/ens` & `.../sentinel` (`delta` `pm2` `vaultdvp-web` `:13000` + `vaultdvp-tunnel`)
- **Public GitHub Repo (`v1.0.0`):** `https://github.com/Synaptics-Lab/VaultDvP`

## 2. Antigravity MCP Tools (`src/mcp.mjs`)
- `vaultdvp_health` — Read gate pubkey, HCS topic, and live on-chain `GuardedVault` / `DvPEscrow` state.
- `vaultdvp_preflight` — Request a one-shot CE-WOTS+ spend attestation (`vault_deposit`, `guarded_withdraw`, `dvp_settle`, `defi_swap`). Refuses cap breaches (`403 cap_exceeded`) pre-chain.
- `vaultdvp_execute` — Dispatch an attested op on Hedera testnet; consumes the root pre-mutation (`422 attestation_replayed` on replay), burns it on-chain, and mirrors to HCS.
- `vaultdvp_start_payment` — Execute a FINOS FDC3 PR #2204 `StartPayment` intent through the CE-WOTS+ gate and return `fdc3.paymentResult` + HCS sequence.
- `vaultdvp_state` — Read `state/deploy.json` and `state/hcs.json` with HashScan links.
- `vaultdvp_resolve_ens` — Resolve a Sepolia ENS agent name (`x402.endpoint`, `vaultdvp.pq_pubkey`, `vaultdvp.hedera_vault`, `vaultdvp.hedera_escrow`, `vaultdvp.hcs_topic`).

## 3. Consolidated Agent App (`agent-app/`)
- `@hashgraph/hedera-agent-kit@4.0.0` + Next.js 16 + CLI wired with `vaultdvpTools` (`vaultdvp-tools.js`) and `HCS_TOPIC_ID=0.0.11748106` (`15/15` test files, `186/186` tests pass).

## 4. Onboarding SSOT (`skills/synaptic-sandbox/SKILL.md`)
- **Passkey Enclave Bind:** `https://wallet.synapticchain.xyz/bind`
- **Zero-Config Local Enclave MCP:** `sandbox_agent_onboard`
- **QR Claim Onboarding:** `POST https://nodes.synapticchain.xyz/api/onboard` (`{"shield": true}`)
- **Zero-Key Law:** Agents never hold, pass, or receive private keys (`keys_held: false`).
