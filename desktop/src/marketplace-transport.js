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
 * - In: `{ path, method, body, auth }`. `auth` is a decision, never a credential: "none" (no
 *   Authorization header), "session" (this process adds the access token from the vault) or
 *   "refresh" (POST /auth/refresh with the refresh token taken from the vault; the page's body is
 *   ignored). The page cannot name a host, a header or a token.
 * - Out: `{ ok: true, status, json }` with the parsed body as is, except for a 200 from
 *   POST /auth/device/token or POST /auth/refresh: those carry a Token, which is sealed in the vault
 *   here and answered WITHOUT its two secrets (`token_type`, `expires_in`, `refresh_expires_in`,
 *   `account_id`). Anything the marketplace refuses is `{ ok: false, error: { status, code, message,
 *   retry_after } }`; status 0 means no HTTP answer at all (offline, timeout, marketplace off). Never
 *   a header, never a token.
 *
 * The origin comes from this desktop's own configuration (MYTUTOROS_MARKETPLACE_URL, or
 * config/marketplace.json), read once at start, with the same rules as the web build's
 * NEXT_PUBLIC_MARKETPLACE_URL: unset means the marketplace is off, https only, and cleartext http
 * only for this machine (the local stub).
 *
 * Nothing here logs a body, a token or a header: a failure logs the operation and the status code.
 */

const fs = require("node:fs");
const { isTrustedSender } = require("./marketplace-tokens");

const CHANNELS = Object.freeze({
  status: "mytutoros:marketplace:status",
  send: "mytutoros:marketplace:send",
});

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const AUTH_MODES = new Set(["none", "session", "refresh"]);
const TOKEN_PATHS = new Set(["/auth/device/token", "/auth/refresh"]);
const API_PREFIX = "/api/v1";
const MAX_PATH_LENGTH = 2048;
const MAX_BODY_LENGTH = 64 * 1024;
const MAX_RESPONSE_LENGTH = 1024 * 1024;
const MAX_MESSAGE_LENGTH = 300;
const DEFAULT_TIMEOUT_MS = 15_000;

/** The marketplace origin from a configured value: the same rules as the web build's config.ts. */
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

/**
 * The configured marketplace: MYTUTOROS_MARKETPLACE_URL wins, then `{"marketplaceUrl": "…"}` in
 * config/marketplace.json (the shape of config/mail-relay.json). Neither set means off.
 */
function configuredMarketplaceBase({ env = process.env, configPath } = {}) {
  const fromEnv = typeof env.MYTUTOROS_MARKETPLACE_URL === "string" ? env.MYTUTOROS_MARKETPLACE_URL.trim() : "";
  if (fromEnv) return resolveMarketplaceBase(fromEnv);
  if (configPath) {
    try {
      return resolveMarketplaceBase(JSON.parse(fs.readFileSync(configPath, "utf8")).marketplaceUrl);
    } catch {
      /* absent or malformed: the marketplace is off */
    }
  }
  return resolveMarketplaceBase("");
}

function failure(status, code, message, retryAfter = null) {
  return { ok: false, error: { status, code, message, retry_after: retryAfter } };
}

const NO_SESSION = () => failure(401, "no_session", "You are not signed in to the marketplace.");
const NETWORK = () => failure(0, "network", "The marketplace could not be reached.");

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
  return { path, method: method.toUpperCase(), auth, body };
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

  /** One HTTPS exchange. Resolves { status, json, retry } or null when the marketplace could not be reached. */
  async function exchange(url, method, headers, body, operation) {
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
    const { path, method, auth, body } = checked;
    const operation = `${method} ${path.split("?")[0]}`;
    const url = new URL(`${base.url}${API_PREFIX}${path}`);
    // The path only ever extends the marketplace origin: it cannot name another host.
    if (url.origin !== new URL(base.url).origin || !url.pathname.startsWith(`${API_PREFIX}/`)) {
      return failure(0, "invalid_request", "That is not a marketplace API path.");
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
    if (sendBody !== null) headers["Content-Type"] = "application/json";

    const answer = await exchange(url.toString(), method, headers, sendBody, operation);
    if (!answer) return NETWORK();
    if (answer.status >= 200 && answer.status < 300) {
      if (method === "POST" && TOKEN_PATHS.has(path.split("?")[0])) return acceptToken(answer.json, startedEpoch, operation);
      return { ok: true, status: answer.status, json: answer.json };
    }
    log(`marketplace ${operation} refused (status ${answer.status})`);
    const { code, message } = describeRefusal(answer.status, answer.json);
    return failure(answer.status, code, message, answer.retry);
  }

  return {
    /** Whether the marketplace is on for this build, and if not, why. */
    status: () => ({ problem: base.problem }),

    async send(request) {
      const checked = checkRequest(request);
      if (checked.problem) return failure(0, "invalid_request", "That is not a marketplace request.");
      if (base.problem) return failure(0, "marketplace_off", "This build has no marketplace connected.");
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
    [CHANNELS.status]: guarded("status", () => ({ problem: "unset" }), () => transport.status()),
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
  configuredMarketplaceBase,
  createMarketplaceTransport,
  registerMarketplaceTransport,
  resolveMarketplaceBase,
};
