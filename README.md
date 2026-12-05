![VaultDvP Banner](./assets/banner.png)

# VaultDvP `v1.0.0` — the post-quantum agent that provably cannot overspend

**ETHGlobal Agentic Markets · Hedera (`v1.0.0`) · FINOS FDC3 PR #2204 · ParticleCS / Bloxchain (`@bloxchain/sdk@2.0.2`) · ENS**

Every agentic-payments demo hands an LLM a bearer key and hopes the prompt holds. VaultDvP is the opposite: a **human-signed spend policy** is the only authorization boundary, every spend carries a **one-shot CE-WOTS+ attestation** (hash-based, quantum-resistant), and **Delivery-versus-Payment settles atomically on Hedera testnet** — payment and delivery in a single transaction, with the authorization root burned on-chain so no spend can ever replay.

The gate is not theoretical: the identical instrument runs in production on the SynapticChain estate (ADR-555 lineage) and was verified live on 2026-12-04 — including the cryptographic proof that bot keys can no longer be derived from public identifiers.

## The problem

Autonomous agents transacting in markets need three properties nobody's stack delivers together:

1. **Bounded authority** — an agent may spend *within* a human-signed allowance, never beyond it.
2. **Replay-proof spends** — a captured authorization must be worth exactly one spend.
3. **Atomic DvP** — delivery and payment swap together, or not at all.

Bearer-key agents fail all three: leak the key → drain the wallet; capture a request → replay it; two-legged settlement → leg risk.

## The VaultDvP answer

```
 HUMAN (owner)                     GATE SERVICE (custody)              HEDERA TESTNET
 ─────────────                     ──────────────────────              ──────────────
 signs spend policy  ────────────►  policy store: caps, allowedOps
 (personal_sign; encl.             0600 Ed25519 key custody
  passkey in production)                │
                                        ▼
 AGENT (holds NO keys)             POST /preflight
   │  intent {op, params}  ──────►  policy gate: op allowed? cap headroom?
   │                               auth: owner signature OR operator token
   │  ◄────── CE-WOTS+ attestation  issue: keyed 67-chain WOTS+ leaf root
   │           {wotsLeafRoot,        (HMAC under enclave seed, SHA3-256
   │            signatureHex, …}      Merkle) + estate Ed25519 signature
   ▼
 POST /execute ─────────────────►  verify: root re-derives · Ed25519 ·
                                    EXACT-fact equality · TTL ±600s
                                   consume root BEFORE mutation
                                   dispatch via executor key ────────────►  GuardedVault.guardedWithdraw
   ◄────────── receipt + HCS seq                                            (caps enforced IN CONTRACT,
                                                                            root BURNED on-chain)
                                                                           DvPEscrow.settle
                                                                            (payment ↔ delivery atomic,
                                                                             root burned)
                                        │
                                        ▼
                                   HCS topic: every attestation, receipt,
                                   and refusal — immutable, hashscan-verifiable
```

Canonical spend record (what the WOTS+ pre-image and Ed25519 signature commit to):
`VAULTDVP-SPEND::v1::<agentId>::<ownerAddress>::<op>::<paramsHash>::<timestamp>`

## Contracts (Hedera testnet, chain 296)

| Contract | Role | Guards |
|---|---|---|
| `GuardedVault.sol` | agent treasury | only gate executor may withdraw; per-tx + per-day caps in contract; one-shot root burn |
| `DvPEscrow.sol` | atomic DvP | seller escrows ERC20 delivery; settle requires exact price + unburned root; payment and delivery in one tx; TTL refund |
| `DeliverableToken.sol` | demo deliverable (DLVR) | minimal ERC20 standing in for a tokenized dataset/license/quota |

## Live Deployment (Hedera Testnet, Chain 296)

