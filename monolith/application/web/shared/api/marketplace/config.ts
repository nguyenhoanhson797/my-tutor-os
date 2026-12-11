/**
 * Where the marketplace lives, from the build's NEXT_PUBLIC_MARKETPLACE_URL.
 *
 * Unset (the default) means this build has no marketplace connected: nothing in the app talks to
 * a marketplace host and the account card says so. The value is the service's origin, as in the
 * contract's `servers` (the hosted origin is reserved and not live, so no default is set here); the client adds `/api/v1`, and the
 * approval page the person opens is the origin's `/device`, outside that prefix.
 *
 * These are bearer credentials, so a cleartext address is accepted only for this machine
 * (`http://127.0.0.1:8000` is the local stub). Anything else that is not https is refused rather
 * than silently used.
 */
export type MarketplaceBase =
  | { url: string; problem: null }
  | { url: ""; problem: "unset" | "invalid" | "insecure" };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function resolveMarketplaceBase(raw: string | undefined | null): MarketplaceBase {
  const value = (raw ?? "").trim();
  if (!value) return { url: "", problem: "unset" };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { url: "", problem: "invalid" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { url: "", problem: "invalid" };
  if (parsed.username || parsed.password) return { url: "", problem: "invalid" };
  if (parsed.protocol === "http:" && !LOOPBACK_HOSTS.has(parsed.hostname)) return { url: "", problem: "insecure" };
  return { url: parsed.origin, problem: null };
}

/** The build's marketplace, read once. Written out in full so Next inlines the value. */
export function configuredMarketplaceBase(): MarketplaceBase {
  return resolveMarketplaceBase(process.env.NEXT_PUBLIC_MARKETPLACE_URL);
}
