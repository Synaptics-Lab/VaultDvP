/**
 * make-wallets.mjs — generate the three demo wallets (0600 custody, addresses
 * public, keys never printed):
 *   owner    — the human principal; signs the spend-cap policy (stands in for
 *              the Secure Enclave passkey ceremony in the demo harness)
 *   executor — the gate service's dispatch key; the ONLY key that can move
 *              vault funds, and only within on-chain caps + burned roots
 *   seller   — DvP counterparty; mints/holds the deliverable token
 * Also wires EXECUTOR_PK into .env if present.
 */
import { writeFileSync, existsSync, readFileSync, openSync, closeSync, chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ethers } from 'ethers'

const KEYS = new URL('../keys', import.meta.url).pathname
const ENV = new URL('../.env', import.meta.url).pathname

mkdirSync(KEYS, { recursive: true })

function write0600(path, obj) {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, JSON.stringify(obj, null, 2) + '\n')
  } finally {
    closeSync(fd)
  }
  chmodSync(path, 0o600)
}

const made = {}
for (const name of ['owner', 'executor', 'seller']) {
  const p = `${KEYS}/${name}-wallet.json`
  if (existsSync(p)) {
    made[name] = JSON.parse(readFileSync(p, 'utf8'))
    console.log(`${name}: exists → ${made[name].address}`)
    continue
  }
  const w = ethers.Wallet.createRandom()
  const rec = { address: w.address, privateKey: w.privateKey, created_at: new Date().toISOString() }
  write0600(p, rec)
  made[name] = rec
  console.log(`${name}: created → ${rec.address}`)
}

if (existsSync(ENV)) {
  let env = readFileSync(ENV, 'utf8')
  if (/^EXECUTOR_PK=$/m.test(env)) {
    env = env.replace(/^EXECUTOR_PK=$/m, `EXECUTOR_PK=${made.executor.privateKey}`)
    writeFileSync(ENV, env)
    console.log('EXECUTOR_PK wired into .env')
  } else if (!env.includes('EXECUTOR_PK=')) {
    writeFileSync(ENV, env.trimEnd() + `\nEXECUTOR_PK=${made.executor.privateKey}\n`)
    console.log('EXECUTOR_PK appended to .env')
  } else {
    console.log('EXECUTOR_PK already set in .env — left untouched')
  }
} else {
  console.log('no .env yet — copy .env.example first, then set EXECUTOR_PK from keys/executor-wallet.json')
}
console.log('\nNext: fund all three via scripts/fund-wallets.mjs (needs HEDERA_OPERATOR_* in .env)')
console.log(dirname(KEYS) ? '' : '')
