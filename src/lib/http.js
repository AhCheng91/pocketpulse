/**
 * Polite HTTP helper: every outbound call goes through one global queue so
 * we never hammer CoinGecko's API or the public Solana RPC.
 */
let lastAt = 0;
let chain = Promise.resolve();
const MIN_GAP_MS = 90;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function polite() {
  chain = chain.then(async () => {
    const wait = Math.max(0, lastAt + MIN_GAP_MS - Date.now());
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
  });
  return chain;
}

export async function fetchJson(url, options = {}) {
  const { headers = {}, timeoutMs = 20000, retries = 2, method = 'GET', body, skipQueue = false } = options;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (!skipQueue) await polite();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method, headers, body, signal: controller.signal });
      const text = await res.text();
      if (res.status === 429 || res.status === 503) {
        await sleep(900 * (attempt + 1));
        lastError = new Error(`upstream ${res.status}`);
        continue;
      }
      if (!res.ok) {
        throw new Error(`upstream ${res.status}: ${text.slice(0, 180)}`);
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new Error('upstream returned non-JSON');
      }
    } catch (err) {
      lastError = err;
      if (attempt === retries) break;
      await sleep(400 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('request failed');
}

export async function postJson(url, payload, options = {}) {
  return fetchJson(url, {
    ...options,
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    body: JSON.stringify(payload),
  });
}
