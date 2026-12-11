/**
 * The marketplace transport: the one place in the desktop that talks to the marketplace.
 *
 * Why it is here. The page of a packaged build has no origin the marketplace could allow (a custom
 * scheme or `null` cannot be put on a CORS allowlist without allowing every local file), and a
 * bearer token in page JavaScript is exactly what the DPAPI vault (marketplace-tokens.js) exists to
 * prevent. So the page asks, and this process does the HTTPS call: main requests are not subject to
 * CORS, and the token never leaves the session keeper except into an `Authorization` header built
 * here.
 *
 * What crosses IPC, in each direction:
 *
 * - In: `{ path, method, body, auth }`, plus, for the two package operations only, `binaryBody`
 *   (the `.coursepkg` bytes, sent unchanged), the page's claimed `binarySha256`, an optional
 *   `idempotencyKey`, and `expectBinary` for a package download. `auth` is a decision, never a
 *   credential: "none" (no Authorization header), "session" (this process adds the access token
 *   from the vault) or "refresh" (POST /auth/refresh with the refresh token taken from the vault;
 *   the page's body is ignored). The page cannot name a host, a header or a token: this process
 *   derives `Content-Type`, `X-Content-Sha256` (recomputed from the bytes; a claimed digest that
 *   disagrees is refused `bad_digest` before any network call) and `Idempotency-Key` itself.
 * - Out: `{ ok: true, status, json }` with the parsed body as is, except for a 200 from
 *   POST /auth/device/token or POST /auth/refresh: those carry a Token, which is sealed in the vault
 *   here and answered WITHOUT its two secrets (`token_type`, `expires_in`, `refresh_expires_in`,
 *   `account_id`). A binary download (`expectBinary`) answers `{ ok: true, status, bytes }` instead,
 *   capped at the contract's package ceiling. Anything the marketplace refuses is
 *   `{ ok: false, error: { status, code, message, retry_after } }`; status 0 means no HTTP answer
 *   at all (offline, timeout, marketplace off). Never a header, never a token.
 *
 * The origin comes from, in order: MYTUTOROS_MARKETPLACE_URL, then config/marketplace.json, then
 * the build's own address recorded by prepare-runtime from NEXT_PUBLIC_MARKETPLACE_URL. The first
 * one that is set wins, and a set value that is bad never falls through to a later one. Unset
 * everywhere means the marketplace is off, and every request is refused with the named reason
 * `marketplace_host_not_configured` (see marketplace-origin.js). No host is ever guessed.
 *
 * Nothing here logs a body, a token or a header: a failure logs the operation and the status code.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const { isTrustedSender } = require("./marketplace-tokens");
const { refusalReason, resolveMarketplaceBase } = require("./marketplace-origin");

const CHANNELS = Object.freeze({
  status: "mytutoros:marketplace:status",
  send: "mytutoros:marketplace:send",
});

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const AUTH_MODES = new Set(["none", "session", "refresh"]);
const TOKEN_PATHS = new Set(["/auth/device/token", "/auth/refresh"]);
const API_PREFIX = "/api/v1";
const MAX_PATH_LENGTH = 2048;
const MAX_BODY_LENGTH = 64 * 1024;
/** The contract's package ceiling (32 MiB): a larger upload or download is `payload_too_large`. */
const MAX_BINARY_LENGTH = 33_554_432;
const MAX_RESPONSE_LENGTH = 1024 * 1024;
const MAX_MESSAGE_LENGTH = 300;
const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * The configured marketplace, first set source wins: MYTUTOROS_MARKETPLACE_URL, then
 * `{"marketplaceUrl": "…"}` in config/marketplace.json (the shape of config/mail-relay.json), then
 * `buildValue`, the origin prepare-runtime recorded from the build's NEXT_PUBLIC_MARKETPLACE_URL.
 * Nothing set means off. A set value is judged as it is: a bad one is refused, never replaced.
 */
function configuredMarketplaceBase({ env = process.env, configPath, buildValue } = {}) {
  const fromEnv = typeof env.MYTUTOROS_MARKETPLACE_URL === "string" ? env.MYTUTOROS_MARKETPLACE_URL.trim() : "";
  if (fromEnv) return resolveMarketplaceBase(fromEnv);
  let fromFile = "";
  if (configPath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      fromFile = typeof parsed.marketplaceUrl === "string" ? parsed.marketplaceUrl.trim() : "";
    } catch {
      /* absent or malformed: this source is not set */
    }
  }
  if (fromFile) return resolveMarketplaceBase(fromFile);
  return resolveMarketplaceBase(typeof buildValue === "string" ? buildValue : "");
}

