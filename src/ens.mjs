/**
 * ens.mjs — ENS (Sepolia) counterparty & post-quantum gate discovery.
 * Resolves an agent's ENS name to its gate endpoint, CE-WOTS+ Ed25519
 * pubkey fingerprint, and Hedera DvP contract addresses — zero hardcoded
 * counterparty addresses.
 */
import { ethers } from 'ethers'

const SEPOLIA_RPC = process.env.SEPOLIA_RPC || 'https://ethereum-sepolia-rpc.publicnode.com'
const DEFAULT_NAME = process.env.VAULTDVP_ENS_NAME || 'vaultdvp-agent.eth'

export async function resolveAgentEns(name = DEFAULT_NAME) {
  const provider = new ethers.JsonRpcProvider(SEPOLIA_RPC, 11155111)
  const resolver = await provider.getResolver(name)
  if (!resolver) {
    return { resolved: false, name, reason: 'no_resolver' }
  }
  const [address, x402Endpoint, pqPubkey, hederaVault, hederaEscrow, hcsTopic] = await Promise.all([
    resolver.getAddress().catch(() => null),
    resolver.getText('x402.endpoint').catch(() => null),
    resolver.getText('vaultdvp.pq_pubkey').catch(() => null),
    resolver.getText('vaultdvp.hedera_vault').catch(() => null),
    resolver.getText('vaultdvp.hedera_escrow').catch(() => null),
    resolver.getText('vaultdvp.hcs_topic').catch(() => null),
  ])
  return {
    resolved: true,
    name,
    chainId: 11155111,
    resolver: resolver.address,
    address,
    records: {
      'x402.endpoint': x402Endpoint,
      'vaultdvp.pq_pubkey': pqPubkey,
      'vaultdvp.hedera_vault': hederaVault,
      'vaultdvp.hedera_escrow': hederaEscrow,
      'vaultdvp.hcs_topic': hcsTopic,
    },
  }
}
