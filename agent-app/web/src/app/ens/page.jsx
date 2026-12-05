'use client';

import { useState } from 'react';

export default function EnsDiscoveryPage() {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  async function handleResolve(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch(`/api/ens?name=${encodeURIComponent(name.trim())}`);
      setResult(await res.json());
    } catch (err) {
      setResult({ ok: false, error: err?.message || 'Resolution failed' });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">VaultDvP — Live ENS Agent Discovery (Sepolia)</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Resolves any ENS name live on Sepolia (chain 11155111) to its x402 gate endpoint, PQ pubkey fingerprint, and Hedera DvP contracts.
        </p>
      </div>

      <form onSubmit={handleResolve} className="flex gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Enter ENS name (e.g. vaultdvp-agent.eth or ens.eth)"
          className="flex-1 rounded-md border px-3 py-2 text-sm bg-transparent"
        />
        <button
          type="submit"
          disabled={loading || !name.trim()}
          className="rounded-md bg-black text-white px-4 py-2 text-sm disabled:opacity-50"
        >
          {loading ? 'Resolving...' : 'Resolve Live'}
        </button>
      </form>

      {result && (
        <pre className="rounded-md border p-4 text-xs overflow-auto bg-neutral-950 text-neutral-100">
          {JSON.stringify(result, null, 2)}
        </pre>
      )}
    </main>
  );
}
