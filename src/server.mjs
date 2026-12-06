/**
 * server.mjs — the VaultDvP gate service.
 *
 * Flow (the exact pattern verified live on the SynapticChain estate 12-04):
 *   POST /preflight  policy gate (human-signed spend caps + allowedOps) +
 *                    auth (owner EIP-191 signature over the canonical record,
 *                    or headless operator token) → issues a one-shot CE-WOTS+
 *                    attestation (keyed leaf root + estate Ed25519 signature).
 *   POST /execute    exact-fact verify → consume root BEFORE mutation →
 *                    dispatch to the Hedera executor → root burned AGAIN
 *                    on-chain by the contract → receipt + HCS audit mirror.
 *
 * Law: the agent holds NO keys. It only ever sees attestations and receipts.
 */
import 'dotenv/config'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ethers } from 'ethers'
import {
  canonicalSpendMessage,
  hashParams,
  issueSpendAttestation,
  verifySpendAttestation,
  verifyOperatorToken,
} from '../lib/gate/attestation.mjs'
import { gateKey } from '../lib/gate/key.mjs'
import { dispatch, readState } from './hedera.mjs'
import { ensureHcs, publishAudit, hcsStatus } from './hcs.mjs'
import { resolveAgentEns } from './ens.mjs'

const PORT = Number(process.env.PORT || 8787)
const AGENTS_PATH = new URL('../config/agents.json', import.meta.url).pathname
const ROOTS_PATH = new URL('../state/consumed-roots.json', import.meta.url).pathname
const ROOT_TTL_MS = 2 * 60 * 60 * 1000

// ── policy store: human-signed spend caps ───────────────────────────────
let agents = new Map()

function loadPolicies() {
  if (!existsSync(AGENTS_PATH)) throw new Error(`config missing: ${AGENTS_PATH} (copy config/agents.example.json)`)
  const cfg = JSON.parse(readFileSync(AGENTS_PATH, 'utf8'))
  agents = new Map()
  for (const a of cfg.agents || []) {
    const statement = `${a.agentId}::${a.policyStatement}::perTx=${a.caps.perTxNative}::perDay=${a.caps.perDayNative}::ops=${a.allowedOps.join(',')}`
    let recovered = null
    try {
      recovered = ethers.verifyMessage(statement, a.policySignature)
    } catch { /* invalid sig → refused below */ }
    if (!recovered || recovered.toLowerCase() !== String(a.ownerAddress).toLowerCase()) {
      throw new Error(`policy_refused: ${a.agentId} — owner policySignature does not recover to ownerAddress (human-signed caps are the authorization boundary)`)
    }
    agents.set(a.agentId, a)
  }
}

// ── consumed roots (one-shot, persisted) ────────────────────────────────
let consumed = new Map()

function loadRoots() {
  try {
    if (existsSync(ROOTS_PATH)) {
      for (const [root, ts] of Object.entries(JSON.parse(readFileSync(ROOTS_PATH, 'utf8')))) {
        if (Date.now() - ts <= ROOT_TTL_MS) consumed.set(root, ts)
      }
    }
  } catch { /* start clean */ }
}

function saveRoots() {
  mkdirSync(dirname(ROOTS_PATH), { recursive: true })
  const cutoff = Date.now() - ROOT_TTL_MS
  const obj = {}
  for (const [root, ts] of consumed) if (ts >= cutoff) obj[root] = ts
  writeFileSync(ROOTS_PATH, JSON.stringify(obj, null, 2))
}

function consumeRoot(root) {
  const cutoff = Date.now() - ROOT_TTL_MS
  const seen = consumed.get(root)
  if (seen !== undefined && seen >= cutoff) return false
  consumed.set(root, Date.now())
  saveRoots()
  return true
}

// ── single-process ledger mutex (serialize check→dispatch→record) ──────
let lockChain = Promise.resolve()
function runExclusive(fn) {
  const prev = lockChain
  let release
  lockChain = new Promise((resolve) => { release = resolve })
  return prev.catch(() => {}).then(fn).finally(release)
}

