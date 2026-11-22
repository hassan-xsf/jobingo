/**
 * In-process promise cache: concurrent and repeat callers with the same key share one fetch,
 * so many users' searches hit each board / search engine once. Failed fetches are not kept.
 * shortcut: per process, so web and worker don't share it; move to Postgres/Redis when running several workers.
 */
const cache = new Map<string, { exp: number; value: Promise<unknown> }>();
const SWEEP_AT = 5_000;

export function cached<T>(key: string, fn: () => Promise<T>, ttlMs = 30 * 60_000): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.exp > now) return hit.value as Promise<T>;
  if (cache.size >= SWEEP_AT) for (const [k, v] of cache) if (v.exp <= now) cache.delete(k);
  const value = fn();
  cache.set(key, { exp: now + ttlMs, value });
  value.catch(() => cache.delete(key));
  return value;
}
