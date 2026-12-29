import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

interface CheckDepositBody {
  invoiceId?: string;
  network?: 'TRC20' | 'BEP20';
  expectedAmountUsdt?: number;
  depositAddress?: string;
  userEmail?: string;
}

const BSC_USDT_CONTRACT = '0x55d398326f99059fF775485246999027B3197955';
const TRANSFER_TOPIC0 =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MIN_BSC_CONFIRMATIONS = 3;
const BSC_LOOKBACK_BLOCKS = 2000n;

const TRON_USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const TRON_TRANSFER_EVENT_SIG = 'Transfer(address,address,uint256)';
const MIN_TRON_CONFIRMATIONS = 19;

function isEvmAddress(addr: string | undefined): addr is string {
  return typeof addr === 'string' && /^0x[a-fA-F0-9]{40}$/.test(addr);
}

function isTronAddress(addr: string | undefined): addr is string {
  return typeof addr === 'string' && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr);
}

function padTopicAddress(addr: string): string {
  return '0x' + addr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

function normalizeTronBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/(jsonrpc|wallet|v1)$/i, '');
}

async function rpcCall<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!resp.ok) {
    throw new Error(`RPC HTTP ${resp.status}`);
  }
  const json = (await resp.json()) as { result?: T; error?: { message?: string } };
  if (json.error) {
    throw new Error(json.error.message || 'RPC error');
  }
  if (json.result === undefined) {
    throw new Error('Missing RPC result');
  }
  return json.result;
}

interface TronEventItem {
  transaction_id?: string;
  block_timestamp?: number;
  event_name?: string;
  result?: Record<string, string>;
}

