/**
 * hcs.mjs — immutable audit trail on Hedera Consensus Service.
 * Every gate event (attestation issued, verified, refused, receipt, on-chain
 * tx hash) is mirrored to an HCS topic: timestamped, ordered, verifiable on
 * hashscan. This is the Hedera bonus-criteria trail — guardrails + decision
 * audit for an autonomous agent.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction } from '@hashgraph/sdk'

const STATE_PATH = new URL('../state/hcs.json', import.meta.url).pathname

let client = null
let topicId = null
let active = false

function loadState() {
  try {
    if (existsSync(STATE_PATH)) return JSON.parse(readFileSync(STATE_PATH, 'utf8'))
  } catch { /* recreate */ }
  return {}
}

function saveState(s) {
  mkdirSync(dirname(STATE_PATH), { recursive: true })
  writeFileSync(STATE_PATH, JSON.stringify(s, null, 2))
}

export async function ensureHcs() {
  const opId = process.env.HEDERA_OPERATOR_ID
  const opKey = process.env.HEDERA_OPERATOR_KEY
  if (!opId || !opKey) {
    return { active: false, reason: 'HEDERA_OPERATOR_ID/KEY not set — mirror disabled' }
  }
  try {
    const parseKey = (k) => (k.startsWith('0x') || k.length === 64 ? PrivateKey.fromStringECDSA(k) : PrivateKey.fromStringDER(k))
    client = Client.forTestnet().setOperator(opId, parseKey(opKey))
    const st = loadState()
    if (st.topicId) {
      topicId = st.topicId
    } else {
      const res = await new TopicCreateTransaction().setTopicMemo('VaultDvP gate audit trail (ETHGlobal Agentic Markets)').execute(client)
      const rc = await res.getReceipt(client)
      topicId = rc.topicId.toString()
      saveState({ ...st, topicId })
    }
    active = true
    return { active: true, topicId, hashscan: `https://hashscan.io/testnet/topic/${topicId}` }
  } catch (e) {
    active = false
    return { active: false, reason: e?.message || String(e) }
  }
}

/** Publish one audit event. Never throws — a mirror outage must not wedge the gate; the refusal is recorded locally instead. */
export async function publishAudit(event) {
  const record = { ts: new Date().toISOString(), ...event }
  if (!active || !client || !topicId) {
    return { mirrored: false, record }
  }
  try {
    const res = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(JSON.stringify(record))
      .execute(client)
    const rc = await res.getReceipt(client)
    return { mirrored: true, sequence: Number(rc.topicSequenceNumber.toString()), topicId, record }
  } catch (e) {
    return { mirrored: false, reason: e?.message || String(e), record }
  }
}

export function hcsStatus() {
  return {
    active,
    topicId,
    hashscan: topicId ? `https://hashscan.io/testnet/topic/${topicId}` : null,
  }
}
