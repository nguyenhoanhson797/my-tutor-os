/**
 * Types mirror openapi/marketplace-v1.yaml (private marketplace repo, mytutoros-marketplace);
 * this copy is deliberate and must not be shared.
 *
 * It is the only place in the web app that restates marketplace shapes. Import it by this direct
 * path from marketplace code only (shared/api/marketplace and the marketplace account card);
 * never re-export it from a barrel, and never reach for the local catalog's types instead, even
 * where a field looks alike: the two can drift, and the contract is the source of truth. When
 * the contract changes a field, the diff lands in this file.
 *
 * Scope: the sign-in operations (requestDeviceCode, pollDeviceToken, refreshToken, getSession,
 * getMe) and the two error shapes. Later marketplace slices add their own shapes below.
 */

/** `DeviceTokenRequest.grant_type`: the only grant the device flow accepts. */
export const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

/** `Error` for every operation except the two OAuth token endpoints. */
export interface MarketplaceErrorBody {
  code: string;
  message: string;
  details?: { loc: (string | number)[]; message: string }[];
}

/** `OAuthError`: the protocol errors of POST /auth/device/token. */
export type OAuthErrorCode =
  | "authorization_pending"
  | "slow_down"
  | "access_denied"
  | "expired_token"
  | "invalid_grant"
  | "unsupported_grant_type";

export interface OAuthErrorBody {
  error: OAuthErrorCode | (string & {});
  error_description?: string;
}

export interface DeviceCodeRequest {
  client_id: string;
  device_name?: string;
}

export interface DeviceCode {
  /** The secret the client polls with. Never shown to the person. */
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  /** Seconds until the code expires. */
  expires_in: number;
  /** Minimum seconds between polls. */
  interval: number;
}

export interface DeviceTokenRequest {
  grant_type: typeof DEVICE_GRANT_TYPE;
  device_code: string;
  client_id?: string;
}

export interface RefreshRequest {
  refresh_token: string;
}

export interface Token {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  /** Seconds until the access token expires. */
  expires_in: number;
  /** Seconds until the refresh token expires. */
  refresh_expires_in: number;
  account_id: string;
}

/**
 * A `Token` as the page sees it: the same answer without its two secrets. Not a contract shape;
 * derived from `Token`, and the only form of a token answer this app ever reads. Whoever made the
 * request keeps the pair (the desktop's main process in its vault, or the browser-dev transport in
 * memory) and answers this instead.
 */
export type TokenSummary = Omit<Token, "access_token" | "refresh_token">;

export type Role = "buyer" | "creator";

export interface Account {
  id: string;
  email: string;
  display_name: string;
  roles: Role[];
  email_verified: boolean;
  created_at: string;
  creator_id: string | null;
}

export interface Session {
  session_id: string;
  account: Account;
  device_name: string | null;
  created_at: string;
  access_token_expires_at: string;
  refresh_token_expires_at: string;
}

/** A response did not have the shape the contract promises. */
export class ContractShapeError extends Error {
  constructor(what: string) {
    super(`The marketplace answered with an unexpected ${what}.`);
    this.name = "ContractShapeError";
  }
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ContractShapeError(what);
  return value as Record<string, unknown>;
}

function text(value: Record<string, unknown>, key: string, what: string): string {
  const field = value[key];
  if (typeof field !== "string" || !field) throw new ContractShapeError(what);
  return field;
}

function positiveInt(value: Record<string, unknown>, key: string, what: string): number {
  const field = value[key];
  if (typeof field !== "number" || !Number.isFinite(field) || field < 1) throw new ContractShapeError(what);
  return field;
}

export function parseDeviceCode(value: unknown): DeviceCode {
  const body = record(value, "device code");
  return {
    device_code: text(body, "device_code", "device code"),
    user_code: text(body, "user_code", "device code"),
    verification_uri: text(body, "verification_uri", "device code"),
    verification_uri_complete: text(body, "verification_uri_complete", "device code"),
    expires_in: positiveInt(body, "expires_in", "device code"),
    interval: positiveInt(body, "interval", "device code"),
  };
}

export function parseToken(value: unknown): Token {
  const body = record(value, "token");
  if (body.token_type !== "Bearer") throw new ContractShapeError("token");
  return {
    access_token: text(body, "access_token", "token"),
    refresh_token: text(body, "refresh_token", "token"),
    token_type: "Bearer",
    expires_in: positiveInt(body, "expires_in", "token"),
    refresh_expires_in: positiveInt(body, "refresh_expires_in", "token"),
    account_id: text(body, "account_id", "token"),
  };
}

/** A token answer without its secrets. A body that still carries one is refused, not read. */
export function parseTokenSummary(value: unknown): TokenSummary {
  const body = record(value, "token");
  if ("access_token" in body || "refresh_token" in body) throw new ContractShapeError("token");
  if (body.token_type !== "Bearer") throw new ContractShapeError("token");
  return {
    token_type: "Bearer",
    expires_in: positiveInt(body, "expires_in", "token"),
    refresh_expires_in: positiveInt(body, "refresh_expires_in", "token"),
    account_id: text(body, "account_id", "token"),
  };
}

export function parseAccount(value: unknown): Account {
  const body = record(value, "account");
  const roles = body.roles;
  if (!Array.isArray(roles)) throw new ContractShapeError("account");
  return {
    id: text(body, "id", "account"),
    email: text(body, "email", "account"),
    display_name: typeof body.display_name === "string" ? body.display_name : "",
    roles: roles.filter((role): role is Role => role === "buyer" || role === "creator"),
    email_verified: body.email_verified === true,
    created_at: text(body, "created_at", "account"),
    creator_id: typeof body.creator_id === "string" ? body.creator_id : null,
  };
}

export function parseSession(value: unknown): Session {
  const body = record(value, "session");
  return {
    session_id: text(body, "session_id", "session"),
    account: parseAccount(body.account),
    device_name: typeof body.device_name === "string" ? body.device_name : null,
    created_at: text(body, "created_at", "session"),
    access_token_expires_at: text(body, "access_token_expires_at", "session"),
    refresh_token_expires_at: text(body, "refresh_token_expires_at", "session"),
  };
}

/** An `OAuthError` body, or null when the body is not one. */
export function parseOAuthError(value: unknown): OAuthErrorBody | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.error !== "string" || !body.error) return null;
  return {
    error: body.error,
    error_description: typeof body.error_description === "string" ? body.error_description : undefined,
  };
}

/** An `Error` body, or null when the body is not one. */
export function parseErrorBody(value: unknown): MarketplaceErrorBody | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.code !== "string" || typeof body.message !== "string") return null;
  return { code: body.code, message: body.message };
}
