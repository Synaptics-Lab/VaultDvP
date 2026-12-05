# VaultDvP — Robust Agent & Operator Handoff

**Last Updated:** 2026-12-05T20:49+03:00  
**Hackathon:** ETHGlobal Agentic Markets  
**Deadline:** 2026-12-06 09:00 EST (staked ✓ 2026-12-05)  
**Working Repo:** `/Users/abdulhome/Downloads/VaultDvP` (git initialized locally; untracked files, no remote/commits yet)  
**Frozen Estate Repo:** `/Users/abdulhome/Downloads/Synaptic-Source-master` (DO NOT edit estate code; SSOT docs in `vault/`)

---

## 1. Live Hedera Testnet State (Chain 296 — All Verified)

| Component | Address / ID | Verification |
|---|---|---|
| `GuardedVault` | `0xfdf133d9CE583833db9E1dA06D4cb88531e3F501` | Deposit `0.5 HBAR` (`0x7fcc5a33...`), Withdraw `0.2 HBAR` (`0x7202871b...`), Cap breach `0.9 HBAR` → `403 cap_exceeded`, Replay → `422 attestation_replayed` |
| `DvPEscrow` | `0x777CDc9372a70EFFFA3f023c54E7c674aCf619dF` | Deal #2 settled atomically (`0.3 HBAR ↔ 10 DLVR`, `0xb983d0bd...`), Replay → `422 attestation_replayed` |
| `DeliverableToken` (DLVR) | `0xEA26A0A474594512654E76BC8718583F37d45311` | `1000 DLVR` minted to `seller` |
| HCS Audit Topic | `0.0.11748106` | `https://hashscan.io/testnet/topic/0.0.11748106` (sequence 18+ live) |
| SaucerSwap V1 `defi_swap` | Router `0.0.19264` (`0x...4b40`) | `0.1 HBAR → ~5.537053 SAUCE` (`0.0.1183558`), tx `0x89b5b64509ced6f0392acffe93b0c27a732b49e781a534b46e1e3ab44762caaf` (block `43969316`) |

### Wallets (`keys/`, mode `0600` — NEVER COMMIT)
- `owner`: `0x648Dc13204f6011c0B3718482a537c1fC2E7DD3F` (also holds `~0.049+` Sepolia ETH)
- `executor`: `0x393084cc9bf3e7d3692FA4ba0D8e54a9e80b7d99` (`EXECUTOR_PK` in `.env`)
- `seller`: `0x8b324Ca2F32Ed3Ac59c5AfC3d92C70053e37801e`
- `HEDERA_OPERATOR_ID`: `0.0.11733359` (ECDSA hex key in `.env`)
- Gate Ed25519 Pubkey: `c591b371f8d41ad34fedeef976b5083dc1b69229d90b2b92a2c34f6c7169c107`

---

## 2. Critical Technical Gotchas (Do Not Regress)
1. **Hedera EVM Weibar vs. Tinybar (`src/hedera.mjs`):**
   - JSON-RPC `tx.value` MUST be 18-decimal **weibar** (`ethers.parseEther` or `tinybar * 10_000_000_000n`).
   - Solidity `msg.value`, `capPerTx`, `priceNative`, and `address(this).balance` are 8-decimal **tinybar**.
2. **Hedera Operator Key (`scripts/fund-wallets.mjs`, `src/hcs.mjs`):**
   - `HEDERA_OPERATOR_KEY` is an **ECDSA hex** key — use `PrivateKey.fromStringECDSA(k)` and pass the `PrivateKey` object directly to `client.setOperator(id, key)` (not a closure).
3. **Dotenv in Gate (`src/server.mjs`):**
   - `import 'dotenv/config'` is required at top of `src/server.mjs`.
4. **Sepolia ENS (`src/ens.mjs`, `scripts/register-ens.mjs`):**
   - `src/ens.mjs` (`resolveAgentEns`) is tested and works live on Sepolia (`chainId: 11155111`).
   - Legacy `ETHRegistrarController`s (`0xfb3cE5D01...`, `0xFED6a969...`) have `isController: false` on Sepolia `BaseRegistrar` because Sepolia migrated `.eth` to **ENSv2 `BatchRegistrar`** (`0x4a4c8b7cdab6b19dc2cdb417cdb53a2ccbaf5322`). Register `vaultdvp-agent.eth` via `https://sepolia.app.ens.domains/` if needed, and set the 5 text records (`x402.endpoint`, `vaultdvp.pq_pubkey`, `vaultdvp.hedera_vault`, `vaultdvp.hedera_escrow`, `vaultdvp.hcs_topic`).

---

## 3. Integrations Completed
- **Antigravity MCP (`src/mcp.mjs` + `~/.gemini/antigravity/mcp_config.json`):**
  - Exposes `vaultdvp_health`, `vaultdvp_preflight`, `vaultdvp_execute`, `vaultdvp_state`, `vaultdvp_resolve_ens` directly inside Antigravity.
- **Next.js + CLI Agent App (`agent-app/`):**
  - `@hashgraph/hedera-agent-kit@4.0.0` + `ai@6` wired with `vaultdvpTools` (`vaultdvp-tools.js`), `synaptic-sandbox/SKILL.md` SSOT (`system-prompt.js`), and `.env` (`0.0.11733359`, `HCS_TOPIC_ID=0.0.11748106`).
  - Verified `15/15` test files (`186/186` tests) passing via `npm test`.
  - Needs `OPENAI_API_KEY` (or `ANTHROPIC_API_KEY`) in `agent-app/.env` only if launching the standalone Next.js UI.
- **Skills:** `SKILL.md` + `skills/synaptic-sandbox/SKILL.md` synced.

---

## 4. Remaining Work Before Submission (`2026-12-06 09:00 EST`)
1. **Optional ENS UI Claim (`n14`):** Claim `vaultdvp-agent.eth` on `https://sepolia.app.ens.domains/` with `owner` (`0x648Dc132...`) and set the 5 text records, then re-verify `vaultdvp_resolve_ens`.
2. **Stretch (`n13` Tachi Signet):** Cut-first unless spare time remains after video + submission.
3. **Create `FEEDBACK.md`:** Document Hedera Agent Kit / Hashio weibar-vs-tinybar / HCS / ENSv2 Sepolia learnings.
4. **Demo Video (`≤5 min`):** Record the 8-beat + SaucerSwap DeFi + Antigravity MCP / HashScan trail.
5. **GitHub Push (only on operator order):** Verify `.gitignore` excludes `.env`, `keys/`, `state/consumed-roots.json`, `agent-app/.env`, `agent-app/node_modules`, `node_modules/`, then push to `Synaptics-Lab/VaultDvP` and submit all tracks.