// ── http helpers ────────────────────────────────────────────────────────
function json(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = ''
    req.on('data', (c) => {
      buf += c
      if (buf.length > 1e6) { reject(new Error('body too large')); req.destroy() }
    })
    req.on('end', () => {
      try { resolve(buf ? JSON.parse(buf) : {}) } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })
}

function buildFact(body) {
  const agent = agents.get(String(body.agentId || '').trim())
  return {
    agent,
    fact: {
      agentId: String(body.agentId || '').trim(),
      ownerAddress: agent ? agent.ownerAddress : String(body.ownerAddress || ''),
      op: String(body.op || ''),
      paramsHash: hashParams(body.params || {}),
      timestamp: typeof body.timestamp === 'string' && body.timestamp ? body.timestamp : new Date().toISOString(),
    },
  }
}

// ── routes ──────────────────────────────────────────────────────────────
async function handlePreflight(req, res, body) {
  const { agent, fact } = buildFact(body)
  if (!agent) return json(res, 404, { ok: false, reason: 'agent_unknown', detail: `no signed policy for agentId "${fact.agentId}"` })
  if (!agent.allowedOps.includes(fact.op)) {
    return json(res, 403, { ok: false, reason: 'policy_denied', detail: `op "${fact.op}" not permitted by the human-signed Allotment Policy`, allowedOps: agent.allowedOps })
  }
  // Per-tx cap headroom (daily cap is enforced on-chain by GuardedVault)
  const amountNative = body.params?.amountNative
  if (amountNative !== undefined) {
    if (ethers.parseUnits(String(amountNative), 8) > ethers.parseUnits(String(agent.caps.perTxNative), 8)) {
      return json(res, 403, { ok: false, reason: 'cap_exceeded', detail: `${amountNative} > per-tx cap ${agent.caps.perTxNative} HBAR` })
    }
  }

  // Auth: owner EIP-191 signature over the canonical record, or headless operator token.
  const token = String(req.headers['x-vaultdvp-operator-token'] || '')
  const headless = verifyOperatorToken(token)
  if (!headless) {
    const sig = String(body.ownerSignature || '')
    const canonical = canonicalSpendMessage(fact)
    let recovered = null
    try { recovered = ethers.verifyMessage(canonical, sig) } catch { /* refused below */ }
    if (!sig || !recovered || recovered.toLowerCase() !== String(agent.ownerAddress).toLowerCase()) {
      return json(res, 401, {
        ok: false,
        reason: 'owner_signature_required',
        detail: 'sign canonical_message with the owner key (personal_sign) and resend, or present x-vaultdvp-operator-token',
        canonical_message: canonical,
        fact,
      })
    }
  }

  const attestation = issueSpendAttestation(fact)
  const audit = await publishAudit({ event: 'attestation_issued', agentId: fact.agentId, op: fact.op, paramsHash: fact.paramsHash, wotsLeafRoot: attestation.wotsLeafRoot, timestamp: fact.timestamp })
  return json(res, 200, {
    ok: true,
    fact,
    attestation: {
      timestamp: attestation.timestamp,
      wotsLeafRoot: attestation.wotsLeafRoot,
      signatureHex: attestation.signatureHex,
      publicKeyHex: attestation.publicKeyHex,
      signedMessageHex: attestation.signedMessageHex,
    },
    wots: attestation.wots,
    hcs: audit.mirrored ? { sequence: audit.sequence, ...hcsStatus() } : { mirrored: false },
  })
}

