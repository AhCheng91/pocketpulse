/**
 * Tiny in-memory TTL cache with in-flight de-duplication.
 * Keeps CoinGecko and RPC usage polite when the same wallet or token
 * is requested repeatedly (a judge clicking between example wallets, etc.).
 */
const store = new Map();

export function getCached(key) {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) {
    store.delete(key);
    return undefined;
  }
  return hit.value;
}

export function setCached(key, value, ttlMs) {
  store.set(key, { value, expires: Date.now() + ttlMs });
  if (store.size > 2000) {
    const now = Date.now();
    for (const [k, v] of store) if (v.expires < now) store.delete(k);
  }
  return value;
}

const inflight = new Map();

export async function cached(key, ttlMs, producer) {
  const hit = getCached(key);
  if (hit !== undefined) return hit;
  if (inflight.has(key)) return inflight.get(key);
  const promise = (async () => {
    const value = await producer();
    setCached(key, value, ttlMs);
    return value;
  })().finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}
