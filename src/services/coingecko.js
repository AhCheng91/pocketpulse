import { config, MINT } from '../config.js';
import { cached } from '../lib/cache.js';
import { fetchJson } from '../lib/http.js';

const KEY = config.coingeckoApiKey;

function url(path, params = {}) {
  const u = new URL(config.coingeckoBase + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  }
  return u.toString();
}

async function get(path, params) {
  if (!KEY) throw new Error('COINGECKO_API_KEY is not configured');
  return fetchJson(url(path, params), { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' } });
}

/** USD → fiat factors plus native SOL price, refreshed every 5 minutes. */
export function fiatSnapshot() {
  return cached('fx:snapshot', 5 * 60_000, async () => {
    const data = await get('/simple/price', {
      ids: 'solana',
      vs_currencies: 'usd,cny,eur,gbp',
      include_24hr_change: 'true',
    });
    const sol = data?.solana || {};
    const usd = Number(sol.usd) || 0;
    const factor = (v) => (usd > 0 && Number(v) > 0 ? Number(v) / usd : 0);
    return {
      solUsd: usd,
      solChange24h: Number(sol.usd_24h_change) || 0,
      factors: {
        usd: 1,
        cny: factor(sol.cny),
        eur: factor(sol.eur),
        gbp: factor(sol.gbp),
      },
      fetchedAt: new Date().toISOString(),
    };
  });
}

/** Metadata (name, symbol, logo, usd price) for up to 25 mints per call. */
export async function tokenInfos(mints) {
  const unique = [...new Set(mints.filter(Boolean))];
  const out = new Map();
  const chunks = [];
  for (let i = 0; i < unique.length; i += 25) chunks.push(unique.slice(i, i + 25));
  const results = await Promise.all(
    chunks.map((chunk) =>
      cached(`tokens:${chunk.join(',')}`, 3 * 60_000, async () => {
        try {
          const data = await get(`/onchain/networks/solana/tokens/multi/${chunk.join(',')}`);
          return data?.data || [];
        } catch (err) {
          return [];
        }
      })
    )
  );
  for (const item of results.flat()) {
    const a = item?.attributes;
    if (!a?.address) continue;
    out.set(a.address, {
      address: a.address,
      name: a.name,
      symbol: a.symbol,
      image: a.image_url || null,
      priceUsd: a.price_usd != null ? Number(a.price_usd) : null,
      coinId: a.coingecko_coin_id || null,
      volume24hUsd: Number(a.volume_usd?.h24) || 0,
    });
  }
  return out;
}

export function tokenPools(mint) {
  return cached(`pools:${mint}`, 10 * 60_000, async () => {
    try {
      const data = await get(`/onchain/networks/solana/tokens/${mint}/pools`, { page: 1 });
      return (data?.data || []).map((p) => ({
        address: p.attributes.address,
        name: p.attributes.name,
        dex: p.relationships?.dex?.data?.id || 'dex',
        base: p.relationships?.base_token?.data?.id?.replace('solana_', ''),
        quote: p.relationships?.quote_token?.data?.id?.replace('solana_', ''),
        basePriceUsd: Number(p.attributes.base_token_price_usd) || null,
        volume24hUsd: Number(p.attributes.volume_usd?.h24) || 0,
        reserveUsd: Number(p.attributes.reserve_in_usd) || 0,
      }));
    } catch {
      return [];
    }
  });
}

/**
 * Pick the pool we trust for a token's USD price history: the token must be
 * the pool's base token and the pool's live price must agree with CoinGecko's
 * canonical token price (filters out spam pools with the same ticker).
 */
export async function bestPool(mint, info) {
  const key = `bestpool:${mint}:${info?.priceUsd ?? 'na'}`;
  return cached(key, 10 * 60_000, async () => {
    const pools = await tokenPools(mint);
    const bases = pools.filter((p) => p.base === mint);
    if (!bases.length) return null;
    const expected = info?.priceUsd;
    const sane = bases.filter((p) => {
      if (!expected || !p.basePriceUsd) return true;
      return Math.abs(p.basePriceUsd / expected - 1) < 0.2;
    });
    const pool = (sane.length ? sane : bases).sort(
      (a, b) => b.volume24hUsd - a.volume24hUsd || b.reserveUsd - a.reserveUsd
    )[0];
    return pool || null;
  });
}

const candleCacheKey = (pool, timeframe, aggregate, limit) => `candles:${pool}:${timeframe}:${aggregate}:${limit}`;

export function candles(pool, timeframe, aggregate, limit = 1000) {
  return cached(candleCacheKey(pool, timeframe, aggregate, limit), 90_000, async () => {
    try {
      const data = await get(`/onchain/networks/solana/pools/${pool}/ohlcv/${timeframe}`, {
        aggregate,
        limit,
        currency: 'usd',
      });
      const list = data?.data?.attributes?.ohlcv_list || [];
      return list
        .map((row) => ({ t: Number(row[0]), o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]), v: Number(row[5]) }))
        .filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c) && c.c > 0)
        .sort((a, b) => a.t - b.t);
    } catch {
      return [];
    }
  });
}

