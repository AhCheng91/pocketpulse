import { MINT } from '../config.js';
import { DEX_PROGRAMS, getTransaction } from './solana.js';

const WSOL = MINT.SOL;

function programIdsOf(tx) {
  const ids = new Set();
  for (const ix of tx.transaction?.message?.instructions || []) {
    if (ix.programId) ids.add(ix.programId);
  }
  for (const inner of tx.meta?.innerInstructions || []) {
    for (const ix of inner.instructions || []) if (ix.programId) ids.add(ix.programId);
  }
  return ids;
}

function dexesOf(tx, ids) {
  const found = new Set();
  for (const id of ids) if (DEX_PROGRAMS[id]) found.add(DEX_PROGRAMS[id]);
  if (found.size) return [...found];
  const logs = (tx.meta?.logMessages || []).join(' ');
  for (const [id, name] of Object.entries(DEX_PROGRAMS)) {
    if (logs.includes(id)) found.add(name);
  }
  return [...found];
}

/**
 * Turn a parsed Solana transaction into the wallet's signed asset movements.
 * Native SOL and wrapped-SOL token balances are merged so a wrap/unwrap does
 * not look like a trade.
 */
export function analyseTransaction(tx, owner, signature, blockTime) {
  if (!tx?.meta || tx.meta.err) return null;
  const keys = (tx.transaction?.message?.accountKeys || []).map((k) => (typeof k === 'string' ? k : k.pubkey));
  const ownerIndex = keys.indexOf(owner);
  if (ownerIndex < 0) return null;

  const feeLamports = tx.meta.fee || 0;
  let solDelta = (tx.meta.postBalances[ownerIndex] - tx.meta.preBalances[ownerIndex]) / 1e9;
  if (keys[0] === owner) solDelta += feeLamports / 1e9; // add the fee back: it is a cost, not a trade leg

  const pre = new Map();
  const post = new Map();
  for (const b of tx.meta.preTokenBalances || []) {
    if (b.owner !== owner) continue;
    pre.set(b.mint, (pre.get(b.mint) || 0) + Number(b.uiTokenAmount?.uiAmountString ?? 0));
  }
  for (const b of tx.meta.postTokenBalances || []) {
    if (b.owner !== owner) continue;
    post.set(b.mint, (post.get(b.mint) || 0) + Number(b.uiTokenAmount?.uiAmountString ?? 0));
  }
  solDelta += (post.get(WSOL) || 0) - (pre.get(WSOL) || 0);

  const legs = [];
  if (Math.abs(solDelta) > 1e-6) legs.push({ mint: WSOL, amount: solDelta, symbol: 'SOL' });
  for (const mint of new Set([...pre.keys(), ...post.keys()])) {
    if (mint === WSOL) continue;
    const amount = (post.get(mint) || 0) - (pre.get(mint) || 0);
    if (Math.abs(amount) > 1e-9) legs.push({ mint, amount });
  }

  const ids = programIdsOf(tx);
  const dexes = dexesOf(tx, ids);
  const legsIn = legs.filter((l) => l.amount < 0);
  const legsOut = legs.filter((l) => l.amount > 0);
  const isSwap = dexes.length > 0 && legsIn.length > 0 && legsOut.length > 0;

  return {
    signature,
    blockTime,
    feeSol: feeLamports / 1e9,
    legs,
    legsIn,
    legsOut,
    dexes,
    isSwap,
    accounts: keys,
  };
}

/**
 * Read the wallet's recent transactions and keep the interesting ones:
 * swaps inside the check-up window, plus plain sends/receives for the
 * "what happened this week" list.
 */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Read the wallet's recent transactions and keep the interesting ones:
 * swaps inside the check-up window, plus plain sends/receives for the
 * "what happened this week" list.
 */
export async function collectActivity(address, signatures, options = {}) {
  const { since, maxFetches = 20, maxSwaps = 12, maxTransfers = 5 } = options;
  const recent = signatures.filter((s) => !s.err && s.blockTime && (!since || s.blockTime >= since));
  const slice = recent.slice(0, maxFetches);

  const fetched = await mapLimit(slice, 4, async (item) => {
    try {
      const tx = await getTransaction(item.signature);
      if (!tx?.meta) return null;
      return analyseTransaction(tx, address, item.signature, item.blockTime);
    } catch {
      return null;
    }
  });

  const swaps = [];
  const transfers = [];
  let inspected = 0;
  for (const analysed of fetched) {
    if (!analysed) continue;
    inspected += 1;
    if (analysed.isSwap) {
      if (swaps.length < maxSwaps) swaps.push(analysed);
      continue;
    }
    const main = analysed.legs.filter((l) => Math.abs(l.amount) > 0);
    if (main.length === 1) {
      const leg = main[0];
      if (Math.abs(leg.amount) < 1e-6) continue;
      if (transfers.length < maxTransfers) {
        transfers.push({
          signature: analysed.signature,
          blockTime: analysed.blockTime,
          direction: leg.amount > 0 ? 'in' : 'out',
          mint: leg.mint,
          amount: Math.abs(leg.amount),
        });
      }
    }
  }

  return {
    swaps,
    transfers,
    fetched: slice.length,
    inspected,
    windowSignatures: recent.length,
  };
}
