export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const name = (searchParams.get('name') || '').trim();
  if (!name) {
    return Response.json({ ok: false, error: 'Missing ?name= parameter' }, { status: 400 });
  }
  const gateUrl = process.env.VAULTDVP_GATE_URL || 'http://127.0.0.1:8787';
  try {
    const res = await fetch(`${gateUrl}/ens?name=${encodeURIComponent(name)}`, { cache: 'no-store' });
    const data = await res.json();
    return Response.json(data, { status: res.status });
  } catch (err) {
    return Response.json(
      { ok: false, error: err?.message || 'Failed to reach VaultDvP gate' },
      { status: 502 }
    );
  }
}
