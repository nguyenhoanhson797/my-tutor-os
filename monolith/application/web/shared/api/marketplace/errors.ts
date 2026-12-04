/** Why the marketplace identity ended up signed out without the person asking. */
export type SignedOutReason = "no-session" | "session-expired" | "session-rejected";

/** The marketplace answered, and the answer was a refusal or a failure. */
export class MarketplaceHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "MarketplaceHttpError";
  }
}

/** The marketplace could not be reached: offline, DNS, refused, blocked by CORS or cancelled. */
export class MarketplaceNetworkError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The marketplace could not be reached.", options);
    this.name = "MarketplaceNetworkError";
  }
}

/**
 * There is no usable marketplace session. By the time this is thrown the tokens have been
 * forgotten, so a caller shows the signed-out state and never retries the request.
 */
export class MarketplaceSignedOutError extends Error {
  constructor(public readonly reason: SignedOutReason) {
    super("You are not signed in to the marketplace.");
    this.name = "MarketplaceSignedOutError";
  }
}

/** True for failures that say nothing about the credentials: try again later. */
export function isTransientMarketplaceError(error: unknown): boolean {
  if (error instanceof MarketplaceNetworkError) return true;
  return error instanceof MarketplaceHttpError && (error.status === 429 || error.status >= 500);
}
