/**
 * fund-wallets.mjs — operator-funded bootstrap: HEDERA_OPERATOR_* (faucet
 * account) transfers HBAR to the owner/executor/seller demo wallets.
 * Usage: node scripts/fund-wallets.mjs [hbarEach]   (default 5)
 * Readback: prints post-transfer balances — ledger-first honesty.
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { Client, PrivateKey, AccountId, TransferTransaction, Hbar } from '@hashgraph/sdk'

const amountHbar = Number(process.argv[2] || 5)
const opId = process.env.HEDERA_OPERATOR_ID
const opKey = process.env.HEDERA_OPERATOR_KEY
if (!opId || !opKey) {
  console.error('HEDERA_OPERATOR_ID / HEDERA_OPERATOR_KEY required in .env (faucet account)')
  process.exit(1)
}

const targets = {}
for (const name of ['owner', 'executor', 'seller']) {
  targets[name] = JSON.parse(readFileSync(new URL(`../keys/${name}-wallet.json`, import.meta.url), 'utf8')).address
}

const parseKey = (k) => (k.startsWith('0x') || k.length === 64 ? PrivateKey.fromStringECDSA(k) : PrivateKey.fromStringDER(k))
const client = Client.forTestnet().setOperator(opId, parseKey(opKey))

for (const [name, evmAddr] of Object.entries(targets)) {
  const acct = AccountId.fromEvmAddress(0, 0, evmAddr)
  const tx = await new TransferTransaction()
    .addHbarTransfer(client.operatorAccountId, new Hbar(-amountHbar))
    .addHbarTransfer(acct, new Hbar(amountHbar))
    .execute(client)
  const rc = await tx.getReceipt(client)
  console.log(`${name} ${evmAddr} ← ${amountHbar} HBAR · receipt ${rc.status.toString()}`)
}

for (const [name, evmAddr] of Object.entries(targets)) {
  const acct = AccountId.fromEvmAddress(0, 0, evmAddr)
  const bal = await new (await import('@hashgraph/sdk')).AccountBalanceQuery().setAccountId(acct).execute(client)
  console.log(`readback ${name}: ${bal.hbars.toString()} HBAR`)
}
process.exit(0)