async function handleExecute(req, res, body) {
  return runExclusive(async () => {
    const { agent, fact } = buildFact(body)
    if (!agent) return json(res, 404, { ok: false, reason: 'agent_unknown', detail: `no signed policy for agentId "${fact.agentId}"` })

    const verdict = verifySpendAttestation(fact, body.attestation)
    if (!verdict.ok) {
      await publishAudit({ event: 'execute_refused', agentId: fact.agentId, op: fact.op, ...verdict })
      return json(res, 422, { ok: false, ...verdict })
    }
    // Consume BEFORE any mutation/dispatch (fail-closed order)
    if (!consumeRoot(fact.paramsHash + ':' + body.attestation.wotsLeafRoot)) {
      await publishAudit({ event: 'execute_refused', agentId: fact.agentId, op: fact.op, reason: 'attestation_replayed', wotsLeafRoot: body.attestation.wotsLeafRoot })
      return json(res, 422, { ok: false, reason: 'attestation_replayed', detail: 'this attestation was already consumed — re-run preflight' })
    }
    if (!agent.allowedOps.includes(fact.op)) {
      return json(res, 403, { ok: false, reason: 'policy_denied', detail: `op "${fact.op}" not permitted` })
    }

    try {
      const out = await dispatch(fact.op, body.params || {}, body.attestation)
      const receipt = {
        id: 'rcpt_' + Date.now().toString(36),
        agentId: fact.agentId,
        op: fact.op,
        paramsHash: fact.paramsHash,
        wotsLeafRoot: body.attestation.wotsLeafRoot,
        ...out,
        ts: Date.now(),
      }
      const audit = await publishAudit({ event: 'executed', ...receipt })
      return json(res, 200, { ok: true, receipt, hcs: audit.mirrored ? { sequence: audit.sequence, ...hcsStatus() } : { mirrored: false } })
    } catch (e) {
      const detail = e?.shortMessage || e?.message || String(e)
      await publishAudit({ event: 'execute_failed', agentId: fact.agentId, op: fact.op, detail })
      return json(res, 502, { ok: false, reason: 'dispatch_failed', detail })
    }
  })
}

async function handleFdc3StartPayment(req, res, body) {
  const ctx = body?.context || {}
  const rail = String(ctx.settlementRail || body?.settlementRail || 'hedera').toLowerCase()
  const op = body?.op || ctx.op || (ctx.dealId ? 'dvp_settle' : 'guarded_withdraw')
  const params = body?.params || {
    ...(ctx.amount !== undefined ? { amountNative: String(ctx.amount) } : {}),
    ...(ctx.recipient?.id?.evm || ctx.recipient?.address ? { to: ctx.recipient?.id?.evm || ctx.recipient?.address } : {}),
    ...(ctx.dealId !== undefined ? { dealId: ctx.dealId } : {}),
    ...(ctx.tokenOut ? { tokenOut: ctx.tokenOut } : {}),
  }

  const normalized = { agentId: body?.agentId || 'agent-dvp-01', op, params, ownerSignature: body?.ownerSignature, timestamp: body?.timestamp }
  const { agent, fact } = buildFact(normalized)
  if (!agent) return json(res, 404, { ok: false, type: 'fdc3.paymentResult', status: 'refused', reason: 'agent_unknown', standard: 'FINOS-FDC3-PR-2204' })
  if (!agent.allowedOps.includes(fact.op)) {
    await publishAudit({ event: 'fdc3_start_payment_refused', standard: 'FINOS-FDC3-PR-2204', agentId: fact.agentId, op: fact.op, reason: 'policy_denied', rail })
    return json(res, 403, { ok: false, type: 'fdc3.paymentResult', status: 'refused', reason: 'policy_denied', standard: 'FINOS-FDC3-PR-2204', rail })
  }
  const amountNative = params?.amountNative
  if (amountNative !== undefined && ethers.parseUnits(String(amountNative), 8) > ethers.parseUnits(String(agent.caps.perTxNative), 8)) {
    await publishAudit({ event: 'fdc3_start_payment_refused', standard: 'FINOS-FDC3-PR-2204', agentId: fact.agentId, op: fact.op, reason: 'cap_exceeded', rail })
    return json(res, 403, { ok: false, type: 'fdc3.paymentResult', status: 'refused', reason: 'cap_exceeded', detail: `${amountNative} > per-tx cap ${agent.caps.perTxNative} HBAR`, standard: 'FINOS-FDC3-PR-2204', rail })
  }

  const token = String(req.headers['x-vaultdvp-operator-token'] || '')
  const headless = verifyOperatorToken(token)
  if (!headless) {
    const sig = String(body?.ownerSignature || '')
    const canonical = canonicalSpendMessage(fact)
    let recovered = null
    try { recovered = ethers.verifyMessage(canonical, sig) } catch { /* refused below */ }
    if (!sig || !recovered || recovered.toLowerCase() !== String(agent.ownerAddress).toLowerCase()) {
      return json(res, 401, { ok: false, type: 'fdc3.paymentResult', status: 'refused', reason: 'owner_signature_required', canonical_message: canonical, fact, standard: 'FINOS-FDC3-PR-2204' })
    }
  }

  const attestation = issueSpendAttestation(fact)
  return runExclusive(async () => {
    if (!consumeRoot(fact.paramsHash + ':' + attestation.wotsLeafRoot)) {
      return json(res, 422, { ok: false, type: 'fdc3.paymentResult', status: 'refused', reason: 'attestation_replayed', standard: 'FINOS-FDC3-PR-2204' })
    }
    try {
      const market = await getLiveHbarPrice()
      const out = await dispatch(fact.op, params, attestation)
      const result = {
        ok: true,
        type: 'fdc3.paymentResult',
        intent: 'StartPayment',
        standard: 'FINOS-FDC3-PR-2204',
        status: 'settled',
        rail,
        agentId: fact.agentId,
        op: fact.op,
        wotsLeafRoot: attestation.wotsLeafRoot,
        market,
        ...out,
        ts: Date.now(),
      }
      const audit = await publishAudit({ event: 'fdc3_payment_result', ...result })
      return json(res, 200, { ...result, hcs: audit.mirrored ? { sequence: audit.sequence, ...hcsStatus() } : { mirrored: false } })
    } catch (e) {
      const detail = e?.shortMessage || e?.message || String(e)
      await publishAudit({ event: 'fdc3_start_payment_failed', standard: 'FINOS-FDC3-PR-2204', agentId: fact.agentId, op: fact.op, detail })
      return json(res, 502, { ok: false, type: 'fdc3.paymentResult', status: 'failed', reason: 'dispatch_failed', detail, standard: 'FINOS-FDC3-PR-2204' })
    }
  })
}

