import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { buildDigest } from './digest.js';
import { isValidAddress, latestBlockhash } from './solana.js';

const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const ACTION_PATH = '/api/actions/digest';

export function actionMetadata(origin, address) {
  const target = address && isValidAddress(address) ? address : null;
  const description = target
    ? `A plain-English check-up for wallet ${target.slice(0, 4)}…${target.slice(-4)}: what it holds, what moved it this week, and how much slippage its recent swaps really cost. Sign a free 0-value memo to keep the receipt on-chain.`
    : 'A plain-English weekly check-up for any Solana wallet: holdings, what moved them, and the slippage hidden in recent swaps. Sign a free 0-value memo to keep the receipt on-chain.';
  return {
    type: 'action',
    icon: `${origin}/icon.png`,
    title: 'PocketPulse wallet check-up',
    description,
    label: 'Get my check-up',
    links: {
      actions: [
        {
          type: 'transaction',
          href: `${origin}${ACTION_PATH}${target ? `?address=${target}` : ''}`,
          label: 'Sign check-up receipt',
        },
      ],
    },
  };
}

export async function buildReceiptTransaction(account, address, origin) {
  if (!isValidAddress(account)) {
    const err = new Error('Missing or invalid `account` in the Action POST body.');
    err.status = 400;
    throw err;
  }
  const target = address && isValidAddress(address) ? address : account;
  const digest = await buildDigest(target, 'usd');
  const memo = [
    'PocketPulse check-up',
    `wallet=${target.slice(0, 4)}..${target.slice(-4)}`,
    `id=${digest.receiptId}`,
    `date=${new Date().toISOString().slice(0, 10)}`,
    `swaps=${digest.slippage.priced}/${digest.slippage.checked}`,
    `aboveMarketUsd=${digest.slippage.totalExtra ?? 0}`,
  ].join(' | ');

  const { blockhash, lastValidBlockHeight } = await latestBlockhash();
  const tx = new Transaction({ feePayer: new PublicKey(account), blockhash, lastValidBlockHeight });
  tx.add(
    new TransactionInstruction({
      keys: [],
      programId: MEMO_PROGRAM_ID,
      data: Buffer.from(memo, 'utf8'),
    })
  );
  const serialized = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  return {
    transaction: serialized,
    message: `Receipt ready. Signing stores a 0-value memo on Solana with your check-up ID ${digest.receiptId} — it costs only the network fee (a fraction of a cent) and moves no funds. Open the full digest: ${origin}/?address=${target}`,
  };
}
