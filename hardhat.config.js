require('dotenv').config()

const accounts = process.env.EXECUTOR_PK ? [process.env.EXECUTOR_PK] : []

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: '0.8.24',
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    hederaTestnet: {
      url: process.env.HEDERA_RPC || 'https://testnet.hashio.io/api',
      chainId: Number(process.env.HEDERA_CHAIN_ID || 296),
      accounts,
    },
    tachiSignet: {
      url: process.env.TACHI_RPC_URL || 'https://rpc-signet.tachibtc.com',
      accounts,
    },
    hardhat: {},
  },
}
