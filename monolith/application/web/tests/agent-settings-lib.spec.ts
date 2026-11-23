import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api/errors";
import {
  agentErrorMessage,
  agentErrorKind,
  formatCount,
  formatUsd,
  providerModels,
  redactSecret,
  usageRatio,
} from "@/lib/agent-settings";

describe("agent settings helpers", () => {
  it("strips a secret and its long prefixes from display text", () => {
    const secret = "sk-proj-abcdef1234567890";
    expect(redactSecret(`key ${secret} rejected`, secret)).toBe("key •••• rejected");
    expect(redactSecret("nothing here", secret)).toBe("nothing here");
    expect(redactSecret("short key ab", "ab")).toBe("short key ab");
  });

  it("classifies API failures the screen has wording for", () => {
    const status = (code: number) =>
      new ApiError({
        code: `http_${code}`,
        message: "x",
        retryable: false,
        scope: "settings",
        status: code,
      });
    expect(agentErrorKind(status(403))).toBe("forbidden");
    expect(agentErrorKind(status(429))).toBe("rate_limited");
    expect(agentErrorKind(status(422))).toBe("invalid");
    expect(agentErrorKind(status(503))).toBe("unavailable");
    expect(agentErrorKind(new Error("plain"))).toBe("unknown");
    expect(agentErrorMessage(status(403))).toContain("permission");
  });

  it("formats usage without inventing a value for an absent cap", () => {
    expect(formatUsd(0.5)).toContain("0.50");
    expect(formatUsd(null)).toBe("—");
    expect(formatCount(4200)).toBe("4,200");
    expect(usageRatio(2, 10)).toBe(0.2);
    expect(usageRatio(20, 10)).toBe(1);
    expect(usageRatio(2, null)).toBeNull();
    expect(usageRatio(2, 0)).toBeNull();
  });

  it("suggests models only for a known provider", () => {
    expect(providerModels("openai").length).toBeGreaterThan(0);
    expect(providerModels("not-a-provider")).toEqual([]);
    expect(providerModels(null)).toEqual([]);
  });
});
