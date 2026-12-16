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
type CacheEntry = { at: number; value: unknown };
const responseCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();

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
  const { ttlMs = DEFAULT_TTL_MS, force = false } = options;
  if (!cacheEnabled) return platformFetch<T>(path);
  const key = sessionKey(path);
  if (!force) {
    const hit = responseCache.get(key);
    if (hit && (ttlMs === Infinity || Date.now() - hit.at < ttlMs)) {
      return Promise.resolve(hit.value as T);
    }
    const running = inFlight.get(key);
    if (running) return running as Promise<T>;
  }
  const request = platformFetch<T>(path)
    .then((value) => {
      // Only the request still registered for this key may fill the cache;
      // an invalidated or superseded read must not write stale data back.
      if (inFlight.get(key) === request) {
        responseCache.set(key, { at: Date.now(), value });
      }
      return value;
    })
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}

/** Drop cached reads for one endpoint prefix, e.g. after a write or on invalidation. */
export function invalidateCachedReads(prefix: string) {
  for (const key of responseCache.keys()) {
    if (key.includes(prefix)) responseCache.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.includes(prefix)) inFlight.delete(key);
  }
}

/** Seed the read cache from an equivalent read (e.g. a summary projection). */
export function seedCachedRead<T>(path: string, value: T, at = Date.now()) {
  if (!cacheEnabled) return;
  responseCache.set(sessionKey(path), { at, value });
}

/** Turn the shared read cache on/off from cache-focused tests. */
export function setReadCacheEnabledForTests(enabled: boolean) {
  cacheEnabled = enabled;
}

/** Restore the test default (off) and clear all cached/in-flight entries. */
export function resetReadCacheForTests() {
  cacheEnabled = process.env.NODE_ENV !== "test";
  responseCache.clear();
  inFlight.clear();
}
