import type { SessionView } from "@/shared/contracts/platform";
import type { UiContextView } from "@/shared/contracts/ui-context";
export type { SessionView } from "@/shared/contracts/platform";

export interface PlatformErrorPayload { code: string; message: string; details: Record<string, unknown>; request_id: string }
export class PlatformApiError extends Error {
  constructor(public readonly status: number, public readonly payload: PlatformErrorPayload) { super(payload.message); this.name = "PlatformApiError"; }
  get code() { return this.payload.code; }
  get details() { return this.payload.details; }
  get request_id() { return this.payload.request_id; }
}
export interface PlatformFetchOptions extends Omit<RequestInit, "body"> {
  body?: unknown; revision?: number; idempotencyKey?: string;
  /** Answer the raw bytes instead of parsed JSON (a package download). */
  binary?: boolean;
}
/**
 * The hung-read budget for the reads that paint the shell. On a desktop cold
 * start a local API can accept the connection and then never answer (the Next
 * proxy holds a request for up to 30 minutes), which would leave the first
 * paint pending forever: issue 252's retry never fires and no card ever appears.
 * Aborting at 20 seconds turns the hang into an ordinary retryable network
 * failure, so the SessionProvider's retries heal it or the existing connection
 * card explains it with the real reason.
 */
export const SHELL_READ_TIMEOUT_MS = 20_000;
let session: SessionView | null = null;
let pending: Promise<SessionView> | null = null;
let bootstrapPending: Promise<BootstrapView> | null = null;
let generation = 0;
const listeners = new Set<() => void>();
export function getSession(): SessionView | null { return session; }
export function subscribeSession(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function setSession(value: SessionView) { generation++; pending = null; bootstrapPending = null; session = value; listeners.forEach(listener => listener()); }
export function invalidateSession() { generation++; pending = null; bootstrapPending = null; session = null; listeners.forEach(listener => listener()); }

function apiPath(path: string) {
  // The guards are about the path: a query value may legitimately carry an
  // encoded slash (a timezone such as `Asia%2FHo_Chi_Minh`) or a dot, and it
  // cannot move the request off this origin.
  const [rawPath, ...query] = path.split("?");
  if (!rawPath.startsWith("/") || rawPath.startsWith("//") || /[\\#]/.test(rawPath) || /%(?:2f|5c|2e)/i.test(rawPath) || rawPath.split("/").some(part => part === "." || part === "..")) throw new Error("Expected a same-origin product API path");
  if (/[\\#]/.test(query.join("?"))) throw new Error("Expected a same-origin product API path");
  const suffix = query.length ? `?${query.join("?")}` : "";
  return rawPath.startsWith("/api/v1/") ? `${rawPath}${suffix}` : `/api/v1${rawPath}${suffix}`;
}
async function failResponse(response: Response): Promise<never> {
  const data = await response.json().catch(() => null);
  throw new PlatformApiError(response.status, { code: data?.code || "service_unavailable", message: data?.message || "The service could not complete this request.", details: data?.details || {}, request_id: data?.request_id || response.headers.get("X-Request-ID") || "" });
}
async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) return failResponse(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
export async function loadSession(force = false): Promise<SessionView> {
  // A forced read refreshes the answer; it does not clear the painted session.
  // Every route group mounts its own ProductAppShell, so a cross-group
  // navigation remounts SessionProvider with a cached session and loading
  // already false. Clearing the module session here made the gate read
  // "signed out" for one render and replace the page with /signin, then the
  // restored session sent it back: the login flash mid-navigation. Only a 401
  // from this endpoint ends the session, and only after the answer arrives.
  if (force) { generation++; pending = null; }
  else if (session) return session;
  if (pending) return pending;
  const version = generation;
  const request = fetch("/api/v1/auth/session", { credentials: "include", cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(SHELL_READ_TIMEOUT_MS) }).then(readResponse<SessionView>).then(value => {
    if (version === generation) { session = value; listeners.forEach(listener => listener()); }
    return value;
  }, cause => {
    if (version === generation && cause instanceof PlatformApiError && cause.status === 401) invalidateSession();
    throw cause;
  }).finally(() => { if (version === generation) pending = null; });
  pending = request;
  return request;
}
/** One gate read: the session view plus, when signed in, the compiled shell context. */
export interface BootstrapView { session: SessionView; context: UiContextView | null }

/** True when the server has no bootstrap route yet (an older backend), so callers fall back to the serial session-then-context reads. */
export function bootstrapUnavailable(cause: unknown): boolean {
  return cause instanceof PlatformApiError && cause.status === 404;
}

/**
 * The shell gate in one request (GET /ui/bootstrap): answers the session the
 * way loadSession does — same 20-second hung-read budget, same dedupe while
 * in flight, a 401 still ends the session — and carries the compiled context
 * for a signed-in visitor so the shell need not wait on a second serial read.
 * Like the session read it replaces, it sends no tenant header and needs no
 * CSRF token: it is the handshake that hands out both. A 200 whose body is
 * not a bootstrap view is a broken answer, surfaced as a retryable 502
 * rather than painted as a session.
 */
export async function loadBootstrap(): Promise<BootstrapView> {
  if (bootstrapPending) return bootstrapPending;
  const version = generation;
  const request = fetch("/api/v1/ui/bootstrap", { credentials: "include", cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(SHELL_READ_TIMEOUT_MS) })
    .then(readResponse<BootstrapView>)
    .then(value => {
      const view = value as BootstrapView | null;
      if (!view || typeof view !== "object" || !("context" in view) || !view.session || typeof view.session !== "object" || !("user" in view.session) || typeof view.session.csrf_token !== "string") {
        throw new PlatformApiError(502, { code: "service_unavailable", message: "The service could not complete this request.", details: {}, request_id: "" });
      }
      if (version === generation) { session = view.session; listeners.forEach(listener => listener()); }
      return view;
    }, cause => {
      if (version === generation && cause instanceof PlatformApiError && cause.status === 401) invalidateSession();
      throw cause;
    })
    .finally(() => { if (version === generation) bootstrapPending = null; });
  bootstrapPending = request;
  return request;
}

export async function platformFetch<T>(path: string, options: PlatformFetchOptions = {}): Promise<T> {
  const url = apiPath(path);
  const { body, revision, idempotencyKey, binary, ...init } = options;
  const method = (init.method || "GET").toUpperCase();
  const mutating = !["GET", "HEAD", "OPTIONS"].includes(method);
  const current = mutating ? await loadSession() : session;
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (current?.tenant) headers.set("X-Tenant-ID", current.tenant.id);
  else headers.delete("X-Tenant-ID");
  if (mutating) {
    if (!current?.csrf_token) throw new Error("A session handshake is required before saving.");
    headers.set("X-CSRF-Token", current.csrf_token);
  }
  if (revision !== undefined) headers.set("If-Match", `"${revision}"`);
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const form = typeof FormData !== "undefined" && body instanceof FormData;
  const blob = typeof Blob !== "undefined" && body instanceof Blob;
  if (body !== undefined && !form && !blob) headers.set("Content-Type", "application/json");
  if (blob && !headers.has("Content-Type")) headers.set("Content-Type", body.type || "application/octet-stream");
  const response = await fetch(url, { ...init, method, headers, credentials: "include", cache: "no-store", body: body === undefined ? undefined : form || blob ? body : JSON.stringify(body) });
  // A child endpoint's 401 is that endpoint's answer, not the session's: only
  // /auth/session (loadSession and the provider's rechecks) may mark the
  // visitor signed out. Invalidation here once emptied the session and the
  // shell bounced to /signin on a single refused settings read.
  if (binary) {
    if (!response.ok) return failResponse(response);
    return new Uint8Array(await response.arrayBuffer()) as T;
  }
  return readResponse<T>(response);
}

/**
 * GET with an optional ETag. Returns `null` when the server answers 304 (not
 * modified) so callers can keep their cached value without re-downloading.
 * The sanctioned home for this conditional read; a 401 here throws like any
 * other child-endpoint failure and leaves the module session intact.
 */
export async function platformFetchConditional<T>(path: string, etag: string | null): Promise<T | null> {
  const url = apiPath(path);
  const headers = new Headers({ Accept: "application/json" });
  if (session?.tenant) headers.set("X-Tenant-ID", session.tenant.id);
  if (etag) headers.set("If-None-Match", `"${etag}"`);
  const response = await fetch(url, { method: "GET", headers, credentials: "include", cache: "no-store", signal: AbortSignal.timeout(SHELL_READ_TIMEOUT_MS) });
  if (response.status === 304) return null;
  return readResponse<T>(response);
}

/**
 * Opens a server-sent event stream on a product API path.
 *
 * `EventSource` cannot set `X-Tenant-ID`, so a user who belongs to more than one
 * workspace would read whichever tenant the cookie defaults to. This sends the
 * selected tenant and the same credentials as `platformFetch`, and the caller
 * reads `response.body` itself.
 */
export async function openEventStream(path: string, options: { signal?: AbortSignal } = {}): Promise<Response> {
  const url = apiPath(path);
  const headers = new Headers({ Accept: "text/event-stream" });
  if (session?.tenant) headers.set("X-Tenant-ID", session.tenant.id);
  else headers.delete("X-Tenant-ID");
  const response = await fetch(url, { method: "GET", headers, credentials: "include", cache: "no-store", signal: options.signal });
  if (!response.ok) return failResponse(response);
  return response;
}
