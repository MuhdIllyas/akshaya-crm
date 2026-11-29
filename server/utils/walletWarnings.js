// Wallets below zero.
//
// Saving an entry or a correction is never refused because a wallet is short:
// the books often lag the real account (the bank statement comes in the evening,
// a UPI credit is matched later) and the money has usually already moved. Instead
// the save says which wallets ended below zero, the supervisor is alerted, and the
// evening close asks for them to be explained.

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The given wallets that are below zero now: [{ id, name, balance }]. */
export async function negativeWallets(client, walletIds) {
  const ids = [...new Set((walletIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return [];
  const { rows } = await client.query(
    'SELECT id, name, balance FROM wallets WHERE id = ANY($1::int[]) AND balance < 0 ORDER BY name',
    [ids]
  );
  return rows.map((w) => ({ id: w.id, name: w.name, balance: r2(w.balance) }));
}

/** Every wallet of a centre that is below zero now. */
export async function centreNegativeWallets(client, centreId) {
  if (!centreId) return [];
  const { rows } = await client.query(
    'SELECT id, name, balance FROM wallets WHERE centre_id = $1 AND balance < 0 ORDER BY name',
    [centreId]
  );
  return rows.map((w) => ({ id: w.id, name: w.name, balance: r2(w.balance) }));
}
