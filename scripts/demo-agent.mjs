/**
 * demo-agent.mjs — the full VaultDvP story as one executable script.
 * Every step is a REAL Hedera testnet transaction or a REAL refusal — no
 * mocks, no simulation. This is also the ≤5-min video run sheet.
 *
 * Beats:
 *  1. health: gate pubkey, HCS topic, on-chain state
 *  2. autonomous deposit (headless operator-token path)
 *  3. owner-authorized guarded withdraw (human personal_sign ceremony beat)
 *  4. over-cap withdraw → REFUSED by the signed policy (guardrail)
 *  5. replay of a consumed attestation → REFUSED (one-shot WOTS+ root)
 *  6. DvP: seller escrows DLVR, agent settles atomically (payment ↔ delivery
 *     in one tx, root burned on-chain)
 *  7. replay the settle attestation → REFUSED
 *  8. HCS audit trail summary (hashscan link)
 *
 * Prereqs: gate running (npm run gate), contracts deployed, wallets funded.
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { ethers } from 'ethers'

const GATE = process.env.GATE_URL || `http://127.0.0.1:${process.env.PORT || 8787}`
const HBAR = 8
const key = (n) => JSON.parse(readFileSync(new URL(`../keys/${n}-wallet.json`, import.meta.url), 'utf8'))
const deploy = JSON.parse(readFileSync(new URL('../state/deploy.json', import.meta.url), 'utf8'))
const agentsCfg = JSON.parse(readFileSync(new URL('../config/agents.json', import.meta.url), 'utf8'))
const agentId = agentsCfg.agents[0].agentId

const provider = new ethers.JsonRpcProvider(deploy.rpc, deploy.chainId)
const owner = new ethers.Wallet(key('owner').privateKey, provider)
const seller = new ethers.Wallet(key('seller').privateKey, provider)
const operatorToken = process.env.VAULTDVP_OPERATOR_TOKEN || ''

const step = (n, s) => console.log(`\n═══ BEAT ${n}: ${s} ═══`)
async function gate(path, body, headers = {}) {
  const res = await fetch(`${GATE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  return { status: res.status, data: await res.json().catch(() => ({})) }
}
const tokHeader = operatorToken ? { 'x-vaultdvp-operator-token': operatorToken } : {}

/** Headless path: operator token → preflight → execute. */
async function agentAction(op, params, label) {
  const pf = await gate('/preflight', { agentId, op, params }, tokHeader)
  if (!pf.data.ok) return { ok: false, stage: 'preflight', status: pf.status, data: pf.data }
  const ex = await gate('/execute', { agentId, op, params, attestation: pf.data.attestation })
  return { ok: ex.data.ok === true, stage: 'execute', status: ex.status, data: ex.data, attestation: pf.data.attestation }
}

// ── Beat 1: health ──────────────────────────────────────────────────────
step(1, 'gate health — custody pubkey, HCS topic, on-chain caps')
const health = await (await fetch(`${GATE}/health`)).json()
console.log('gate pubkey:', health.gatePubkeyHex)
console.log('HCS:', health.hcs?.active ? health.hcs.hashscan : `DISABLED (${health.hcs?.reason})`)
console.log('on-chain:', JSON.stringify({
  vaultBalance: health.onchain?.vaultBalanceTinybar,
  capPerTx: health.onchain?.capPerTxTinybar,
  capPerDay: health.onchain?.capPerDayTinybar,
  nextDealId: health.onchain?.nextDealId,
}))

// ── Beat 2: autonomous deposit (headless) ──────────────────────────────
step(2, 'agent deposits 0.5 HBAR into its GuardedVault (headless operator-token path)')
const dep = await agentAction('vault_deposit', { amountNative: '0.5' })
console.log(dep.ok ? `✓ tx ${dep.data.receipt.txHash}` : `✗ ${dep.stage} ${dep.status}: ${dep.data.reason || dep.data.error} — ${dep.data.detail || ''}`)

// ── Beat 3: owner-authorized guarded withdraw (human ceremony) ─────────
step(3, 'owner authorizes a 0.2 HBAR withdraw via personal_sign (enclave-ceremony stand-in)')
{
  const params = { amountNative: '0.2', to: owner.address }
  const first = await gate('/preflight', { agentId, op: 'guarded_withdraw', params })
  if (first.status === 401 && first.data.canonical_message) {
    console.log('gate demanded owner signature over:', first.data.canonical_message)
    const sig = await owner.signMessage(first.data.canonical_message)
    const pf = await gate('/preflight', { agentId, op: 'guarded_withdraw', params, timestamp: first.data.fact.timestamp, ownerSignature: sig })
    if (pf.data.ok) {
      const ex = await gate('/execute', { agentId, op: 'guarded_withdraw', params, attestation: pf.data.attestation })
      console.log(ex.data.ok ? `✓ withdraw tx ${ex.data.receipt.txHash} — root burned on-chain` : `✗ execute ${ex.status}: ${ex.data.reason} — ${ex.data.detail}`)
      var withdrawAttestation = pf.data.attestation
      var withdrawParams = params
    } else {
      console.log('✗ signed preflight refused:', pf.status, JSON.stringify(pf.data))
    }
  } else {
    console.log('unexpected preflight response:', first.status, JSON.stringify(first.data))
  }
}

