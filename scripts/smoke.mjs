/**
 * API smoke test — no browser needed.
 *   npm start   # in another shell
 *   npm run smoke
 */
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8790';
const WALLET = 'CJLfxQxrbsExRwWKv7GPZ3g8h1wTDHDoY47xSt7NJzHY';

const get = async (path, options) => {
  const res = await fetch(BASE + path, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' — ' + detail}`);
  if (!ok) failed += 1;
};

const health = await get('/api/health');
check('health 200', health.status === 200);
check('CoinGecko key configured', health.body.hasCoingeckoKey === true);

const digest = await get(`/api/wallet/${WALLET}`);
check('wallet 200', digest.status === 200, String(digest.status));
check('total > 0', digest.body.data?.total?.value > 0);
check('swaps priced > 0', digest.body.data?.slippage?.priced > 0);
check('story present', Boolean(digest.body.data?.story?.headline));

const cny = await get(`/api/wallet/${WALLET}?currency=cny`);
check('CNY conversion', cny.body.data?.currency?.code === 'CNY' && cny.body.data?.currency?.factor > 1);

const bad = await get('/api/wallet/not-a-wallet');
check('invalid address → 400', bad.status === 400, String(bad.status));

const action = await get('/api/actions/digest');
check('Blink metadata', action.body.type === 'action' && Array.isArray(action.body.links?.actions));

const receipt = await get('/api/actions/digest', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ account: WALLET }),
});
check('Blink receipt transaction', receipt.status === 200 && typeof receipt.body.transaction === 'string');

console.log(failed ? `\n${failed} check(s) failed` : '\nall smoke checks passed');
process.exit(failed ? 1 : 0);
