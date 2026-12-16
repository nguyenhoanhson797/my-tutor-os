import { expect, test, type Page } from "@playwright/test";

// The agent settings page mounts inside the settings shell, so the shell's own
// reads are mocked too. Every write is intercepted: an audit run never touches a
// real key or a real spend cap.

const SECRET = "sk-audit-1234567890abcdef";
const TZ = "Asia/Ho_Chi_Minh";

function catalog() {
  return {
    version: 1,
    connections: [],
    services: Object.fromEntries(
      ["llm", "task", "embedding", "search", "tts", "stt", "imagegen", "videogen"].map(
        (service) => [
          service,
          { active_profile_id: null, active_model_id: null, profiles: [] },
        ],
      ),
    ),
  };
}

function session() {
  return {
    user: { id: "u1", email: "owner@example.com", display_name: "Owner", email_verified: true },
    tenant: { id: "t1", name: "My workspace", kind: "personal" },
    memberships: [{ tenant_id: "t1", name: "My workspace", role: "owner" }],
    csrf_token: "csrf-test",
    permissions: [],
  };
}

function uiContext() {
  return {
    schema_version: 1,
    as_of: "2026-11-23T10:00:00Z",
    etag: "audit",
    ttl_seconds: 60,
    actor: { user_id: "u1", display_name: "Owner", email_verified: true, is_operator: true },
    tenant: { id: "t1", kind: "personal", name: "My workspace", role: "owner" },
    memberships: [{ tenant_id: "t1", name: "My workspace", kind: "personal", role: "owner" }],
    capabilities: {
      learn: true,
      create: true,
      publish: true,
      discover: true,
      operate: true,
      agent: { available: false, reason: "off at launch", states: [] },
      organization: { library: false, assignments: false, report: false, manage: false },
      catalog: { preview: true, review: "", report: false },
      commerce_available: false,
    },
    modes: [
      {
        key: "learn",
        label: "Learn",
        sections: [{ key: "home", label: "Home", href: "/", population: "all" }],
      },
    ],
    labels: {},
    unsupported: [],
  };
}

