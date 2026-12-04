import { describe, expect, it, vi } from "vitest";

import { MarketplaceHttpError, MarketplaceNetworkError } from "@/shared/api/marketplace/errors";
import {
  MAX_CONSECUTIVE_POLL_FAILURES,
  pollDeviceSignIn,
  SLOW_DOWN_STEP_SECONDS,
} from "@/shared/api/marketplace/signin";
import type { DevicePollResult } from "@/shared/api/marketplace/client";
import { clientFor, fakeMarketplace, reply, tokenBody } from "./support";

const CODE = { device_code: "dev-1", expires_in: 600, interval: 5 };

/** Drives pollDeviceSignIn with scripted answers and a clock that moves only when it sleeps. */
function run(
  answers: (DevicePollResult | Error)[],
  options: { expiresIn?: number; signal?: AbortSignal } = {},
) {
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const intervals: number[] = [];
  const queue = [...answers];
  const poll = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error("the loop polled more than the test scripted");
    if (next instanceof Error) throw next;
    return next;
  });
  const done = pollDeviceSignIn({
    poll,
    code: { ...CODE, expires_in: options.expiresIn ?? CODE.expires_in },
    signal: options.signal ?? new AbortController().signal,
    now: () => clock,
    sleep: async ms => {
      sleeps.push(ms);
      clock += ms;
    },
    onInterval: seconds => intervals.push(seconds),
  });
  return { done, poll, sleeps, intervals };
}

describe("device sign-in polling", () => {
  it("keeps polling at the same interval while the answer is authorization_pending", async () => {
    const { done, poll, sleeps } = run([{ status: "pending" }, { status: "pending" }, { status: "pending" }, { status: "approved" }]);
    expect(await done).toEqual({ kind: "approved" });
    expect(poll).toHaveBeenCalledTimes(4);
    expect(poll).toHaveBeenCalledWith("dev-1", expect.anything());
    expect(sleeps).toEqual([5000, 5000, 5000, 5000]);
  });

  it("slows down by five seconds each time the service says slow_down", async () => {
    const { done, sleeps, intervals } = run([{ status: "slow_down" }, { status: "slow_down" }, { status: "approved" }]);
    expect(await done).toEqual({ kind: "approved" });
    expect(SLOW_DOWN_STEP_SECONDS).toBe(5);
    expect(sleeps).toEqual([5000, 10_000, 15_000]);
    expect(intervals).toEqual([10, 15]);
  });

  it.each([
    ["access_denied", "denied"],
    ["expired_token", "expired"],
    ["invalid_grant", "invalid"],
  ] as const)("stops with the right reason on %s and never polls again", async (_code, kind) => {
    const { done, poll } = run([{ status: kind }]);
    expect(await done).toEqual({ kind });
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("stops as expired when the code's own lifetime runs out without an answer", async () => {
    const { done, poll } = run([{ status: "pending" }, { status: "pending" }], { expiresIn: 8 });
    expect(await done).toEqual({ kind: "expired" });
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("rides out one failed poll but gives up after several in a row", async () => {
    const offline = new MarketplaceNetworkError();
    const recovers = run([offline, { status: "pending" }, { status: "approved" }]);
    expect(await recovers.done).toEqual({ kind: "approved" });

    const gone = run(Array.from({ length: MAX_CONSECUTIVE_POLL_FAILURES }, () => offline));
    expect(await gone.done).toEqual({ kind: "unreachable" });
    expect(gone.poll).toHaveBeenCalledTimes(MAX_CONSECUTIVE_POLL_FAILURES);
  });

  it("surfaces a protocol error instead of polling a broken flow forever", async () => {
    const { done } = run([new MarketplaceHttpError(400, "unsupported_grant_type", "no")]);
    await expect(done).rejects.toBeInstanceOf(MarketplaceHttpError);
  });

  it("stops quietly when the person cancels", async () => {
    const controller = new AbortController();
    const { done, poll } = run([{ status: "pending" }], { signal: controller.signal });
    controller.abort();
    expect(await done).toEqual({ kind: "cancelled" });
    expect(poll).not.toHaveBeenCalled();
  });
});

describe("POST /auth/device/token as the client reads it", () => {
  it.each([
    ["authorization_pending", 400, "pending"],
    ["slow_down", 400, "slow_down"],
    ["access_denied", 400, "denied"],
    ["expired_token", 400, "expired"],
    ["invalid_grant", 400, "invalid"],
  ] as const)("maps %s to %s and stores nothing", async (error, status, expected) => {
    const { fetchImpl, seen } = fakeMarketplace({ "POST /auth/device/token": () => reply(status, { error }) });
    const { client, store } = clientFor(fetchImpl);
    expect(await client.pollDeviceToken("dev-1")).toEqual({ status: expected });
    expect(await store.load()).toBeNull();
    expect(seen[0].body).toEqual({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: "dev-1",
      client_id: "mytutoros-web",
    });
  });

  it("treats a 429 as slow_down and a refusal it does not know as an error", async () => {
    const throttled = clientFor(fakeMarketplace({ "POST /auth/device/token": () => reply(429, { code: "rate_limited", message: "slow" }, { "Retry-After": "7" }) }).fetchImpl);
    expect(await throttled.client.pollDeviceToken("dev-1")).toEqual({ status: "slow_down" });

    const broken = clientFor(fakeMarketplace({ "POST /auth/device/token": () => reply(400, { error: "unsupported_grant_type" }) }).fetchImpl);
    await expect(broken.client.pollDeviceToken("dev-1")).rejects.toMatchObject({ status: 400, code: "unsupported_grant_type" });
  });

  it("stores the token pair on approval, with expiries computed from now", async () => {
    const { fetchImpl } = fakeMarketplace({ "POST /auth/device/token": () => reply(200, tokenBody(1)) });
    const { client, store } = clientFor(fetchImpl, { now: () => 5_000_000 });
    expect(await client.pollDeviceToken("dev-1")).toEqual({ status: "approved" });
    expect(await store.load()).toEqual({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      accessExpiresAt: 5_000_000 + 900_000,
      refreshExpiresAt: 5_000_000 + 2_592_000_000,
      accountId: "acc_0004",
    });
  });
});
