/**
 * The marketplace origin rule, in one pure module shared by the desktop transport and by
 * scripts/prepare-runtime.mjs (which validates the build's NEXT_PUBLIC_MARKETPLACE_URL with it).
 *
 * The rules match the web build's config.ts: unset means the marketplace is OFF; `https:` is
 * accepted anywhere; `http:` only for this machine (localhost, 127.0.0.1, [::1]), which is where the
 * local stub listens; credentials in the URL are refused. Nothing here guesses a host.
 *
 * The named refusal reasons are the contract for "activation refused": an unset address is
 * `marketplace_host_not_configured`, never a silent failure.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const REFUSAL_REASONS = Object.freeze({
  unset: "marketplace_host_not_configured",
  invalid: "marketplace_host_invalid",
  insecure: "marketplace_host_insecure",
});

/** The marketplace origin from a configured value, or `{ url: "", problem }` when it is off. */
function resolveMarketplaceBase(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return { url: "", problem: "unset" };
  let parsed;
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

/** The named reason a closed marketplace refuses with, or null when it is on. */
function refusalReason(base) {
  return base && base.problem ? REFUSAL_REASONS[base.problem] || REFUSAL_REASONS.invalid : null;
}

module.exports = { REFUSAL_REASONS, LOOPBACK_HOSTS, refusalReason, resolveMarketplaceBase };
