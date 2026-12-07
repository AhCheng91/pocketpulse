import crypto from 'node:crypto';
import { CURRENCIES, MINT } from '../config.js';
import { cached } from '../lib/cache.js';
import { fiatSnapshot, priceAt, priceHistory, tokenInfos } from './coingecko.js';
import { collectActivity } from './activity.js';
import { recentSignatures, walletSnapshot } from './solana.js';

const SOL_INFO = {
  address: MINT.SOL,
  name: 'Solana',
  symbol: 'SOL',
  image: 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png',
  coinId: 'solana',
};

function cleanText(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s*[-–—•·]\s*Backpack Securities\s*$/i, '')
    .replace(/\s+(Class [A-Z] )?Common Stock$/i, '')
    .trim();
}

const round = (n, d = 2) => {
  if (!Number.isFinite(n)) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

const fmtUsd = (n) =>
  (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtAmount = (n) => {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(Math.min(4, n < 10 ? 4 : 2)).replace(/0+$/, '').replace(/\.$/, '');
  return n.toPrecision(3);
};

function verdictFor(bps) {
  if (bps == null) return 'unknown';
  if (bps <= 30) return 'great';
  if (bps <= 100) return 'normal';
  if (bps <= 300) return 'pricey';
  if (bps <= 1500) return 'expensive';
  return 'severe';
}

function plainVerdict(bps) {
  if (bps == null) return "We couldn't price this one reliably";
  if (bps < -100) return 'You got more than the minute\'s market price';
  if (bps <= 30) return 'Basically at the market price';
  if (bps <= 100) return 'A normal bit of slippage';
  if (bps <= 300) return 'A bit pricey';
  if (bps <= 1500) return `About ${(bps / 100).toFixed(1)}% went to price impact`;
  return 'Very expensive — thin liquidity';
}

export async function buildDigestUsd(address) {
  const T0 = Date.now();
  const dbg = (...a) => { if (process.env.PP_DEBUG) console.log('[t]', ((Date.now()-T0)/1000).toFixed(1)+'s', ...a); };
  const fx = await fiatSnapshot();
  dbg('fx');
  const snapshot = await walletSnapshot(address);
  if (snapshot.tokenAccountCount > 400) {
    const err = new Error(
      'This looks like an exchange or treasury wallet with thousands of token accounts. PocketPulse is built for personal wallets — try one of the examples or your own wallet.'
    );
    err.status = 422;
    throw err;
  }

  const mints = [MINT.SOL, ...snapshot.tokens.map((t) => t.mint)];
  dbg('snapshot', snapshot.tokens.length);
  const infos = await tokenInfos(mints);
  dbg('infos');
  const solInfo = infos.get(MINT.SOL) || { ...SOL_INFO, priceUsd: fx.solUsd };
  if (!solInfo.priceUsd) solInfo.priceUsd = fx.solUsd;
  infos.set(MINT.SOL, solInfo);

  const holdings = [];
  const unpriced = [];
  const wsolToken = snapshot.tokens.find((t) => t.mint === MINT.SOL);
  const nativeSol = snapshot.sol + (wsolToken?.amount || 0);
  for (const token of snapshot.tokens) {
    if (token.mint === MINT.SOL) continue;
    const info = infos.get(token.mint) || { address: token.mint, symbol: null, name: null, image: null, priceUsd: null };
    const price = info.priceUsd;
    if (!price || !(price > 0)) {
      unpriced.push({ mint: token.mint, amount: token.amount, symbol: info.symbol });
      continue;
    }
    holdings.push({
      mint: token.mint,
      symbol: cleanText(info.symbol) || token.mint.slice(0, 4).toUpperCase(),
      name: cleanText(info.name) || 'Unknown token',
      image: info.image,
      amount: token.amount,
      price,
      value: token.amount * price,
      change7dPct: null,
      change7dValue: null,
    });
  }
  const solValue = nativeSol * (solInfo.priceUsd || 0);
  if (solValue > 0) {
    holdings.push({
      mint: MINT.SOL,
      symbol: 'SOL',
      name: 'Solana',
      image: solInfo.image,
      amount: nativeSol,
      price: solInfo.priceUsd,
      value: solValue,
      change7dPct: null,
      change7dValue: null,
    });
  }
  holdings.sort((a, b) => b.value - a.value);

  const dustItems = holdings.filter((h) => h.value < 0.01);
  const visible = holdings.filter((h) => h.value >= 0.01);
  const dustValue = dustItems.reduce((s, h) => s + h.value, 0);
  const totalValue = visible.reduce((s, h) => s + h.value, 0) + dustValue;
  for (const h of visible) h.share = totalValue > 0 ? (h.value / totalValue) * 100 : 0;

  // 7-day price history for the largest positions (up to 10) + SOL
  const historyTargets = visible.slice(0, 10);
  const histories = await Promise.all(
    historyTargets.map(async (h) => ({ h, hist: await priceHistory(h.mint, infos.get(h.mint) || { priceUsd: h.price, coinId: h.mint === MINT.SOL ? 'solana' : null }) }))
  );
  let prevCovered = 0;
  let nowCovered = 0;
  dbg('histories');
  for (const { h, hist } of histories) {
    if (hist.changePct7d == null || h.price <= 0) continue;
    const pct = hist.changePct7d;
    if (pct <= -100) continue;
    const prev = h.value / (1 + pct / 100);
    h.change7dPct = round(pct, 2);
    h.change7dValue = round(h.value - prev, 2);
    prevCovered += prev;
    nowCovered += h.value;
  }
  const coveragePct = totalValue > 0 ? (nowCovered / totalValue) * 100 : 0;

  // Build a 7-day portfolio sparkline from the covered positions.
  const nowSec = Math.floor(Date.now() / 1000);
  const checkpoints = Array.from({ length: 8 }, (_, i) => nowSec - (7 - i) * 86400);
  const series = checkpoints.map((t) => ({ t, v: totalValue - nowCovered }));
  dbg('histories');
  for (const { h, hist } of histories) {
    if (!hist.points?.length || h.change7dPct == null) continue;
    for (let i = 0; i < checkpoints.length; i += 1) {
      const target = checkpoints[i] * 1000;
      let price = null;
      for (const [pt, pv] of hist.points) {
        if (pt <= target + 3600_000) price = pv;
        if (pt > target + 3600_000) break;
      }
      if (price == null) price = hist.points[0][1];
      series[i].v += h.amount * price;
    }
  }
  const sparkline = coveragePct >= 55 ? series.map((p) => ({ t: p.t * 1000, v: round(p.v, 2) })) : [];
  const reliable = coveragePct >= 55 && prevCovered > 0;
  const change7d = reliable ? round(nowCovered - prevCovered, 2) : null;
  const changePct7d = reliable ? round(((nowCovered - prevCovered) / prevCovered) * 100, 2) : null;

  // Recent activity (last 7 days)
  const since = nowSec - 7 * 86400;
  const signatures = await recentSignatures(address, 200).catch(() => []);
  const countInWindow = signatures.filter((s) => s.blockTime && s.blockTime >= since && !s.err).length;
  dbg('signatures');
  const activity = await collectActivity(address, signatures, { since, maxFetches: 18, maxSwaps: 12, maxTransfers: 5 });
  dbg('activity', activity.swaps.length, activity.fetched);

  // Price every leg of every swap at the exact minute it settled.
  const legMints = [...new Set(activity.swaps.flatMap((s) => s.legs.map((l) => l.mint)))];
  const extraInfos = await tokenInfos(legMints);
  const infoFor = (mint) => infos.get(mint) || extraInfos.get(mint) || (mint === MINT.SOL ? solInfo : null);

  const pricedSwaps = await Promise.all(activity.swaps.map(async (swap) => {
    const accounts = new Set(swap.accounts || []);
    const inLegs = await Promise.all(swap.legsIn.map(async (leg) => {
      const info = infoFor(leg.mint);
      const mark = await priceAt(leg.mint, swap.blockTime, info || { priceUsd: null }, accounts, 'open');
      return { ...leg, info, mark };
    }));
    const outLegs = await Promise.all(swap.legsOut.map(async (leg) => {
      const info = infoFor(leg.mint);
      const mark = await priceAt(leg.mint, swap.blockTime, info || { priceUsd: null }, accounts, 'open');
      return { ...leg, info, mark };
    }));
    const allPriced = [...inLegs, ...outLegs].every((l) => l.mark?.price > 0);
    const volatility = [...inLegs, ...outLegs].reduce((max, l) => {
      const c = l.mark?.candle;
      if (!c || !c.open) return max;
      return Math.max(max, ((c.high - c.low) / c.open) * 100);
    }, 0);
    // Drop dust legs (rent, tiny fee top-ups) once we know what they are worth.
    const cleanIn = inLegs.filter((l) => !l.mark?.price || Math.abs(l.amount) * l.mark.price >= 0.02);
    const cleanOut = outLegs.filter((l) => !l.mark?.price || l.amount * l.mark.price >= 0.02);
    const useIn = cleanIn.length ? cleanIn : inLegs.slice(0, 1);
    const useOut = cleanOut.length ? cleanOut : outLegs.slice(0, 1);
    const tradeUsd = allPriced ? useIn.reduce((s, l) => s + Math.abs(l.amount) * l.mark.price, 0) : null;
    const receivedUsd = allPriced ? useOut.reduce((s, l) => s + l.amount * l.mark.price, 0) : null;
    const extraUsd = allPriced ? tradeUsd - receivedUsd : null;
    const bps = allPriced && tradeUsd > 0 ? (extraUsd / tradeUsd) * 10000 : null;
    const tooVolatile = volatility > 8;
    const withinSaneRange = bps != null && Math.abs(bps) <= 3000 && !tooVolatile;

    const symbolFor = (mint, info) => (mint === MINT.SOL ? 'SOL' : cleanText(info?.symbol) || mint.slice(0, 4));
    const soldSymbol = symbolFor(useIn[0]?.mint, useIn[0]?.info);
    const boughtSymbol = symbolFor(useOut[0]?.mint, useOut[0]?.info);
    const resolution = useIn[0]?.mark?.resolution || useOut[0]?.mark?.resolution || null;

    return {
      signature: swap.signature,
      at: new Date(swap.blockTime * 1000).toISOString(),
      pair: `${soldSymbol} → ${boughtSymbol}`,
      soldSymbol,
      soldAmount: round(Math.abs(useIn[0]?.amount || 0), 6),
      boughtSymbol,
      boughtAmount: round(useOut[0]?.amount || 0, 6),
      soldLabel: `${fmtAmount(Math.abs(useIn[0]?.amount || 0))} ${soldSymbol}`,
      boughtLabel: `${fmtAmount(useOut[0]?.amount || 0)} ${boughtSymbol}`,
      tradeUsd: round(tradeUsd, 2),
      receivedUsd: round(receivedUsd, 2),
      extraUsd: extraUsd == null ? null : round(extraUsd, 4),
      bps: bps == null ? null : round(bps, 0),
      withinSaneRange,
      verdict: withinSaneRange ? verdictFor(bps) : 'unknown',
      volatilityPct: round(volatility, 1),
      tooVolatile,
      plain: tooVolatile
        ? `The price swung ${volatility.toFixed(0)}% that minute — too fast to judge`
        : withinSaneRange
          ? plainVerdict(bps)
          : "We couldn't price this one reliably",
      resolution,
      dex: swap.dexes[0] || 'DEX',
      marketPrice: useIn[0]?.mark
        ? {
            soldUsd: round(useIn[0].mark.price, 6),
            boughtUsd: round(useOut[0]?.mark?.price || 0, 8),
          }
        : null,
      feeSol: round(swap.feeSol, 6),
    };
  }));

  dbg('priced swaps');
  const priced = pricedSwaps.filter((s) => s.extraUsd != null && s.tradeUsd > 0 && Math.abs(s.bps) <= 3000 && !s.tooVolatile);
  const volatileCount = pricedSwaps.filter((s) => s.tooVolatile).length;
  const totalVolume = priced.reduce((s, x) => s + x.tradeUsd, 0);
  const totalExtra = priced.reduce((s, x) => s + x.extraUsd, 0);
  const avgBps = totalVolume > 0 ? (totalExtra / totalVolume) * 10000 : null;
  const worst = priced.slice().sort((a, b) => (b.bps || 0) - (a.bps || 0))[0] || null;

  // Plain-English story
  const story = [];
  const isEmpty = totalValue <= 0 && activity.swaps.length === 0;
  if (isEmpty) {
    story.push('This wallet holds no SOL and no priced tokens right now. Paste it again after you fund it and the check-up will fill in.');
  }
  if (!isEmpty && coveragePct < 55 && visible.length > 1) {
    story.push(`We could only get a 7-day price history for ${Math.round(coveragePct)}% of your balance, so this week's total is a partial picture.`);
  }
  const biggest = visible[0];
  if (biggest && !isEmpty) {
    story.push(`${biggest.share >= 60 ? 'Most' : 'The biggest part'} of your wallet is in ${biggest.name} (${Math.round(biggest.share)}%).`);
  }
  const movers = visible
    .filter((h) => h.change7dValue != null && Math.abs(h.change7dValue) >= 0.01)
    .sort((a, b) => Math.abs(b.change7dValue) - Math.abs(a.change7dValue));
  if (movers.length) {
    const m = movers[0];
    story.push(
      `${m.symbol} moved your balance the most this week: ${m.change7dValue >= 0 ? '+' : '-'}${fmtUsd(Math.abs(m.change7dValue))} (${m.change7dPct > 0 ? '+' : ''}${m.change7dPct}%).`
    );
  } else if (!isEmpty && coveragePct < 40) {
    story.push("We couldn't get a 7-day price for enough of your coins to explain the movement.");
  } else if (!isEmpty) {
    story.push('Your holdings barely moved this week.');
  }
  if (priced.length) {
    const direction = totalExtra >= 0 ? 'paid' : 'came out';
    const amountText = totalExtra >= 0 ? fmtUsd(totalExtra) : fmtUsd(Math.abs(totalExtra));
    const better = totalExtra >= 0 ? 'above the market rate' : 'better than the market rate';
    const countText = activity.swaps.length >= 12
      ? 'You trade a lot — we looked at your 12 most recent swaps.'
      : activity.swaps.length === 1
        ? 'You made one swap this week.'
        : `You made ${activity.swaps.length} swaps this week.`;
    if (totalExtra >= 0) {
      story.push(`${countText} On the ${priced.length} trades we could price, you paid ${amountText} above the market rate — about ${Math.abs(avgBps).toFixed(0)} basis points.`);
    } else {
      story.push(`${countText} On the ${priced.length} trades we could price, your fills came in ${amountText} better than the market rate — about ${Math.abs(avgBps).toFixed(0)} basis points.`);
    }
  } else if (activity.swaps.length) {
    if (volatileCount) {
      story.push(`Your swaps were in coins whose price swung more than 8% within a single minute — too jumpy to separate real slippage from market movement.`);
    } else {
      story.push('You made trades this week, but we could not find a reliable market price for them.');
    }
  } else {
    story.push('No swaps this week — nothing lost to slippage.');
  }

  let headline;
  if (isEmpty) headline = 'This wallet is empty right now.';
  else if (changePct7d == null) headline = 'Here is how your wallet looks this week.';
  else if (changePct7d > 3) headline = `A good week — your holdings are up ${changePct7d.toFixed(1)}%.`;
  else if (changePct7d < -3) headline = `A rough week — your holdings are down ${Math.abs(changePct7d).toFixed(1)}%.`;
  else headline = 'A quiet week — your wallet barely moved.';

  const transfers = activity.transfers.map((t) => {
    const info = infoFor(t.mint);
    const price = info?.priceUsd || 0;
    return {
      direction: t.direction,
      symbol: t.mint === MINT.SOL ? 'SOL' : cleanText(info?.symbol) || t.mint.slice(0, 4),
      amount: round(t.amount, 6),
      value: round(t.amount * price, 2),
      at: new Date(t.blockTime * 1000).toISOString(),
    };
  });

  const digest = {
    address,
    generatedAt: new Date().toISOString(),
    windowDays: 7,
    wallet: {
      sol: round(nativeSol, 6),
      solPrice: round(solInfo.priceUsd, 2),
      tokenAccountCount: snapshot.tokenAccountCount,
    },
    total: {
      value: round(totalValue, 2),
      previousValue: reliable ? round(prevCovered + (totalValue - nowCovered), 2) : null,
      change7d,
      changePct7d,
      coveragePct: round(coveragePct, 0),
    },
    holdings: visible.length > 30 ? visible.slice(0, 30) : visible,
    hiddenHoldings: Math.max(0, visible.length - 30),
    dust: { count: dustItems.length, value: round(dustValue, 2) },
    unpriced: unpriced.slice(0, 10),
    sparkline,
    activity: {
      txCount7d: countInWindow,
      swapsCapped: activity.swaps.length >= 12,
      txCountCapped: signatures.length >= 200 && signatures[signatures.length - 1].blockTime >= since,
      swapsReviewed: activity.swaps.length,
      transfers,
    },
    slippage: {
      checked: activity.swaps.length,
      volatileCount,
      priced: priced.length,
      totalExtra: round(totalExtra, 2),
      totalVolume: round(totalVolume, 2),
      avgBps: avgBps == null ? null : round(avgBps, 0),
      verdict: verdictFor(avgBps),
      worst: worst
        ? { pair: worst.pair, bps: worst.bps, extraUsd: worst.extraUsd, at: worst.at }
        : null,
      swaps: pricedSwaps,
    },
    story: { headline, lines: story },
    sources: {
      prices: 'CoinGecko API — simple/price, onchain token info, onchain pool OHLCV',
      chain: 'Solana mainnet-beta RPC — balances, token accounts, transactions',
      pricedAt: 'Market price taken from the closest CoinGecko OHLCV candle to each swap timestamp',
    },
  };

  const digestId = crypto.createHash('sha256').update(JSON.stringify({ a: address, t: digest.total, s: digest.slippage.priced })).digest('hex').slice(0, 12);
  digest.receiptId = digestId;
  return digest;
}

export async function buildDigest(address, currency = 'usd') {
  const code = CURRENCIES[currency] ? currency : 'usd';
  const usd = await cached(`digest:${address}`, 60_000, () => buildDigestUsd(address));
  const fx = await fiatSnapshot();
  const factor = fx.factors[code] || 1;
  const copy = structuredClone(usd);
  copy.currency = { code: CURRENCIES[code].code, symbol: CURRENCIES[code].symbol, factor };
  if (factor !== 1) {
    const scale = (obj, keys, d = 2) => {
      for (const k of keys) if (typeof obj[k] === 'number') obj[k] = round(obj[k] * factor, d);
    };
    scale(copy.total, ['value', 'previousValue', 'change7d']);
    for (const h of copy.holdings) {
      scale(h, ['value', 'change7dValue']);
      scale(h, ['price'], 6);
    }
    scale(copy.dust, ['value']);
    for (const p of copy.slippage.swaps) {
      scale(p, ['tradeUsd', 'receivedUsd']);
      scale(p, ['extraUsd'], 4);
      if (p.marketPrice) scale(p.marketPrice, ['soldUsd', 'boughtUsd'], 8);
    }
    scale(copy.slippage, ['totalExtra', 'totalVolume']);
    if (copy.slippage.worst) scale(copy.slippage.worst, ['extraUsd'], 4);
    for (const t of copy.activity.transfers) scale(t, ['value']);
    for (const p of copy.sparkline) p.v = round(p.v * factor, 2);
  }
  if (factor !== 1) {
    const sym = CURRENCIES[code].symbol;
    const convertText = (text) => String(text).replace(/\$([0-9][0-9,]*\.[0-9]{2})/g, (m, num) => {
      const v = Number(num.replace(/,/g, '')) * factor;
      return sym + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    });
    copy.story.headline = convertText(copy.story.headline);
    copy.story.lines = copy.story.lines.map(convertText);
  }
  return copy;
}
