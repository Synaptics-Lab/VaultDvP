/**
 * key.mjs — VaultDvP attestation key custody.
 * Port of matrix_wallet/lib/enclave/playground-key.ts (itself a port of
 * synaptic-fx-terminal/lib/enclave/enclave-key.ts — UTA-2026-10-03-001 F-8A /
 * ADV-F-23 discipline): real Ed25519 key persisted at 0600, fail-closed on
 * wider mode, seed never leaves this module, only pubkeys/sigs on the wire.
 */
import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as edSign,
  verify as edVerify,
} from 'node:crypto'
import { readFileSync, writeFileSync, openSync, closeSync, statSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const DEFAULT_KEY_PATH = './keys/vaultdvp-enclave-attest.key'

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b6570', 'hex')
const PKCS8_ED25519_SEED_WRAP = Buffer.from('04220420', 'hex')

let cached = null

function enforceMode0600(path) {
  const mode = statSync(path).mode & 0o777
  if (mode !== 0o600) {
    throw new Error(`vaultdvp_key_mode_refused: ${path} is mode ${mode.toString(8)} — key custody requires 0600 (fail-closed)`)
  }
}

function materialize(seed) {
  const priv = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, PKCS8_ED25519_SEED_WRAP, seed]),
    format: 'der',
    type: 'pkcs8',
  })
  const spki = createPublicKey(priv).export({ format: 'der', type: 'spki' })
  return { priv, publicKeyHex: Buffer.from(spki.subarray(spki.length - 32)).toString('hex'), seed }
}

function loadOrCreateKey(path) {
  if (existsSync(path)) {
    enforceMode0600(path)
    const doc = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof doc?.seed !== 'string' || !/^[0-9a-f]{64}$/.test(doc.seed)) {
      throw new Error(`vaultdvp_key_malformed: ${path} — expected {seed: 64 hex chars} only`)
    }
    return materialize(Buffer.from(doc.seed, 'hex'))
  }
  const seed = randomBytes(32)
  const doc =
    JSON.stringify(
      { algorithm: 'Ed25519 seed (RFC 8032), 32 bytes hex', created_at: new Date().toISOString(), seed: seed.toString('hex') },
      null,
      2,
    ) + '\n'
  mkdirSync(dirname(path), { recursive: true })
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, doc)
  } finally {
    closeSync(fd)
  }
  enforceMode0600(path)
  return materialize(seed)
}

export function gateKey(path = process.env.VAULTDVP_ENCLAVE_KEY_PATH || DEFAULT_KEY_PATH) {
  cached ??= loadOrCreateKey(path)
  return cached
}

export function gateSign(messageHex) {
  const k = gateKey()
  return { signatureHex: edSign(null, Buffer.from(messageHex, 'hex'), k.priv).toString('hex'), publicKeyHex: k.publicKeyHex }
}

export function gateVerify(messageHex, signatureHex, publicKeyHex) {
  const k = gateKey()
  // Fail-closed pubkey binding: only the estate gate key verifies.
  if (publicKeyHex !== undefined && publicKeyHex !== k.publicKeyHex) return false
  try {
    return edVerify(null, Buffer.from(messageHex, 'hex'), k.priv, Buffer.from(signatureHex, 'hex'))
  } catch {
    return false
  }
}