async function mockAgent(
  page: Page,
  overrides: {
    admin?: boolean;
    agentEnabled?: boolean;
    savedKey?: boolean;
    testOutcome?: "ok" | "invalid_key";
  } = {},
) {
  const admin = overrides.admin ?? true;
  const state = {
    configured: overrides.savedKey ?? false,
    provider: "openai",
    model: "gpt-4.1-mini" as string | null,
    base_url: null,
    key_source: overrides.savedKey ? "user" : "platform",
    key_last4: overrides.savedKey ? "9f3a" : null,
    key_updated_at: overrides.savedKey ? "2026-11-23T10:00:00Z" : null,
    prices: null,
    limits: {
      global: { daily_usd: 15, monthly_usd: 200, source: "env" },
      tenant: { daily_usd: 5, monthly_usd: null, source: "tenant" },
      user: { daily_usd: 1, daily_tokens: 100000, source: "default" },
    },
    allow_platform_key: true,
    agent_enabled: overrides.agentEnabled ?? false,
    permissions: { can_edit_settings: admin, can_write_workspace_key: admin },
    providers: [
      { id: "openai", label: "OpenAI", models: ["gpt-4.1-mini", "gpt-4.1"] },
      { id: "anthropic", label: "Anthropic", models: ["claude-sonnet-4-5"] },
    ],
  };
  const usage = {
    timezone: TZ,
    today: { usd: 1.25, tokens: 4200, turns: 7 },
    month: { usd: 4.5, tokens: 121000, turns: 42 },
    caps: { user_daily_usd: 1, tenant_daily_usd: 5, global_daily_usd: 15 },
    by_billing: { platform: 0.18, byok: 0.03 },
  };
  const writes: { path: string; body: unknown }[] = [];

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = method === "GET" ? null : request.postDataJSON();
    if (path.startsWith("/api/v1/agent/")) writes.push({ path, body });

    if (path === "/api/auth/status") {
      return route.fulfill({
        json: {
          enabled: !admin,
          authenticated: true,
          is_admin: admin,
          preset: admin ? null : "standard",
        },
      });
    }
    if (path === "/api/v1/auth/session") return route.fulfill({ json: session() });
    if (path === "/api/v1/ui/bootstrap") return route.fulfill({ json: { session: session(), context: uiContext() } });
    if (path === "/api/v1/ui/context") return route.fulfill({ json: uiContext() });
    if (path === "/api/settings" || path === "/api/settings/ui") {
      return route.fulfill({
        json: {
          ui: {
            theme: "light",
            language: "en",
            response_language: "en",
            chat_response_timeout: 300,
            code_block_theme: "github",
            code_block_show_line_numbers: true,
            code_block_wrap_long_lines: true,
          },
          catalog: catalog(),
          providers: {
            llm: [
              {
                value: "openai",
                label: "OpenAI",
                base_url: "https://api.openai.com/v1",
                api_formats: ["auto", "openai_chat"],
                default_api_format: "auto",
              },
            ],
          },
          connection_targets: [],
        },
      });
    }
    if (path === "/api/settings/draft") return route.fulfill({ json: { draft: null } });
    if (path === "/api/v1/agent/settings") {
      if (method === "PUT") {
        // The route is `extra="forbid"`: a field the contract does not define
        // is a 422. The mock refuses the same things, so a regression that puts
        // `user` or `global` back in the body fails here instead of in staging.
        const input = body as Record<string, unknown>;
        const allowedTop = ["provider", "model", "base_url", "limits"];
        const unknownTop = Object.keys(input).filter((key) => !allowedTop.includes(key));
        const limits = (input.limits ?? null) as Record<string, unknown> | null;
        const unknownLayer = limits ? Object.keys(limits).filter((key) => key !== "tenant") : [];
        const tenant = (limits?.tenant ?? null) as Record<string, unknown> | null;
        const unknownTenantField = tenant
          ? Object.keys(tenant).filter(
              (key) => !["daily_usd", "monthly_usd", "daily_tokens"].includes(key),
            )
          : [];
        const violations = [
          ...unknownTop.map((key) => ({ field: key, code: "unknown_field" })),
          ...unknownLayer.map((key) => ({
            field: `limits.${key}`,
            // The route names a global edit separately; it is a known field on
            // the wrong route, not an unknown one.
            code: key === "global" ? "separate_route" : "unknown_field",
          })),
          ...unknownTenantField.map((key) => ({
            field: `limits.tenant.${key}`,
            code: "unknown_field",
          })),
        ];
        if (violations.length) {
          return route.fulfill({
            status: 422,
            json: {
              code: "validation_error",
              message: "Unknown field.",
              details: {
                fields: Object.fromEntries(violations.map(({ field, code }) => [field, code])),
              },
              request_id: "audit-extra-field",
            },
          });
        }
        const typed = input as {
          provider: string;
          model: string | null;
          limits?: { tenant?: Record<string, number | null> };
        };
        state.provider = typed.provider;
        state.model = typed.model;
        if (typed.limits?.tenant) {
          state.limits.tenant = { ...state.limits.tenant, ...typed.limits.tenant } as typeof state.limits.tenant;
        }
      }
      return route.fulfill({ json: state });
    }
    if (path === "/api/v1/agent/settings/key") {
      if (method === "DELETE") {
        state.configured = false;
        state.key_source = "platform";
        state.key_last4 = null;
        return route.fulfill({ status: 204, body: "" });
      }
      state.configured = true;
      state.key_source = "user";
      state.key_last4 = "9f3a";
      state.key_updated_at = "2026-11-23T10:00:00Z";
      return route.fulfill({
        json: {
          scope: "user",
          provider: state.provider,
          last4: "9f3a",
          updated_at: "2026-11-23T10:00:00Z",
        },
      });
    }
    if (path === "/api/v1/agent/settings/test") {
      if (overrides.testOutcome === "invalid_key") {
        return route.fulfill({
          status: 503,
          json: {
            code: "provider_unavailable",
            message: "The provider rejected the key.",
            details: { reason: "invalid_key" },
            request_id: "audit-test",
          },
        });
      }
      return route.fulfill({ json: { ok: true, latency_ms: 320 } });
    }
    if (path === "/api/v1/agent/usage") return route.fulfill({ json: usage });
    if (path === "/api/system/status") {
      return route.fulfill({ json: { backend: { status: "online" } } });
    }
    if (path === "/api/settings/readiness") {
      return route.fulfill({
        json: {
          schema_version: "mytutoros.settings-readiness/v2",
          ok: true,
          summary: {},
          rows: [],
          notices: [],
        },
      });
    }
    if (path.includes("llm/options")) return route.fulfill({ json: { options: [] } });
    return route.fulfill({ status: 404, json: {} });
  });

  return { state, usage, writes };
}

