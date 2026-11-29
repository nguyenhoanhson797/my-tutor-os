import { describe, expect, it } from "vitest";

import { PlatformApiError } from "@/shared/api/platform";
import {
  agentErrorMessage,
  agentErrorKind,
  agentFieldErrors,
  effectiveDailyUsdCaps,
  formatCount,
  formatUsd,
  providerModels,
  redactSecret,
  usageRatio,
} from "@/lib/agent-settings";

function failure(status: number, code: string, details: Record<string, unknown> = {}) {
  return new PlatformApiError(status, {
    code,
    message: `server said ${code}`,
    details,
    request_id: "r1",
  });
}

describe("agent settings helpers", () => {
  it("strips a secret and its long prefixes from display text", () => {
    const secret = "sk-proj-abcdef1234567890";
    expect(redactSecret(`key ${secret} rejected`, secret)).toBe("key •••• rejected");
    expect(redactSecret("nothing here", secret)).toBe("nothing here");
    expect(redactSecret("short key ab", "ab")).toBe("short key ab");
  });

  it("classifies the platform error envelope the screen has wording for", () => {
    expect(agentErrorKind(failure(403, "forbidden"))).toBe("forbidden");
    expect(agentErrorKind(failure(404, "not_found"))).toBe("not_found");
    expect(agentErrorKind(failure(429, "rate_limited"))).toBe("rate_limited");
    expect(agentErrorKind(failure(422, "validation_error"))).toBe("invalid");
    expect(
      agentErrorKind(failure(503, "provider_unavailable", { reason: "disabled" })),
    ).toBe("disabled");
    expect(
      agentErrorKind(failure(503, "provider_unavailable", { reason: "not_configured" })),
    ).toBe("not_configured");
    expect(agentErrorKind(failure(503, "provider_unavailable", { reason: "timeout" }))).toBe(
      "unavailable",
    );
    expect(agentErrorKind(new Error("plain"))).toBe("unknown");
    expect(agentErrorMessage(failure(403, "forbidden"))).toContain("permission");
    expect(
      agentErrorMessage(failure(503, "provider_unavailable", { reason: "disabled" })),
    ).toContain("switched off");
  });

  it("reads email_not_verified before the 403 it shares with forbidden", () => {
    // Both are 403. Only the code tells them apart, and they need different
    // instructions: one asks for an administrator, the other for an inbox.
    const unverified = failure(403, "email_not_verified");
    expect(agentErrorKind(unverified)).toBe("email_unverified");
    expect(agentErrorMessage(unverified)).toContain("Verify your email");
    expect(agentErrorMessage(unverified)).not.toContain("permission");

    // The generic 403 keeps its own wording.
    expect(agentErrorKind(failure(403, "forbidden"))).toBe("forbidden");
    expect(agentErrorMessage(failure(403, "forbidden"))).toContain("permission");

    // A refusal whose body was not JSON reaches us as `service_unavailable`.
    // The status still decides, so a proxy's 403 does not read as a server fault.
    expect(agentErrorKind(failure(403, "service_unavailable"))).toBe("forbidden");
  });

  it("passes field validation through and never echoes a value", () => {
    const error = new PlatformApiError(422, {
      code: "validation_error",
      message: "Check the highlighted fields.",
      details: { fields: { api_key: "invalid", base_url: "must be https" } },
      request_id: "r2",
    });
    expect(agentFieldErrors(error)).toEqual({
      api_key: "invalid",
      base_url: "must be https",
    });
    expect(agentErrorMessage(new Error("bad key sk-secret-12345678"), "sk-secret-12345678")).toBe(
      "bad key ••••",
    );
  });

  it("formats usage without inventing a value for an absent cap", () => {
    expect(formatUsd(0.5)).toContain("0.50");
    expect(formatUsd(null)).toBe("—");
    expect(formatCount(4200)).toBe("4,200");
    expect(usageRatio(2, 10)).toBe(0.2);
    expect(usageRatio(20, 10)).toBe(1);
    expect(usageRatio(2, null)).toBeNull();
    expect(usageRatio(2, 0)).toBeNull();
    expect(effectiveDailyUsdCaps({ user_daily_usd: 1, tenant_daily_usd: 5 })).toBe(1);
    expect(effectiveDailyUsdCaps({ tenant_daily_usd: 5, global_daily_usd: 15 })).toBe(5);
    expect(effectiveDailyUsdCaps({ global_daily_usd: 15 })).toBe(15);
  });

  it("suggests models only for a known provider", () => {
    expect(providerModels("openai").length).toBeGreaterThan(0);
    expect(providerModels("not-a-provider")).toEqual([]);
    expect(providerModels(null)).toEqual([]);
  });
});
