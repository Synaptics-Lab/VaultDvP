/**
 * attestation.mjs — VaultDvP CE-WOTS+ spend attestation (port of
 * matrix_wallet/lib/enclave/playground-attestation.ts, itself the ADR-555
 * adr555-guardian/settle-attestation pattern from synaptic-fx-terminal).
 *
 * Keyed WOTS+ leaf root (W=16, 67 HMAC-keyed chains, SHA3-256 Merkle) over the
 * canonical spend record + real estate Ed25519 signature + exact-fact equality
 * binding + TTL. One-shot-ness is enforced twice: server-side consumed-roots
 * AND on-chain root burning in GuardedVault/DvPEscrow.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { gateSign, gateVerify, gateKey } from './key.mjs'

const WOTS_W = 16
const WOTS_L1 = 64
const WOTS_L2 = 3
const WOTS_L = WOTS_L1 + WOTS_L2

const ATT_TTL_MS = (Number(process.env.VAULTDVP_ATTESTATION_TTL_S) || 600) * 1000

export function hashParams(params) {
  return createHash('sha256').update(JSON.stringify(params ?? {})).digest('hex')
}

/** Canonical record committed by both the WOTS+ pre-image and the Ed25519 signature. */
export function canonicalSpendMessage(fact) {
  return [
    'VAULTDVP-SPEND',
    'v1',
    fact.agentId,
    String(fact.ownerAddress).toLowerCase(),
    fact.op,
    fact.paramsHash,
    fact.timestamp,
  ].join('::')
}

export function generateWots(fact, seedKey) {
  const messageDigest = createHash('sha3-256').update(canonicalSpendMessage(fact)).digest()

  const nibbles = []
  let checksum = 0
  for (let i = 0; i < 32; i++) {
    const byte = messageDigest[i]
    const n1 = (byte >> 4) & 0x0f
    const n2 = byte & 0x0f
    nibbles.push(n1, n2)
    checksum += WOTS_W - 1 - n1 + (WOTS_W - 1 - n2)
  }
  nibbles.push((checksum >> 8) & 0x0f, (checksum >> 4) & 0x0f, checksum & 0x0f)

  const chainHeads = []
  for (let i = 0; i < WOTS_L; i++) {
    let h = createHmac('sha256', seedKey)
      .update(`VAULTDVP_WOTS_LEAF::${fact.agentId}::${fact.timestamp}::CHAIN_${i}`)
      .digest()
    for (let step = 0; step < nibbles[i]; step++) {
      h = createHash('sha256').update(h).digest()
    }
    chainHeads.push(h)
  }

  const rootHasher = createHash('sha3-256')
  for (const head of chainHeads) rootHasher.update(head)

  return {
    algorithm: 'WOTS+ Winternitz One-Time Signatures (RFC 8391)',
    chainCount: WOTS_L,
    digestHex: messageDigest.toString('hex'),
    wotsLeafRoot: rootHasher.digest('hex'),
    quantumSecurityBits: 128,
  }
}

export function issueSpendAttestation(fact) {
  const wots = generateWots(fact, gateKey().seed)
  const messageHex = Buffer.from(canonicalSpendMessage(fact), 'utf8').toString('hex')
  const { signatureHex, publicKeyHex } = gateSign(messageHex)
  return {
    timestamp: fact.timestamp,
    wotsLeafRoot: wots.wotsLeafRoot,
    signatureHex,
    publicKeyHex,
    signedMessageHex: messageHex,
    wots,
  }
}

export function verifySpendAttestation(fact, presented) {
  const FIELDS = ['timestamp', 'wotsLeafRoot', 'signatureHex', 'publicKeyHex', 'signedMessageHex']
  const missing = FIELDS.filter((k) => !presented || typeof presented[k] !== 'string' || !presented[k].length)
  if (missing.length) {
    return {
      ok: false,
      reason: 'attestation_required',
      detail: `no keyed attestation for fields [${missing.join(', ')}] — obtain one via POST /preflight (fail-closed, no hold)`,
    }
  }
  const { timestamp, wotsLeafRoot, signatureHex, publicKeyHex, signedMessageHex } = presented

  const recomputed = generateWots({ ...fact, timestamp }, gateKey().seed)
  if (recomputed.wotsLeafRoot !== wotsLeafRoot) {
    return { ok: false, reason: 'attestation_invalid', detail: `wots_root_mismatch (recomputed ${recomputed.wotsLeafRoot.slice(0, 16)}…)` }
  }
  if (!gateVerify(signedMessageHex, signatureHex, publicKeyHex)) {
    return { ok: false, reason: 'attestation_invalid', detail: 'ed25519_unverified: signature failed against the VaultDvP gate key' }
  }

  let parts = []
  try {
    parts = Buffer.from(signedMessageHex, 'hex').toString('utf8').split('::')
  } catch {
    parts = []
  }
  if (parts[0] !== 'VAULTDVP-SPEND' || parts[1] !== 'v1' || parts.length !== 7) {
    return { ok: false, reason: 'attestation_mismatch', detail: 'signed message is not a readable v1 VaultDvP spend record' }
  }
  const mismatches = []
  if (parts[2] !== fact.agentId) mismatches.push(`agentId committed="${parts[2]}" request="${fact.agentId}"`)
  if (parts[3] !== String(fact.ownerAddress).toLowerCase()) mismatches.push(`owner committed="${parts[3]}"`)
  if (parts[4] !== fact.op) mismatches.push(`op committed="${parts[4]}" request="${fact.op}"`)
  if (parts[5] !== fact.paramsHash) mismatches.push(`paramsHash committed="${parts[5]}"`)
  if (parts[6] !== timestamp) mismatches.push(`timestamp committed="${parts[6]}"`)
  if (mismatches.length) {
    return { ok: false, reason: 'attestation_mismatch', detail: `attestation does not commit this exact spend fact: ${mismatches.join('; ')}` }
  }

  const age = Date.now() - Date.parse(timestamp)
  if (!Number.isFinite(age) || age < -ATT_TTL_MS || age > ATT_TTL_MS) {
    return { ok: false, reason: 'attestation_expired', detail: `timestamp ${timestamp} outside ±${ATT_TTL_MS / 1000}s window — re-run preflight` }
  }
  return { ok: true }
}

/** Constant-time operator-token check (headless preflight path). Fail-closed when unset. */
export function verifyOperatorToken(token) {
  try {
    const expected = process.env.VAULTDVP_OPERATOR_TOKEN || ''
    if (!expected || !token) return false
    const a = Buffer.from(token)
    const b = Buffer.from(expected)
    return a.length === b.length && timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** 0x-prefixed bytes32 form of a WOTS+ leaf root — burned on-chain by the contracts. */
export function rootToBytes32(wotsLeafRoot) {
  if (!/^[0-9a-f]{64}$/i.test(wotsLeafRoot || '')) throw new Error('invalid wotsLeafRoot')
  return '0x' + wotsLeafRoot.toLowerCase()
}
