/**
 * The polling half of the device-code flow (RFC 8628 shaped): wait the interval, poll, and stop
 * for a reason. It owns no UI and no tokens; the client stores them when a poll is approved.
 *
 * - authorization_pending: keep polling at the same interval.
 * - slow_down (or a 429): poll less often. RFC 8628 adds five seconds, and so does this.
 * - access_denied / expired_token / invalid_grant: stop; the person has to start over.
 * - The code's own lifetime (`expires_in`) is a deadline too, in case the service never says.
 * - A few failed polls in a row (offline, a 5xx) stop it as "unreachable" instead of spinning.
 */
import type { DeviceCode } from "./contract";
import type { DevicePollResult } from "./client";
import { MarketplaceHttpError, MarketplaceNetworkError } from "./errors";

export type DeviceSignInEnd =
  | { kind: "approved" }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "invalid" }
  | { kind: "unreachable" }
  | { kind: "cancelled" };

export const SLOW_DOWN_STEP_SECONDS = 5;
export const MAX_CONSECUTIVE_POLL_FAILURES = 3;

export interface PollDeviceSignInOptions {
  poll: (deviceCode: string, signal: AbortSignal) => Promise<DevicePollResult>;
  code: Pick<DeviceCode, "device_code" | "expires_in" | "interval">;
  signal: AbortSignal;
  now?: () => number;
  /** Resolves after `ms`, or as soon as the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** The poll interval changed (slow_down), in seconds. */
  onInterval?: (seconds: number) => void;
}

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

export async function pollDeviceSignIn(options: PollDeviceSignInOptions): Promise<DeviceSignInEnd> {
  const { poll, code, signal } = options;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? abortableSleep;
  const deadline = now() + code.expires_in * 1000;
  let interval = code.interval;
  let failures = 0;

  for (;;) {
    await sleep(interval * 1000, signal);
    if (signal.aborted) return { kind: "cancelled" };
    if (now() >= deadline) return { kind: "expired" };
    let result: DevicePollResult;
    try {
      result = await poll(code.device_code, signal);
    } catch (error) {
      if (signal.aborted) return { kind: "cancelled" };
      const transient = error instanceof MarketplaceNetworkError || (error instanceof MarketplaceHttpError && error.status >= 500);
      if (!transient) throw error;
      if (++failures >= MAX_CONSECUTIVE_POLL_FAILURES) return { kind: "unreachable" };
      continue;
    }
    if (signal.aborted) return { kind: "cancelled" };
    failures = 0;
    switch (result.status) {
      case "approved": return { kind: "approved" };
      case "denied": return { kind: "denied" };
      case "expired": return { kind: "expired" };
      case "invalid": return { kind: "invalid" };
      case "slow_down":
        interval += SLOW_DOWN_STEP_SECONDS;
        options.onInterval?.(interval);
        break;
      case "pending":
        break;
    }
  }
}
