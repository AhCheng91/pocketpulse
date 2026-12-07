import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env') });

const apiKey = process.env.COINGECKO_API_KEY?.trim();

export const config = {
  root,
  port: Number(process.env.PORT || 8790),
  coingeckoApiKey: apiKey || '',
  coingeckoBase: process.env.COINGECKO_BASE_URL || 'https://pro-api.coingecko.com/api/v3',
  solanaRpc: process.env.SOLANA_RPC_URL || 'https://solana-rpc.publicnode.com',
  solanaRpcFallback: process.env.SOLANA_RPC_FALLBACK || 'https://api.mainnet-beta.solana.com',
  hasKey: Boolean(apiKey),
  cacheDir: path.join(root, '.cache'),
  publicOrigin: (process.env.PUBLIC_ORIGIN || '').trim().replace(/\/$/, ''),
};

export const MINT = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
};

export const NETWORK = 'solana';

export const CURRENCIES = {
  usd: { code: 'USD', symbol: '$', label: 'US dollar' },
  cny: { code: 'CNY', symbol: '¥', label: 'Chinese yuan' },
  eur: { code: 'EUR', symbol: '€', label: 'Euro' },
  gbp: { code: 'GBP', symbol: '£', label: 'British pound' },
};

if (!fs.existsSync(path.join(root, 'web'))) {
  throw new Error('web/ directory missing');
}