| Asset | Address / ID | HashScan |
|---|---|---|
| `GuardedVault` | `0xfdf133d9CE583833db9E1dA06D4cb88531e3F501` | [View](https://hashscan.io/testnet/address/0xfdf133d9CE583833db9E1dA06D4cb88531e3F501) |
| `DvPEscrow` | `0x777CDc9372a70EFFFA3f023c54E7c674aCf619dF` | [View](https://hashscan.io/testnet/address/0x777CDc9372a70EFFFA3f023c54E7c674aCf619dF) |
| `DeliverableToken` (DLVR) | `0xEA26A0A474594512654E76BC8718583F37d45311` | [View](https://hashscan.io/testnet/address/0xEA26A0A474594512654E76BC8718583F37d45311) |
| HCS Audit Topic | `0.0.11748106` | [View](https://hashscan.io/testnet/topic/0.0.11748106) |
| SaucerSwap V1 DeFi Swap (`0.1 HBAR → SAUCE`) | `0x89b5b64509ced6f0392acffe93b0c27a732b49e781a534b46e1e3ab44762caaf` | [View](https://hashscan.io/testnet/transaction/0x89b5b64509ced6f0392acffe93b0c27a732b49e781a534b46e1e3ab44762caaf) |
| FINOS FDC3 `StartPayment` (`0.05 HBAR` deposit, HCS seq `19`) | `0x9dc9a141aea5f7b9b72c805c4184317ab1f32c558e4a283e6da092c03bf5a679` | [View](https://hashscan.io/testnet/transaction/0x9dc9a141aea5f7b9b72c805c4184317ab1f32c558e4a283e6da092c03bf5a679) |

## FINOS FDC3 `StartPayment` (PR #2204) & Cross-Rail Settlement
- **FINOS FDC3 PR #2204 (`finos/FDC3:main`, merged `2026-10-08T08:17:50Z`):** VaultDvP natively speaks the `StartPayment` → `PaymentResult` standard we authored at the Linux Foundation via `POST /fdc3/startPayment` and MCP `vaultdvp_start_payment` (enforcing CE-WOTS+ caps and HCS auditing on every intent).
- **Cross-Rail Enclave Routing (`synaptic-sandbox`):** Hedera Testnet (`GuardedVault`, `DvPEscrow`, SaucerSwap V1) pairs with SynapticChain L1 (`corridor_swap`), XRPL Testnet (`xrpl_escrow`), and Solana Devnet Token-2022 OUSD (`solana_ousd`) under the same enclave-allowance model (cross-rail sandbox calls run in `[SIMULATED DRY-RUN]` until `SANDBOX_EXEC_MODE=live` with an active allotment).
- **Bloxchain Protocol (Sepolia `11155111`):** Governed `BasicAccount` `0x0AF4eA2a9e173D71b99fec602fB1fEa1025d7E40` (allowed tx `0x7d4333157e25eb4a343919ae441c368e307d9630af887c1fec5ddd34ae1603f7`, rejected unauthorized tx `0xdc6f440709b94094841e07d14fb16cedbad7dca68c8998b48e3a470b908d7ac3`). See [FEEDBACK.md](./FEEDBACK.md).

## Antigravity MCP & Agent UI
- **Antigravity MCP (`src/mcp.mjs`):** Exposes `vaultdvp_health`, `vaultdvp_preflight`, `vaultdvp_execute`, `vaultdvp_state`, and `vaultdvp_resolve_ens` directly inside Antigravity (`keys_held: false`).
- **Next.js Agent App (`agent-app/`):** Official `@hashgraph/hedera-agent-kit` + AI SDK chat UI (`15/15` test files, `186/186` tests passing) wired to the `:8787` gate + HCS topic `0.0.11748106`.

## How the Agent Makes Its Decisions (Smartest DeFi Agent)

1. **Intent & Market Context:** The agent (`agent-app/` via `@hashgraph/hedera-agent-kit` or MCP `vaultdvp_preflight`) evaluates live vault headroom, `DvPEscrow` deal terms, and SaucerSwap V1 pool routing (`0.0.19264`) before proposing an action (`deposit`, `withdraw`, `dvp_settle`, or `defi_swap`).
2. **Policy & Risk Gate (`POST /preflight`):** Every proposed action is checked against the human-signed spend policy (`config/agents.json`: `allowedOps`, `0.5 HBAR/tx` cap, `2.0 HBAR/day` rolling cap). Out-of-policy moves are refused (`403 cap_exceeded`) before any key touches the chain.
3. **One-Shot Cryptographic Authorization:** In-policy moves receive a keyed 67-chain CE-WOTS+ leaf root + Ed25519 signature bound to the exact `{agentId, ownerAddress, op, paramsHash, timestamp}` tuple.
4. **Atomic Execution & Replay Burn (`POST /execute`):** The gate consumes the root server-side, dispatches via the isolated executor key, and the Hedera contracts (`GuardedVault`, `DvPEscrow`) enforce caps and burn the root on-chain.
5. **Immutable Audit Trail (HCS):** Every preflight decision, executed tx hash, and policy refusal is logged to Hedera Consensus Service topic `0.0.11748106`.

## Why post-quantum matters here

CE-WOTS+ (Winternitz One-Time Signatures, RFC 8391 lineage) is **hash-based** — it does not rest on elliptic-curve hardness. Chain seeds are HMAC-keyed under a 0600-custodied Ed25519 seed (never derived from public inputs — the ADV-F-23 forgery class, closed at birth). One-time-ness is enforced twice: server-side consumed-roots and on-chain root burning. An agent authorization captured today is unusable tomorrow — by replay *or* by a future quantum adversary.

## Run it

```bash
cp .env.example .env            # fill HEDERA_OPERATOR_* (faucet), RPC defaults fine
npm install
node scripts/make-wallets.mjs   # owner / executor / seller (0600, never printed)
node scripts/fund-wallets.mjs 5 # operator → demo wallets, with readback
npx hardhat compile
node scripts/setup-agent.mjs    # owner SIGNS the spend policy → config/agents.json
node scripts/deploy.mjs         # 3 contracts → state/deploy.json
npm run gate                    # gate service :8787 (+ HCS topic)
node scripts/demo-agent.mjs     # the 8-beat E2E — all real txs, all real refusals
```

## The demo battery (all real, no mocks)

1. Health: gate pubkey, HCS topic, on-chain caps
2. Autonomous deposit — headless operator-token path
3. Owner-authorized withdraw — human `personal_sign` ceremony (enclave stand-in)
4. Over-cap withdraw → **403 refused by the signed policy**
5. Replay consumed attestation → **422 attestation_replayed**
6. DvP settle → payment ↔ delivery atomic, root burned on-chain
7. Replay settle attestation → **422 refused** (on-chain burn backs it)
8. Full audit trail on HCS (hashscan link)

## Honest disclosures

- The WOTS+ leaf root is a **keyed commitment** (Merkle hash of keyed chains) with one-time-ness enforced by consumed-roots + on-chain burns — the authoritative authenticity proof is the real Ed25519 signature. This is the production estate's ADR-555 construction, ported faithfully.
- The demo owner key is a local ceremony key (0600). In production the same signature comes from a Secure Enclave passkey (`window.synapticEnclave.signMessage`) — the bind ceremony is live on wallet.synapticchain.xyz.
- HCS mirroring degrades gracefully (gate keeps working, mirror status reported honestly in `/health`).

## Tracks

- **Hedera** — guarded vault + atomic DvP escrow on testnet, HCS decision trail (guardrails + audit-trail bonus criteria).
- **ENS** — agent names + text records (x402 endpoint, PQ gate pubkey fingerprint) for counterparty discovery. _(status: pending)_
- **Tachi** — x402 guarded settlement leg on Bitcoin Signet SatVM. _(stretch)_

## Versions (`v1.0.0`)

| Component | Exact Version / Standard |
|---|---|
| `vaultdvp` (root gate + contracts + MCP) | `1.0.0` (`VAULTDVP-SPEND::v1`) |
| `hedera-agent-app` (`agent-app/`) | `0.1.0` (`@hashgraph/hedera-agent-kit@4.0.0`, `@hiero-ledger/sdk@2.84.0`, `next@16.2.6`) |
| `@bloxchain/contracts` / `@bloxchain/sdk` | `2.0.0` / `2.0.2` (`createx-v1.1.0` on Sepolia `11155111`) |
| FINOS FDC3 Standard | `StartPayment` / `PaymentResult` (`finos/FDC3#2204`, merged `2026-10-08`) |
| Solidity / Hardhat / Node | `0.8.24` / `2.22.17` / `>=22.0.0` |

## Team

Abdul Shabazz — [SynapticChain](https://synapticchain.xyz)