// ── Beat 4: over-cap attempt → refused by policy ───────────────────────
step(4, 'agent tries 0.9 HBAR withdraw (> 0.5 per-tx cap) — human-signed policy REFUSES')
{
  const over = await gate('/preflight', { agentId, op: 'guarded_withdraw', params: { amountNative: '0.9' } }, tokHeader)
  console.log(`preflight → ${over.status} ${over.data.reason}: ${over.data.detail}`)
  if (over.status !== 403) console.log('⚠ expected 403 cap_exceeded')
}

// ── Beat 5: replay a consumed attestation → refused ────────────────────
step(5, 'replay the consumed withdraw attestation — one-shot root REFUSES')
if (typeof withdrawAttestation !== 'undefined') {
  const replay = await gate('/execute', { agentId, op: 'guarded_withdraw', params: withdrawParams, attestation: withdrawAttestation })
  console.log(`execute → ${replay.status} ${replay.data.reason}: ${replay.data.detail}`)
  if (replay.status !== 422) console.log('⚠ expected 422 attestation_replayed')
} else {
  console.log('skipped (beat 3 did not produce an attestation)')
}

// ── Beat 6: DvP atomic settle ──────────────────────────────────────────
step(6, 'DvP: seller escrows 10 DLVR @ 0.3 HBAR — agent settles atomically')
{
  const tokenAbi = JSON.parse(readFileSync(new URL('../artifacts/contracts/DeliverableToken.sol/DeliverableToken.json', import.meta.url), 'utf8')).abi
  const escrowAbi = JSON.parse(readFileSync(new URL('../artifacts/contracts/DvPEscrow.sol/DvPEscrow.json', import.meta.url), 'utf8')).abi
  const token = new ethers.Contract(deploy.deliverableToken, tokenAbi, seller)
  const escrow = new ethers.Contract(deploy.dvpEscrow, escrowAbi, seller)
  const amount = ethers.parseUnits('10', HBAR)
  const price = ethers.parseUnits('0.3', HBAR)

  const ap = await token.approve(deploy.dvpEscrow, amount); await ap.wait()
  console.log('seller approved escrow for 10 DLVR')
  const openTx = await escrow.openDeal(deploy.executor, deploy.deliverableToken, amount, price, 3600)
  const openRc = await openTx.wait()
  let dealId = 0n
  for (const l of openRc.logs) {
    try {
      const p = escrow.interface.parseLog(l)
      if (p?.name === 'DealOpened') {
        dealId = p.args.id
        break
      }
    } catch {
      /* foreign event */
    }
  }
  console.log(`deal #${dealId} opened · tx ${openRc.hash}`)

  const settled = await agentAction('dvp_settle', { dealId: Number(dealId) })
  console.log(settled.ok ? `✓ ${settled.data.receipt.detail}\n  tx ${settled.data.receipt.txHash}` : `✗ ${settled.stage} ${settled.status}: ${settled.data.reason} — ${settled.data.detail}`)
  var settleAttestation = settled.attestation
  var settleParams = { dealId: Number(dealId) }
}

// ── Beat 7: replay the settle attestation → refused ────────────────────
step(7, 'replay the settle attestation — REFUSED (off-chain root + on-chain burn)')
if (typeof settleAttestation !== 'undefined') {
  const replay = await gate('/execute', { agentId, op: 'dvp_settle', params: settleParams, attestation: settleAttestation })
  console.log(`execute → ${replay.status} ${replay.data.reason}: ${replay.data.detail}`)
} else {
  console.log('skipped (beat 6 did not produce an attestation)')
}

// ── Beat 8: audit trail ────────────────────────────────────────────────
step(8, 'every event above is mirrored to HCS — immutable, timestamped, public')
const h2 = await (await fetch(`${GATE}/health`)).json()
console.log('HCS topic:', h2.hcs?.hashscan || '(disabled)')
console.log('\nVaultDvP: the agent never held a key, never exceeded a cap, and could never replay a spend.')
