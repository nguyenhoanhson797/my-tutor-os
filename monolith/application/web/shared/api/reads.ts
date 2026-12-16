import { getSession, platformFetch } from "./platform";

/**
 * Read-through cache for product GETs shared across route surfaces.
 *
 * Entries are keyed by account + tenant + path, so one learner's data never
 * leaks into another session, and concurrent callers of the same path share a
 * single in-flight request. Tests run with the cache off unless a test opts in
 * explicitly, matching the learner API's original test behaviour.
 */
const DEFAULT_TTL_MS = 30_000;
let cacheEnabled = process.env.NODE_ENV !== "test";
type CacheEntry = { at: number; value?: unknown; promise?: Promise<unknown> };
const entries = new Map<string, CacheEntry>();

export interface CachedReadOptions {
  /** Cache lifetime in ms; `Infinity` keeps the value for the session until invalidated. */
  ttlMs?: number;
  /** Ignore cached/in-flight entries and start a fresh read. */
  force?: boolean;
}

function sessionKey(path: string): string {
  const session = getSession();
  return `${session?.user?.id ?? "anonymous"}:${session?.tenant?.id ?? "none"}:${path}`;
}

export function cachedRead<T>(
  path: string,
  options: CachedReadOptions = {},
): Promise<T> {
  if (!cacheEnabled) return platformFetch<T>(path);
  const key = sessionKey(path);
  const hit = entries.get(key);
  if (!options.force && hit) {
    if (hit.promise) return hit.promise as Promise<T>;
    if (options.ttlMs === Infinity || Date.now() - hit.at < (options.ttlMs ?? DEFAULT_TTL_MS)) {
      return Promise.resolve(hit.value as T);
    }
  }
  const entry: CacheEntry = { at: Date.now() };
  entry.promise = platformFetch<T>(path)
    .then(value => {
      // Only the request still registered for this key may fill the cache;
      // an invalidated or superseded read must not write stale data back.
      if (entries.get(key) === entry) entries.set(key, { at: Date.now(), value });
      return value;
    })
    .finally(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
  entries.set(key, entry);
  return entry.promise as Promise<T>;
}

/** Drop cached reads for one endpoint prefix, e.g. after a write or on invalidation. */
export function invalidateCachedReads(prefix: string) {
  for (const key of entries.keys()) {
    if (key.includes(prefix)) entries.delete(key);
  }
}

/** Seed the read cache from an equivalent read (e.g. a summary projection). */
export function seedCachedRead<T>(path: string, value: T, at = Date.now()) {
  if (!cacheEnabled) return;
  entries.set(sessionKey(path), { at, value });
}

/** Turn the shared read cache on/off from cache-focused tests. */
export function setReadCacheEnabledForTests(enabled: boolean) {
  cacheEnabled = enabled;
}

/** Restore the test default (off) and clear all cached/in-flight entries. */
export function resetReadCacheForTests() {
  cacheEnabled = process.env.NODE_ENV !== "test";
  entries.clear();
}