/** USD price of `mint` at an exact unix timestamp, from the closest OHLCV candle. */
export async function priceAt(mint, timestamp, info, accounts = null, reference = 'close') {
  const ts = Math.floor(timestamp);
  const bucket = Math.floor(ts / 60) * 60;

  if (STABLES.has(mint) && info?.priceUsd) {
    return cached(`priceAt:stable:${mint}:${bucket}`, 5 * 60_000, async () => ({
      price: info.priceUsd,
      candle: null,
      resolution: 'stable',
      pool: null,
      poolName: 'stablecoin',
      dex: null,
    }));
  }

  // Prefer the pool that actually appears in the swap's account list: that is
  // the venue the trade really went through.
  let pool = null;
  if (accounts && accounts.size) {
    const pools = await tokenPools(mint);
    pool = pools.find((p) => p.base === mint && accounts.has(p.address)) || null;
  }
  if (!pool) pool = await bestPool(mint, info);
  if (!pool) return null;

  return cached(`priceAt:${mint}:${pool.address}:${bucket}:${reference}`, 5 * 60_000, async () => {
    const ageHours = (Date.now() / 1000 - ts) / 3600;
    const plans =
      ageHours <= 14
        ? [['minute', 1], ['minute', 5], ['hour', 1]]
        : ageHours <= 70
          ? [['minute', 5], ['minute', 15], ['hour', 1]]
          : ageHours <= 240
            ? [['minute', 15], ['hour', 1]]
            : [['hour', 4], ['hour', 1]];
    for (const [timeframe, aggregate] of plans) {
      const rows = await candles(pool.address, timeframe, aggregate);
      if (!rows.length) continue;
      const step = aggregate * (timeframe === 'minute' ? 60 : 3600);
      if (ts < rows[0].t - step || ts > rows[rows.length - 1].t + step * 2) continue;
      // The candle whose bucket contains the trade (last candle starting at or before it).
      let chosen = rows[0];
      for (const row of rows) {
        if (row.t > ts) break;
        chosen = row;
      }
      const price = reference === 'open' ? chosen.o : chosen.c;
      if (!(price > 0)) continue;
      return {
        price,
        candle: { open: chosen.o, high: chosen.h, low: chosen.l, close: chosen.c, time: chosen.t, volumeUsd: chosen.v },
        resolution: `${aggregate}${timeframe === 'minute' ? 'm' : 'h'}`,
        pool: pool.address,
        poolName: pool.name,
        dex: pool.dex,
      };
    }
    return null;
  });
}

const STABLES = new Set([MINT.USDC, MINT.USDT, 'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo']);

/** 7-day price history, in USD, for the "why did it move" part of the digest. */
export async function priceHistory(mint, info) {
  return cached(`history:${mint}:${info?.priceUsd ?? 'na'}`, 10 * 60_000, async () => {
    if (STABLES.has(mint)) {
      const now = Date.now();
      return { points: [[now - 7 * 86400_000, 1], [now, 1]], changePct7d: 0, source: 'stablecoin' };
    }
    let coinId = info?.coinId;
    if (mint === MINT.SOL) coinId = 'solana';
    if (coinId) {
      try {
        const data = await get(`/coins/${coinId}/market_chart`, { vs_currency: 'usd', days: 7, interval: 'daily' });
        const points = (data?.prices || []).filter((p) => Number.isFinite(p[1]));
        if (points.length >= 2) {
          const first = points[0][1];
          const last = points[points.length - 1][1];
          return {
            points,
            changePct7d: first > 0 ? (last / first - 1) * 100 : null,
            source: 'coingecko-coin',
          };
        }
      } catch {
        /* fall through to pool data */
      }
    }
    const pool = await bestPool(mint, info);
    if (!pool) return { points: [], changePct7d: null, source: 'none' };
    const rows = await candles(pool.address, 'hour', 1);
    if (rows.length < 2) return { points: [], changePct7d: null, source: 'none', pool: pool.address };
    const now = Math.floor(Date.now() / 1000);
    const target = now - 7 * 86400;
    const points = rows.filter((r) => r.t >= now - 8 * 86400).map((r) => [r.t * 1000, r.c]);
    const base = rows.reduce((best, r) => (Math.abs(r.t - target) < Math.abs(best.t - target) ? r : best), rows[0]);
    const last = rows[rows.length - 1];
    if (!base || base.t > target + 12 * 3600) return { points, changePct7d: null, source: 'pool', pool: pool.address };
    return {
      points,
      changePct7d: (last.c / base.c - 1) * 100,
      source: 'pool',
      pool: pool.address,
      resolution: '1h',
    };
  });
}
