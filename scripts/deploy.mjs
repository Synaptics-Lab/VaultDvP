/**
 * deploy.mjs — deploy the three contracts to Hedera testnet (EVM, chain 296).
 *   GuardedVault      ← deployed by OWNER (owner sets caps; only the gate's
 *                        executor address can ever call guardedWithdraw)
 *   DvPEscrow         ← neutral infrastructure, deployed by owner
 *   DeliverableToken  ← deployed by SELLER (mints initial DLVR supply to seller)
 * Writes state/deploy.json. Requires: npx hardhat compile, funded wallets.
 * Usage: node scripts/deploy.mjs [perTxHbar] [perDayHbar]  (defaults 0.5 / 2.0)
 */
import 'dotenv/config'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ethers } from 'ethers'

const RPC = process.env.HEDERA_RPC || 'https://testnet.hashio.io/api'
const CHAIN = Number(process.env.HEDERA_CHAIN_ID || 296)
const HBAR_DECIMALS = 8 // tinybar — NOT parseEther

const provider = new ethers.JsonRpcProvider(RPC, CHAIN)
const key = (n) => JSON.parse(readFileSync(new URL(`../keys/${n}-wallet.json`, import.meta.url), 'utf8'))
const owner = new ethers.Wallet(key('owner').privateKey, provider)
const seller = new ethers.Wallet(key('seller').privateKey, provider)
const executorAddr = key('executor').address

const capPerTx = ethers.parseUnits(process.argv[2] || '0.5', HBAR_DECIMALS)
const capPerDay = ethers.parseUnits(process.argv[3] || '2.0', HBAR_DECIMALS)

function artifact(name) {
  return JSON.parse(readFileSync(new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url), 'utf8'))
}

async function deploy(wallet, art, args, label) {
  const factory = new ethers.ContractFactory(art.abi, art.bytecode, wallet)
  const c = await factory.deploy(...args)
  await c.waitForDeployment()
  const addr = await c.getAddress()
  console.log(`${label}: ${addr} · https://hashscan.io/testnet/address/${addr}`)
  return addr
}

console.log(`network: ${RPC} (chain ${CHAIN}) · deployer-owner ${owner.address} · seller ${seller.address} · executor ${executorAddr}`)

const guardedVault = await deploy(owner, artifact('GuardedVault'), [executorAddr, capPerTx, capPerDay], 'GuardedVault')
const dvpEscrow = await deploy(owner, artifact('DvPEscrow'), [], 'DvPEscrow')
const deliverableToken = await deploy(seller, artifact('DeliverableToken'), [ethers.parseUnits('1000', HBAR_DECIMALS)], 'DeliverableToken')

const out = new URL('../state/deploy.json', import.meta.url).pathname
mkdirSync(dirname(out), { recursive: true })
writeFileSync(
  out,
  JSON.stringify(
    {
      guardedVault,
      dvpEscrow,
      deliverableToken,
      executor: executorAddr,
      owner: owner.address,
      seller: seller.address,
      caps: { perTxTinybar: capPerTx.toString(), perDayTinybar: capPerDay.toString() },
      rpc: RPC,
      chainId: CHAIN,
      deployedAt: new Date().toISOString(),
    },
    null,
    2,
  ) + '\n',
)
console.log('state/deploy.json written')
