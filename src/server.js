import path from 'node:path';
import express from 'express';
import { config, CURRENCIES } from './config.js';
import { buildDigest } from './services/digest.js';
import { isValidAddress } from './services/solana.js';
import { actionMetadata, buildReceiptTransaction, ACTION_PATH } from './services/action.js';
import { fiatSnapshot } from './services/coingecko.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '32kb' }));

const startedAt = Date.now();

function originOf(req) {
  if (config.publicOrigin) return config.publicOrigin;
  const host = String(req.get('host') || '').replace(/[^a-zA-Z0-9.:\-[\]]/g, '');
  return `${req.protocol || 'http'}://${host}`;
}

function asyncRoute(fn) {
  return (req, res) => {
    Promise.resolve(fn(req, res)).catch((err) => {
      const status = err.status || 500;
      if (status >= 500) console.error('[pocketpulse]', err.message);
      res.status(status).json({ ok: false, error: err.status ? err.message : 'Something went wrong reading that wallet. Please try again.' });
    });
  };
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'pocketpulse',
    hasCoingeckoKey: config.hasKey,
    currencies: Object.keys(CURRENCIES),
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    time: new Date().toISOString(),
  });
});

app.get('/api/fx', asyncRoute(async (req, res) => {
  const fx = await fiatSnapshot();
  res.set('cache-control', 'public, max-age=120');
  res.json({ ok: true, ...fx });
}));

app.get('/api/wallet/:address', asyncRoute(async (req, res) => {
  const address = String(req.params.address || '').trim();
  if (!isValidAddress(address)) {
    res.status(400).json({ ok: false, error: 'That does not look like a Solana wallet address. It should be a base58 string, usually 43–44 characters.' });
    return;
  }
  const currency = String(req.query.currency || 'usd').toLowerCase();
  const digest = await buildDigest(address, currency);
  res.set('cache-control', 'private, max-age=30');
  res.json({ ok: true, data: digest });
}));

// Solana Action (Blink): metadata
app.get(ACTION_PATH, asyncRoute(async (req, res) => {
  res.set('access-control-allow-origin', '*');
  res.set('cache-control', 'no-store');
  const address = String(req.query.address || '').trim();
  if (address && !isValidAddress(address)) {
    res.status(400).json({ type: 'action', title: 'PocketPulse', description: 'That is not a valid Solana wallet address.', label: 'Try again', links: { actions: [] } });
    return;
  }
  res.json(actionMetadata(originOf(req), address));
}));

// Solana Action (Blink): signable 0-value memo receipt
app.post(ACTION_PATH, asyncRoute(async (req, res) => {
  res.set('access-control-allow-origin', '*');
  const body = req.body || {};
  const account = String(body.account || '').trim();
  const address = String(req.query.address || body.address || '').trim();
  if (!account || !isValidAddress(account)) {
    res.status(400).json({ error: 'Missing or invalid `account` in the Action POST body.' });
    return;
  }
  if (address && !isValidAddress(address)) {
    res.status(400).json({ error: 'The `address` in the Action URL is not a valid Solana address.' });
    return;
  }
  const payload = await buildReceiptTransaction(account, address || account, originOf(req));
  res.json(payload);
}));

app.options(ACTION_PATH, (req, res) => {
  res.set('access-control-allow-origin', '*');
  res.set('access-control-allow-headers', 'content-type, authorization, content-encoding, x-accept-encoding, accept-encoding');
  res.set('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.sendStatus(204);
});

app.get('/actions.json', (req, res) => {
  const origin = originOf(req);
  res.set('access-control-allow-origin', '*');
  res.json({
    rules: [{ pathPattern: '/api/actions/**', apiPath: '/api/actions/**' }],
    metadata: { name: 'PocketPulse', url: origin },
  });
});

app.use(express.static(path.join(config.root, 'web'), { extensions: ['html'], maxAge: '5m' }));
app.use('/screenshots', express.static(path.join(config.root, 'screenshots'), { maxAge: '1d' }));

app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'Unknown API route.' });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(config.root, 'web', 'index.html'));
});

if (!config.hasKey) {
  console.warn('[pocketpulse] COINGECKO_API_KEY is not set — see .env.example');
}

const server = app.listen(config.port, () => {
  console.log(`PocketPulse running at http://localhost:${config.port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
