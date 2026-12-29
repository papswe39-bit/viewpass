import type { VercelRequest, VercelResponse } from '@vercel/node';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { invoiceId, network, expectedAmountUsdt } = (req.body ?? {}) as {
    invoiceId?: string;
    network?: 'TRC20' | 'BEP20';
    expectedAmountUsdt?: number;
  };

  if (!invoiceId || !network || typeof expectedAmountUsdt !== 'number') {
    return res.status(400).json({ error: 'Missing required invoice parameters' });
  }

  const rpcUrl =
    network === 'TRC20'
      ? process.env.GETBLOCK_TRON_RPC_URL
      : process.env.GETBLOCK_BSC_RPC_URL;

  if (!rpcUrl) {
    return res.status(200).json({
      invoiceId,
      network,
      status: 'pending',
      confirmations: 0,
      txHash: null,
      message: 'RPC provider not configured yet; awaiting blockchain verification setup.',
    });
  }

  // TODO: Query on-chain USDT transfers for the assigned deposit address,
  // verify confirmations + expectedAmountUsdt, and record txHash idempotently in Supabase.
  return res.status(200).json({
    invoiceId,
    network,
    status: 'pending',
    confirmations: 0,
    txHash: null,
    message: 'Awaiting blockchain confirmation.',
  });
}