function failure(status, code, message, retryAfter = null) {
  return { ok: false, error: { status, code, message, retry_after: retryAfter } };
}

const NO_SESSION = () => failure(401, "no_session", "You are not signed in to the marketplace.");
const NETWORK = () => failure(0, "network", "The marketplace could not be reached.");
const CLOSED_MESSAGES = Object.freeze({
  unset: "No marketplace host is configured for this build, so the marketplace is off.",
  invalid: "The configured marketplace address is not valid, so the marketplace is off.",
  insecure: "The configured marketplace address must use https, so the marketplace is off.",
});

/** The request as the page sent it, or a refusal. Main repeats every rule the page's client applies. */
function checkRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return { problem: "not a request" };
  const { path, auth } = request;
  const method = request.method === undefined ? "GET" : request.method;
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > MAX_PATH_LENGTH) {
    return { problem: "path" };
  }
  // Backslash and fragment never belong in an API path; whitespace and control characters are header-injection shapes.
  if (/[\\#\s\u0000-\u001f\u007f]/.test(path)) return { problem: "path" };
  if (typeof method !== "string" || !METHODS.has(method.toUpperCase())) return { problem: "method" };
  if (typeof auth !== "string" || !AUTH_MODES.has(auth)) return { problem: "auth" };
  let body = null;
  if (request.body !== undefined) {
    try {
      body = JSON.stringify(request.body);
    } catch {
      return { problem: "body" };
    }
    if (typeof body !== "string" || body.length > MAX_BODY_LENGTH) return { problem: "body" };
    if (method.toUpperCase() === "GET") return { problem: "body" };
  }
  // Package bytes: only a real byte array crosses, never with a JSON body beside it, never on a
  // GET. An oversize package is refused under the contract's own name, before the vault or network.
  let binaryBody = null;
  if (request.binaryBody !== undefined) {
    if (body !== null || method.toUpperCase() === "GET" || auth === "refresh") return { problem: "body" };
    if (request.binaryBody instanceof Uint8Array) binaryBody = request.binaryBody;
    else if (request.binaryBody instanceof ArrayBuffer) binaryBody = new Uint8Array(request.binaryBody);
    else return { problem: "body" };
    if (binaryBody.length > MAX_BINARY_LENGTH) return { problem: "payload_too_large" };
  }
  let binarySha256 = null;
  if (request.binarySha256 !== undefined) {
    if (typeof request.binarySha256 !== "string" || !/^[0-9a-f]{64}$/.test(request.binarySha256)) return { problem: "body" };
    binarySha256 = request.binarySha256;
  }
  let idempotencyKey = null;
  if (request.idempotencyKey !== undefined) {
    if (typeof request.idempotencyKey !== "string" || !/^[\x21-\x7e]{1,255}$/.test(request.idempotencyKey)) return { problem: "body" };
    idempotencyKey = request.idempotencyKey;
  }
  if (request.expectBinary !== undefined && typeof request.expectBinary !== "boolean") return { problem: "body" };
  return { path, method: method.toUpperCase(), auth, body, binaryBody, binarySha256, idempotencyKey, expectBinary: request.expectBinary === true };
}

/** A Token as the contract promises it, or null. */
function parseToken(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const text = field => (typeof field === "string" && field ? field : null);
  const seconds = field => (typeof field === "number" && Number.isFinite(field) && field >= 1 ? field : null);
  const accessToken = text(value.access_token);
  const refreshToken = text(value.refresh_token);
  const accountId = text(value.account_id);
  const expiresIn = seconds(value.expires_in);
  const refreshExpiresIn = seconds(value.refresh_expires_in);
  if (value.token_type !== "Bearer" || !accessToken || !refreshToken || !accountId || !expiresIn || !refreshExpiresIn) return null;
  return { accessToken, refreshToken, accountId, expiresIn, refreshExpiresIn };
}

/** A refusal reduced to what the page decides on: the OAuth `error` or the contract's `code`, and its words. */
function describeRefusal(status, json) {
  const clip = text => (text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text);
  if (json && typeof json === "object" && !Array.isArray(json)) {
    if (typeof json.error === "string" && json.error) {
      const words = typeof json.error_description === "string" && json.error_description ? json.error_description : json.error;
      return { code: clip(json.error), message: clip(words) };
    }
    if (typeof json.code === "string" && typeof json.message === "string") {
      return { code: clip(json.code), message: clip(json.message) };
    }
  }
  return { code: `http_${status}`, message: "The marketplace could not complete this request." };
}

function retryAfterSeconds(response) {
  const raw = response.headers && typeof response.headers.get === "function" ? response.headers.get("Retry-After") : null;
  if (!raw) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/**
 * @param {object} options
 * @param {{ url: string, problem: string|null }} options.base   the resolved marketplace origin
 * @param {ReturnType<import("./marketplace-tokens").createSessionKeeper>} options.keeper
 * @param {typeof fetch} options.fetchImpl   main.js passes Electron's net.fetch
 * @param {() => number} [options.now]
 * @param {(line: string) => void} [options.log]
 * @param {number} [options.timeoutMs]
 */
function createMarketplaceTransport({ base, keeper, fetchImpl, now = Date.now, log = () => {}, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  // Refresh tokens rotate: two refreshes with the same token would sign the person out. Share one.
  let refreshing = null;

  /**
   * One HTTPS exchange. Resolves { status, json, retry } (or { status, bytes, retry } for a
   * binary download) or null when the marketplace could not be reached.
   */
  async function exchange(url, method, headers, body, operation, expectBinary = false) {
    try {
      const response = await fetchImpl(url, {
        method,
        headers,
        body: body === null ? undefined : body,
        // No cookie jar, no redirect to another host, no referrer: the only credential is the bearer.
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (expectBinary && response.status >= 200 && response.status < 300) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { status: response.status, bytes, retry: retryAfterSeconds(response) };
      }
      const text = await response.text().catch(() => "");
      let json = null;
      if (text && text.length <= MAX_RESPONSE_LENGTH) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      return { status: response.status, json, retry: retryAfterSeconds(response) };
    } catch {
      log(`marketplace ${operation} failed (network)`);
      return null;
    }
  }

  /** Seal a Token the marketplace just issued; answer the page with the Token minus its two secrets. */
  async function acceptToken(json, startedEpoch, operation) {
    const token = parseToken(json);
    if (!token) {
      log(`marketplace ${operation} answered with a token body this build does not read`);
      return { ok: true, status: 200, json: null };
    }
    const at = now();
    const kept = await keeper.replace(
      {
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        accessExpiresAt: at + token.expiresIn * 1000,
        refreshExpiresAt: at + token.refreshExpiresIn * 1000,
        accountId: token.accountId,
      },
      startedEpoch,
    );
    if (kept === "stale") {
      log(`marketplace ${operation} landed after sign-out and was dropped`);
      return failure(409, "session_cleared", "The sign-in ended while this request was in flight.");
    }
    return {
      ok: true,
      status: 200,
      json: {
        token_type: "Bearer",
        expires_in: token.expiresIn,
        refresh_expires_in: token.refreshExpiresIn,
        account_id: token.accountId,
      },
    };
  }

  async function run(checked) {
    const { path, method, auth, body, binaryBody, binarySha256, idempotencyKey, expectBinary } = checked;
    const operation = `${method} ${path.split("?")[0]}`;
    const url = new URL(`${base.url}${API_PREFIX}${path}`);
    // The path only ever extends the marketplace origin: it cannot name another host.
    if (url.origin !== new URL(base.url).origin || !url.pathname.startsWith(`${API_PREFIX}/`)) {
      return failure(0, "invalid_request", "That is not a marketplace API path.");
    }
    // The digest comes from the bytes, here: a claimed one that disagrees never reaches the
    // network, and the header the service checks is the one recomputed in this process.
    let digest = null;
    if (binaryBody !== null) {
      digest = crypto.createHash("sha256").update(binaryBody).digest("hex");
      if (binarySha256 !== null && binarySha256 !== digest) {
        return failure(422, "bad_digest", "The package digest does not match its bytes.");
      }
    }
    const startedEpoch = keeper.epoch();
    const headers = { Accept: "application/json" };
    let sendBody = body;
    if (auth === "session") {
      const session = await keeper.current();
      if (!session) return NO_SESSION();
      headers.Authorization = `Bearer ${session.accessToken}`;
    } else if (auth === "refresh") {
      const session = await keeper.current();
      if (!session) return NO_SESSION();
      sendBody = JSON.stringify({ refresh_token: session.refreshToken });
    }
    if (binaryBody !== null) {
      headers["Content-Type"] = "application/octet-stream";
      headers["X-Content-Sha256"] = digest;
      if (idempotencyKey !== null) headers["Idempotency-Key"] = idempotencyKey;
      sendBody = binaryBody;
    } else if (sendBody !== null) {
      headers["Content-Type"] = "application/json";
    }

    const answer = await exchange(url.toString(), method, headers, sendBody, operation, expectBinary);
    if (!answer) return NETWORK();
    if (answer.status >= 200 && answer.status < 300) {
      if (method === "POST" && TOKEN_PATHS.has(path.split("?")[0])) return acceptToken(answer.json, startedEpoch, operation);
      if (answer.bytes) {
        if (answer.bytes.length > MAX_BINARY_LENGTH) {
          return failure(413, "payload_too_large", "The package is larger than this build accepts.");
        }
        return { ok: true, status: answer.status, json: null, bytes: answer.bytes };
      }
      return { ok: true, status: answer.status, json: answer.json };
    }
    log(`marketplace ${operation} refused (status ${answer.status})`);
    const { code, message } = describeRefusal(answer.status, answer.json);
    return failure(answer.status, code, message, answer.retry);
  }

  return {
    /** Whether the marketplace is on for this build, and if not, why. */
    status: () => ({ problem: base.problem, reason: refusalReason(base) }),

    async send(request) {
      const checked = checkRequest(request);
      if (checked.problem && checked.problem !== "payload_too_large") return failure(0, "invalid_request", "That is not a marketplace request.");
      // A closed marketplace refuses before anything else: no vault read, no network, no guessed host.
      if (base.problem) return failure(0, refusalReason(base), CLOSED_MESSAGES[base.problem] || CLOSED_MESSAGES.invalid);
      if (checked.problem === "payload_too_large") {
        return failure(413, "payload_too_large", "The package is larger than the marketplace accepts.");
      }
      // Whatever goes wrong inside (a vault that throws, say) is an answer, never a rejected IPC call
      // and never a log line with a value in it.
      const guarded = async () => {
        try {
          return await run(checked);
        } catch {
          log(`marketplace ${checked.method} ${checked.path.split("?")[0]} failed (internal)`);
          return failure(0, "internal", "The marketplace request could not be made.");
        }
      };
      if (checked.auth === "refresh") {
        if (checked.method !== "POST" || checked.path.split("?")[0] !== "/auth/refresh") {
          return failure(0, "invalid_request", "That is not a marketplace request.");
        }
        if (refreshing) return refreshing;
        const pending = guarded().finally(() => {
          if (refreshing === pending) refreshing = null;
        });
        refreshing = pending;
        return pending;
      }
      return guarded();
    },
  };
}

/**
 * Register the renderer -> main transport channels. Like the token channels, only the product's own
 * origin is answered; any other caller gets a refusal that looks like "marketplace off" and is
 * logged without its arguments.
 *
 * Returns the handlers keyed by channel so tests can drive them without an Electron instance.
 */
function registerMarketplaceTransport({ ipcMain, transport, trustedOrigins, log = () => {} }) {
  const guarded = (name, fallback, run) => async (event, ...args) => {
    if (!isTrustedSender(event, trustedOrigins)) {
      log(`marketplace ${name} refused (untrusted sender)`);
      return fallback();
    }
    return run(...args);
  };
  const handlers = {
    [CHANNELS.status]: guarded("status", () => ({ problem: "unset", reason: refusalReason({ problem: "unset" }) }), () => transport.status()),
    [CHANNELS.send]: guarded(
      "send",
      () => failure(0, "refused", "This page may not use the marketplace."),
      request => transport.send(request),
    ),
  };
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
  return handlers;
}

module.exports = {
  CHANNELS,
  MAX_BINARY_LENGTH,
  configuredMarketplaceBase,
  createMarketplaceTransport,
  registerMarketplaceTransport,
  resolveMarketplaceBase,
};