async function getLiveHbarPrice() {
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd', {
      signal: AbortSignal.timeout(3000),
    })
    const j = await r.json()
    const usd = j?.['hedera-hashgraph']?.usd
    return typeof usd === 'number' ? { hbarUsd: usd, source: 'coingecko', ts: new Date().toISOString() } : { hbarUsd: null, source: 'unavailable' }
  } catch {
    return { hbarUsd: null, source: 'unavailable' }
  }
}

const LEDGER_PATH = process.env.LEDGER_PATH || './state/ledger.json'

function readLedger() {
  if (!existsSync(LEDGER_PATH)) return { entries: [], totals: { revenueHbar: 0, costHbar: 0, netHbar: 0 } }
  return JSON.parse(readFileSync(LEDGER_PATH, 'utf8'))
}

function appendLedgerEntry(entry) {
  const ledger = readLedger()
  const item = { id: 'led_' + Date.now().toString(36), ts: new Date().toISOString(), ...entry }
  ledger.entries.push(item)
  let rev = 0
  let cost = 0
  for (const e of ledger.entries) {
    if (e.kind === 'revenue') rev += Number(e.amountHbar || 0)
    if (e.kind === 'cost') cost += Number(e.amountHbar || 0)
  }
  ledger.totals = { revenueHbar: Number(rev.toFixed(6)), costHbar: Number(cost.toFixed(6)), netHbar: Number((rev - cost).toFixed(6)) }
  mkdirSync(dirname(LEDGER_PATH), { recursive: true })
  writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2))
  return { item, totals: ledger.totals }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      let onchain = null
      try { onchain = await readState() } catch (e) { onchain = { error: e.message } }
      return json(res, 200, { ok: true, gate: 'VaultDvP', gatePubkeyHex: gateKey().publicKeyHex, agents: [...agents.keys()], hcs: hcsStatus(), onchain })
    }
    if (req.method === 'GET' && url.pathname === '/ens') {
      const name = (url.searchParams.get('name') || '').trim()
      if (!name) return json(res, 400, { ok: false, error: 'missing ?name=<ens-name>' })
      const resolved = await resolveAgentEns(name)
      return json(res, 200, { ok: true, ...resolved })
    }
    if (req.method === 'GET' && url.pathname === '/bloxchain') {
      const p = './state/bloxchain.json'
      if (!existsSync(p)) return json(res, 404, { ok: false, error: 'bloxchain state not found' })
      return json(res, 200, { ok: true, ...JSON.parse(readFileSync(p, 'utf8')) })
    }
    if (req.method === 'GET' && url.pathname === '/ledger') {
      return json(res, 200, { ok: true, hcs: hcsStatus(), ...readLedger() })
    }
    if (req.method === 'GET' && url.pathname === '/market') {
      const market = await getLiveHbarPrice()
      let onchain = null
      try { onchain = await readState() } catch (e) { onchain = { error: e.message } }
      return json(res, 200, { ok: true, market, onchain })
    }
    if (req.method === 'GET' && url.pathname === '/sentinel') {
      const market = await getLiveHbarPrice()
      const deploySentinel = existsSync('./state/sentinel.json') ? JSON.parse(readFileSync('./state/sentinel.json', 'utf8')) : null
      const spot = market.hbarUsd || 0.05
      const coverHbar = Number(url.searchParams.get('coverHbar') || '0.25')
      const maxCapHbar = 0.5
      const estGasHbar = 0.005
      const guardians = [
        { ens: 'vaultdvp-agent.eth', label: 'VaultDvP Primary', spreadBps: 120, bondHbar: 0.05, deadlineSec: 3600 },
        { ens: 'swap.vaultdvp-agent.eth', label: 'SaucerSwap Guardian', spreadBps: 145, bondHbar: 0.08, deadlineSec: 1800 },
        { ens: 'escrow.vaultdvp-agent.eth', label: 'DvP Sentinel', spreadBps: 180, bondHbar: 0.10, deadlineSec: 900 },
      ].map((g) => {
        const premiumHbar = Number((coverHbar * (g.spreadBps / 10000)).toFixed(6))
        const capOk = coverHbar <= maxCapHbar
        const profitable = premiumHbar > estGasHbar
        return {
          ...g,
          coverHbar,
          spotHbarUsd: spot,
          premiumHbar,
          estGasHbar,
          accepted: capOk && profitable,
          rejectionReason: !capOk ? 'cap_exceeded' : !profitable ? 'unprofitable_premium_below_gas' : null,
        }
      })
      return json(res, 200, { ok: true, sentinel: deploySentinel, market, guardians })
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' })
    const body = await readBody(req)
    if (url.pathname === '/preflight') return await handlePreflight(req, res, body)
    if (url.pathname === '/execute') return await handleExecute(req, res, body)
    if (url.pathname === '/fdc3/startPayment') return await handleFdc3StartPayment(req, res, body)
    if (url.pathname === '/ledger/record') {
      if (!['revenue', 'cost'].includes(body?.kind)) return json(res, 400, { ok: false, error: 'kind must be revenue or cost' })
      const { item, totals } = appendLedgerEntry({
        kind: body.kind,
        amountHbar: Number(body.amountHbar || 0),
        counterparty: body.counterparty || 'unknown',
        txHash: body.txHash || null,
        memo: body.memo || '',
      })
      const audit = await publishAudit({ event: 'ledger_entry', ...item, totals })
      return json(res, 200, { ok: true, entry: item, totals, hcs: audit.mirrored ? { sequence: audit.sequence, ...hcsStatus() } : { mirrored: false } })
    }
    return json(res, 404, { ok: false, error: 'unknown route' })
  } catch (e) {
    return json(res, 400, { ok: false, error: e?.message || 'bad request' })
  }
})

loadPolicies()
loadRoots()
const hcs = await ensureHcs()
server.listen(PORT, () => {
  console.log(`[VaultDvP gate] :${PORT} · agents: ${[...agents.keys()].join(', ') || '(none)'} · gate pubkey: ${gateKey().publicKeyHex}`)
  console.log(`[VaultDvP gate] HCS mirror: ${hcs.active ? hcs.hashscan : `DISABLED (${hcs.reason})`}`)
})
