import { systemPrompt } from "../../../../../shared/config.js";

export function readSystemPromptTemplate() {
  return systemPrompt;
}

export function renderSystemPrompt(template, variables = {}) {
  return template;
}

const VAULTDVP_ADDENDUM = `

## VaultDvP CE-WOTS+ Spend Gate & Synaptic Onboarding SSOT
- **Zero-Key Law:** You hold NO private keys. Never ask for or output raw private keys, seeds, or mnemonics.
- **Spend Gate (\`vaultdvp_health\`, \`vaultdvp_preflight\`, \`vaultdvp_execute\`):** Every deposit, guarded withdraw, or atomic DvP settle routes through the VaultDvP gate (\`http://127.0.0.1:8787\`) with human-signed caps (\`0.5 HBAR/tx\`, \`2.0 HBAR/day\`), one-shot CE-WOTS+ attestation roots, and HCS audit mirroring (topic \`0.0.11748106\`).
- **Live Hedera Testnet Contracts:**
  - GuardedVault: \`0xfdf133d9CE583833db9E1dA06D4cb88531e3F501\`
  - DvPEscrow: \`0x777CDc9372a70EFFFA3f023c54E7c674aCf619dF\`
  - DeliverableToken: \`0xEA26A0A474594512654E76BC8718583F37d45311\`
- **Synaptic Onboarding SSOT (\`synaptic-sandbox/SKILL.md\`):** Passkey Enclave binding at \`https://wallet.synapticchain.xyz/bind\`, zero-config local Enclave MCP \`sandbox_agent_onboard\`, and QR claim onboarding at \`POST https://nodes.synapticchain.xyz/api/onboard\` (\`{"shield": true}\`).`;

export function loadSystemPrompt(variables = {}) {
  return systemPrompt + VAULTDVP_ADDENDUM;
}
