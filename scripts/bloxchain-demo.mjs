import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createWalletClient, http, parseEther, formatEther, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' };
import {
  resolveOfficialNetwork,
  getOfficialBasicMint,
  basicFactorySendGasLimit,
  BasicFactory,
  SecureOwnable,
  explainError,
} from '@bloxchain/sdk';
import { basicAccountAbi } from '@bloxchain/sdk/abi/BasicAccount';

const ROOT = path.resolve(import.meta.dirname, '..');
const RPC = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';

function loadWallet(name) {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'keys', name), 'utf8'));
  const pk = raw.privateKey.startsWith('0x') ? raw.privateKey : `0x${raw.privateKey}`;
  return { ...raw, account: privateKeyToAccount(pk) };
}

async function main() {
  const owner = loadWallet('owner-wallet.json');
  const executor = loadWallet('executor-wallet.json');
  const seller = loadWallet('seller-wallet.json');

  const publicClient = createPublicClient({ chain: sepolia, transport: http(RPC) });
  const ownerClient = createWalletClient({ account: owner.account, chain: sepolia, transport: http(RPC) });
  const executorClient = createWalletClient({ account: executor.account, chain: sepolia, transport: http(RPC) });

  const network = resolveOfficialNetwork(official, sepolia.id);
  const { factory: factoryAddr, implementation } = getOfficialBasicMint(network);
  const sendGasLimit = basicFactorySendGasLimit(network);

  console.log('Sepolia official BasicFactory:', factoryAddr, 'impl:', implementation, 'sendGasLimit:', sendGasLimit.toString());

  const factory = new BasicFactory(publicClient, ownerClient, factoryAddr, sepolia, sendGasLimit);
  const predicted = await factory.predictClone({
    deployer: owner.account.address,
    initialOwner: owner.account.address,
    index: 0n,
  });

  let cloneTxHash = null;
  const alreadyCloned = await factory.isClone(predicted);
  if (alreadyCloned) {
    console.log('BasicAccount already cloned at:', predicted);
  } else {
    console.log('Cloning BasicAccount deterministically at:', predicted);
    const res = await factory.cloneBloxDeterministic(
      {
        initialOwner: owner.account.address,
        broadcaster: executor.account.address,
        recovery: seller.account.address,
        timeLockPeriodSec: 86400n,
        index: 0n,
      },
      { from: owner.account.address, gas: sendGasLimit }
    );
    cloneTxHash = res.hash;
    console.log('Clone tx submitted:', cloneTxHash);
    await res.wait();
    console.log('BasicAccount deployed at:', predicted);
  }

  // Fund executor with tiny Sepolia ETH if needed so it can submit a real on-chain rejected tx
  const execBal = await publicClient.getBalance({ address: executor.account.address });
  if (execBal < parseEther('0.0005')) {
    console.log('Funding executor on Sepolia (0.001 ETH)...');
    const fundHash = await ownerClient.sendTransaction({
      to: executor.account.address,
      value: parseEther('0.001'),
    });
    await publicClient.waitForTransactionReceipt({ hash: fundHash });
    console.log('Executor funded:', fundHash);
  }

  // 1) ALLOWED ON-CHAIN ACTION: owner requests a time-locked broadcaster update via SecureOwnable
  //    (If a prior request is still pending, cancel it first as owner so the demo is repeatable.)
  const ownable = new SecureOwnable(publicClient, ownerClient, predicted, sepolia);
  let allowedRes;
  try {
    allowedRes = await ownable.updateBroadcasterRequest(
      seller.account.address,
      executor.account.address,
      { from: owner.account.address }
    );
  } catch (err) {
    if (!String(err?.message || '').includes('PendingSecureRequest')) throw err;
    const pendingIds = await ownable.getPendingTransactions();
    for (const id of pendingIds) {
      const cancelRes = await ownable.updateBroadcasterCancellation(id, { from: owner.account.address });
      await cancelRes.wait();
      console.log('Cleared prior pending broadcaster request txId:', id.toString(), 'tx:', cancelRes.hash);
    }
    allowedRes = await ownable.updateBroadcasterRequest(
      seller.account.address,
      executor.account.address,
      { from: owner.account.address }
    );
  }
  const allowedTxHash = allowedRes.hash;
  await allowedRes.wait();
  console.log('Allowed on-chain tx (updateBroadcasterRequest by owner):', allowedTxHash);

  // 2) REJECTED ON-CHAIN ACTION: unprivileged executor attempts updateBroadcasterRequest -> forced on-chain tx that reverts
  const data = encodeFunctionData({
    abi: basicAccountAbi,
    functionName: 'updateBroadcasterRequest',
    args: [executor.account.address, executor.account.address],
  });
  let rejectedTxHash = null;
  let rejectedStatus = null;
  let simulatedReason = null;
  try {
    await publicClient.call({ account: executor.account.address, to: predicted, data });
  } catch (simErr) {
    simulatedReason = explainError(simErr).message;
    console.log('Pre-check confirmed contract rejection:', simulatedReason);
  }

  rejectedTxHash = await executorClient.sendTransaction({
    to: predicted,
    data,
    gas: 300000n,
  });
  const rejReceipt = await publicClient.waitForTransactionReceipt({ hash: rejectedTxHash });
  rejectedStatus = rejReceipt.status; // 'reverted'
  console.log('Rejected on-chain tx (executor blocked):', rejectedTxHash, 'status:', rejectedStatus);

  const out = {
    network: 'sepolia',
    chainId: sepolia.id,
    factory: factoryAddr,
    implementation,
    basicAccount: predicted,
    owner: owner.account.address,
    unauthorizedExecutor: executor.account.address,
    cloneTxHash,
    allowedTxHash,
    rejectedTxHash,
    rejectedStatus,
    simulatedReason,
    explorer: {
      account: `https://sepolia.etherscan.io/address/${predicted}`,
      cloneTx: cloneTxHash ? `https://sepolia.etherscan.io/tx/${cloneTxHash}` : null,
      allowedTx: allowedTxHash ? `https://sepolia.etherscan.io/tx/${allowedTxHash}` : null,
      rejectedTx: `https://sepolia.etherscan.io/tx/${rejectedTxHash}`,
    },
    ownerBalanceAfterEth: formatEther(await publicClient.getBalance({ address: owner.account.address })),
    updatedAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.join(ROOT, 'state'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'state', 'bloxchain.json'), JSON.stringify(out, null, 2));
  console.log('Saved state/bloxchain.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
