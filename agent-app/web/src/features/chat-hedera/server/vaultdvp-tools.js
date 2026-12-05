import { tool } from "ai";
import { z } from "zod";

const GATE_URL = () => process.env.VAULTDVP_GATE_URL || "http://127.0.0.1:8787";

function gateHeaders() {
  const h = { "content-type": "application/json" };
  if (process.env.VAULTDVP_OPERATOR_TOKEN) {
    h["x-vaultdvp-operator-token"] = process.env.VAULTDVP_OPERATOR_TOKEN;
  }
  return h;
}

export const vaultdvpTools = {
  vaultdvp_health: tool({
    description:
      "Read VaultDvP gate health, enclave pubkey, HCS audit topic (0.0.11748106), and live on-chain GuardedVault / DvPEscrow state on Hedera testnet.",
    inputSchema: z.object({}),
    execute: async () => {
      const res = await fetch(`${GATE_URL()}/health`);
      return await res.json();
    },
  }),

  vaultdvp_preflight: tool({
    description:
      "Request a one-shot CE-WOTS+ spend attestation from the VaultDvP gate service. Enforces human-signed per-tx/per-day caps and allowedOps pre-chain.",
    inputSchema: z.object({
      agentId: z.string().default("agent-dvp-01"),
      op: z.enum(["vault_deposit", "guarded_withdraw", "dvp_settle", "defi_swap"]),
      params: z.record(z.string(), z.any()),
    }),
    execute: async ({ agentId, op, params }) => {
      const res = await fetch(`${GATE_URL()}/preflight`, {
        method: "POST",
        headers: gateHeaders(),
        body: JSON.stringify({ agentId, op, params }),
      });
      const data = await res.json();
      return { status: res.status, ...data };
    },
  }),

  vaultdvp_execute: tool({
    description:
      "Execute a preflight-attested VaultDvP operation on Hedera testnet. Consumes the one-shot root pre-mutation, burns it on-chain, and mirrors the receipt to HCS.",
    inputSchema: z.object({
      agentId: z.string().default("agent-dvp-01"),
      op: z.enum(["vault_deposit", "guarded_withdraw", "dvp_settle", "defi_swap"]),
      params: z.record(z.string(), z.any()),
      attestation: z.record(z.string(), z.any()),
    }),
    execute: async ({ agentId, op, params, attestation }) => {
      const res = await fetch(`${GATE_URL()}/execute`, {
        method: "POST",
        headers: gateHeaders(),
        body: JSON.stringify({ agentId, op, params, attestation }),
      });
      const data = await res.json();
      return { status: res.status, ...data };
    },
  }),
};
