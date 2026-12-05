/**
 * register-ens.mjs — Register an ENS name on Ethereum Sepolia and set
 * VaultDvP discovery text records (x402.endpoint, vaultdvp.pq_pubkey,
 * vaultdvp.hedera_vault, vaultdvp.hedera_escrow, vaultdvp.hcs_topic).
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { ethers } from 'ethers'
import { gateKey } from '../lib/gate/key.mjs'
import { resolveAgentEns } from '../src/ens.mjs'

const SEPOLIA_RPC = process.env.SEPOLIA_RPC || 'https://ethereum-sepolia-rpc.publicnode.com'
const CONTROLLER = '0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968'
const RESOLVER = '0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5'
const LABEL = process.argv[2] || 'vaultdvp-agent'
const FULL_NAME = `${LABEL}.eth`
const DURATION = 31536000n // 1 year

const provider = new ethers.JsonRpcProvider(SEPOLIA_RPC, 11155111)
const ownerData = JSON.parse(readFileSync(new URL('../keys/owner-wallet.json', import.meta.url), 'utf8'))
const owner = new ethers.Wallet(ownerData.privateKey, provider)
const deploy = JSON.parse(readFileSync(new URL('../state/deploy.json', import.meta.url), 'utf8'))
const hcs = JSON.parse(readFileSync(new URL('../state/hcs.json', import.meta.url), 'utf8'))
const pqPubkey = gateKey().publicKeyHex

const ctrl = new ethers.Contract(CONTROLLER, [
  'function available(string name) view returns (bool)',
  'function rentPrice(string name, uint256 duration) view returns (tuple(uint256 base, uint256 premium))',
  'function makeCommitment((string label, address owner, uint256 duration, bytes32 secret, address resolver, bytes[] data, uint8 reverseRecord, bytes32 referrer)) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register((string label, address owner, uint256 duration, bytes32 secret, address resolver, bytes[] data, uint8 reverseRecord, bytes32 referrer)) payable',
], owner)

const resIface = new ethers.Interface([
  'function setAddr(bytes32 node, address a)',
  'function setText(bytes32 node, string key, string value)',
])

const node = ethers.namehash(FULL_NAME)
const records = [
  ['x402.endpoint', process.env.VAULTDVP_PUBLIC_URL || 'https://bankerx.synapticchain.xyz/vaultdvp'],
  ['vaultdvp.pq_pubkey', pqPubkey],
  ['vaultdvp.hedera_vault', deploy.guardedVault],
  ['vaultdvp.hedera_escrow', deploy.dvpEscrow],
  ['vaultdvp.hcs_topic', hcs.topicId],
]
const data = []
const textCalls = [
  resIface.encodeFunctionData('setAddr', [node, owner.address]),
  ...records.map(([k, v]) => resIface.encodeFunctionData('setText', [node, k, v])),
]

const avail = await ctrl.available(LABEL)
if (!avail) {
  console.log(`${FULL_NAME} already registered — verifying current resolution...`)
  console.log(JSON.stringify(await resolveAgentEns(FULL_NAME), null, 2))
  process.exit(0)
}

const secret = '0x' + randomBytes(32).toString('hex')
const price = await ctrl.rentPrice(LABEL, DURATION)
const value = ((price.base + price.premium) * 105n) / 100n

const regReq = {
  label: LABEL,
  owner: owner.address,
  duration: DURATION,
  secret,
  resolver: RESOLVER,
  data,
  reverseRecord: 0,
  referrer: ethers.ZeroHash,
}

console.log(`Committing ${FULL_NAME} (owner ${owner.address}, rent ~${ethers.formatEther(value)} Sepolia ETH)...`)
const commitment = await ctrl.makeCommitment(regReq)
const commitTx = await ctrl.commit(commitment)
await commitTx.wait()
console.log(`Commit tx: https://sepolia.etherscan.io/tx/${commitTx.hash}`)

console.log('Waiting 65s for ENS minCommitmentAge...')
await new Promise((r) => setTimeout(r, 65_000))

const regTx = await ctrl.register(regReq, { value })
await regTx.wait()
console.log(`Register tx: https://sepolia.etherscan.io/tx/${regTx.hash}`)

const resWriter = new ethers.Contract(RESOLVER, ['function multicall(bytes[] calldata data) external returns (bytes[] memory results)'], owner)
const setTx = await resWriter.multicall(textCalls)
await setTx.wait()
console.log(`SetText tx: https://sepolia.etherscan.io/tx/${setTx.hash}`)
console.log(`ENS App: https://app.ens.domains/${FULL_NAME}`)

const resolved = await resolveAgentEns(FULL_NAME)
console.log('Resolved on-chain:', JSON.stringify(resolved, null, 2))
