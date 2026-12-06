export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const coverHbar = searchParams.get('coverHbar') || '0.25';
  const gateUrl = process.env.VAULTDVP_GATE_URL || 'http://127.0.0.1:8787';
  try {
    const res = await fetch(`${gateUrl}/sentinel?coverHbar=${encodeURIComponent(coverHbar)}`, { cache: 'no-store' });
    return Response.json(await res.json(), { status: res.status });
  } catch (err) {
    return Response.json({ ok: false, error: err?.message || 'Failed to reach VaultDvP gate' }, { status: 502 });
  }
}
