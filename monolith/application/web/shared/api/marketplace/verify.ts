/**
 * Checking a downloaded package before it may be imported locally.
 *
 * `getEntitlementPackageStatements` is the canonical source of the two signed statements; the
 * download's side-channel headers are deliberately not read here, so a disagreement between the
 * two cannot be exploited by picking the convenient copy. Before the bytes are handed to the
 * local importer this module checks, in order:
 *
 * - a signing key is pinned in this build (fail closed: no key, no install);
 * - the bytes' SHA-256 and size are the ones the package statement signs;
 * - the entitlement is for the same release the package statement names, and has not expired;
 * - both signatures verify against the pinned key, over the canonical JSON of the signed object
 *   with its `signature` member removed (UTF-8, keys sorted, no whitespace), as the contract
 *   defines the signatures.
 *
 * Nothing here knows about a token or a network call: the caller downloads through the client
 * and imports through the local product only after this returns.
 */
import type { MarketplaceSigningKey } from "./config";
import type { EntitlementPackage } from "./contract";
import { sha256Hex } from "./transport-types";

/** A package that must not be imported, and the named reason it was refused. */
export class MarketplaceInstallError extends Error {
  constructor(public readonly code: string) {
    super("The downloaded package could not be verified, so it was not installed.");
    this.name = "MarketplaceInstallError";
  }
}

/** Canonical JSON: sorted keys, no whitespace, UTF-8 when encoded — the signed form. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const body = value as Record<string, unknown>;
  const keys = Object.keys(body).filter(key => body[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(body[key])}`).join(",")}}`;
}

function base64UrlBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function signatureValid(publicKey: string, signed: Record<string, unknown>, value: string): Promise<boolean> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return false;
    const key = await subtle.importKey("raw", base64UrlBytes(publicKey) as BufferSource, { name: "Ed25519" } as Algorithm, false, ["verify"]);
    const unsigned = { ...signed };
    delete unsigned.signature;
    return await subtle.verify(
      { name: "Ed25519" } as Algorithm,
      key,
      base64UrlBytes(value) as BufferSource,
      new TextEncoder().encode(canonicalJson(unsigned)),
    );
  } catch {
    return false;
  }
}

/**
 * Verify downloaded bytes against the canonical statements. Resolves only when every check
 * passes; otherwise throws `MarketplaceInstallError` with the check's code.
 */
export async function verifyEntitlementPackage(
  bytes: Uint8Array,
  statements: EntitlementPackage,
  trustedKey: MarketplaceSigningKey | null,
  now: () => number = Date.now,
): Promise<void> {
  if (!trustedKey) throw new MarketplaceInstallError("signing_key_not_pinned");
  const { package: pkg, entitlement } = statements;
  if ((await sha256Hex(bytes)) !== pkg.sha256) throw new MarketplaceInstallError("package_digest_mismatch");
  if (bytes.length !== pkg.size_bytes) throw new MarketplaceInstallError("package_size_mismatch");
  if (entitlement.release_id !== pkg.release_id) throw new MarketplaceInstallError("release_mismatch");
  if (entitlement.expires_at !== null) {
    const expiresAt = Date.parse(entitlement.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= now()) throw new MarketplaceInstallError("entitlement_expired");
  }
  for (const [signed, code] of [
    [pkg, "package_statement_signature_invalid"],
    [entitlement, "entitlement_statement_signature_invalid"],
  ] as const) {
    if (trustedKey.keyId !== null && signed.signature.key_id !== trustedKey.keyId) {
      throw new MarketplaceInstallError("signing_key_not_pinned");
    }
    const body = signed as unknown as Record<string, unknown>;
    if (!(await signatureValid(trustedKey.publicKey, body, signed.signature.value))) {
      throw new MarketplaceInstallError(code);
    }
  }
}
