import type { VercelRequest, VercelResponse } from '@vercel/node';

interface CheckDepositBody {
  invoiceId?: string;
  network?: 'TRC20' | 'BEP20';
  expectedAmountUsdt?: number;
  depositAddress?: string;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { invoiceId, network, expectedAmountUsdt, depositAddress } = (req.body ?? {}) as CheckDepositBody;

  if (
    !invoiceId ||
    (network !== 'TRC20' && network !== 'BEP20') ||
    typeof expectedAmountUsdt !== 'number' ||
    !Number.isFinite(expectedAmountUsdt) ||
    expectedAmountUsdt <= 0
  ) {
    return res.status(400).json({ error: 'Invalid invoice parameters' });
  }

  const rpcUrl =
    network === 'TRC20'
      ? process.env.GETBLOCK_TRON_RPC_URL
      : process.env.GETBLOCK_BSC_RPC_URL;

  const hasSupabaseService = Boolean(
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  if (!rpcUrl || !hasSupabaseService) {
    return res.status(200).json({
      invoiceId,
      network,
      depositAddress: depositAddress ?? null,
      status: 'pending',
      confirmations: 0,
      txHash: null,
      creditedUsdt: 0,
      message: !rpcUrl
        ? 'Blockchain RPC endpoint not configured yet.'
        : 'Supabase service role credentials not configured yet.',
    });
  }

  // Next step:
  // 1) Query confirmed USDT transfers for `depositAddress` via `rpcUrl`
  // 2) Upsert `tx_hash` in Supabase with unique constraint (idempotency)
  // 3) Atomically increment `available_usdt` only on first confirmation
  return res.status(200).json({
    invoiceId,
    network,
    depositAddress: depositAddress ?? null,
    status: 'pending',
    confirmations: 0,
    txHash: null,
    creditedUsdt: 0,
    message: 'No confirmed matching transfer found yet.',
  });
}
