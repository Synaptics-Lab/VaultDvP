/**
 * hedera.mjs — the executor. Holds the agent's EVM key server-side (the agent
 * itself holds NOTHING), dispatches gate-authorized ops to the Hedera testnet
 * contracts, and returns real tx receipts. No simulation: every op is a real
 * testnet transaction or an honest refusal.
 */
import { readFileSync, existsSync } from 'node:fs'
import { ethers } from 'ethers'
import { rootToBytes32 } from '../lib/gate/attestation.mjs'

const HBAR_DECIMALS = 8 // tinybar (Solidity uint256 / msg.value)
const WEIBAR_PER_TINYBAR = 10_000_000_000n // JSON-RPC tx.value is 18-dec weibar
const SAUCER_ROUTER = '0x0000000000000000000000000000000000004b40' // SaucerSwapV1RouterV3 (0.0.19264)
const SAUCER_WHBAR = '0x0000000000000000000000000000000000003aD2' // WHBAR HTS (0.0.15058)
const SAUCER_SAUCE = '0x0000000000000000000000000000000000120f46' // SAUCE HTS (0.0.1183558)

const DEPLOY_PATH = new URL('../state/deploy.json', import.meta.url).pathname
const ARTIFACTS = new URL('../artifacts/contracts', import.meta.url).pathname

let provider = null
let wallet = null

function loadDeploy() {
  if (!existsSync(DEPLOY_PATH)) {
    throw new Error('not_deployed: run scripts/deploy.mjs first (state/deploy.json missing)')
  }
  return JSON.parse(readFileSync(DEPLOY_PATH, 'utf8'))
}

function abi(relPath) {
  return JSON.parse(readFileSync(`${ARTIFACTS}/${relPath}`, 'utf8')).abi
}

export function executor() {
  if (!wallet) {
    const pk = process.env.EXECUTOR_PK
    if (!pk) throw new Error('EXECUTOR_PK not set')
    provider = new ethers.JsonRpcProvider(process.env.HEDERA_RPC || 'https://testnet.hashio.io/api', Number(process.env.HEDERA_CHAIN_ID || 296))
    wallet = new ethers.Wallet(pk, provider)
  }
  return { provider, wallet }
}

export function contracts() {
  const d = loadDeploy()
  const { wallet } = executor()
  return {
    deploy: d,
    vault: new ethers.Contract(d.guardedVault, abi('GuardedVault.sol/GuardedVault.json'), wallet),
    escrow: new ethers.Contract(d.dvpEscrow, abi('DvPEscrow.sol/DvPEscrow.json'), wallet),
    token: new ethers.Contract(d.deliverableToken, abi('DeliverableToken.sol/DeliverableToken.json'), wallet),
  }
}

async function send(tx) {
  const r = await tx
  const rc = await r.wait()
  return { txHash: rc.hash, blockNumber: Number(rc.blockNumber), status: rc.status === 1 ? 'confirmed' : 'reverted' }
}

/**
 * Dispatch a gate-authorized op. `attestation` supplies the one-shot WOTS+
 * root burned on-chain for spend ops.
 */
export async function dispatch(op, params, attestation) {
  const { vault, escrow } = contracts()
  const { wallet } = executor()

  switch (op) {
    case 'vault_deposit': {
      const valueWeibar = ethers.parseEther(String(params.amountNative))
      const out = await send(vault.deposit({ value: valueWeibar }))
      return { ...out, detail: `deposited ${params.amountNative} HBAR into GuardedVault` }
    }
    case 'guarded_withdraw': {
      const amount = ethers.parseUnits(String(params.amountNative), HBAR_DECIMALS)
      const to = params.to || wallet.address
      const root = rootToBytes32(attestation?.wotsLeafRoot)
      const out = await send(vault.guardedWithdraw(to, amount, root))
      return { ...out, detail: `guarded withdraw ${params.amountNative} HBAR → ${to} (root burned on-chain)` }
    }
    case 'dvp_settle': {
      const dealId = BigInt(String(params.dealId))
      const deal = await escrow.deals(dealId)
      const price = deal.priceNative
      const root = rootToBytes32(attestation?.wotsLeafRoot)
      const out = await send(escrow.settle(dealId, root, { value: price * WEIBAR_PER_TINYBAR }))
      return { ...out, detail: `DvP deal #${dealId} settled atomically — payment ${ethers.formatUnits(price, HBAR_DECIMALS)} HBAR ↔ delivery ${deal.tokenAmount} DLVR (root burned on-chain)` }
    }
    case 'defi_swap': {
      const tinyIn = ethers.parseUnits(String(params.amountNative), HBAR_DECIMALS)
      const valueWeibar = ethers.parseEther(String(params.amountNative))
      const sauce = new ethers.Contract(SAUCER_SAUCE, ['function associate() returns (uint256)'], wallet)
      try {
        await (await sauce.associate({ gasLimit: 1_000_000 })).wait()
      } catch { /* already associated or auto-associated */ }
      const router = new ethers.Contract(SAUCER_ROUTER, [
        'function getAmountsOut(uint256 amountIn, address[] calldata path) view returns (uint256[] memory amounts)',
        'function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline) payable returns (uint256[] memory amounts)',
      ], wallet)
      const path = [SAUCER_WHBAR, SAUCER_SAUCE]
      const amounts = await router.getAmountsOut(tinyIn, path)
      const minOut = (amounts[1] * 95n) / 100n
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 600)
      const out = await send(router.swapExactETHForTokens(minOut, path, wallet.address, deadline, { value: valueWeibar, gasLimit: 450_000 }))
      return { ...out, detail: `SaucerSwap V1 swap ${params.amountNative} HBAR → ~${ethers.formatUnits(amounts[1], 6)} SAUCE (0.0.1183558)` }
    }
    default:
      throw new Error(`executor: unsupported op "${op}"`)
  }
}

/** Read-only checks the gate uses for cap headroom + deal facts. */
export async function readState() {
  const { vault, escrow, deploy } = contracts()
  const { provider } = executor()
  const [balanceWeibar, spentToday, capPerTx, capPerDay, remaining] = await Promise.all([
    provider.getBalance(await vault.getAddress()),
    vault.spentToday(),
    vault.capPerTx(),
    vault.capPerDay(),
    vault.remainingToday(),
  ])
  return {
    contracts: { guardedVault: deploy.guardedVault, dvpEscrow: deploy.dvpEscrow, deliverableToken: deploy.deliverableToken },
    vaultBalanceTinybar: (balanceWeibar / WEIBAR_PER_TINYBAR).toString(),
    capPerTxTinybar: capPerTx.toString(),
    capPerDayTinybar: capPerDay.toString(),
    spentTodayTinybar: spentToday.toString(),
    remainingTodayTinybar: remaining.toString(),
    nextDealId: Number(await escrow.nextId()),
  }
}
