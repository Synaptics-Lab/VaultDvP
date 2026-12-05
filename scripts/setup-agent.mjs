/**
 * setup-agent.mjs — write config/agents.json with the owner's REAL signature
 * over the policy statement (personal_sign with keys/owner-wallet.json).
 * This signature is the authorization boundary: the gate service refuses to
 * load any policy that doesn't recover to its stated owner.
 * Usage: node scripts/setup-agent.mjs [agentId] [perTxNative] [perDayNative]
 */
import { writeFileSync, readFileSync } from 'node:fs'
import { ethers } from 'ethers'

const agentId = process.argv[2] || 'agent-dvp-01'
const perTx = process.argv[3] || '0.5'
const perDay = process.argv[4] || '2.0'
const allowedOps = ['vault_deposit', 'guarded_withdraw', 'dvp_settle', 'defi_swap']
const policyStatement = `VaultDvP demo agent: settle DvP deals and move vault funds within ${perTx} HBAR per action and ${perDay} HBAR per day.`

const owner = JSON.parse(readFileSync(new URL('../keys/owner-wallet.json', import.meta.url), 'utf8'))
const canonical = `${agentId}::${policyStatement}::perTx=${perTx}::perDay=${perDay}::ops=${allowedOps.join(',')}`
const wallet = new ethers.Wallet(owner.privateKey)
const policySignature = await wallet.signMessage(canonical)

const cfg = {
  agents: [
    {
      agentId,
      ownerAddress: owner.address,
      caps: { perTxNative: perTx, perDayNative: perDay },
      allowedOps,
      policyStatement,
      policySignature,
    },
  ],
}
writeFileSync(new URL('../config/agents.json', import.meta.url), JSON.stringify(cfg, null, 2) + '\n')
console.log(`policy signed by owner ${owner.address}`)
console.log(`canonical statement: ${canonical}`)
console.log(`config/agents.json written — gate will recover-verify the signature at boot`)
