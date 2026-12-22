import "server-only";

/**
 * Fixed-window in-memory rate limiter.
 * Suitable for a single-instance local deployment. For multiple instances,
 * swap the store for PostgreSQL or Redis behind the same interface.
 */
interface Bucket {
  count: number;
  resetAt: number;
}

const globalStore = globalThis as unknown as { __aimhRateLimit?: Map<string, Bucket> };
const store = (globalStore.__aimhRateLimit ??= new Map<string, Bucket>());

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  resetAt: number;
  limit: number;
}

export function rateLimit(key: string, limit: number, windowMs = 60_000): RateLimitResult {
  const now = Date.now();
  let bucket = store.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    store.set(key, bucket);
  }
  bucket.count += 1;

  if (store.size > 10_000) {
    for (const [k, b] of store) if (b.resetAt <= now) store.delete(k);
  }

  return { ok: bucket.count <= limit, remaining: Math.max(0, limit - bucket.count), resetAt: bucket.resetAt, limit };
}

export function resetRateLimit(key: string) {
  store.delete(key);
}
