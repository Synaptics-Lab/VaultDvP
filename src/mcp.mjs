#!/usr/bin/env node
/**
 * mcp.mjs — Zero-dependency stdio MCP server for VaultDvP.
 * Exposes policy-bounded CE-WOTS+ spend gate tools directly to Antigravity
 * without exposing any private keys to the LLM.
 */
import readline from 'node:readline'
import { readFileSync, existsSync } from 'node:fs'
import { resolveAgentEns } from './ens.mjs'

const GATE_URL = () => process.env.VAULTDVP_GATE_URL || 'http://127.0.0.1:8787'

function gateHeaders() {
  const h = { 'content-type': 'application/json' }
  if (process.env.VAULTDVP_OPERATOR_TOKEN) {
    h['x-vaultdvp-operator-token'] = process.env.VAULTDVP_OPERATOR_TOKEN
  }
  return h
}

const TOOLS = [
  {
    name: 'vaultdvp_health',
    description: 'Read VaultDvP gate health, enclave pubkey, HCS audit topic, and live on-chain GuardedVault / DvPEscrow state on Hedera testnet.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vaultdvp_preflight',
    description: 'Request a one-shot CE-WOTS+ spend attestation from the VaultDvP gate service (enforces human-signed per-tx/per-day caps and allowedOps pre-chain).',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', default: 'agent-dvp-01' },
        op: { type: 'string', enum: ['vault_deposit', 'guarded_withdraw', 'dvp_settle', 'defi_swap'] },
        params: { type: 'object' },
      },
      required: ['op', 'params'],
    },
  },
  {
    name: 'vaultdvp_execute',
    description: 'Execute a preflight-attested VaultDvP operation on Hedera testnet (consumes one-shot root pre-mutation, burns it on-chain, mirrors receipt to HCS).',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', default: 'agent-dvp-01' },
        op: { type: 'string', enum: ['vault_deposit', 'guarded_withdraw', 'dvp_settle', 'defi_swap'] },
        params: { type: 'object' },
        attestation: { type: 'object' },
      },
      required: ['op', 'params', 'attestation'],
    },
  },
  {
    name: 'vaultdvp_state',
    description: 'Read local VaultDvP deployment addresses (state/deploy.json) and HCS topic (state/hcs.json) with HashScan URLs.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vaultdvp_resolve_ens',
    description: 'Resolve an ENS agent name on Ethereum Sepolia for counterparty discovery (x402.endpoint, vaultdvp.pq_pubkey, vaultdvp.hedera_vault, vaultdvp.hedera_escrow, vaultdvp.hcs_topic).',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', default: 'vaultdvp-agent.eth' } },
    },
  },
  {
    name: 'vaultdvp_start_payment',
    description: 'Execute a FINOS FDC3 PR #2204 StartPayment intent through the VaultDvP CE-WOTS+ policy gate and settle on Hedera testnet, returning an FDC3 PaymentResult + HCS audit sequence.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', default: 'agent-dvp-01' },
        op: { type: 'string', enum: ['vault_deposit', 'guarded_withdraw', 'dvp_settle', 'defi_swap'] },
        amount: { type: 'string' },
        currency: { type: 'string', default: 'HBAR' },
        settlementRail: { type: 'string', default: 'hedera' },
        params: { type: 'object' },
      },
      required: ['op', 'params'],
    },
  },
]

async function callTool(name, args = {}) {
  switch (name) {
    case 'vaultdvp_health': {
      const res = await fetch(`${GATE_URL()}/health`)
      return await res.json()
    }
    case 'vaultdvp_preflight': {
      const res = await fetch(`${GATE_URL()}/preflight`, {
        method: 'POST',
        headers: gateHeaders(),
        body: JSON.stringify({ agentId: args.agentId || 'agent-dvp-01', op: args.op, params: args.params }),
      })
      return { status: res.status, ...(await res.json()) }
    }
    case 'vaultdvp_execute': {
      const res = await fetch(`${GATE_URL()}/execute`, {
        method: 'POST',
        headers: gateHeaders(),
        body: JSON.stringify({
          agentId: args.agentId || 'agent-dvp-01',
          op: args.op,
          params: args.params,
          attestation: args.attestation,
        }),
      })
      return { status: res.status, ...(await res.json()) }
    }
    case 'vaultdvp_state': {
      const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null)
      const deploy = readJson(new URL('../state/deploy.json', import.meta.url).pathname)
      const hcs = readJson(new URL('../state/hcs.json', import.meta.url).pathname)
      return {
        deploy,
        hcs: hcs ? { ...hcs, hashscan: `https://hashscan.io/testnet/topic/${hcs.topicId}` } : null,
      }
    }
    case 'vaultdvp_resolve_ens': {
      return await resolveAgentEns(args.name || undefined)
    }
    case 'vaultdvp_start_payment': {
      const res = await fetch(`${GATE_URL()}/fdc3/startPayment`, {
        method: 'POST',
        headers: gateHeaders(),
        body: JSON.stringify({
          intent: 'StartPayment',
          standard: 'FINOS-FDC3-PR-2204',
          agentId: args.agentId || 'agent-dvp-01',
          op: args.op,
          context: {
            type: 'fdc3.payment',
            amount: args.amount || args.params?.amountNative,
            currency: args.currency || 'HBAR',
            settlementRail: args.settlementRail || 'hedera',
          },
          params: args.params,
        }),
      })
      return { status: res.status, ...(await res.json()) }
    }
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', async (line) => {
  if (!line.trim()) return
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return
  }
  const { id, method, params } = req
  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'vaultdvp-mcp', version: '1.0.0' },
        },
      })
    } else if (method === 'notifications/initialized') {
      // no-op
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
    } else if (method === 'tools/call') {
      const out = await callTool(params?.name, params?.arguments || {})
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] },
      })
    } else if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: String(err?.message || err) }] },
      })
    }
  }
})