async function verifyTronDeposit(
  rpcUrl: string,
  depositAddress: string,
  expectedAmountUsdt: number
): Promise<{ txHash: string; confirmations: number; amountUsdt: number } | null> {
  const baseUrl = normalizeTronBaseUrl(rpcUrl);
  const minTimestampMs = Date.now() - 24 * 60 * 60 * 1000;
  const minRaw = BigInt(Math.round(expectedAmountUsdt * 1e6 * 0.99));

  const eventsUrl = `${baseUrl}/v1/contracts/${TRON_USDT_CONTRACT}/events?event_name=${encodeURIComponent(
    TRON_TRANSFER_EVENT_SIG
  )}&only_confirmed=true&limit=50&min_block_timestamp=${minTimestampMs}`;

  const eventsResp = await fetch(eventsUrl, { headers: { Accept: 'application/json' } });
  if (!eventsResp.ok) {
    throw new Error(`Tron events HTTP ${eventsResp.status}`);
  }

  const eventsJson = (await eventsResp.json()) as { data?: TronEventItem[] };
  const items = Array.isArray(eventsJson.data) ? eventsJson.data : [];

  const nowBlockResp = await fetch(`${baseUrl}/wallet/getnowblock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  let headBlockNum = 0;
  if (nowBlockResp.ok) {
    const nowJson = (await nowBlockResp.json()) as {
      block_header?: { raw_data?: { number?: number } };
    };
    headBlockNum = Number(nowJson.block_header?.raw_data?.number ?? 0);
  }

  for (const item of items) {
    if (!item.transaction_id || !item.result) continue;
    const toAddr = item.result.to ?? item.result['2'] ?? '';
    const valueStr = item.result.value ?? item.result['3'] ?? '0';
    if (toAddr !== depositAddress) continue;

    const amountRaw = BigInt(valueStr);
    if (amountRaw < minRaw) continue;

    let confirmations = MIN_TRON_CONFIRMATIONS;
    const txInfoResp = await fetch(`${baseUrl}/wallet/gettransactioninfobyid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: item.transaction_id }),
    });

    if (txInfoResp.ok) {
      const txInfo = (await txInfoResp.json()) as {
        blockNumber?: number;
        receipt?: { result?: string };
      };
      if (txInfo.receipt?.result && txInfo.receipt.result !== 'SUCCESS') {
        continue;
      }
      if (typeof txInfo.blockNumber === 'number' && headBlockNum > 0) {
        confirmations = Math.max(1, headBlockNum - txInfo.blockNumber + 1);
      }
    }

    if (confirmations >= MIN_TRON_CONFIRMATIONS) {
      const amountUsdt = Number((Number(amountRaw) / 1e6).toFixed(2));
      return {
        txHash: item.transaction_id,
        confirmations,
        amountUsdt,
      };
    }
  }

  return null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { invoiceId, network, expectedAmountUsdt, depositAddress, userEmail } =
    (req.body ?? {}) as CheckDepositBody;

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

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!rpcUrl || !supabaseUrl || !serviceRoleKey) {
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

  const resolvedEmail =
    typeof userEmail === 'string' && userEmail.trim().length > 0
      ? userEmail.trim().toLowerCase()
      : `invoice:${invoiceId}`;

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    if (network === 'TRC20') {
      if (!isTronAddress(depositAddress)) {
        return res.status(400).json({ error: 'Valid TRC20 depositAddress is required' });
      }

      const matched = await verifyTronDeposit(rpcUrl, depositAddress, expectedAmountUsdt);
      if (!matched) {
        return res.status(200).json({
          invoiceId,
          network,
          depositAddress,
          status: 'pending',
          confirmations: 0,
          txHash: null,
          creditedUsdt: 0,
          message: 'No confirmed matching TRC20 USDT transfer found yet.',
        });
      }

      const { data: rpcRows, error: rpcError } = await supabaseAdmin.rpc(
        'credit_deposit_idempotent',
        {
          p_invoice_id: invoiceId,
          p_user_email: resolvedEmail,
          p_network: network,
          p_deposit_address: depositAddress,
          p_tx_hash: matched.txHash,
          p_amount_usdt: matched.amountUsdt,
        }
      );

      if (rpcError) {
        return res.status(500).json({ error: rpcError.message });
      }

      const row = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
      return res.status(200).json({
        invoiceId,
        network,
        depositAddress,
        status: 'confirmed',
        confirmations: matched.confirmations,
        txHash: matched.txHash,
        creditedUsdt: row?.already_credited ? 0 : matched.amountUsdt,
        alreadyCredited: Boolean(row?.already_credited),
        availableUsdt: row?.available_usdt ?? null,
      });
    }

    if (!isEvmAddress(depositAddress)) {
      return res.status(400).json({ error: 'Valid BEP20 depositAddress is required' });
    }

    const latestHex = await rpcCall<string>(rpcUrl, 'eth_blockNumber', []);
    const latestBlock = BigInt(latestHex);
    const fromBlock =
      latestBlock > BSC_LOOKBACK_BLOCKS ? latestBlock - BSC_LOOKBACK_BLOCKS : 0n;

    interface LogEntry {
      transactionHash: string;
      blockNumber: string;
      data: string;
    }

    const logs = await rpcCall<LogEntry[]>(rpcUrl, 'eth_getLogs', [
      {
        address: BSC_USDT_CONTRACT,
        topics: [TRANSFER_TOPIC0, null, padTopicAddress(depositAddress)],
        fromBlock: '0x' + fromBlock.toString(16),
        toBlock: 'latest',
      },
    ]);

    const expectedRaw = BigInt(Math.round(expectedAmountUsdt * 1e18));
    const minRaw = (expectedRaw * 99n) / 100n;

    let matchedLog: LogEntry | null = null;
    let confirmations = 0;

    for (let i = logs.length - 1; i >= 0; i--) {
      const entry = logs[i];
      const amountRaw = BigInt(entry.data || '0x0');
      const txBlock = BigInt(entry.blockNumber || '0x0');
      const confs = Number(latestBlock - txBlock + 1n);
      if (amountRaw >= minRaw && confs >= MIN_BSC_CONFIRMATIONS) {
        matchedLog = entry;
        confirmations = confs;
        break;
      }
    }

    if (!matchedLog) {
      return res.status(200).json({
        invoiceId,
        network,
        depositAddress,
        status: 'pending',
        confirmations: 0,
        txHash: null,
        creditedUsdt: 0,
        message: 'No confirmed matching BEP20 USDT transfer found yet.',
      });
    }

    const amountUsdt = Number((Number(BigInt(matchedLog.data)) / 1e18).toFixed(2));

    const { data: rpcRows, error: rpcError } = await supabaseAdmin.rpc(
      'credit_deposit_idempotent',
      {
        p_invoice_id: invoiceId,
        p_user_email: resolvedEmail,
        p_network: network,
        p_deposit_address: depositAddress.toLowerCase(),
        p_tx_hash: matchedLog.transactionHash,
        p_amount_usdt: amountUsdt,
      }
    );

    if (rpcError) {
      return res.status(500).json({ error: rpcError.message });
    }

    const row = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    return res.status(200).json({
      invoiceId,
      network,
      depositAddress,
      status: 'confirmed',
      confirmations,
      txHash: matchedLog.transactionHash,
      creditedUsdt: row?.already_credited ? 0 : amountUsdt,
      alreadyCredited: Boolean(row?.already_credited),
      availableUsdt: row?.available_usdt ?? null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'RPC verification failed';
    return res.status(502).json({ error: message });
  }
}