test.describe("Agent settings (BYOK)", () => {
  test("reads like a settings page, keeps the key write-only, and works on mobile", async ({
    page,
  }) => {
    await mockAgent(page);
    await page.goto("/settings/agent", { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "AI agent", level: 1 })).toBeVisible();
    await expect(page.getByText("The agent is switched off right now")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spend limits", level: 2 })).toBeVisible();
    await expect(page.getByText("Paid by your key")).toBeVisible();
    await expect(page.getByLabel("Provider")).toHaveValue("openai");
    await page.screenshot({ path: "test-results/agent-settings-desktop.png" });

    await page.getByLabel(/Paste your OpenAI key/).fill(SECRET);
    await page.getByRole("button", { name: "Save key", exact: true }).click();
    await expect(page.getByText(/•••• •••• •••• 9f3a/)).toBeVisible();
    // The promise is the point: after saving, the secret is nowhere in the page.
    expect(await page.content()).not.toContain(SECRET);
    await page.screenshot({ path: "test-results/agent-settings-saved.png" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "AI agent", level: 1 })).toBeVisible();
    await page.screenshot({ path: "test-results/agent-settings-mobile.png" });
  });

  test("hides the caps form and the model editor from a non-admin, and refuses a zero cap", async ({
    page,
  }) => {
    await mockAgent(page, { admin: false });
    await page.goto("/settings/agent", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "AI agent", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spend limits", level: 2 })).toBeVisible();
    await expect(
      page.getByText("Only a workspace administrator can change these caps."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Save caps" })).toHaveCount(0);
    await expect(page.getByLabel("Daily spend (USD)")).toHaveAttribute("readonly", "");
    await expect(page.getByLabel("Provider")).toBeDisabled();

    await page.unroute("**/api/**");
    const admin = await mockAgent(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByLabel("Daily spend (USD)").fill("0");
    await expect(
      page.getByText("Enter a number greater than zero, or leave it empty to inherit."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Save caps" })).toBeDisabled();

    // A valid cap must reach the route as the tenant layer alone, or the strict
    // mock (like the real one) answers 422 and this fails.
    await page.getByLabel("Daily spend (USD)").fill("2.5");
    await page.getByRole("button", { name: "Save caps" }).click();
    await expect(page.getByText("Caps saved. Usage already counted is not reset.")).toBeVisible();

    // The provider/model save also writes this path, so take the last body that
    // carries limits rather than the first write of any kind.
    const capWrites = admin.writes.filter(
      (entry) => (entry.body as { limits?: unknown } | null)?.limits != null,
    );
    expect(capWrites.length).toBeGreaterThan(0);
    const capBody = capWrites.at(-1)?.body as {
      limits: Record<string, unknown>;
      [key: string]: unknown;
    };
    expect(Object.keys(capBody).sort()).toEqual(["limits", "model", "provider"]);
    expect(Object.keys(capBody.limits)).toEqual(["tenant"]);
    expect(Object.keys(capBody.limits.tenant as Record<string, unknown>).sort()).toEqual([
      "daily_usd",
      "monthly_usd",
    ]);
  });

  test("waits with the test button while the agent is off, and reports a failed test once", async ({
    page,
  }) => {
    await mockAgent(page, { savedKey: true, testOutcome: "invalid_key" });
    await page.goto("/settings/agent", { waitUntil: "domcontentloaded" });

    // Agent off: the test route would 503, so the button is not offered.
    await expect(page.getByRole("button", { name: "Test connection" })).toBeDisabled();
    await expect(
      page.getByText("An administrator has to turn the agent on before a key can be tested."),
    ).toBeVisible();

    await page.unroute("**/api/**");
    await mockAgent(page, {
      savedKey: true,
      agentEnabled: true,
      testOutcome: "invalid_key",
    });
    await page.reload({ waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(
      page.getByText("The test did not pass. Check the provider, model and key, then try again."),
    ).toBeVisible();
    // The reason is for logs; it must not become a sentence on the page.
    expect(await page.content()).not.toContain("invalid_key");
  });
});
