'use client';

import { useEffect, useState } from 'react';

export default function SentinelMarketPage() {
  const [coverHbar, setCoverHbar] = useState('0.45');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  async function loadQuotes(val) {
    setLoading(true);
    try {
      const res = await fetch(`/api/sentinel?coverHbar=${encodeURIComponent(val)}`);
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadQuotes(coverHbar);
  }, []);

  return (
    <main className="mx-auto max-w-4xl p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">VaultDvP — Staked Sentinel Guardian Market (Hedera)</h1>
        <p className="text-sm text-neutral-500 mt-1">
          3 competing ENS-named guardians quote liquidation protection from live HBAR/USD pricing, lock stake bonds in SentinelBond, and reject unprofitable or over-cap jobs.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadQuotes(coverHbar);
        }}
        className="flex gap-2 items-center"
      >
        <label className="text-sm font-medium">Rescue Cover (HBAR):</label>
        <input
          type="text"
          value={coverHbar}
          onChange={(e) => setCoverHbar(e.target.value)}
          className="rounded-md border px-3 py-2 text-sm w-36 bg-transparent"
        />
        <button
          type="submit"
          disabled={loading}
          className="cursor-pointer rounded-md bg-black text-white px-4 py-2 text-sm disabled:opacity-50"
        >
          {loading ? 'Quoting...' : 'Quote Guardians'}
        </button>
      </form>

      {data?.sentinel && (
        <div className="rounded-md border p-4 text-xs space-y-1">
          <div><strong>SentinelBond Contract:</strong> {data.sentinel.sentinelBond}</div>
          <div><strong>Live HBAR/USD:</strong> ${data.market?.hbarUsd ?? 'unavailable'} ({data.market?.source})</div>
          <div><strong>createPolicy Tx:</strong> {data.sentinel.createPolicyTx}</div>
          <div><strong>depositReserve Tx:</strong> {data.sentinel.depositReserveTx}</div>
          <div><strong>executeRescue Tx:</strong> {data.sentinel.executeRescueTx}</div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {(data?.guardians || []).map((g) => (
          <div key={g.ens} className="rounded-md border p-4 space-y-2 text-sm">
            <div className="font-semibold">{g.label}</div>
            <div className="text-xs text-neutral-500">{g.ens}</div>
            <div>Bond: {g.bondHbar} HBAR</div>
            <div>Premium: {g.premiumHbar} HBAR</div>
            <div>Est. Gas: {g.estGasHbar} HBAR</div>
            <div className={g.accepted ? 'text-emerald-500 font-medium' : 'text-red-500 font-medium'}>
              {g.accepted ? 'ACCEPTED (Profitable & Within Cap)' : `REJECTED (${g.rejectionReason})`}
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
