import { PublicKey } from '@solana/web3.js';
import { config } from '../config.js';
import { fetchJson, postJson } from '../lib/http.js';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export const DEX_PROGRAMS = {
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter',
  JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB: 'Jupiter',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium',
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: 'Raydium',
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca',
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora',
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: 'Meteora',
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: 'PumpSwap',
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun',
  PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY: 'Phoenix',
  opnb2LAfYbRMAHHvqjCwQxanZn7ReEHp1k81EohpZb: 'OpenBook',
  MARoc5otqVzoQ3u5hZPMdusv3412L61uJUUMhLNPzDR: 'Marinade',
};

let primaryDownUntil = 0;

async function callEndpoint(endpoint, body) {
  const data = await postJson(endpoint, body, { timeoutMs: 25000, retries: 2, skipQueue: true });
  if (data.error) {
    const err = new Error(data.error.message || 'Solana RPC error');
    err.code = data.error.code;
    throw err;
  }
  return data.result;
}

const INDEXED_ONLY_FALLBACK = new Set(['getTokenAccountsByOwner', 'getProgramAccounts', 'getTokenLargestAccounts']);

async function rpc(method, params) {
  const body = { jsonrpc: '2.0', id: 1, method, params };
  if (INDEXED_ONLY_FALLBACK.has(method) && config.solanaRpcFallback) {
    return callEndpoint(config.solanaRpcFallback, body);
  }
  const usePrimary = Date.now() > primaryDownUntil;
  if (usePrimary) {
    try {
      return await callEndpoint(config.solanaRpc, body);
    } catch (err) {
      primaryDownUntil = Date.now() + 60_000;
      if (config.solanaRpcFallback) return callEndpoint(config.solanaRpcFallback, body);
      throw err;
    }
  }
  return callEndpoint(config.solanaRpcFallback || config.solanaRpc, body);
}

export function isValidAddress(address) {
  try {
    const key = new PublicKey(String(address || '').trim());
    return key.toBase58() === String(address).trim();
  } catch {
    return false;
  }
}

export async function walletSnapshot(address) {
  const [balance, legacy, token2022] = await Promise.all([
    rpc('getBalance', [address]),
    rpc('getTokenAccountsByOwner', [address, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed' }]),
    rpc('getTokenAccountsByOwner', [address, { programId: TOKEN_2022 }, { encoding: 'jsonParsed' }]).catch(() => ({ value: [] })),
  ]);
  const holdings = new Map();
  for (const account of [...(legacy?.value || []), ...(token2022?.value || [])]) {
    const info = account?.account?.data?.parsed?.info;
    const amount = Number(info?.tokenAmount?.uiAmountString ?? info?.tokenAmount?.uiAmount ?? 0);
    if (!info?.mint || !(amount > 0)) continue;
    const prev = holdings.get(info.mint) || { mint: info.mint, amount: 0, decimals: info.tokenAmount.decimals };
    prev.amount += amount;
    holdings.set(info.mint, prev);
  }
  return {
    address,
    lamports: balance?.value || 0,
    sol: (balance?.value || 0) / 1e9,
    tokens: [...holdings.values()],
    tokenAccountCount: (legacy?.value?.length || 0) + (token2022?.value?.length || 0),
  };
}

export async function recentSignatures(address, limit = 200) {
  const rows = await rpc('getSignaturesForAddress', [address, { limit }]);
  return rows || [];
}

export async function getTransaction(signature) {
  return rpc('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
}

export async function latestBlockhash() {
  const res = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  return { blockhash: res.value.blockhash, lastValidBlockHeight: res.value.lastValidBlockHeight };
}

export { fetchJson };
