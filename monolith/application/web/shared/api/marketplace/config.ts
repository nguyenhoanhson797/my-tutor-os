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

/**
 * The marketplace's pinned signing key, from the build's
 * `NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY` (the unpadded base64url of the raw Ed25519 public
 * key) and optionally `NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID`. A public key is not a secret, so
 * it is inlined like the origin; the service prints its own (`python -m marketplace.signing`).
 *
 * Unset or malformed means no key is pinned, and the install path then refuses to trust any
 * signed statement: fail closed, never skip the signature check. The key id, when set, must also
 * match the statements' `key_id`.
 */
export interface MarketplaceSigningKey {
  /** Unpadded base64url raw public key, exactly as configured. */
  publicKey: string;
  /** The pinned `key_id`, or null when the build pins key material only. */
  keyId: string | null;
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The pinned signing key from configured values, or null when this build pins none. */
export function resolveMarketplaceSigningKey(
  rawKey: string | undefined | null,
  rawKeyId: string | undefined | null,
): MarketplaceSigningKey | null {
  const publicKey = (rawKey ?? "").trim();
  if (!publicKey) return null;
  const decoded = decodeBase64Url(publicKey);
  // An Ed25519 public key is 32 raw bytes; anything else is not a key this build can check with.
  if (!decoded || decoded.length !== 32) return null;
  const keyId = (rawKeyId ?? "").trim();
  return { publicKey, keyId: keyId || null };
}

/** The build's pinned signing key, read once. Written out in full so Next inlines the values. */
export function configuredMarketplaceSigningKey(): MarketplaceSigningKey | null {
  return resolveMarketplaceSigningKey(
    process.env.NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY,
    process.env.NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID,
  );
}
